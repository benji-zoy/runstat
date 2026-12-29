import { Component, computed, inject, input } from '@angular/core';
import { Activity } from '../core/models';
import { DataService } from '../core/data.service';
import { ScienceService } from '../core/science.service';
import { notables } from '../core/insights';
import { kmEffort, trimp, wallAnalysis } from '../core/science';
import { ChartConfiguration } from 'chart.js';
import { ChartComponent } from './chart';
import { formatPct } from '../core/conditions';
import { durability } from '../core/durability';
import { clock, num, pace, roundPaceTicks } from '../core/format';
import { C, alpha } from './palette';
import { IconComponent } from './icon';
import { ConditionsCardComponent } from './conditions-card';

const FOCUS: Record<string, string> = {
  Base: 'Endurance de base',
  Recovery: 'Récupération',
  Tempo: 'Tempo',
  Threshold: 'Seuil',
  'VO2 Max': 'VO2max',
  Anaerobic: 'Anaérobie',
};
const EFFORTS: [string, string][] = [
  ['1000', '1 km'], ['1609', '1 mile'], ['3000', '3 km'], ['5000', '5 km'], ['10000', '10 km'], ['21097', 'Semi'],
];

/** Tout le détail d'une sortie, replié : coût des conditions, tours, cardio et zones, chiffres, « notables » façon Smashrun et meilleurs passages. */
@Component({
  selector: 'app-activity-detail',
  imports: [IconComponent, ChartComponent, ConditionsCardComponent],
  template: `
    @let a = activity();
    @if (conditions(); as c) {
      <details class="fold-row">
        <summary>Conditions<span class="muted">{{ c }}</span><app-icon name="plus" /></summary>
        <app-conditions [activity]="a" />
      </details>
    }

    @if (splitsChart() || wall()?.wall || dur()) {
      <details class="fold-row">
        <summary>Tours au kilomètre<span class="muted">{{ a.splits?.length }}</span><app-icon name="plus" /></summary>
        <div class="body">
          @if (splitsChart(); as sc) {
            <span class="fit-title">Allure par kilomètre</span>
            <app-chart [config]="sc" style="--chart-h: 150px" />
          }
          @if (wall()?.wall) {
            <p class="wall">
              <app-icon name="wall" /> Mur détecté au <b>{{ wall()!.wallKm }}e km</b> (jusqu'à +{{ num((wall()!.fade - 1) * 100) }} % sur 5 km).
              Sur la lancée des {{ wall()!.preWallKm }} premiers km : environ <b>{{ clock(wall()!.potential!) }}</b>.
            </p>
          }
          @if (dur(); as d) {
            <p class="dur">
              <app-icon name="battery" /> Durabilité : efficacité <b>{{ d.efLoss > 0 ? '−' : '+' }}{{ num(Math.abs(d.efLoss), 1) }} %</b> entre le premier et le dernier tiers
              @if (d.hrDrift !== null) {
                · dérive <b>{{ d.hrDrift >= 0 ? '+' : '−' }}{{ num(Math.abs(d.hrDrift), 1) }} bpm/h</b> à allure égale
              }
              @if (d.climb; as c) {
                · montées <b>{{ num(c[0]) }} → {{ num(c[1]) }} m/h</b>
              }
              @if (d.descent; as c) {
                · descentes <b>{{ num(c[0], 1) }} → {{ num(c[1], 1) }} km/h</b>
              }
              @if (d.onset !== null) {
                · dégradation à partir de {{ clock(d.onset) }}
              } @else {
                · l'efficacité tient jusqu'au bout
              }
            </p>
          }
        </div>
      </details>
    }

    @for (part of parts(); track part.id) {
      <details class="fold-row">
        <summary>{{ part.title }}<span class="muted">{{ part.sum }}</span><app-icon name="plus" /></summary>
        <div class="body">
          @for (g of part.groups; track g.title) {
            <section class="group">
              @if (part.groups.length > 1) { <h3 class="fit-title">{{ g.title }}</h3> }
              <dl class="metrics">
                @for (m of g.rows; track m.label) {
                  <div><dt>{{ m.label }}</dt><dd>{{ m.value }}</dd></div>
                }
              </dl>
            </section>
          }
          @if (part.id === 'cardio' && a.fit) {
            <div class="zones" title="Temps passé dans les 3 zones de FC">
              @for (z of zones(); track $index) {
                <span [style.flex]="z.share" [attr.data-z]="$index">{{ z.share > 0.08 ? z.label : '' }}</span>
              }
            </div>
          }
        </div>
      </details>
    }

    @if (notes().length || efforts().length) {
      <details class="fold-row">
        <summary>Records et segments<span class="muted">{{ notes().length ? notes().length + ' à noter' : 'aucun nouveau' }}</span><app-icon name="plus" /></summary>
        <div class="body">
          @if (notes().length) {
            <div class="tags">
              @for (n of notes(); track n) {
                <span class="notable"><app-icon name="star" /> {{ n }}</span>
              }
            </div>
          }
          @if (efforts().length) {
            <span class="fit-title">Meilleurs passages dans cette sortie</span>
            <div class="efforts">
              @for (e of efforts(); track e.label) {
                <span><small>{{ e.label }}</small>{{ e.time }}</span>
              }
            </div>
          }
        </div>
      </details>
    }
  `,
  styles: `
    :host { display: block; border-bottom: 1px solid var(--border); }
    .tags { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .notable { padding: 0.25rem 0.7rem; border-radius: 999px; font-size: var(--fs-s); font-weight: 600; }
    .notable { display: inline-flex; align-items: center; gap: 0.3rem; background: var(--accent-soft); color: var(--accent-text); }
    .group { display: grid; gap: 0.5rem; margin: 0; }
    h3.fit-title { margin: 0; font-weight: 400; }
    .body { display: grid; gap: 0.8rem; align-content: start; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 0.5rem; margin: 0; }
    .metrics div { background: var(--surface-2); border-radius: 8px; padding: 0.5rem 0.7rem; }
    dt { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
    dd { margin: 0.1rem 0 0; font-weight: 600; font-variant-numeric: tabular-nums; }
    .wall { margin: 0; font-size: var(--fs-m); padding: 0.5rem 0.7rem; border-radius: 8px; background: color-mix(in srgb, var(--bad) 12%, transparent); border: 1px solid color-mix(in srgb, var(--bad) 40%, transparent); }
    .wall b, .dur b { color: var(--text-primary); }
    .dur { margin: 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .fit-title { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
    .efforts { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .efforts span { display: grid; padding: 0.35rem 0.6rem; background: var(--surface-2); border-radius: 8px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .efforts small { font-size: var(--fs-xs); font-weight: 400; color: var(--text-muted); }
    .zones { display: flex; height: 1.4rem; border-radius: 6px; overflow: hidden; gap: 2px; font-size: var(--fs-xs); }
    .zones span { display: grid; place-items: center; color: #fff; min-width: 2px; }
    .zones [data-z='0'] { background: var(--series-1); }
    .zones [data-z='1'] { background: var(--series-4); }
    .zones [data-z='2'] { background: var(--series-2); }
  `,
})
export class ActivityDetailComponent {
  readonly activity = input.required<Activity>();
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);

  protected readonly num = num;
  protected readonly pace = pace;
  protected readonly clock = clock;

  protected readonly wall = computed(() => wallAnalysis(this.activity()));
  protected readonly dur = computed(() => durability(this.activity()));
  protected readonly Math = Math;

  protected readonly splitsChart = computed<ChartConfiguration | null>(() => {
    const s = this.activity().splits;
    if (!s || s.length < 3) return null;
    const w = this.wall();
    const avg = s.reduce((t, x) => t + x, 0) / s.length;
    // Hauteur = vitesse (m/s) : plus rapide = plus haut, barres posées sur l'axe ; les graduations restent des allures
    const speed = s.map((x) => 1000 / x);
    const vMin = Math.min(...speed);
    const vMax = Math.max(...speed);
    const toPace = (v: number) => pace(1000 / v);
    return {
      type: 'bar',
      data: {
        labels: s.map((_, i) => String(i + 1)),
        datasets: [
          {
            label: 'Allure',
            data: speed,
            backgroundColor: s.map((x, i) => (w?.wall && i + 1 >= w.preWallKm + 1 ? C.bad : x < avg * 0.97 ? C.accent : alpha(C.accent, 0.78))),
            borderRadius: 3,
            barPercentage: 0.9,
            categoryPercentage: 0.95,
          },
        ],
      },
      options: {
        scales: {
          x: { grid: { display: false }, ticks: { autoSkipPadding: 4, maxRotation: 0 } },
          y: {
            min: vMin * 0.85,
            max: vMax * 1.05,
            // Graduations sur des allures rondes (5:00, 5:30…), pas sur des vitesses rondes qui tombent à 5:33 ou 6:57
            afterBuildTicks: (axis) => { axis.ticks = roundPaceTicks(axis.min, axis.max); },
            ticks: { callback: (v) => toPace(Number(v)) },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { title: (i) => `Km ${i[0].label}`, label: (c) => ` ${toPace(c.parsed.y ?? 1)} /km` } },
        },
      },
    };
  });

  protected readonly notes = computed(() => notables(this.activity(), this.store.activities()));
  /** Effet des conditions en un mot ; null sur tapis (rien à montrer) */
  protected readonly conditions = computed(() => {
    const r = this.sci.conditions(this.activity());
    return r && (Math.abs(r.totalPct) < 0.5 ? 'sans effet notable' : formatPct(r.totalPct));
  });

  protected readonly efforts = computed(() => {
    const f = this.activity().fit;
    if (!f) return [];
    return EFFORTS.filter(([k]) => f.efforts[k]).map(([k, label]) => ({ label, time: clock(f.efforts[k]!) }));
  });

  protected readonly zones = computed(() => {
    const z = this.activity().fit?.zones3 ?? [0, 0, 0];
    const total = z.reduce((s, x) => s + x, 0) || 1;
    return ['Facile', 'Modéré', 'Intense'].map((label, i) => ({ label: `${label} ${Math.round((z[i] / total) * 100)} %`, share: z[i] / total }));
  });

  /**
   * Chiffres regroupés. Distance (précise), durée et allure moyenne sont dans l'en-tête de la page, le départ dans sa date :
   * seule la distance au centième est gardée ici.
   */
  private readonly groups = computed(() => {
    const a = this.activity();
    const f = a.fit;
    const tr = trimp(a, this.sci.athlete());
    const caps = this.sci.caps();
    type Row = { label: string; value: string };
    const groups: { id: string; title: string; rows: Row[] }[] = [
      {
        id: 'allure', title: 'Allure',
        rows: [
          { label: 'Distance', value: `${num(a.distanceKm, 2)} km` },
          ...(f ? [{ label: 'Allure plat équiv.', value: `${pace(a.durationSec / (f.gapDistance / 1000))} /km` }] : []),
          { label: 'Meilleur km', value: a.bestKmSec ? `${pace(a.bestKmSec)} /km` : '–' },
          { label: 'D+ / D−', value: a.elevGain != null ? `${a.elevGain} / ${a.elevLoss ?? '–'} m` : '–' },
          ...(a.kind === 'trail' || (a.elevGain ?? 0) > 300 ? [{ label: 'Km-effort', value: num(kmEffort(a), 1) }] : []),
        ],
      },
      {
        id: 'cardio', title: 'Cardio',
        rows: [
          { label: 'FC moy. / max', value: a.avgHr ? `${a.avgHr}${f?.maxHr ? ' / ' + f.maxHr : ''} bpm` : '–' },
          ...(f?.decoupling != null ? [{ label: 'Découplage', value: `${num(f.decoupling, 1)} %` }] : []),
          { label: 'TRIMP', value: tr != null ? num(tr) : '–' },
        ],
      },
      {
        id: 'foulee', title: 'Foulée',
        rows: [
          { label: 'Cadence', value: a.cadence ? `${a.cadence} ppm` : '–' },
          { label: 'Foulée', value: a.stride ? `${num(a.stride, 2)} m` : '–' },
          { label: 'Puissance', value: a.power ? `${a.power} W` : '–' },
        ],
      },
      {
        id: 'charge', title: 'Charge',
        rows: [
          // Sans COROS, la charge est déjà le TRIMP (build-data) : une seule ligne
          ...(caps.corosLoad ? [{ label: caps.loadLabel, value: a.trainingLoad != null ? String(a.trainingLoad) : '–' }] : []),
          ...(caps.trainingEffect
            ? [
                { label: 'TE aéro / anaéro', value: a.aerobicTE != null ? `${num(a.aerobicTE, 1)} / ${num(a.anaerobicTE ?? 0, 1)}` : '–' },
                { label: 'Focus', value: a.focus ? (FOCUS[a.focus] ?? a.focus) : '–' },
              ]
            : []),
          { label: 'Calories', value: a.calories ? `${num(a.calories)} kcal` : '–' },
        ],
      },
    ];
    // Un groupe sans aucune valeur ne s'affiche pas
    return groups.filter((g) => g.rows.some((r) => r.value !== '–'));
  });

  /** Les mêmes chiffres, en deux parties repliées */
  protected readonly parts = computed(() => {
    const a = this.activity();
    const [cardio, rest] = [true, false].map((x) => this.groups().filter((g) => (g.id === 'cardio') === x));
    return [
      { id: 'cardio', title: a.fit ? 'Cardio et zones' : 'Cardio', sum: a.avgHr ? `${a.avgHr} bpm en moyenne` : '', groups: cardio },
      { id: 'chiffres', title: 'Allure, foulée et charge', sum: a.elevGain != null ? `${a.elevGain} m D+` : '', groups: rest },
    ].filter((p) => p.groups.length);
  });
}
