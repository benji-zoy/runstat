import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { formatFriendCode } from '../../engine/social/card';
import { athleteStatus, byUrgency } from '../core/coach';
import { FriendsService } from '../core/friends.service';
import { day } from '../core/format';
import { PeriodService } from '../core/period.service';
import { LOCAL_MODE } from '../core/runtime';
import { SyncService } from '../core/sync.service';
import { IconComponent } from '../ui/icon';
import { QrComponent } from '../ui/qr';
import { ClubUnavailableComponent } from './club';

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
        @if (athletes().length) {
          <section class="card">
            <h2>Mes athlètes</h2>
            <ul class="people">
              @for (a of athletes(); track a.id) {
                <li>
                  <a class="athlete" [routerLink]="['/club/amis', a.id]">
                    <span class="avatar">{{ a.name[0] }}</span>
                    <span class="who"><b>{{ a.name }}</b><small [class.alert]="a.status.rank < 2">{{ a.status.reason }}</small></span>
                    <app-icon name="arrow" />
                  </a>
                </li>
              }
            </ul>
          </section>
        }

        <div class="grid">
          <section class="card mine">
            <div>
              <h2>Mon code d’ami</h2>
              <p class="code">{{ code() }}</p>
              <p class="muted small">Ton ami scanne ce QR code avec l’appareil photo de son téléphone, ou saisit ce code dans
                Club › Amis. Il t’envoie alors une demande : tu l’acceptes ici.</p>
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

        <section class="mates">
          <h2>Mes amis</h2>
          @if (s.friends.length) {
            <ul class="friend-cards">
              @for (p of s.friends; track p.id) {
                <li class="card friend">
                  <div class="head">
                    <span class="avatar">{{ p.name[0] }}</span>
                    <span class="who">
                      <b>{{ p.name }}</b>
                      <small class="muted">Amis depuis le {{ date(p.since) }}</small>
                      <small class="muted">{{ p.updatedAt ? 'Carte du ' + date(p.updatedAt) : 'Ne partage rien pour l’instant' }}</small>
                    </span>
                  </div>
                  <div class="acts">
                    <a class="btn small primary" [routerLink]="['/club/amis', p.id]"><app-icon name="users" />Sa fiche</a>
                    <a class="btn small" [routerLink]="['/club/defis']" [queryParams]="{ nouveau: 1 }"><app-icon name="trophy" />Défier</a>
                    <button type="button" class="btn small" (click)="removeFriend(p.id, p.name)" [attr.aria-label]="'Retirer ' + p.name + ' de mes amis'"><app-icon name="close" />Retirer</button>
                  </div>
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

        <a class="card row-link" routerLink="/moi/partage">
          <app-icon name="shield" />
          <span><b>Ce que je partage avec mes amis</b><small class="muted">Records, volume, profil, tracés de course : réglages dans Moi</small></span>
          <app-icon name="arrow" />
        </a>
      } @else if (friends.loading()) {
        <p class="muted">Chargement…</p>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1.5rem; align-content: start; }
    :host > .page-head { margin-bottom: -0.5rem; }
    :host > .card, :host > section.card { margin: 0; }
    .mates h2 { margin: 0 0 0.75rem; }
    .friend-cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); }
    .friend { margin: 0; display: grid; gap: 0.9rem; align-content: space-between; }
    .friend .head { display: flex; gap: 0.75rem; align-items: center; }
    .friend .who small { white-space: normal; }
    .acts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .acts a.btn { text-decoration: none; }
    .row-link { display: flex; align-items: center; gap: 0.9rem; color: var(--text-primary); text-decoration: none; --icon: 1.2rem; }
    .row-link > span { flex: 1; display: grid; gap: 0.1rem; }
    .row-link:hover { border-color: var(--accent); }
    .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); }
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
    h3 { margin: 1.25rem 0 0.5rem; font-size: var(--fs-m); color: var(--text-secondary); }
    .people { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.25rem; }
    .people li { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); }
    .people li:first-child { border-top: 0; }
    .avatar { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); font-weight: 700; text-transform: uppercase; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; color: inherit; text-decoration: none; }
    a.who:hover b { color: var(--accent-text); }
    .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .athlete { flex: 1; min-width: 0; display: flex; align-items: center; gap: 0.75rem; color: inherit; text-decoration: none; --icon: 1rem; }
    .athlete .who small { white-space: normal; color: var(--text-muted); }
    .athlete .who small.alert { color: var(--text-primary); font-weight: 600; }
  `,
})
export class FriendsPage {
  protected readonly friends = inject(FriendsService);
  private readonly sync = inject(SyncService);
  protected readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  protected codeInput = '';
  protected readonly added = signal<string | null>(null);
  protected readonly copied = signal(false);

  protected readonly code = computed(() => formatFriendCode(this.friends.state()?.me.code ?? ''));
  /** Lien d'ajout : appli publique, ou adresse Tailscale du site (pas l'adresse du réseau local, inutile à un ami) */
  protected readonly link = computed(() => {
    const origin = !LOCAL_MODE ? this.sync.status()?.stravaOrigin : null;
    const base = origin ? `${origin}/` : document.baseURI;
    return `${new URL('club/ajouter', base).href}#ami=${this.friends.state()?.me.code ?? ''}`;
  });

  private readonly today = inject(PeriodService).today;
  /** Les plus urgents d'abord ; vide tant que personne ne m'a ouvert d'accès */
  protected readonly athletes = computed(() => {
    const ids = this.friends.state()?.coach?.athletes ?? [];
    return (this.friends.athletes() ?? [])
      .filter((a) => ids.includes(a.id))
      .map((a) => ({ ...a, status: athleteStatus(a.card, this.today) }))
      .sort((a, b) => byUrgency(a.status, b.status));
  });

  constructor() {
    void this.friends.refresh();
    effect(() => {
      if (this.friends.state()?.coach?.athletes.length) untracked(() => void this.friends.loadAthletes());
    });
  }

  protected date(iso: string): string {
    return day(new Date(iso));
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
