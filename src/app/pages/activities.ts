import { Component, Injectable, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Activity } from '../core/models';
import { DataService } from '../core/data.service';
import { PeriodService } from '../core/period.service';
import { addDays, inRange, isoDay, parseDay, startOfWeek, summarize } from '../core/stats';
import { clock, duration, km, num, pace } from '../core/format';
import { PeriodNavComponent } from '../ui/period-nav';
import { ScienceService } from '../core/science.service';
import { SESSION_TYPES } from '../core/science';
import { MorphDirective, MotionService } from '../ui/motion';
import { IconComponent } from '../ui/icon';

type SortKey = 'date' | 'distanceKm' | 'durationSec' | 'pace' | 'elevGain' | 'avgHr' | 'trainingLoad' | 'rpe';

const KIND: Record<string, string> = { road: 'Route', trail: 'Trail', indoor: 'Tapis', track: 'Piste', other: 'Autre' };
const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' });
const shortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const monthShortFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

export interface MonthGroup {
  key: string;
  /** « Janvier 2027 » */
  label: string;
  /** « 72 km · 7 sorties » */
  total: string;
  acts: Activity[];
}

/** Sorties groupées par mois, dans l'ordre reçu, avec le total de chaque mois */
export function byMonth(acts: Activity[]): MonthGroup[] {
  const out = new Map<string, Activity[]>();
  for (const a of acts) {
    const key = a.date.slice(0, 7);
    if (!out.has(key)) out.set(key, []);
    out.get(key)!.push(a);
  }
  return [...out].map(([key, xs]) => {
    const label = monthFmt.format(parseDay(`${key}-01`));
    return {
      key,
      label: label.charAt(0).toUpperCase() + label.slice(1),
      total: `${num(xs.reduce((s, a) => s + a.distanceKm, 0))} km · ${xs.length} sortie${xs.length > 1 ? 's' : ''}`,
      acts: xs,
    };
  });
}

/** Filtres, tri et vue du journal : gardés quand on ouvre une sortie puis qu'on revient. */
@Injectable({ providedIn: 'root' })
export class JournalState {
  readonly view = signal<'list' | 'log'>('list');
  readonly kind = signal('all');
  readonly minKm = signal(0);
  readonly query = signal('');
  readonly sessionType = signal('all');
  readonly sort = signal<SortKey>('date');
  readonly asc = signal(false);
  readonly limit = signal(50);
}

