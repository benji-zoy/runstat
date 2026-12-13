import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SHARE_PARTS, Share, SharePart, formatFriendCode } from '../../engine/social/card';
import { FriendsService } from '../core/friends.service';
import { day, num } from '../core/format';
import { LOCAL_MODE } from '../core/runtime';
import { parseDay } from '../core/stats';
import { SyncService } from '../core/sync.service';
import { IconComponent } from '../ui/icon';
import { QrComponent } from '../ui/qr';
import { ClubUnavailableComponent } from './club';

const PARTS: Record<SharePart, { title: string; text: string }> = {
  records: { title: 'Records et chronos', text: 'Meilleure course par distance (niveau FFA, % du niveau mondial), meilleurs efforts, chronos probables.' },
  volume: { title: 'Volume et régularité', text: 'Kilomètres, heures et dénivelé par jour (90 jours) et par semaine (un an), série de semaines.' },
  matrix: { title: 'Profil coureur', text: 'Les six branches de ta Runner Matrix, aujourd’hui et il y a six mois.' },
};

/** Club › Amis : mon code et mon QR code, ajouter un ami, demandes, liste, ce que je partage */
@Component({
  selector: 'app-friends',
  imports: [FormsModule, RouterLink, IconComponent, QrComponent, ClubUnavailableComponent],
  template: `
    <header class="page-head"><h1>Amis</h1></header>
    @if (!friends.available()) {
      <app-club-unavailable />
    } @else {
      @if (friends.error(); as e) {
        <p class="card error" role="alert">{{ e }}</p>
      }
      @if (friends.state(); as s) {
        <div class="grid">
          <section class="card mine">
            <div>
              <h2>Mon code d’ami</h2>
              <p class="code">{{ code() }}</p>
              <p class="muted small">Ton ami scanne ce QR code avec l’appareil photo de son téléphone, ou saisit ce code dans
                Club › Amis. Tu n’as rien à accepter : c’est lui qui t’envoie la demande, tu la vois ici.</p>
              <div class="actions">
                <button type="button" class="btn small" (click)="copy()"><app-icon [name]="copied() ? 'check' : 'copy'" />{{ copied() ? 'Lien copié' : 'Copier le lien' }}</button>
                @if (canShare) {
                  <button type="button" class="btn small" (click)="shareLink()"><app-icon name="share" />Partager</button>
                }
                <button type="button" class="btn small" (click)="renew()" [disabled]="friends.loading()">Nouveau code</button>
              </div>
            </div>
            <app-qr [text]="link()" [label]="'QR code pour m’ajouter en ami, code ' + code()" />
          </section>

          <section class="card">
            <h2>Ajouter un ami</h2>
            <form class="add" (ngSubmit)="add()">
              <label class="field">
                <span>Son code d’ami</span>
                <input name="code" [(ngModel)]="codeInput" placeholder="ABCD-1234" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" required />
              </label>
              <button type="submit" class="btn primary" [disabled]="friends.loading() || !codeInput.trim()">Envoyer la demande</button>
            </form>
            @if (added(); as a) {
              <p class="ok" role="status">{{ a }}</p>
            }
          </section>
        </div>

        @if (s.incoming.length) {
          <section class="card">
            <h2>Demandes reçues</h2>
            <ul class="people">
              @for (p of s.incoming; track p.id) {
                <li>
                  <span class="avatar">{{ p.name[0] }}</span>
                  <span class="who"><b>{{ p.name }}</b><small class="muted">le {{ date(p.at) }}</small></span>
                  <button type="button" class="btn small primary" (click)="friends.accept(p.id)">Accepter</button>
                  <button type="button" class="btn small" (click)="friends.decline(p.id)">Refuser</button>
                </li>
              }
            </ul>
          </section>
        }

        <section class="card">
          <h2>Mes amis</h2>
          @if (s.friends.length) {
            <ul class="people">
              @for (p of s.friends; track p.id) {
                <li>
                  <span class="avatar">{{ p.name[0] }}</span>
                  <a class="who" [routerLink]="['/club/amis', p.id]">
                    <b>{{ p.name }}</b>
                    <small class="muted">Amis depuis le {{ date(p.since) }} · {{ p.updatedAt ? 'carte du ' + date(p.updatedAt) : 'ne partage rien pour l’instant' }}</small>
                  </a>
                  <button type="button" class="btn small" (click)="removeFriend(p.id, p.name)" [attr.aria-label]="'Retirer ' + p.name + ' de mes amis'">Retirer</button>
                </li>
              }
            </ul>
          } @else {
            <p class="muted">Pas encore d’ami : partage ton code ou ton QR code.</p>
          }
          @if (s.outgoing.length) {
            <h3>En attente de réponse</h3>
            <ul class="people">
              @for (p of s.outgoing; track p.id) {
                <li>
                  <span class="avatar">{{ p.name[0] }}</span>
                  <span class="who"><b>{{ p.name }}</b><small class="muted">demande du {{ date(p.at) }}</small></span>
                  <button type="button" class="btn small" (click)="friends.decline(p.id)">Annuler</button>
                </li>
              }
            </ul>
          }
        </section>

        <section class="card">
          <h2>Ce que je partage</h2>
          <p class="muted small">Tes amis voient seulement ce que tu coches, tous de la même façon. C’est gardé en clair sur le
            serveur RunStat qui vous héberge, et effacé dès que tu décoches.</p>
          <div class="parts">
            @for (k of parts; track k) {
              <label class="part">
                <input type="checkbox" [checked]="draft()[k]" (change)="toggle(k, $any($event.target).checked)" />
                <span><b>{{ PARTS[k].title }}</b><small class="muted">{{ PARTS[k].text }}</small></span>
              </label>
            }
          </div>
          <p class="never small"><app-icon name="shield" />Jamais partagé : ta santé, ton poids, tes lieux et tes tracés
            d’entraînement, tes horaires, le nom de tes sorties. Seuls les tracés des courses que tu choisis de partager le sont, un par un.</p>
          <div class="actions">
            <button type="button" class="btn primary" (click)="saveShare()" [disabled]="!dirty() || friends.loading()">Enregistrer</button>
            @if (s.card) {
              <span class="muted small">Carte envoyée le {{ date(s.card.updatedAt) }}{{ preview() ? ' : ' + preview() : '' }}</span>
            }
          </div>
        </section>

        <section class="card">
          <h2>Mes courses partagées</h2>
          <p class="muted small">Le tracé entier d’une course que tu as déclarée (la fiche de la course propose « Partager avec mes amis »), sans
            fréquence cardiaque. Tes amis peuvent le comparer à leurs passages sur le même parcours.</p>
          @if (friends.traces(); as list) {
            @if (list.length) {
              <ul class="people">
                @for (t of list; track t.id) {
                  <li>
                    <span class="who"><b>{{ t.event }}</b><small class="muted">{{ dateOf(t.date) }} · {{ km(t.distanceKm) }} km</small></span>
                    <button type="button" class="btn small" (click)="friends.unshareTrace(t.id)" [disabled]="friends.loading()" [attr.aria-label]="'Ne plus partager ' + t.event">Ne plus partager</button>
                  </li>
                }
              </ul>
            } @else {
              <p class="muted small">Aucune course partagée pour l’instant.</p>
            }
          }
        </section>
      } @else if (friends.loading()) {
        <p class="muted">Chargement…</p>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); margin-top: 1rem; }
    .grid > .card { margin: 0; }
    .mine { display: flex; gap: 1.25rem; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; }
    .mine > div { flex: 1 1 14rem; }
    .code { margin: 0.2rem 0 0.5rem; font: 700 1.9rem var(--font-mono); letter-spacing: 0.08em; color: var(--accent-text); }
    app-qr { --qr-size: 10.5rem; flex: none; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-top: 0.75rem; }
    .add { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: flex-end; }
    .add .field { flex: 1 1 12rem; margin: 0; }
    .add input { font-family: var(--font-mono); letter-spacing: 0.06em; text-transform: uppercase; }
    .ok { color: var(--good-text); margin: 0.75rem 0 0; }
    h3 { margin: 1.25rem 0 0.5rem; font-size: 0.9rem; color: var(--text-secondary); }
    .people { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.25rem; }
    .people li { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); }
    .people li:first-child { border-top: 0; }
    .avatar { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); font-weight: 700; text-transform: uppercase; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; color: inherit; text-decoration: none; }
    a.who:hover b { color: var(--accent-text); }
    .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .parts { display: grid; gap: 0.6rem; margin: 0.75rem 0; }
    .part { display: flex; gap: 0.7rem; align-items: flex-start; cursor: pointer; }
    .part input { margin-top: 0.25rem; accent-color: var(--accent-fill); width: 1.05rem; height: 1.05rem; }
    .part span { display: flex; flex-direction: column; gap: 0.15rem; }
    .never { display: flex; gap: 0.5rem; align-items: flex-start; color: var(--text-secondary); --icon: 1rem; }
    .never app-icon { color: var(--accent-text); margin-top: 0.1rem; }
  `,
})
export class FriendsPage {
  protected readonly friends = inject(FriendsService);
  private readonly sync = inject(SyncService);
  protected readonly PARTS = PARTS;
  protected readonly parts = SHARE_PARTS;
  protected readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  protected codeInput = '';
  protected readonly added = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly draft = signal<Share>({ records: false, volume: false, matrix: false });
  protected readonly dirty = computed(() => {
    const s = this.friends.share();
    return this.parts.some((k) => s[k] !== this.draft()[k]);
  });

