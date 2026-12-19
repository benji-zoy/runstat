import { Component, computed, inject, input } from '@angular/core';
import { Activity } from '../core/models';
import { ScienceService } from '../core/science.service';
import { QUALITY_INFO, QualityDose } from '../core/qualities';
import { num } from '../core/format';

/** « Ce que cette sortie a travaillé » : une barre par qualité, avec ce qui la justifie (docs/spec-qualites.md, lot 1) */
@Component({
  selector: 'app-session-qualities',
  template: `
    @if (view(); as v) {
      <section class="card">
        <span class="label">Ce que cette sortie a travaillé{{ v.estimated ? ' · estimé, sans fichier FIT' : '' }}</span>
        <p class="summary">{{ v.summary }}</p>
        <ul>
          @for (d of v.rows; track d.quality) {
            <li>
              <span class="q">{{ info[d.quality].label }}</span>
              <span class="bar"><span [style.width.%]="fill(d)"></span></span>
              <span class="v">{{ value(d) }}</span>
              @if (d.detail) {
                <small class="muted">{{ d.detail }}</small>
              }
            </li>
          }
        </ul>
        <details class="method">
          <summary>Méthode</summary>
          <p>Chaque qualité reçoit une dose en minutes équivalentes, tirée du fichier FIT : zones de FC, blocs de travail, tours au km
            ajustés à la pente, terrain. Les blocs se jugent à leur vitesse face à {{ v.reference }} (au seuil de 92 à 106 %, au-delà
            comptés × 1,5 en VO₂max s'ils durent 8 min au plus) ; une sortie continue, à ses tours au km ; en côte et en trail, à la FC,
            car la vitesse n'y dit plus l'effort. Base aérobie : toute minute d'endurance, celles au-delà de ton seuil anaérobie pour
            moitié. Durabilité : minutes au-delà de 1 h 15, × 1,3 au plus si la fin est plus rapide
            sans perte d'efficacité. Spécifique : minutes près de l'allure de la course que tu prépares à cette date. Économie et
            foulée : le seuil et les intervalles longs pour moitié, les courts pour un quart, les côtes en répétitions, les lignes
            droites (½ min chacune) et les éducatifs ; le renfo coché dans le suivi du plan s'y ajoute, c'est ce qui l'améliore le
            plus. La barre compare la dose à une séance type de chaque qualité.
            Cumulées sur les dernières semaines, elles entrent dans la préparation de tes courses (confiance).</p>
        </details>
      </section>
    }
  `,
  styles: `
    .card { display: grid; gap: 0.6rem; }
    .label { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .summary { margin: 0; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.55rem; }
    li { display: grid; grid-template-columns: minmax(7.5rem, 10rem) 1fr auto; align-items: center; gap: 0.15rem 0.75rem; }
    li small { grid-column: 1 / -1; font-size: 0.8rem; }
    .q { font-weight: 600; font-size: 0.9rem; }
    .v { font: 600 0.88rem var(--font-mono); text-align: right; min-width: 4.5rem; }
    .bar { position: relative; height: 8px; border-radius: 4px; background: var(--surface-3); overflow: hidden; }
    .bar span { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--accent-fill); }
    @media (max-width: 600px) { li { grid-template-columns: 1fr auto; } .bar { grid-column: 1 / -1; grid-row: 2; } li small { grid-row: 3; } }
  `,
})
export class SessionQualitiesComponent {
  private readonly sci = inject(ScienceService);
  readonly activity = input.required<Activity>();
  protected readonly info = QUALITY_INFO;

  protected readonly view = computed(() => {
    const a = this.activity();
    const q = this.sci.qualities(a);
    // Descente : seulement en trail ; le reste dès qu'il y a une dose
    const rows = q.doses.filter((d) => d.dose >= (d.quality === 'economy' ? 0.5 : 1) && (d.quality !== 'descent' || a.kind === 'trail'));
    if (!rows.length) return null;
    const top = [...rows].sort((x, y) => this.ratio(y) - this.ratio(x)).slice(0, 2).map((d) => QUALITY_INFO[d.quality].label.toLowerCase());
    return {
      rows,
      estimated: q.estimated,
      summary: `Surtout ${top.length > 1 ? `${top[0]}, puis ${top[1]}` : top[0]}${q.hill === 'repeats' ? ', en séance de côte' : q.hill === 'long' ? ', avec une longue montée' : q.hill === 'descent' ? ', en séance de descente' : ''}.`,
      reference: this.sci.thresholdLabel(),
    };
  });

  private ratio(d: QualityDose) {
    return d.dose / QUALITY_INFO[d.quality].ref;
  }
  protected fill(d: QualityDose) {
    return Math.min(100, Math.round(this.ratio(d) * 100));
  }
  protected value(d: QualityDose) {
    return `${num(d.dose, d.dose % 1 ? 1 : 0)} min`;
  }
}
