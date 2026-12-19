import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartConfiguration } from 'chart.js';
import { ScienceService } from '../core/science.service';
import { QUALITY_INFO, Quality } from '../core/qualities';
import { QualityStatus, TAU, acquiredAt, levelOf, targetOf, topContributors } from '../core/quality-load';
import { ChartComponent } from '../ui/chart';
import { SERIES } from '../ui/palette';

const short = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayLabel = (iso: string) => short.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
const pct = (x: number) => `${Math.round(x * 100)} %`;
const DAY = 86_400_000;

/**
 * Comprendre › Quelles qualités je travaille ? Qualités acquises (mémoire des doses de chaque sortie) face à ce que demande
 * la prochaine course (core/quality-load.ts, spec docs/spec-qualites.md, lot 3). Les mêmes niveaux, hors base, forment la préparation
 * de la confiance (lot 4, `qualityItems` de goals.ts).
 */
@Component({
  selector: 'app-qualities',
  imports: [RouterLink, ChartComponent],
  template: `
    @if (view(); as v) {
      @if (compact()) {
        <p class="verdict">{{ v.short }}</p>
        <ul class="mini">
          @for (q of v.rows.slice(0, 4); track q.quality) {
            <li><span>{{ info[q.quality].label }}</span><span class="bar"><span [style.width.%]="q.level * 100"></span></span></li>
          }
        </ul>
      } @else {
        <section class="section">
          <div class="card head">
            <span class="label">{{ v.title }}</span>
            <div class="overall">
              <span class="num">{{ pct(v.overall) }}</span>
              <span class="muted">des qualités que demande la course · il y a 4 semaines : {{ pct(v.overallBefore) }}</span>
            </div>
            <p class="verdict">{{ v.verdict }}</p>
            <p class="note muted">Ces niveaux entrent dans la préparation de ta course, donc dans la confiance (la base aérobie par le volume) ; avec ton plan, la fiche de la course dit où ils en seront au début de l'affûtage.</p>
          </div>

          <div class="card">
            <ul class="rows">
              @for (q of v.rows; track q.quality) {
                <li>
                  <div class="top">
                    <span class="q">{{ info[q.quality].label }} <small class="muted">pèse {{ pct(q.weight) }}</small></span>
                    <span class="v">{{ pct(q.level) }}</span>
                  </div>
                  <span class="bar" [title]="'Il y a 4 semaines : ' + pct(q.levelBefore)">
                    <span class="now" [style.width.%]="q.level * 100"></span>
                    <i class="before" [style.left.%]="q.levelBefore * 100"></i>
                  </span>
                  <small class="muted">
                    ≈ {{ amount(q.quality, q.weeklyNow) }} par semaine, repère {{ amount(q.quality, q.weekly) }}{{ trend(q) }}
                  </small>
                  @if (contributors()[q.quality]; as list) {
                    @if (list.length) {
                      <small class="muted">Surtout :
                        @for (c of list; track c.activity.id; let last = $last) {
                          <a [routerLink]="['/sortie', c.activity.id]">{{ c.activity.name }}</a> ({{ dayLabel(c.activity.date) }}){{ last ? '' : ', ' }}
                        }
                      </small>
                    }
                  }
                </li>
              }
            </ul>
            <p class="legend muted"><i class="before"></i> niveau il y a 4 semaines</p>
          </div>

          <div class="card">
            <span class="label">Évolution sur 16 semaines</span>
            <app-chart [config]="chart()" label="Niveau des qualités qui pèsent le plus, semaine par semaine" />
          </div>

          <details class="method">
            <summary>Méthode</summary>
            <p>Chaque sortie donne une dose à chaque qualité (voir sa fiche, « Ce que cette sortie a travaillé »). Une dose compte
              entièrement le jour de la séance, puis s'efface : de moitié au bout de {{ halfLives }}, la VO₂max se perdant plus
              vite que la base (études de désentraînement). L'acquis est comparé à un repère : la dose par semaine qu'une
              préparation de cette course demande ({{ v.demand }}), proportionnée à ton ambition. Une seule séance est plafonnée
              (au-delà de 2 h 30 de base ou 2 h de durabilité, un quart seulement) : une sortie de 10 h ne vaut pas dix semaines
              de footing. Le niveau monte vite puis
              plafonne (la moitié du repère vaut déjà 61 %, le repère tenu chaque semaine 100 %) : doubler les footings ne double
              pas la base. Les poids de chaque qualité sont fixes, tirés de la littérature (part aérobie selon la distance,
              durabilité des longues distances) ; en trail, montée et descente pèsent selon le dénivelé par km.</p>
          </details>
        </section>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .head { display: grid; gap: 0.5rem; }
    .label { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .overall { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 0.75rem; }
    .num { font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: 2.4rem; line-height: 1; font-variant-numeric: tabular-nums; }
    .note { margin: 0; font-size: 0.82rem; }
    .verdict { margin: 0; }
    .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.9rem; }
    .rows li { display: grid; gap: 0.25rem; }
    .top { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; }
    .q { font-weight: 600; }
    .v { font: 600 0.9rem var(--font-mono); }
    .bar { position: relative; display: block; height: 8px; border-radius: 4px; background: var(--surface-3); }
    .bar .now { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--accent-fill); }
    .before { position: absolute; top: -3px; width: 2px; height: 14px; margin-left: -1px; background: var(--text-primary); opacity: 0.75; border-radius: 1px; }
    .legend { margin: 0.75rem 0 0; font-size: 0.82rem; display: flex; align-items: center; gap: 0.5rem; }
    .legend .before { position: static; display: inline-block; }
    .mini { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; font-size: 0.8rem; }
    .mini li { display: grid; grid-template-columns: minmax(0, 1fr) 45%; align-items: center; gap: 0.5rem; }
    .mini li > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mini .bar { height: 6px; }
    .mini .bar span { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--accent-fill); }
    .section > .card + .card, .section > .card + details { margin-top: 0.75rem; }
    a { color: var(--accent-text); }
  `,
})
export class QualitiesSection {
  private readonly sci = inject(ScienceService);
  readonly compact = input(false);
  protected readonly info = QUALITY_INFO;
  protected readonly pct = pct;
  protected readonly dayLabel = dayLabel;
  protected readonly halfLives = `${Math.round(TAU.vo2 * Math.LN2)} jours pour la VO₂max à ${Math.round(TAU.base * Math.LN2)} jours pour la base`;

