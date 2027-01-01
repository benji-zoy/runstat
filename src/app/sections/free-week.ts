import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { duration, km, num, pace } from '../core/format';
import { RUN_KIND, freeWeek } from '../core/free-week';
import { PeriodService } from '../core/period.service';
import { SESSION_TYPES } from '../core/science';
import { DataService } from '../core/data.service';
import { DisplayService } from '../core/display.service';
import { ScienceService } from '../core/science.service';
import { addDays, isoDay } from '../core/stats';
import { IconComponent } from '../ui/icon';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric' });

/** Plan › Semaine pour qui court sans plan : la semaine courue, la météo des jours à venir, puis de quoi se donner un but. */
@Component({
  selector: 'app-free-week',
  imports: [RouterLink, IconComponent],
  template: `
    @let w = week();
    <section class="card">
      <h2 class="label">Ma semaine</h2>
      <p class="total"><span class="display">{{ num(w.km, 1) }} km</span>@if (w.avgKm !== null) { <span class="muted">ta moyenne : {{ km(w.avgKm) }} par semaine</span> }</p>
      @if (w.avgKm) { <div class="progress" aria-hidden="true"><span [style.width.%]="min(100, (w.km / w.avgKm) * 100)"></span></div> }
      <ul>
        @for (d of days(); track d.date) {
          <li [class.today]="d.today">
            <span class="day">{{ d.label }}</span>
            <span class="what">
              @for (r of d.runs; track r.id) {
                <a [routerLink]="['/sortie', r.id]" [attr.data-kind]="r.kind"><b>{{ r.type }}</b><span class="muted">{{ r.line }}</span></a>
              } @empty {
                @if (d.weather; as m) { <span class="weather" [class.warn]="m.warn"><app-icon [name]="m.icon" />{{ m.text }}@if (m.better) { . {{ m.better }} }</span> }
                @else { <span class="muted">{{ d.today ? 'Aujourd’hui' : '–' }}</span> }
              }
            </span>
          </li>
        }
      </ul>
    </section>
    @if (pleasure()) {
      <a class="discreet" routerLink="/plan" [queryParams]="{ section: 'cycles' }">Préparer une course ou un cycle</a>
    } @else {
    <section class="card goals">
      <h2>Envie d’un plan ?</h2>
      <p class="muted">Rien d’obligatoire : RunStat suit tes sorties sans lui.</p>
      @if (race(); as r) {
        <a class="btn" [routerLink]="['/courses', r.id]" [queryParams]="{ partie: 'preparation' }"><app-icon name="flag" />Préparer {{ r.name }}</a>
      } @else {
        <a class="btn" routerLink="/plan" [queryParams]="{ section: 'courses' }"><app-icon name="flag" />Pour une course</a>
      }
      <a class="btn" routerLink="/plan" [queryParams]="{ section: 'cycles' }"><app-icon name="training" />Pour progresser, sans course</a>
      @if (coros()) { <p class="muted small">Un plan fait dans l’appli COROS apparaît ici tout seul, à la synchro.</p> }
    </section>
    }
  `,
  styles: `
    :host { display: grid; gap: 0.9rem; }
    @media (min-width: 1024px) { :host { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); align-items: start; } }
    .card { display: grid; gap: 0.75rem; }
    .total { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 0.8rem; margin: 0; }
    .total .display { font-size: var(--fs-2xl); line-height: 1; }
    .progress { height: 6px; border-radius: 3px; background: var(--surface-3); overflow: hidden; }
    .progress span { display: block; height: 100%; border-radius: 3px; background: var(--accent); }
    ul { display: grid; margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); align-items: center; min-height: 44px; border-top: 1px solid var(--border); }
    .day { font-size: var(--fs-s); color: var(--text-secondary); }
    .today .day { font-weight: 700; color: var(--text-primary); }
    .what { display: grid; font-size: var(--fs-s); }
    a[data-kind] { display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.7rem; min-height: 44px; padding-left: 0.6rem; border-left: 3px solid var(--kind); color: var(--text-primary); text-decoration: none; --kind: var(--series-1); }
    a[data-kind='quality'] { --kind: var(--series-4); }
    a[data-kind='long'] { --kind: var(--series-3); }
    a[data-kind='race'] { --kind: var(--accent); }
    .weather { display: inline-flex; align-items: center; gap: 0.35rem; color: var(--text-secondary); }
    .weather.warn { color: var(--warning); }
    .goals h2 { margin: 0; font-size: var(--fs-l); }
    .goals p { margin: 0; }
    .goals .btn { justify-content: center; }
    .small { font-size: var(--fs-s); }
    .discreet { justify-self: start; align-self: start; display: inline-flex; align-items: center; min-height: 44px; color: var(--text-secondary); font-size: var(--fs-s); }
  `,
})
export class FreeWeekComponent {
  private readonly sci = inject(ScienceService);
  private readonly store = inject(DataService);
  private readonly today = inject(PeriodService).today;
  protected readonly pleasure = inject(DisplayService).pleasure;
  protected readonly num = num;
  protected readonly km = km;
  protected readonly min = Math.min;
  protected readonly week = computed(() => freeWeek(this.store.activities(), this.today));
  /** Prochaine course, si elle n'a pas de plan (c'est le cas quand cet écran s'affiche) */
  protected readonly race = computed(() => this.sci.firstUpcoming()?.goal ?? null);
  protected readonly coros = computed(() => this.sci.caps().corosLoad);

  protected readonly days = computed(() => {
    const iso = isoDay(this.today);
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(this.week().monday, i);
      const date = isoDay(d);
      return {
        date,
        today: date === iso,
        label: dayFmt.format(d).replace(/^./, (c) => c.toUpperCase()),
        weather: date >= iso ? this.sci.weatherFor({ date, name: '', kind: 'easy', distanceKm: null, durationSec: 3600, load: null }) : null,
        runs: this.week().runs.filter((a) => a.date.slice(0, 10) === date).map((a) => {
          const t = this.sci.types().get(a.id) ?? 'easy';
          return { id: a.id, kind: RUN_KIND[t], type: SESSION_TYPES[t].label, line: `${km(a.distanceKm)} · ${duration(a.durationSec)} · ${pace(a.durationSec / a.distanceKm)} /km` };
        }),
      };
    });
  });
}
