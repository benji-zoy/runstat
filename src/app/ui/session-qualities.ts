import { Component, computed, inject, input } from '@angular/core';
import { Activity } from '../core/models';
import { ScienceService } from '../core/science.service';
import { QUALITY_INFO, Quality, QualityDose } from '../core/qualities';
import { num } from '../core/format';
import { FindingsComponent } from './findings';

/** Qualité en toutes lettres, avec son article, et « acquis » accordé */
const THE: Record<Quality, string> = {
  base: 'la base aérobie', threshold: 'le seuil', vo2: 'la VO₂max', durability: 'la durabilité', specific: 'l\'allure spécifique',
  climb: 'la montée', descent: 'la descente', economy: 'l\'économie',
};
const ACQUIRED: Record<Quality, string> = {
  base: 'acquise', threshold: 'acquis', vo2: 'acquise', durability: 'acquise', specific: 'acquise', climb: 'acquise', descent: 'acquise', economy: 'acquise',
};
/** Apport d'une sortie pour la course : séance clé dès 20 % de ce que la course demande en une semaine, utile dès 8 % */
export const KEY_SHARE = 0.2;
export const USEFUL_SHARE = 0.08;

/** Part de la semaine type en mots : « la moitié », « un tiers »… */
function fraction(r: number): string {
  return r >= 1.15 ? 'plus que' : r >= 0.9 ? 'l\'équivalent de' : r >= 0.65 ? 'les deux tiers de' : r >= 0.45 ? 'la moitié de'
    : r >= 0.3 ? 'un tiers de' : r >= 0.2 ? 'un quart de' : r >= 0.1 ? 'un dixième de' : 'une petite part de';
}