  protected readonly view = computed(() => {
    const load = this.sci.qualityLoad();
    if (!load) return null;
    const { goal, report } = load;
    const trail = report.demand.profile === 'trail' || report.demand.profile === 'ultra';
    const rows = report.qualities
      .filter((q) => q.weight > 0.001 && (q.quality !== 'descent' || trail))
      .sort((a, b) => b.weight - a.weight);
    const label = (q: Quality) => QUALITY_INFO[q].label;
    const weak = rows.filter((q) => q.level < 0.85).sort((a, b) => b.weight * (1 - b.level) - a.weight * (1 - a.level))[0];
    const strong = rows.filter((q) => q.level >= 0.9 && q.weight >= 0.1).slice(0, 2).map((q) => label(q.quality));
    const strongText = strong.length ? `${strong.join(' et ')} au rendez-vous` : '';
    const weakText = weak ? `à renforcer : ${label(weak.quality).replace(/^./, (c) => c.toLowerCase())} (${pct(weak.level)})` : 'tout est au rendez-vous';
    const lead = goal ? `Pour ${goal.name}` : 'Sans course à venir, face aux repères d\'un 10 km';
    return {
      rows,
      title: goal ? `${goal.name} · ${report.demand.profile}` : 'Repères d\'un 10 km (aucune course à venir)',
      overall: report.overall,
      overallBefore: report.overallBefore,
      demand: report.demand.profile,
      short: `${pct(report.overall)} des qualités${goal ? ` pour ${goal.name}` : ' (repères d\'un 10 km)'}${weak ? ` · à renforcer : ${label(weak.quality).replace(/^./, (c) => c.toLowerCase())}` : ''}.`,
      verdict: `${lead} : ${pct(report.overall)} des qualités. ${strongText ? strongText.replace(/^./, (c) => c.toUpperCase()) + ' ; ' + weakText : weakText.replace(/^./, (c) => c.toUpperCase())}.`,
    };
  });

  /** Séances qui pèsent le plus aujourd'hui dans chaque qualité */
  protected readonly contributors = computed(() => {
    const load = this.sci.qualityLoad();
    if (!load) return {} as Record<Quality, ReturnType<typeof topContributors>>;
    return Object.fromEntries(
      load.report.qualities.map((q) => [q.quality, topContributors(load.sessions, q.quality, load.at, 2)]),
    ) as Record<Quality, ReturnType<typeof topContributors>>;
  });

  protected amount(q: Quality, x: number): string {
    return q === 'economy' ? `${String(Math.round(x * 10) / 10).replace('.', ',')} rép.` : `${Math.round(x)} min`;
  }

  protected trend(q: QualityStatus): string {
    const d = Math.round((q.level - q.levelBefore) * 100);
    return Math.abs(d) < 3 ? ', stable sur 4 semaines' : `, ${d > 0 ? '+' : '−'}${Math.abs(d)} points en 4 semaines`;
  }

  /** Niveau des quatre qualités qui pèsent le plus, chaque semaine des 16 dernières */
  protected readonly chart = computed<ChartConfiguration>(() => {
    const load = this.sci.qualityLoad();
    const rows = this.view()?.rows.slice(0, 4) ?? [];
    const end = load ? Date.parse(load.at + 'T00:00:00Z') : Date.now();
    const days = Array.from({ length: 17 }, (_, i) => new Date(end - (16 - i) * 7 * DAY).toISOString().slice(0, 10));
    const acquired = load ? days.map((d) => acquiredAt(load.sessions, d)) : [];
    return {
      type: 'line',
      data: {
        labels: days.map(dayLabel),
        datasets: rows.map((q, i) => ({
          label: QUALITY_INFO[q.quality].label,
          data: acquired.map((a) => Math.round(levelOf(a[q.quality], targetOf(q.quality, q.weekly)) * 100)),
          borderColor: SERIES[i],
          backgroundColor: SERIES[i],
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.3,
        })),
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 16 } }, y: { min: 0, max: 100, title: { display: true, text: '%' } } },
        plugins: {
          legend: { position: 'top', align: 'end' },
          tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} : ${c.parsed.y} %` } },
        },
      },
    };
  });
}