  protected readonly code = computed(() => formatFriendCode(this.friends.state()?.me.code ?? ''));
  /** Lien d'ajout : appli publique, ou adresse Tailscale du site (pas l'adresse du réseau local, inutile à un ami) */
  protected readonly link = computed(() => {
    const origin = !LOCAL_MODE ? this.sync.status()?.stravaOrigin : null;
    const base = origin ? `${origin}/` : document.baseURI;
    return `${new URL('club/ajouter', base).href}#ami=${this.friends.state()?.me.code ?? ''}`;
  });
  protected readonly preview = computed(() => {
    const c = this.friends.myCard();
    if (!c) return '';
    const bits: string[] = [];
    if (c.records) bits.push(`${c.records.races.length} course${c.records.races.length > 1 ? 's' : ''} de référence`);
    if (c.volume) bits.push(`${c.volume.weeks.filter((w) => w.runs).length} semaines courues sur 52`);
    if (c.matrix) bits.push('profil coureur');
    return bits.join(', ');
  });

  constructor() {
    effect(() => this.draft.set({ ...this.friends.share() }));
    void this.friends.refresh();
    void this.friends.loadTraces();
  }

  protected readonly km = (v: number) => num(v, v % 1 ? 1 : 0);
  protected dateOf(d: string): string {
    return day(parseDay(d));
  }

