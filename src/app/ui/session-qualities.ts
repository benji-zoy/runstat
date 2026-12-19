import { Component, computed, inject, input } from '@angular/core';
import { Activity } from '../core/models';
import { ScienceService } from '../core/science.service';
import { QUALITY_INFO, Quality, QualityDose } from '../core/qualities';
import { num } from '../core/format';
import { IconComponent } from './icon';

/** Qualité en toutes lettres, avec son article */
const THE: Record<Quality, string> = {
  base: 'la base aérobie', threshold: 'le seuil', vo2: 'la VO₂max', durability: 'la durabilité', specific: 'l\'allure spécifique',
  climb: 'la montée', descent: 'la descente', economy: 'l\'économie',
};

/** « Ce que cette sortie a travaillé » : une barre par qualité, avec ce qui la justifie (docs/spec-qualites.md, lot 1) */
@Component({
  selector: 'app-session-qualities',
  imports: [IconComponent],
  template: `
    @if (view(); as v) {
      <section class="card">
        <span class="label">Ce que cette sortie a travaillé{{ v.estimated ? ' · estimé, sans fichier FIT' : '' }}</span>
        <p class="summary">{{ v.summary }}</p>
        @if (v.apport; as ap) {
          <p class="apport">
            <span class="stars" role="img" [attr.aria-label]="ap.stars + ' sur 3'">
              @for (k of [1, 2, 3]; track k) { <app-icon name="star" [class.on]="k <= ap.stars" /> }
            </span>
            <span>Pour {{ ap.goal }} : {{ ap.text }}</span>
          </p>
        }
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
            Cumulées sur les dernières semaines, elles entrent dans la préparation de tes courses (confiance). Apport pour la course :
            chaque qualité compte pour son poids dans la course, au prorata de la dose face au repère de la semaine ; la somme dit quelle
            part de ce que la course demande en une semaine la sortie couvre (une étoile dès 4 %, deux dès 12 %, trois dès 25 %).</p>
        </details>
      </section>
    }
  `,
  styles: `
    .card { display: grid; gap: 0.6rem; }
    .label { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .summary { margin: 0; }
    .apport { margin: 0; display: flex; align-items: center; gap: 0.5rem; font-size: 0.92rem; }
    .stars { display: inline-flex; gap: 0.1rem; flex: none; }
    .stars app-icon { width: 1.05rem; height: 1.05rem; color: var(--text-muted); opacity: 0.45; }
    .stars app-icon.on { color: var(--accent); opacity: 1; }
    :host ::ng-deep .stars app-icon.on svg { fill: currentColor; }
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
      apport: this.apport(a),
    };
  });

  /** « couvre ≈ 25 % de ce que la course demande en une semaine, surtout le seuil (24 min sur 35) » */
  private apport(a: Activity) {
    const r = this.sci.contribution(a);
    if (!r || !r.c.parts.length) return null;
    const pct = Math.round(r.c.share * 100);
    const top = r.c.parts[0];
    return {
      goal: r.goal.name,
      stars: r.c.stars,
      text: `couvre ≈ ${pct < 1 ? 'moins de 1' : pct} % de ce que la course demande en une semaine, surtout ${THE[top.quality]} (${Math.round(top.dose)} min sur ${Math.round(top.weekly)}).`,
    };
  }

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