@Component({
  selector: 'app-activities',
  imports: [PeriodNavComponent, RouterLink, MorphDirective, IconComponent],
  template: `
    <app-period-nav />

    <div class="toolbar">
      <div class="seg">
        <button type="button" [class.active]="view() === 'list'" (click)="view.set('list')">Liste</button>
        <button type="button" [class.active]="view() === 'log'" (click)="view.set('log')">Semaines</button>
      </div>
      <!-- Téléphone : type, distance et séance repliés derrière un seul bouton -->
      <button type="button" class="chip filter-toggle" [class.active]="filtersOpen() || activeFilters() > 0"
        [attr.aria-expanded]="filtersOpen()" aria-controls="journal-filters" (click)="filtersOpen.set(!filtersOpen())">
        Filtres{{ activeFilters() ? ' · ' + activeFilters() : '' }}
      </button>
      <div class="filters" id="journal-filters" [class.open]="filtersOpen()">
      <div class="chips">
        @for (k of kinds; track k.key) {
          <button type="button" class="chip" [class.active]="kind() === k.key" (click)="kind.set(k.key)">{{ k.label }}</button>
        }
      </div>
      <select id="min-km" [value]="minKm()" (change)="minKm.set(+$any($event.target).value)" aria-label="Distance minimale">
        <option value="0">Toutes distances</option>
        <option value="5">≥ 5 km</option>
        <option value="10">≥ 10 km</option>
        <option value="15">≥ 15 km</option>
        <option value="21">≥ 21 km</option>
      </select>
      <select id="session-type" [value]="sessionType()" (change)="sessionType.set($any($event.target).value)" aria-label="Type de séance">
        <option value="all">Tous types</option>
        @for (t of typeList; track t.key) {
          <option [value]="t.key">{{ t.label }}</option>
        }
      </select>
      </div>
      <input id="search" type="search" placeholder="Rechercher une séance…" [value]="query()" (input)="query.set($any($event.target).value)" />
    </div>

    <div class="sum">
    <p class="totals">
      <b>{{ filtered().length }}</b> sortie{{ filtered().length > 1 ? 's' : '' }} ·
      <b>{{ km(totals().km) }}</b> · <b>{{ duration(totals().sec) }}</b> · <b>{{ num(totals().elev) }} m</b> D+ ·
      allure moy. <b>{{ pace(totals().avgPaceSec) }}</b>
    </p>
    <div class="links">
      <a class="btn small" routerLink="/parcours"><app-icon name="repeat" />Mes parcours</a>
      <a class="btn small" routerLink="/chaussures"><app-icon name="shoe" />Mes chaussures</a>
    </div>
    </div>

    <h2 class="sr-only">{{ view() === 'list' ? 'Liste des sorties' : 'Sorties par semaine' }}</h2>
    @if (view() === 'list') {
      <!-- Téléphone : une ligne par sortie, qui ouvre sa fiche -->
      <div class="mlist">
        @for (g of groups(); track g.key) {
          @if (g.label) {
            <h3 class="month"><span>{{ g.label }}</span><small>{{ g.total }}</small></h3>
          }
          @for (a of g.acts; track a.id) {
            <a class="mrun" [routerLink]="['/sortie', a.id]" [appMorph]="'run:' + a.id" [class.fresh]="motion.fresh().has(a.id)">
              <span class="m-day"><span class="sr-only">{{ fmtDate(a.date) }}</span><span aria-hidden="true">{{ g.label ? weekday(a.date) : monthShort(a.date) }}</span><b aria-hidden="true">{{ dayNum(a.date) }}</b></span>
              <i class="m-type" [style.background]="typeOf(a.id).color"><span class="sr-only">{{ typeOf(a.id).label }}</span></i>
              <span class="m-main">
                <span class="m-name">{{ a.name || typeOf(a.id).label }}</span>
                <span class="muted">{{ clock(a.durationSec) }} · {{ pace(a.durationSec / a.distanceKm) }} /km{{ a.kind === 'trail' && a.elevGain ? ' · ' + num(a.elevGain) + ' m D+' : '' }}</span>
              </span>
              @if (a.journal?.rpe; as n) { <span class="m-rpe"><b>{{ n }}</b><span class="muted">ressenti</span></span> }
              <span class="m-km">{{ num(a.distanceKm, 1) }}<span class="sr-only"> km</span></span>
            </a>
          }
        } @empty {
          <p class="muted empty">Aucune sortie ne correspond.</p>
        }
        @if (next(); as n) {
          <button type="button" class="btn more" (click)="showMore()">{{ n }}</button>
        }
      </div>

      <div class="card table-card">
        <div class="scroll">
          <table>
            <thead>
              <tr>
                @for (c of columns(); track c.key) {
                  <th [class.num]="c.num" [attr.aria-sort]="c.sort && sort() === c.sort ? (asc() ? 'ascending' : 'descending') : null">
                    @if (c.sort; as key) {
                      <button type="button" class="sort" (click)="sortBy(key)">{{ c.label }}@if (sort() === key) {<span class="arrow" aria-hidden="true">{{ asc() ? '▲' : '▼' }}</span>}</button>
                    } @else {
                      {{ c.label }}
                    }
                  </th>
                }
              </tr>
            </thead>
            <tbody>
              @for (g of groups(); track g.key) {
              @if (g.label) {
                <tr class="month-row"><th [attr.colspan]="columns().length" scope="rowgroup"><span>{{ g.label }}</span> <small>{{ g.total }}</small></th></tr>
              }
              @for (a of g.acts; track a.id) {
                <tr class="row" (click)="open(a.id)" [appMorph]="'run:' + a.id" [class.fresh]="motion.fresh().has(a.id)">
                  <td>{{ g.label ? weekday(a.date) + ' ' + dayNum(a.date) : fmtDate(a.date) }}</td>
                  <td class="name"><a [routerLink]="['/sortie', a.id]" (click)="$event.stopPropagation()">{{ a.name || 'Sortie' }}</a></td>
                  <td class="muted"><span class="t-dot" aria-hidden="true" [style.--c]="typeOf(a.id).color"></span> {{ typeOf(a.id).label }}{{ a.kind === 'road' || typeOf(a.id).label === kindLabel(a.kind) ? '' : ' · ' + kindLabel(a.kind) }}</td>
                  <td class="num">{{ num(a.distanceKm, 2) }} km</td>
                  <td class="num">{{ clock(a.durationSec) }}</td>
                  <td class="num">{{ pace(a.durationSec / a.distanceKm) }}</td>
                  <td class="num">{{ a.elevGain != null ? a.elevGain + ' m' : '–' }}</td>
                  <td class="num">{{ a.avgHr ?? '–' }}</td>
                  <td class="num">{{ a.trainingLoad ?? '–' }}</td>
                  @if (rated()) { <td class="num">{{ a.journal?.rpe ?? '–' }}</td> }
                </tr>
              }
              } @empty {
                <tr><td [attr.colspan]="columns().length" class="muted empty">Aucune sortie ne correspond.</td></tr>
              }
            </tbody>
          </table>
        </div>
        @if (next(); as n) {
          <button type="button" class="btn more" (click)="showMore()">{{ n }}</button>
        }
      </div>
    } @else {
      <div class="card log">
        <div class="log-head">
          <span></span>
          @for (d of days; track d) {
            <span class="muted">{{ d }}</span>
          }
          <span class="muted total-h">Semaine</span>
        </div>
        @for (w of weeks(); track w.start.getTime()) {
          <div class="log-row">
            <span class="week-label muted">{{ shortFmt(w.start) }}</span>
            @for (d of w.days; track d.date.getTime()) {
              <div class="log-day" [class.out]="d.out">
                @for (a of d.acts; track a.id) {
                  <button
                    type="button"
                    class="bubble"
                    [class.trail]="a.kind === 'trail'"
                    [style.--s]="bubble(a.distanceKm)"
                    [title]="a.name + ' · ' + num(a.distanceKm, 1) + ' km'"
                    (click)="open(a.id)"
                  >
                    {{ num(a.distanceKm, 0) }}
                  </button>
                }
              </div>
            }
            <span class="week-total"><b>{{ num(w.km, 1) }}</b> km</span>
          </div>
        }
        <p class="muted legend">Taille des bulles proportionnelle à la distance · <span class="leg-trail">●</span> trail · clique sur une bulle pour ouvrir la sortie</p>
      </div>
    }
  `,
  styleUrl: './activities.scss',
})
export class ActivitiesPage {
  private readonly store = inject(DataService);
  protected readonly motion = inject(MotionService);
  private readonly ps = inject(PeriodService);
  private readonly sci = inject(ScienceService);
  protected typeOf = (id: string) => SESSION_TYPES[this.sci.types().get(id) ?? 'easy'];
  protected readonly typeList = Object.entries(SESSION_TYPES).map(([key, t]) => ({ key, ...t }));

