import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { usesOf, type Shoe } from '../../engine/journal';
import { inferKind } from '../../engine/plan/match';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { num } from '../core/format';
import { PlanKind } from '../core/models';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { SHOE_USE_LABELS, ShoeWear, newGears, shoeWear } from '../core/shoes';
import { addDays, isoDay, parseDay } from '../core/stats';
import { errorList } from '../ui/forms/form-dialog';
import { IconComponent } from '../ui/icon';

const SESSION: Partial<Record<PlanKind, string>> = { easy: 'ton footing', long: 'ta sortie longue', quality: 'ta séance rapide', race: 'ta course' };

/** Mes chaussures (`/chaussures`) : paires reçues de la source à compléter, kilomètres et usure de chacune, règles de conseil. */
@Component({
  selector: 'app-shoes',
  imports: [RouterLink, IconComponent],
  template: `
    <a class="back" routerLink="/journal"><app-icon name="back" />Journal</a>
    <header class="page-head">
      <h1>Mes chaussures</h1>
      <p class="lede">{{ coros() ? 'La paire choisie sur ta montre arrive avec la sortie.' : 'RunStat compte leurs kilomètres et te dit quand les remplacer.' }}</p>
    </header>

    @if (entries.available()) {
      @for (g of news(); track g.gear) {
        <section class="new">
          <app-icon name="sync" />
          <div class="txt">
            <h2>Nouvelle paire reçue de {{ source() }}</h2>
            <p>« {{ g.gear }} », {{ g.runs }} sortie{{ g.runs > 1 ? 's' : '' }}, {{ num(g.km) }} km. Dis pour quoi tu la portes, et ses kilomètres d’avant s’il y en a.</p>
          </div>
          <div class="actions">
            <a class="btn primary" routerLink="/chaussures/ajouter" [queryParams]="{ gear: g.gear }">Ajouter cette paire</a>
          </div>
        </section>
      }
    }
    @if (errors().length) {
      <ul class="form-errors" role="alert">@for (e of errors(); track e) { <li>{{ e }}</li> }</ul>
    }

    @if (active().length) {
      <div class="pairs">
        @for (c of active(); track c.shoe.id) {
          <section class="card pair">
          <a class="open" [routerLink]="editLink()" [queryParams]="{ id: c.shoe.id }">
            <span class="top">
              <span class="name"><b>{{ c.shoe.name }}</b><span class="muted small">{{ uses(c.shoe) }}</span></span>
              <span class="km"><b>{{ num(c.wear.km) }}</b> / {{ num(c.shoe.limitKm) }} km</span>
            </span>
            <span class="progress" [class.worn]="c.wear.worn" aria-hidden="true"><span [style.width.%]="c.pct"></span></span>
            <span class="small" [class.muted]="!c.wear.worn" [class.warn]="c.wear.worn">{{ c.foot }}</span>
          </a>
          @if (entries.available()) {
            <div class="pair-actions">
              <a class="btn small" [routerLink]="editLink()" [queryParams]="{ id: c.shoe.id }"><app-icon name="edit" />Modifier</a>
              <button type="button" class="btn small" [disabled]="entries.saving()" (click)="retire(c.shoe, true)">Retirer</button>
            </div>
          }
          </section>
        }
      </div>
    } @else if (!news().length) {
      <p class="card muted empty">Aucune paire pour l’instant.{{ coros() ? ' Choisis-en une sur ta montre en fin de sortie, ou ajoute-la ici.' : entries.available() ? ' Ajoute la première.' : '' }}</p>
    }

    @if (entries.available()) {
      <a class="btn add" routerLink="/chaussures/ajouter"><app-icon name="plus" />Ajouter une paire</a>
    }

    @if (retired().length) {
      <section class="card">
        <h2>Paires retirées</h2>
        <p class="muted small">Plus conseillées. Leurs sorties et leurs kilomètres restent.</p>
        <ul class="rows">
          @for (c of retired(); track c.shoe.id) {
            <li>
              <a [routerLink]="editLink()" [queryParams]="{ id: c.shoe.id }"><b>{{ c.shoe.name }}</b><small>{{ num(c.wear.km) }} km{{ c.shoe.until ? ' · retirée le ' + day(c.shoe.until) : '' }}</small></a>
              @if (entries.available()) { <button type="button" class="btn small" [disabled]="entries.saving()" (click)="retire(c.shoe, false)">Remettre</button> }
            </li>
          }
        </ul>
      </section>
    }

    <section class="card">
      <h2>Comment la paire est conseillée</h2>
      <ul class="rows">
        <li><span>Footing</span><b>Tous les jours</b></li>
        <li><span>Récupération</span><b>Récupération, sinon Tous les jours</b></li>
        <li><span>Sortie longue</span><b>Sortie longue, sinon Tous les jours</b></li>
        <li><span>Seuil, fractionné</span><b>Vitesse</b></li>
        <li><span>Côte</span><b>Côte, sinon Vitesse</b></li>
        <li><span>Course</span><b>Course, sinon Vitesse</b></li>
        <li><span>Trail</span><b>Trail</b></li>
      </ul>
      <ul class="rules">
        <li><b>Plusieurs paires possibles :</b> la moins portée récemment, pour les faire tourner.</li>
        <li><b>Paire à remplacer :</b> 50 km avant sa limite, elle n’est plus conseillée, sauf si c’est ta seule pour cet usage.</li>
        <li><b>Paire pas choisie :</b> la sortie compte pour ta seule paire de cet usage. Si tu en as plusieurs, choisis-la sur la fiche de la sortie.</li>
        <li><b>Aucune paire adaptée :</b> rien ne s’affiche sur la séance.</li>
      </ul>
    </section>
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.9rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    h2 { margin: 0; font-family: var(--font-body); font-stretch: normal; font-size: var(--fs-base); font-weight: 700; }
    .small { font-size: var(--fs-s); }
    .new { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.75rem; padding: 1rem; border-radius: var(--radius); background: var(--accent-soft); }
    .new > app-icon { --icon: 1.25rem; color: var(--accent-text); }
    .new p { margin: 0.2rem 0 0; font-size: var(--fs-m); color: var(--text-secondary); overflow-wrap: anywhere; }
    .actions { grid-column: 1 / -1; display: grid; gap: 0.6rem; }
    .btn { justify-content: center; min-height: 46px; text-decoration: none; }
    .pairs { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 0.9rem; }
    .pair, .open { display: grid; gap: 0.75rem; align-content: start; }
    .open { color: inherit; text-decoration: none; }
    .pair-actions { display: flex; gap: 0.6rem; }
    .pair-actions .btn { flex: 1; }
    .top { display: flex; align-items: center; gap: 0.6rem; }
    .name { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .km { white-space: nowrap; font-size: var(--fs-s); color: var(--text-muted); }
    .km b { font-family: var(--font-mono); font-size: var(--fs-xl); color: var(--text-primary); }
    .progress { display: block; }
    .progress > span { background: var(--accent-fill); }
    .progress.worn > span { background: var(--amber); }
    .warn { color: var(--warning); }
    .empty { margin: 0; }
    .rows, .rules { margin: 0; padding: 0; }
    .rows { list-style: none; margin-top: 0.4rem; font-size: var(--fs-m); }
    .rows li { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.6rem 0; border-bottom: 1px solid var(--border); color: var(--text-secondary); }
    .rows a { display: grid; gap: 0.1rem; min-width: 0; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
    .rows small { font-size: var(--fs-s); color: var(--text-muted); }
    .rows .btn { flex: none; min-height: 44px; }
    .rows b { font-weight: 600; text-align: right; color: var(--text-primary); }
    .rows a b { text-align: left; }
    .rules { display: grid; gap: 0.5rem; margin-top: 0.75rem; padding-left: 1.1rem; font-size: var(--fs-m); color: var(--text-secondary); }
    .rules b { font-weight: 600; color: var(--text-primary); }
  `,
})
export class ShoesPage {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly today = inject(PeriodService).today;
  protected readonly entries = inject(EntriesService);
  protected readonly num = num;
  protected uses = (s: Shoe) => usesOf(s).map((u) => SHOE_USE_LABELS[u]).join(' · ');
  protected day = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

