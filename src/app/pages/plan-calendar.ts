import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { sessionKey } from '../../engine/plan/links';
import { SessionMatch } from '../../engine/plan/match';
import { duration, num } from '../core/format';
import { PLAN_KIND_LABELS } from '../core/plan';
import { STATE_LABELS, sessionLink } from '../core/plan-view';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { addDays, isoDay, parseDay, startOfWeek } from '../core/stats';
import { IconComponent } from '../ui/icon';

const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Plan › Calendrier : les séances du plan suivi, mois par mois ; une séance ouvre sa fiche. */
@Component({
  selector: 'app-plan-calendar',
  imports: [RouterLink, IconComponent],
  template: `
    @if (sessions().length) {
      <div class="nav">
        <button type="button" class="icon-btn" [disabled]="month() <= first()" (click)="step(-1)" aria-label="Mois précédent"><app-icon name="back" /></button>
        <h2 aria-live="polite">{{ title() }}</h2>
        <button type="button" class="icon-btn fwd" [disabled]="month() >= last()" (click)="step(1)" aria-label="Mois suivant"><app-icon name="back" /></button>
      </div>
      <div class="grid7 week" aria-hidden="true">@for (d of week; track $index) { <span>{{ d }}</span> }</div>
      <div class="grid7">
        @for (d of days(); track d.date) {
          <div class="cell" [class.out]="!d.inMonth" [class.today]="d.date === today" [class.empty]="!d.items.length">
            <span class="n">{{ d.n }}</span>
            @for (s of d.items; track s.m.key) {
              <a [routerLink]="s.link" [attr.data-kind]="s.m.kind" [attr.data-state]="s.m.state" [attr.aria-label]="s.aria" [title]="s.m.name">
                <span class="long">{{ s.m.name }}</span><span class="short">{{ s.short }}</span>
              </a>
            }
          </div>
        }
      </div>
      <ul class="legend">
        @for (k of kinds(); track k) { <li><i [attr.data-kind]="k"></i>{{ labels[k] }}</li> }
      </ul>
      <p class="muted small">Barrée : manquée ou sautée.<span class="short"> Les chiffres sont des km (ou des minutes, avec « ′ »).</span></p>
    } @else {
      <p class="card">Pas encore de plan : ses séances apparaîtront ici, mois par mois.</p>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; margin-top: 1rem; }
    .nav { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
    .nav h2 { margin: 0; font: 700 var(--fs-l) var(--font-body); }
    .nav .icon-btn { width: 2.75rem; height: 2.75rem; border-color: var(--border); background: var(--surface-2); }
    .nav .icon-btn:disabled { opacity: 0.35; pointer-events: none; }
    .fwd app-icon { transform: scaleX(-1); }
    .grid7 { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
    .week { font-size: var(--fs-xs); color: var(--text-muted); text-align: center; }
    .cell { display: grid; align-content: start; gap: 3px; min-height: 74px; padding: 3px; background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius-s); }
    .cell.empty { background: none; }
    .cell.out { opacity: 0.45; }
    .cell.today { border-color: var(--text-primary); }
    .n { font: 500 var(--fs-xs) var(--font-mono); color: var(--text-secondary); padding: 0 2px; }
    .today .n { color: var(--text-primary); font-weight: 700; }
    [data-kind] { --kind: var(--neutral); }
    [data-kind='easy'] { --kind: var(--series-1); }
    [data-kind='quality'] { --kind: var(--series-4); }
    [data-kind='long'] { --kind: var(--series-3); }
    [data-kind='race'] { --kind: var(--accent-fill); }
    a { display: grid; align-items: center; min-height: 40px; padding: 2px 3px 2px 6px; border-radius: 5px; border-left: 3px solid var(--kind); background: color-mix(in srgb, var(--kind) 20%, transparent); color: var(--text-primary); font-size: var(--fs-xs); font-weight: 600; text-decoration: none; }
    a:hover { background: color-mix(in srgb, var(--kind) 34%, transparent); }
    a[data-state='missed'], a[data-state='skipped'] { color: var(--text-secondary); text-decoration: line-through; }
    .long { display: none; }
    .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; margin: 0; padding: 0; list-style: none; font-size: var(--fs-xs); color: var(--text-secondary); }
    .legend li { display: inline-flex; align-items: center; gap: 0.35rem; }
    .legend i { width: 11px; height: 11px; border-radius: 4px; background: var(--kind); }
    .small { font-size: var(--fs-s); margin: 0; }
    @media (min-width: 760px) {
      .cell { min-height: 92px; padding: 5px; }
      a { min-height: 32px; }
      .long { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
      .short { display: none; }
    }
  `,
})
export class PlanCalendarComponent {
  private readonly sci = inject(ScienceService);
  private readonly date = inject(PeriodService).today;
  protected readonly today = isoDay(this.date);
  protected readonly week = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  protected readonly labels = PLAN_KIND_LABELS;

  protected readonly sessions = computed(() => this.sci.planMatch()?.sessions ?? []);
  /** Mois affiché, « AAAA-MM » ; borné à ceux du plan */
  private readonly chosen = signal(this.today.slice(0, 7));
  private readonly months = computed(() => this.sessions().map((s) => s.date.slice(0, 7)).sort());
  protected readonly first = computed(() => this.months()[0] ?? '');
  protected readonly last = computed(() => this.months().at(-1) ?? '');
  protected readonly month = computed(() => [this.first(), this.chosen(), this.last()].sort()[1]);
  protected readonly title = computed(() => monthFmt.format(parseDay(`${this.month()}-01`)).replace(/^./, (c) => c.toUpperCase()));

  protected readonly days = computed(() => {
    const match = this.sci.planMatch();
    const planned = new Map(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p]));
    const start = startOfWeek(parseDay(`${this.month()}-01`));
    const item = (m: SessionMatch) => {
      const p = planned.get(m.key);
      const km = m.kind !== 'strength' && p?.distanceKm ? p.distanceKm : null;
      return {
        m,
        link: sessionLink(match!, m.key),
        short: km ? num(km) : p?.durationSec ? `${Math.round(p.durationSec / 60)}′` : PLAN_KIND_LABELS[m.kind].slice(0, 5),
        aria: [m.name, dayFmt.format(parseDay(m.date)), km ? `${num(km, 1)} km` : p?.durationSec ? duration(p.durationSec) : null, STATE_LABELS[m.state].toLowerCase()].filter(Boolean).join(', '),
      };
    };
    const out = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      const date = isoDay(d);
      // Le mois finit avec sa dernière semaine
      if (i % 7 === 0 && i > 0 && date.slice(0, 7) > this.month()) break;
      out.push({ date, n: d.getDate(), inMonth: date.startsWith(this.month()), items: this.sessions().filter((s) => s.date === date).map(item) });
    }
    return out;
  });
  protected readonly kinds = computed(() => [...new Set(this.days().flatMap((d) => d.items.map((i) => i.m.kind)))]);

  protected step(n: number): void {
    const [y, m] = this.month().split('-').map(Number);
    this.chosen.set(isoDay(new Date(y, m - 1 + n, 1)).slice(0, 7));
  }
}