  protected readonly km = km;
  protected readonly num = num;
  protected readonly clock = clock;
  protected readonly pace = pace;
  protected readonly duration = duration;
  protected readonly days = DAYS;
  protected fmtDate = (iso: string) => dateFmt.format(parseDay(iso));
  protected weekday = (iso: string) => weekdayFmt.format(parseDay(iso));
  protected monthShort = (iso: string) => monthShortFmt.format(parseDay(iso));
  protected dayNum = (iso: string) => parseDay(iso).getDate();
  protected shortFmt = (d: Date) => shortFmt.format(d);
  protected kindLabel = (k: string) => KIND[k] ?? k;

  protected readonly kinds = [
    { key: 'all', label: 'Tout' },
    { key: 'road', label: 'Route' },
    { key: 'trail', label: 'Trail' },
    { key: 'indoor', label: 'Tapis' },
  ];
  /** Colonne « Ressenti » seulement si une sortie en a un */
  protected readonly rated = computed(() => this.store.activities().some((a) => a.journal?.rpe));
  protected readonly columns = computed((): { key: string; label: string; num?: boolean; sort?: SortKey }[] => [
    { key: 'date', label: 'Date', sort: 'date' },
    { key: 'name', label: 'Séance' },
    { key: 'kind', label: 'Type' },
    { key: 'dist', label: 'Distance', num: true, sort: 'distanceKm' },
    { key: 'dur', label: 'Durée', num: true, sort: 'durationSec' },
    { key: 'pace', label: 'Allure', num: true, sort: 'pace' },
    { key: 'elev', label: 'D+', num: true, sort: 'elevGain' },
    { key: 'hr', label: 'FC', num: true, sort: 'avgHr' },
    { key: 'load', label: 'Charge', num: true, sort: 'trainingLoad' },
    ...(this.rated() ? [{ key: 'rpe', label: 'Ressenti', num: true, sort: 'rpe' as const }] : []),
  ]);

