import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SHARE_PARTS, Share, SharePart } from '../../engine/social/card';
import { FriendsService } from '../core/friends.service';
import { day, num } from '../core/format';
import { parseDay } from '../core/stats';
import { CoachAccessComponent } from '../ui/coach-access';
import { IconComponent } from '../ui/icon';
import { ClubUnavailableComponent } from './club';

const PARTS: Record<SharePart, { title: string; text: string }> = {
  records: { title: 'Records et chronos', text: 'Meilleure course par distance (niveau FFA, % du niveau mondial, % ramené à ton âge), meilleurs efforts, chronos probables.' },
  volume: { title: 'Volume et régularité', text: 'Kilomètres, heures et dénivelé par jour (90 jours) et par semaine (un an), série de semaines.' },
  matrix: { title: 'Profil coureur', text: 'Les six branches de ta Runner Matrix, aujourd’hui et il y a six mois.' },
  career: { title: 'Ancienneté', text: 'Kilomètres, sorties, dénivelé et meilleurs chronos de chaque année de pratique (depuis ta première sortie), sans dates : pour se comparer à ancienneté égale.' },
};

/** Moi › Partage avec mes amis : ce que la carte d'ami montre, et les tracés de course partagés */
@Component({
  selector: 'app-sharing',
  imports: [RouterLink, IconComponent, ClubUnavailableComponent, CoachAccessComponent],
  template: `
    <header class="page-head"><h1>Partage avec mes amis</h1></header>
    @if (!friends.available()) {
      <app-club-unavailable />
    } @else {
      @if (friends.error(); as e) {
        <p class="card error" role="alert">{{ e }}</p>
      }
      @if (friends.state(); as s) {
        <div class="stack">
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
            <p class="never small"><app-icon name="shield" />Jamais dans ta carte : ta santé, ton poids, tes lieux et tes tracés
              d’entraînement, tes horaires, le nom de tes sorties. Seuls les tracés des courses que tu choisis de partager le sont, un par un.</p>
            <div class="actions">
              <button type="button" class="btn primary" (click)="saveShare()" [disabled]="!dirty() || friends.loading()">Enregistrer</button>
              @if (s.card) {
                <span class="muted small">Carte envoyée le {{ date(s.card.updatedAt) }}{{ preview() ? ' : ' + preview() : '' }}</span>
              }
            </div>
          </section>

          @if (s.coach) {
            <section class="card">
              <h2>Accès coach</h2>
              <p class="muted small">Éteint par défaut. Tu l’ouvres à un ami précis, pour qu’il suive ton entraînement en lecture seule, et tu le retires quand tu veux.</p>
              @for (p of s.friends; track p.id) {
                <app-coach-access [friendId]="p.id" [name]="p.name" />
              } @empty {
                <p class="muted small">Ajoute d’abord un ami dans Club › Amis.</p>
              }
            </section>
          }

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
        </div>
        <p class="muted small back"><a routerLink="/club/amis">Mes amis</a> · <a routerLink="/confidentialite">Confidentialité et mes données</a></p>
      } @else if (friends.loading()) {
        <p class="muted">Chargement…</p>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .stack { display: grid; gap: 1.25rem; margin-top: 1rem; }
    .stack > .card { margin: 0; }
    .back { margin-top: 1.5rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-top: 0.75rem; }
    .people { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.25rem; }
    .people li { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); }
    .people li:first-child { border-top: 0; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .parts { display: grid; gap: 0.6rem; margin: 0.75rem 0; }
    .part { display: flex; gap: 0.7rem; align-items: flex-start; cursor: pointer; }
    .part input { margin-top: 0.25rem; accent-color: var(--accent-fill); width: 1.05rem; height: 1.05rem; }
    .part span { display: flex; flex-direction: column; gap: 0.15rem; }
    .never { display: flex; gap: 0.5rem; align-items: flex-start; color: var(--text-secondary); --icon: 1rem; }
    .never app-icon { color: var(--accent-text); margin-top: 0.1rem; }
  `,
})
export class SharingPage {
  protected readonly friends = inject(FriendsService);
  protected readonly PARTS = PARTS;
  protected readonly parts = SHARE_PARTS;
  protected readonly draft = signal<Share>({ records: false, volume: false, matrix: false, career: false });
  protected readonly dirty = computed(() => {
    const s = this.friends.share();
    return this.parts.some((k) => s[k] !== this.draft()[k]);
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
}