/** « Ce que cette sortie a travaillé » : une barre par qualité, avec ce qui la justifie (docs/spec-qualites.md, lot 1) */
@Component({
  selector: 'app-session-qualities',
  imports: [FindingsComponent],
  template: `
    @if (view(); as v) {
      <section class="card">
        <span class="label">Ce que cette sortie a travaillé{{ v.estimated ? ' · estimé, sans fichier FIT' : '' }}</span>
        <p class="summary"><b>{{ v.purpose.label }}.</b> {{ v.purpose.text }}</p>
        @if (v.apport; as ap) {
          <div class="apport">
            <span class="tag" [class]="ap.kind">{{ ap.word }}</span>
            <span class="muted">pour {{ ap.goal }}</span>
            <p>{{ ap.text }}</p>
          </div>
        }
        @if (v.review; as r) {
          <app-findings [keep]="r.keep" [fix]="r.fix" />
        }
        <ul>
          @for (d of v.rows; track d.quality) {
            <li>
              <span class="q">{{ info[d.quality].label }}</span>
              <span class="bar"><span [style.width.%]="fill(d)"></span></span>
              <span class="v">{{ value(d) }}</span>
              <small>{{ info[d.quality].text }}</small>
              @if (d.detail) {
                <small class="muted">{{ d.detail }}</small>
              }
            </li>
          }
        </ul>
        <details class="method">
          <summary>Méthode</summary>
          <p>La séance est devinée d'après ce que tu as vraiment fait (côtes, blocs rapides, durée, FC), pas d'après un plan ;
            sans fichier FIT, d'après son nom et ta FC moyenne.</p>
          <p>Deux limites de FC servent de repères. En dessous de {{ v.lt1 }} bpm (LT1), l'allure est facile : tu peux parler en phrases
            complètes, c'est celle des footings. Au-dessus de {{ v.lt2 }} bpm (LT2, le seuil anaérobie), l'effort est intense : tu ne le
            tiendrais guère plus d'une heure. Entre les deux, l'allure est soutenue : elle construit aussi l'endurance, mais demande plus de
            récupération. C'est pourquoi un footing peut être trop rapide et compter quand même pour la base aérobie. Ces limites
            se règlent dans Moi ; sans réglage, elles sont estimées d'après ta FC max.</p>
          <p>Chaque qualité reçoit une dose en minutes équivalentes, tirée du fichier FIT : zones de FC, blocs de travail, tours au km
            ajustés à la pente, terrain. Les blocs se jugent à leur vitesse face à {{ v.reference }} (au seuil de 92 à 106 %, au-delà
            comptés × 1,5 en VO₂max s'ils durent 8 min au plus) ; une sortie continue, à ses tours au km ; en côte et en trail, à la FC,
            car la vitesse n'y dit plus l'effort. Base aérobie : toute minute d'endurance, celles au-delà de LT2 pour
            moitié. Durabilité : minutes au-delà de 1 h 15, × 1,3 au plus si la fin est plus rapide
            sans perte d'efficacité. Spécifique : minutes près de l'allure de la course que tu prépares à cette date. Économie et
            foulée : le seuil et les intervalles longs pour moitié, les courts pour un quart, les côtes en répétitions, les lignes
            droites (½ min chacune) et les éducatifs ; le renfo coché dans le suivi du plan s'y ajoute, c'est ce qui l'améliore le
            plus. La barre compare la dose à une séance type de chaque qualité.
            Cumulées sur les dernières semaines, elles entrent dans la préparation de tes courses (confiance).</p>
          <p>Pour la course : chaque course demande chaque semaine une dose de chaque qualité (un 10 km, surtout du seuil et de la
            VO₂max ; un ultra, de la durabilité et de la montée). La sortie est une <b>séance clé</b> si elle couvre au moins 20 % de
            ce que la course demande en une semaine, toutes qualités pesées selon leur importance pour elle, <b>utile</b> dès 8 %,
            sinon de l'<b>entretien</b>. Le « % du niveau visé » d'une qualité dit où tu en es sur les dernières semaines (100 % : la
            dose tenue chaque semaine).</p>
          <p>À garder, à corriger : face à la séance prévue si elle est liée au plan (note, blocs dans la cible), footing sous ta FC
            LT1, dernier bloc face aux premiers, fin d'une sortie longue et dérive de la FC à allure égale, séance dure au lendemain
            d'une autre hors du plan.</p>
        </details>
      </section>
    }
  `,
  styles: `
    .card { display: grid; gap: 0.6rem; }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .summary { margin: 0; }
    .apport { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.5rem; padding: 0.6rem 0.75rem; border-radius: var(--radius-s); background: var(--surface-2); }
    .apport p { margin: 0; flex-basis: 100%; font-size: 0.92rem; }
    .tag { font: 700 var(--fs-xs) var(--font-body, inherit); text-transform: uppercase; letter-spacing: 0.05em; padding: 0.15rem 0.5rem; border-radius: 999px; }
    .tag.key { background: var(--accent-fill); color: var(--on-accent); }
    .tag.useful { border: 1px solid var(--accent); color: var(--accent-text); }
    .tag.keep { border: 1px solid var(--border); color: var(--text-muted); }
    app-findings { display: block; padding-bottom: 0.7rem; border-bottom: 1px solid var(--border); }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.55rem; }
    li { display: grid; grid-template-columns: minmax(7.5rem, 10rem) 1fr auto; align-items: center; gap: 0.15rem 0.75rem; }
    li small { grid-column: 1 / -1; font-size: 0.8rem; }
    .q { font-weight: 600; font-size: 0.9rem; }
    .v { font: 600 0.88rem var(--font-mono); text-align: right; min-width: 4.5rem; }
    .bar { position: relative; height: 8px; border-radius: 4px; background: var(--surface-3); overflow: hidden; }
    .bar span { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--accent-fill); }
    @media (max-width: 600px) { li { grid-template-columns: 1fr auto; } .bar { grid-column: 1 / -1; grid-row: 2; } li small { grid-row: auto; } }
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
    return {
      rows,
      ...this.sci.hrLimits(),
      estimated: q.estimated,
      purpose: this.sci.purpose(a),
      reference: this.sci.thresholdLabel(),
      apport: this.apport(a),
      review: this.sci.runReview(a),
    };
  });

  /**
   * « Séance clé pour 10 km du Lac — Elle fait avancer le seuil, ta qualité la plus en retard pour cette course (39 % du niveau
   * visé) : 24 min, les deux tiers de ce qu'il te faut par semaine (35 min). »
   */
  private apport(a: Activity) {
    const r = this.sci.contribution(a);
    if (!r || !r.c.parts.length) return null;
    const top = r.c.parts[0];
    const q = top.quality;
    // Où en est la qualité pour cette course (seulement si c'est la prochaine, celle de la mémoire des qualités)
    const ql = this.sci.qualityLoad();
    const items = ql?.goal?.id === r.goal.id ? ql.report.qualities.filter((x) => x.weight >= 0.05) : [];
    const it = items.find((x) => x.quality === q);
    const weakest = items.length > 1 && it && items.every((x) => x.level >= it.level);
    const lvl = it ? Math.round(it.level * 100) : null;
    const lead = !it ? `Elle fait surtout avancer ${THE[q]}`
      : it.level >= 1 ? `Elle entretient ${THE[q]}, déjà ${ACQUIRED[q]} pour cette course`
        : weakest ? `Elle fait avancer ${THE[q]}, ta qualité la plus en retard pour cette course (${lvl} % du niveau visé)`
          : it.level < 0.6 ? `Elle fait avancer ${THE[q]}, encore en retard pour cette course (${lvl} % du niveau visé)`
            : `Elle fait surtout avancer ${THE[q]} (${lvl} % du niveau visé)`;
    const share = r.c.share;
    const kind = share >= KEY_SHARE ? 'key' : share >= USEFUL_SHARE ? 'useful' : 'keep';
    return {
      goal: r.goal.name,
      kind,
      word: kind === 'key' ? 'Séance clé' : kind === 'useful' ? 'Utile' : 'Entretien',
      text: `${lead} : ${Math.round(top.dose)} min, ${fraction(top.dose / top.weekly)} ce qu'il te faut par semaine (${Math.round(top.weekly)} min).`,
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