  protected readonly errors = signal<string[]>([]);

  private readonly shoes = computed<Shoe[]>(() => this.store.data()?.shoes ?? []);
  protected readonly coros = computed(() => this.sci.sources().activities === 'coros');
  protected readonly source = computed(() => this.sci.caps().label);
  protected readonly news = computed(() => newGears(this.shoes(), this.store.activities()));
  /** Sans saisie possible (réseau local), la carte n'ouvre rien */
  protected readonly editLink = computed(() => (this.entries.available() ? '/chaussures/ajouter' : null));

  /** Prochaine séance pour laquelle chaque paire est conseillée */
  private readonly next = computed(() => {
    const out = new Map<string, string>();
    for (const s of this.sci.upcomingPlanned()) {
      const id = this.sci.shoeFor(s)?.id;
      if (id && !out.has(id)) out.set(id, `conseillée ${this.when(s.date)} pour ${SESSION[s.kind ?? inferKind(s.name)]}`);
    }
    return out;
  });
  private readonly cards = computed(() => {
    const wear = shoeWear(this.shoes(), this.store.activities(), this.sci.types());
    return this.shoes().map((shoe) => {
      const w = wear.get(shoe.id)!;
      return { shoe, wear: w, pct: Math.min(100, (w.km / shoe.limitKm) * 100), foot: this.foot(shoe, w) };
    });
  });
  protected readonly active = computed(() => this.cards().filter((c) => !c.shoe.retired));
  protected readonly retired = computed(() => this.cards().filter((c) => c.shoe.retired));

  private foot(shoe: Shoe, w: ShoeWear): string {
    const next = this.next().get(shoe.id);
    if (w.worn) return `À remplacer · ${next ? `${next}, faute d’une autre` : 'n’est plus conseillée'}`;
    const parts = [
      shoe.startKm ? `dont ${num(shoe.startKm)} km au départ` : '',
      next ?? (w.last ? `dernière sortie le ${parseDay(w.last).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'pas encore portée'),
    ].filter(Boolean).join(' · ');
    return parts[0].toUpperCase() + parts.slice(1);
  }

  private when(date: string): string {
    if (date <= isoDay(this.today)) return 'aujourd’hui';
    if (date === isoDay(addDays(this.today, 1))) return 'demain';
    return date < isoDay(addDays(this.today, 7))
      ? parseDay(date).toLocaleDateString('fr-FR', { weekday: 'long' })
      : `le ${parseDay(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  }

  /** Retirée : plus conseillée, ses sorties lui restent ; `until` borne celles comptées d'office */
  protected async retire(shoe: Shoe, out: boolean): Promise<void> {
    this.errors.set([]);
    const next = { ...shoe, retired: out || undefined, until: out ? isoDay(this.today) : undefined };
    try {
      await this.entries.saveShoes(this.shoes().map((s) => (s.id === shoe.id ? next : s)));
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