  private readonly router = inject(Router);
  private readonly state = inject(JournalState);
  protected readonly view = this.state.view;
  protected readonly kind = this.state.kind;
  protected readonly minKm = this.state.minKm;
  protected readonly query = this.state.query;
  protected readonly sessionType = this.state.sessionType;
  protected readonly filtersOpen = signal(false);
  protected readonly activeFilters = computed(() => +(this.kind() !== 'all') + +(this.minKm() > 0) + +(this.sessionType() !== 'all'));
  protected readonly sort = this.state.sort;
  protected readonly asc = this.state.asc;
  protected readonly limit = this.state.limit;

  private readonly inPeriod = computed(() => inRange(this.store.activities(), this.ps.period().start, this.ps.period().end));

  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.inPeriod().filter(
      (a) =>
        (this.kind() === 'all' || a.kind === this.kind()) &&
        (this.sessionType() === 'all' || this.sci.types().get(a.id) === this.sessionType()) &&
        a.distanceKm >= this.minKm() &&
        (!q || a.name.toLowerCase().includes(q)),
    );
  });

  protected readonly totals = computed(() => summarize(this.filtered()));

  protected readonly sorted = computed(() => {
    const key = this.sort();
    const value = (a: Activity): number =>
      key === 'date' ? (a.start ?? 0) : key === 'pace' ? a.durationSec / a.distanceKm : key === 'rpe' ? (a.journal?.rpe ?? -Infinity) : ((a[key] as number | null | undefined) ?? -Infinity);
    const dir = this.asc() ? 1 : -1;
    // Valeurs absentes des deux côtés : −∞ − −∞ n'est pas un nombre, la date départage
    return [...this.filtered()].sort((a, b) => ((value(a) - value(b)) || (a.start ?? 0) - (b.start ?? 0)) * dir);
  });

  /** Triées par date : un groupe par mois, avec son total ; autre tri : une seule liste, sans titre */
  private readonly allGroups = computed(() => (this.sort() === 'date' ? byMonth(this.sorted()) : [{ key: 'all', label: '', total: '', acts: this.sorted() }]));
  /** Mois entiers jusqu'à `limit` sorties au moins ; hors tri par date, `limit` sorties */
  protected readonly groups = computed(() => {
    const all = this.allGroups();
    if (this.sort() !== 'date') return all[0].acts.length ? [{ ...all[0], acts: all[0].acts.slice(0, this.limit()) }] : [];
    let n = 0;
    return all.filter((g) => {
      const keep = n < this.limit();
      if (keep) n += g.acts.length;
      return keep;
    });
  });
  private readonly shown = computed(() => this.groups().reduce((n, g) => n + g.acts.length, 0));
  /** Bouton de suite : le mois suivant, ou ce qui reste ; null quand tout est affiché */
  protected readonly next = computed(() => {
    const left = this.sorted().length - this.shown();
    return left <= 0 ? null : this.sort() === 'date' ? this.allGroups()[this.groups().length].label : `Afficher plus (${left} restantes)`;
  });
  protected showMore(): void {
    this.limit.set(this.shown() + (this.sort() === 'date' ? 1 : 50));
  }

  protected readonly weeks = computed(() => {
    const p = this.ps.period();
    const byDay = new Map<string, Activity[]>();
    for (const a of this.filtered()) {
      if (!byDay.has(a.date)) byDay.set(a.date, []);
      byDay.get(a.date)!.push(a);
    }
    const first = startOfWeek(p.start);
    const weeks = [];
    for (let w = first; w < p.end; w = addDays(w, 7)) {
      const days = Array.from({ length: 7 }, (_, i) => {
        const date = addDays(w, i);
        return { date, out: date < p.start || date >= p.end, acts: byDay.get(isoDay(date)) ?? [] };
      });
      weeks.push({ start: w, days, km: days.flatMap((d) => d.acts).reduce((s, a) => s + a.distanceKm, 0) });
    }
    return weeks.reverse();
  });

  protected sortBy(key: SortKey): void {
    if (this.sort() === key) this.asc.set(!this.asc());
    else {
      this.sort.set(key);
      this.asc.set(key === 'pace');
    }
  }

  protected open(id: string): void {
    void this.router.navigate(['/sortie', id]);
  }

  /** Diamètre de bulle (rem) proportionnel à la racine de la distance */
  protected bubble(distanceKm: number): string {
    return `${Math.min(3.2, 1.3 + Math.sqrt(distanceKm) * 0.32)}rem`;
  }
}
