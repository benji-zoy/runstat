import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ChartConfiguration } from 'chart.js';
import { MIN_TREND_PASSES, bestPass, courseName, courseTrend, passOf } from '../core/my-courses';
import { MyCoursesService } from '../core/my-courses.service';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { errorList } from '../ui/forms/form-dialog';
import { clock, day, num, pace } from '../core/format';
import { Activity } from '../core/models';
import { SESSION_TYPES } from '../core/science';
import { ScienceService } from '../core/science.service';
import { parseDay } from '../core/stats';
import { ChartComponent } from '../ui/chart';
import { IconComponent } from '../ui/icon';
import { C, alpha } from '../ui/palette';
import { RouteMapComponent } from '../ui/route-map';

const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
/** Passages listés d'emblée */
const SHOWN = 10;

/**
 * Fiche d'un parcours (`/parcours/:id`). L'identifiant est celui de sa première sortie, mais toute sortie du parcours y mène : un
 * lien gardé reste bon quand une archive ajoute un passage plus ancien.
 */
@Component({
  selector: 'app-my-course',
  imports: [RouterLink, ChartComponent, IconComponent, RouteMapComponent],
  template: `
    <a class="back" routerLink="/parcours"><app-icon name="back" />Mes parcours</a>
    @if (course(); as c) {
      <header class="page-head">
        <h1>{{ name() ?? 'Parcours de ' + num(c.distanceKm, 1) + ' km' }}</h1>
        <p class="lede">{{ name() ? num(c.distanceKm, 1) + ' km · ' : '' }}{{ c.elevGain === null ? '' : num(c.elevGain) + ' m D+ · ' }}{{ c.passes.length }} passages depuis le {{ date(c.passes[0]) }}</p>
      </header>
      @if (entries.available()) {
        @if (naming()) {
          <form class="rename" (submit)="$event.preventDefault(); rename(input.value)">
            <input #input type="text" maxlength="60" aria-label="Nom de la boucle" [value]="name() ?? ''" />
            <button type="submit" class="btn primary" [disabled]="entries.saving()">Enregistrer</button>
            <button type="button" class="btn" (click)="naming.set(false)">Annuler</button>
            @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
          </form>
        } @else {
          <button type="button" class="btn" (click)="naming.set(true)"><app-icon name="edit" />{{ name() ? 'Renommer la boucle' : 'Nommer cette boucle' }}</button>
        }
      }
      <app-route-map [tracks]="[c.route]" />

      <div class="marks">
        @for (m of marks(); track m.label) {
          <a class="card" [routerLink]="['/sortie', m.run.id]">
            <span class="muted">{{ m.label }}</span>
            <b>{{ paceOf(m.run) }}<small> /km</small></b>
            <span class="muted">{{ clock(m.run.durationSec) }} · {{ date(m.run) }}</span>
          </a>
        }
      </div>

      <section class="card">
        <h2>À conditions égales</h2>
        <p class="verdict">{{ verdict().title }}</p>
        <p class="muted">{{ verdict().why }}</p>
        @if (trendChart(); as config) {
          <app-chart label="Allure en conditions standard à cardio égal, passage après passage" [config]="config" style="--chart-h: 220px" />
        }
        <details class="method">
          <summary>Méthode</summary>
          <p>
            Seules les sorties d’endurance et de trail comptent, avec cardio et météo. Leur allure est ramenée à des conditions
            standard (plat, niveau de la mer, 12 °C, sans vent), puis à la même fréquence cardiaque : un footing plus lent parce que
            plus tranquille ne passe pas pour une baisse de forme. La tendance (Theil-Sen) n’est annoncée qu’à partir de
            {{ minTrend }} passages sur six semaines, et si elle dépasse 2 % et la variation d’un jour à l’autre.
          </p>
        </details>
      </section>

      <section class="card">
        <h2>Tous tes passages</h2>
        <app-chart label="Allure de chaque passage, sans correction" [config]="paceChart()" style="--chart-h: 220px" />
        <ol class="passes">
          @for (p of shown(); track p.run.id) {
            <li>
              <a class="run" [routerLink]="['/sortie', p.run.id]">
                <span><b>{{ date(p.run) }}</b><span class="muted">{{ p.type }}@if (p.standard) { · <span class="nowrap">standard {{ p.standard }}</span>}</span></span>
                <span class="right"><b>{{ paceOf(p.run) }}<small> /km</small></b><span class="muted">{{ clock(p.run.durationSec) }}</span></span>
              </a>
              @if (p.run.fit) {
                <a class="cmp" [routerLink]="['/comparer', p.run.id]" [attr.aria-label]="'Comparer le passage du ' + date(p.run)" title="Comparer"><app-icon name="compare" /></a>
              }
            </li>
          }
        </ol>
        @if (!all() && c.passes.length > shown().length) {
          <button type="button" class="btn" (click)="all.set(true)">Voir les {{ c.passes.length }} passages</button>
        }
      </section>
    } @else if (courses()) {
      <div class="card missing">
        <p>Ce parcours n’existe pas (ou plus) dans tes données.</p>
        <a class="btn" routerLink="/parcours">Voir mes parcours</a>
      </div>
    } @else {
      <p class="card muted" role="status">Recherche de tes parcours…</p>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.9rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    app-route-map { --map-h: 220px; }
    h1 { overflow-wrap: anywhere; }
    .rename { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .rename input { flex: 1 1 12rem; min-width: 0; min-height: 44px; }
    .error { flex-basis: 100%; margin: 0; color: var(--bad); font-size: var(--fs-s); }
    h2 { margin: 0; font-size: var(--fs-l); }
    section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; }
    section p { margin: 0; }
    .muted { font-size: var(--fs-s); }
    .verdict { font-size: var(--fs-base); font-weight: 600; }
    .marks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.9rem; }
    .marks a { display: grid; gap: 0.2rem; align-content: start; color: inherit; text-decoration: none; }
    .marks b { font-family: var(--font-mono); font-size: var(--fs-xl); }
    small { font-size: var(--fs-s); font-weight: 400; color: var(--text-muted); }
    .passes { margin: 0; padding: 0; list-style: none; }
    .passes li { display: flex; align-items: center; gap: 0.5rem; border-bottom: 1px solid var(--border); }
    .run { display: flex; flex: 1; justify-content: space-between; gap: 0.75rem; min-width: 0; padding: 0.6rem 0; color: inherit; text-decoration: none; font-size: var(--fs-m); }
    .run > span { display: grid; min-width: 0; }
    .nowrap { white-space: nowrap; }
    .right { justify-items: end; white-space: nowrap; }
    .right b { font-family: var(--font-mono); }
    .cmp { display: grid; place-items: center; width: 44px; height: 44px; color: var(--accent-text); --icon: 1.2rem; }
    .btn { justify-self: start; min-height: 44px; }
    .missing { display: grid; gap: 0.75rem; justify-items: start; }
  `,
})
export class MyCoursePage {
  private readonly sci = inject(ScienceService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly courses = inject(MyCoursesService).courses;
  protected readonly all = signal(false);
  protected readonly minTrend = MIN_TREND_PASSES;
  protected readonly num = num;
  protected readonly clock = clock;
  protected date = (a: Activity) => parseDay(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  protected paceOf = (a: Activity) => pace(a.durationSec / a.distanceKm);

  protected readonly course = computed(() => passOf(this.courses() ?? [], this.params()?.get('id') ?? '')?.course ?? null);
  protected readonly entries = inject(EntriesService);
  private readonly store = inject(DataService);
  protected readonly naming = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly name = computed(() => {
    const c = this.course();
    return c && courseName(c, this.store.data()?.courseNames);
  });
  protected async rename(value: string): Promise<void> {
    this.error.set(null);
    try {
      await this.entries.saveCourseName(this.course()!.passes.map((p) => p.id), value);
      this.naming.set(false);
    } catch (e) {
      this.error.set(errorList(e)[0]);
    }
  }
  protected readonly marks = computed(() => {
    const c = this.course();
    return c ? [{ label: 'Meilleur passage', run: bestPass(c) }, { label: 'Dernier passage', run: c.passes.at(-1)! }] : [];
  });
  protected readonly shown = computed(() => {
    const list = [...(this.course()?.passes ?? [])].reverse();
    return (this.all() ? list : list.slice(0, SHOWN)).map((run) => {
      // Sans météo, le temps standard ignorerait la chaleur et le vent
      const r = run.weather ? this.sci.conditions(run) : null;
      return { run, type: SESSION_TYPES[this.sci.types().get(run.id) ?? 'easy'].label, standard: r && pace(r.standardPace) };
    });
  });

  private readonly trend = computed(() => courseTrend(this.course()?.passes ?? [], this.sci.types(), (a) => this.sci.conditions(a)));
  protected readonly verdict = computed(() => {
    const { points, line, verdict, hr, noWeather } = this.trend();
    if (!line) {
      const n = points.length;
      const have = n >= MIN_TREND_PASSES ? 'Tes passages comparables tiennent en moins de six semaines.' : `${n || 'Aucun'} passage${n > 1 ? 's' : ''} comparable${n > 1 ? 's' : ''} pour l’instant, il en faut ${MIN_TREND_PASSES}.`;
      return {
        title: 'Pas assez de passages comparables pour une tendance',
        why: `${have} Un passage compte s’il est couru en endurance, avec cardio et météo.${noWeather ? ` Météo inconnue pour ${noWeather} sortie${noWeather > 1 ? 's' : ''}.` : ''}`,
      };
    }
    const gap = Math.round(Math.abs(line[1] - line[0]));
    const since = `${points.length} passages comparables depuis le ${this.date(points[0].activity)}, ramenés à ${hr} bpm et aux mêmes conditions.`;
    return {
      title: verdict === 'flat' ? 'Pas d’évolution nette' : `À cardio égal, environ ${gap} s/km ${verdict === 'faster' ? 'plus vite' : 'plus lent'} qu’au début`,
      why: since,
    };
  });

  /** À partir de deux points ; la droite seulement quand il y a un verdict */
  protected readonly trendChart = computed<ChartConfiguration | null>(() => {
    const { points, line } = this.trend();
    if (points.length < 2) return null;
    const pts = points.map((p) => ({ x: parseDay(p.activity.date).getTime(), y: p.pace }));
    return this.scatter([
      { label: 'Allure à conditions égales', data: pts, backgroundColor: alpha(C.s1, 0.7), pointRadius: 3.5 },
      ...(line ? [{ type: 'line' as const, label: 'Tendance', data: [{ x: pts[0].x, y: line[0] }, { x: pts.at(-1)!.x, y: line[1] }], borderColor: C.neutral, borderDash: [5, 4], borderWidth: 2, pointRadius: 0 }] : []),
    ]);
  });
  protected readonly paceChart = computed(() =>
    this.scatter([
      {
        label: 'Allure',
        data: (this.course()?.passes ?? []).map((a) => ({ x: parseDay(a.date).getTime(), y: a.durationSec / a.distanceKm })),
        backgroundColor: alpha(C.s1, 0.7),
        pointRadius: 3.5,
      },
    ]),
  );

  private scatter(datasets: ChartConfiguration['data']['datasets']): ChartConfiguration {
    return {
      type: 'scatter',
      data: { datasets },
      options: {
        scales: {
          x: { type: 'linear', ticks: { callback: (v) => monthFmt.format(new Date(Number(v))), maxTicksLimit: 5, maxRotation: 0 }, grid: { display: false } },
          y: { reverse: true, ticks: { callback: (v) => pace(Number(v)), maxTicksLimit: 6 } },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { title: (i) => day(new Date(i[0].parsed.x ?? 0)), label: (c) => ` ${c.dataset.label} : ${pace(c.parsed.y)} /km` } },
        },
      },
    };
  }
}
