import { Component, computed, inject, input } from '@angular/core';
import { Activity } from '../core/models';
import { ScienceService } from '../core/science.service';
import { QUALITY_INFO, Quality, QualityDose } from '../core/qualities';
import { num } from '../core/format';
import { BAND, blockGauges, verdictTitle } from '../core/run-review';
import { scoreColor } from '../core/plan-view';
import { FindingsComponent } from './findings';
import { IconComponent } from './icon';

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
/** Jauges de blocs affichées au plus : au-delà, « Répétitions » donne le tableau entier */
const MAX_GAUGES = 10;

/** Part de la semaine type en mots : « la moitié », « un tiers »… */
function fraction(r: number): string {
  return r >= 1.15 ? 'plus que' : r >= 0.9 ? 'l\'équivalent de' : r >= 0.65 ? 'les deux tiers de' : r >= 0.45 ? 'la moitié de'
    : r >= 0.3 ? 'un tiers de' : r >= 0.2 ? 'un quart de' : r >= 0.1 ? 'un dixième de' : 'une petite part de';
}

/**
 * Verdict d'une sortie d'entraînement : réussie ou non, blocs face à la cible, à garder, à corriger, apport pour la course ;
 * puis, replié, « Ce que cette sortie a travaillé », une barre par qualité (docs/spec-qualites.md, lot 1)
 */
@Component({
  selector: 'app-session-qualities',
  imports: [FindingsComponent, IconComponent],
  template: `
    @if (view(); as v) {
      <section class="card">
        <div class="top">
          <span class="label">Verdict</span>
          @if (v.plan; as p) {
            <span class="score" [attr.data-color]="p.color">{{ p.global }} % du plan</span>
          }
        </div>
        <h2>{{ v.title ?? v.purpose.label }}</h2>
        @if (v.point; as f) {
          <p class="summary fix"><app-icon name="warning" />{{ f.text }}</p>
        } @else {
          <p class="summary">{{ v.purpose.text }}</p>
        }
        <details class="fold-row first">
        <summary>Pourquoi ce verdict<span class="muted">{{ v.count }}</span><app-icon name="plus" /></summary>
        <div class="why">
        <p class="summary">{{ v.purpose.text }}</p>
        @if (v.gauges; as g) {
          <div class="gauges">
            @for (b of g.rows; track b.n) {
              <span class="g-name">Bloc {{ b.n }}</span>
              <span class="gauge" aria-hidden="true"><i class="band" [style.left.%]="band[0]" [style.right.%]="100 - band[1]"></i><i class="dot" [class.off]="!b.ok" [style.left.%]="b.pos"></i></span>
              <span class="g-v">{{ b.value }}<span class="sr-only">{{ b.ok ? ' dans la cible' : ' hors cible' }}</span></span>
            }
          </div>
          <p class="muted note">Zone claire : la cible, {{ g.target }}@if (g.more) { . Et {{ g.more }} autre{{ g.more > 1 ? 's' : '' }}, dans « Prévu et réalisé ». }</p>
        }
        @if (v.review; as r) {
          <app-findings [keep]="r.keep" [fix]="r.fix" />
        }
        @if (v.apport; as ap) {
          <p class="summary"><b>Pour {{ ap.goal }}.</b> {{ ap.text }}</p>
        }
        </div>
        </details>
        <details class="fold-row">
        <summary>Ce que cette sortie a travaillé<span class="muted">{{ v.estimated ? 'estimé, sans fichier FIT' : v.main }}</span><app-icon name="plus" /></summary>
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
            d'une autre hors du plan. Le titre du verdict dit l'apport pour la course, puis le premier de ces points.</p>
        </details>
        </details>
      </section>
    }
  `,
  styles: `
    .card { display: grid; gap: 0.6rem; }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .summary { margin: 0; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; min-height: 28px; }
    .score { padding: 0.25rem 0.7rem; border-radius: 999px; font-size: var(--fs-s); font-weight: 600; text-decoration: none; color: var(--good-text); background: color-mix(in srgb, var(--good) 14%, transparent); }
    .score:not([data-color='green']) { color: var(--amber); background: color-mix(in srgb, var(--amber) 14%, transparent); }
    .gauges { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 0.4rem 0.8rem; font-size: var(--fs-m); }
    .g-name { color: var(--text-secondary); }
    .g-v { font: 600 var(--fs-m) var(--font-mono); text-align: right; }
    .gauge { position: relative; height: 1.4rem; border-radius: 6px; background: var(--surface-2); }
    .gauge i { position: absolute; }
    .gauge .band { top: 0; bottom: 0; border-radius: 4px; background: color-mix(in srgb, var(--accent-fill) 24%, transparent); }
    .gauge .dot { top: 50%; width: 0.75rem; height: 0.75rem; margin: -0.375rem 0 0 -0.375rem; border-radius: 50%; background: var(--accent); }
    .gauge .dot.off { background: var(--amber); }
    .note { margin: 0; font-size: var(--fs-s); }
    .note a { color: var(--accent-text); }
    .fix { display: flex; align-items: center; gap: 0.4rem; color: var(--amber); font-weight: 600; --icon: 1.05rem; }
    .why { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.7rem; }
    .fold-row { margin-bottom: -0.6rem; }
    .fold-row .method { margin-top: 0.8rem; }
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
  protected readonly band = BAND;

  protected readonly view = computed(() => {
    const a = this.activity();
    const q = this.sci.qualities(a);
    // Descente : seulement en trail ; le reste dès qu'il y a une dose
    const rows = q.doses.filter((d) => d.dose >= (d.quality === 'economy' ? 0.5 : 1) && (d.quality !== 'descent' || a.kind === 'trail'));
    if (!rows.length) return null;
    const apport = this.apport(a);
    const review = this.sci.runReview(a);
    const plan = this.sci.planMatch();
    const session = plan?.sessions.find((s) => s.runs.includes(a.id)) ?? null;
    const global = session?.completion?.global ?? null;
    const all = blockGauges(session?.completion?.checks, this.sci.athlete().hrMax);
    const main = rows.reduce((x, y) => (this.ratio(y) > this.ratio(x) ? y : x));
    const title = verdictTitle(apport?.kind ?? null, global, review);
    return {
      title,
      plan: global !== null ? { global, color: scoreColor(global) } : null,
      gauges: all && { ...all, rows: all.rows.slice(0, MAX_GAUGES), more: Math.max(0, all.rows.length - MAX_GAUGES) },
      main: QUALITY_INFO[main.quality].label.toLowerCase(),
      rows,
      ...this.sci.hrLimits(),
      estimated: q.estimated,
      purpose: this.sci.purpose(a),
      reference: this.sci.thresholdLabel(),
      apport,
      review,
      point: title?.includes('à corriger') ? review?.fix[0] : null,
      count: [review?.keep.length && `${review.keep.length} à garder`, review?.fix.length && `${review.fix.length} à corriger`].filter(Boolean).join(' · '),
    };
  });

  /**
   * « Pour 10 km du Lac. Elle fait avancer le seuil, ta qualité la plus en retard pour cette course (39 % du niveau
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
    // Un footing peut couvrir une bonne part d'une petite semaine : il reste un footing, jamais une séance clé
    const easy = ['easy', 'recovery'].includes(this.sci.types().get(a.id) ?? '');
    const kind = share >= KEY_SHARE && !easy ? 'key' as const : share >= USEFUL_SHARE ? 'useful' as const : 'keep' as const;
    return {
      goal: r.goal.name,
      kind,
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