  protected date(iso: string): string {
    return day(new Date(iso));
  }

  protected toggle(k: SharePart, on: boolean): void {
    this.draft.update((d) => ({ ...d, [k]: on }));
  }

  protected async saveShare(): Promise<void> {
    await this.friends.setShare(this.draft());
  }

  protected async add(): Promise<void> {
    this.added.set(null);
    const r = await this.friends.add(this.codeInput);
    if (!r) return;
    this.codeInput = '';
    this.added.set(r.status === 'friends' ? `${r.friend.name} et toi êtes maintenant amis.` : `Demande envoyée à ${r.friend.name}. Vous serez amis dès qu’elle sera acceptée.`);
  }

  protected async renew(): Promise<void> {
    if (confirm('Nouveau code d’ami ? L’ancien code et l’ancien QR code ne marcheront plus. Tes amis actuels le restent.')) await this.friends.newCode();
  }

  protected async removeFriend(id: string, name: string): Promise<void> {
    if (confirm(`Retirer ${name} de tes amis ? Vous ne verrez plus vos cartes, ni l’un ni l’autre.`)) await this.friends.remove(id);
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {}
  }

  protected async shareLink(): Promise<void> {
    try {
      await navigator.share({ title: 'RunStat', text: `Ajoute-moi en ami sur RunStat : code ${this.code()}`, url: this.link() });
    } catch {}
  }
}
