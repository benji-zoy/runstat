import { Component, computed, input } from '@angular/core';
import { PlanReview, QualityBalance } from '../core/plan-review';
import { num } from '../core/format';
import { IconComponent } from './icon';

/**
 * Bilan du plan sur une période (core/plan-review.ts) : verdict, prévu face au fait par qualité, à garder, à corriger, effet.
 * Partagé par Plan › Semaine (semaine, tout le plan), la fiche d'un cycle et le bilan d'une course.
 */
@Component({
  selector: 'app-plan-review',
  imports: [IconComponent],
  template: `
    @let r = review();
    <div class="review">
      <p class="verdict"><b>{{ r.verdict }}</b></p>
      <p class="muted small facts">
        {{ r.done }} séance{{ r.done > 1 ? 's' : '' }} sur {{ r.due }} échue{{ r.due > 1 ? 's' : '' }} · {{ r.km.done }} km sur {{ r.km.planned }} prévus{{ r.partial ? ' · à ce jour' : '' }}
      </p>
      @if (rows().length) {
        <ul class="balance" aria-label="Prévu et fait par qualité">
          @for (q of rows(); track q.quality) {
            <li>
              <span class="q">{{ q.label }}</span>
              <span class="bar" [attr.data-tone]="tone(q)">
                <span class="plan" [style.width.%]="width(q.planned)"></span>
                <span class="done" [style.width.%]="width(q.done)"></span>
              </span>
              <span class="v">{{ q.done }}<small> / {{ q.planned }} {{ q.unit }}</small></span>
            </li>
          }
        </ul>
      }
      @if (r.keep.length || r.fix.length) {
        <div class="lists">
          @if (r.keep.length) {
            <div>
              <span class="label keep"><app-icon name="check" />À garder</span>
              <ul>
                @for (f of r.keep; track f.id) { <li><b>{{ f.text }}</b><small class="muted">{{ f.proof }}</small></li> }
              </ul>
            </div>
          }
          @if (r.fix.length) {
            <div>
              <span class="label fix"><app-icon name="warning" />À corriger</span>
              <ul>
                @for (f of r.fix; track f.id) { <li><b>{{ f.text }}</b><small class="muted">{{ f.proof }}</small></li> }
              </ul>
            </div>
          }
        </div>
      }
      @if (r.effect; as e) {
        <p class="small effect">Efficacité des footings comparables : <b>{{ e.pct > 0 ? '+' : '' }}{{ num(e.pct, 1) }} %</b>
          <span class="muted">(4 semaines avant face aux 4 dernières{{ e.pct >= 1 ? ' : tu cours plus vite au même cœur' : e.pct <= -1 ? ' : fatigue, chaleur ou terrain peuvent jouer' : '' }})</span></p>
      }
      <details class="method">
        <summary>Méthode</summary>
        <p>Les séances échues sont celles dont le jour est passé ; une séance adaptée compte comme faite. Prévu par qualité : la dose des
          séances du plan d'après leurs étapes (sinon la dose type de tes séances de même nature), jusqu'au dernier jour jugé, sans celle
          d'aujourd'hui tant qu'elle n'est pas faite ; fait :
          la dose de toutes tes sorties de la période, et le renfo coché. Une qualité est au rendez-vous à 90 % du prévu, en retrait
          sous 60 %. Constats : séances clés, footings au-dessus de ta FC LT1 plus d'un quart du temps, fractions hors cible ou qui
          ralentissent de plus de 4 % en fin de séance, sortie longue finie vite, deux séances dures d'affilée hors du plan, ratio de
          charge aigu / chronique au-delà de 1,5 (hors semaine de course), séance manquée après une semaine chargée, renfo coché.
          Trois de chaque au plus, chacun avec le chiffre qui le prouve.</p>
      </details>
    </div>
  `,
  styles: `
    .review { display: grid; gap: 0.75rem; }
    .verdict { margin: 0; font-size: 1.02rem; }
    .facts { margin: -0.4rem 0 0; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
    .balance li { display: grid; grid-template-columns: minmax(6.5rem, 9rem) 1fr auto; align-items: center; gap: 0.75rem; }
    .q { font-weight: 600; font-size: 0.9rem; }
    .v { font: 600 0.88rem var(--font-mono); text-align: right; min-width: 6rem; }
    .v small { font-weight: 400; color: var(--text-muted); }
    .bar { position: relative; height: 8px; border-radius: 4px; background: var(--surface-3); overflow: hidden; }
    .bar span { position: absolute; inset: 0 auto 0 0; border-radius: 4px; }
    .plan { background: color-mix(in srgb, var(--text-primary) 18%, transparent); }
    .done { background: var(--accent-fill); }
    .bar[data-tone='low'] .done { background: var(--amber); }
    .lists { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 1rem; }
    .lists li { display: grid; gap: 0.1rem; font-size: 0.92rem; }
    .lists small, .v small { font-size: var(--fs-xs); }
    .label { display: inline-flex; align-items: center; gap: 0.35rem; margin-bottom: 0.45rem; font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .label app-icon { width: 1rem; height: 1rem; }
    .keep { color: var(--good); }
    .fix { color: var(--amber); }
    .effect { margin: 0; }
    @media (max-width: 600px) { .balance li { grid-template-columns: 1fr auto; } .bar { grid-column: 1 / -1; grid-row: 2; } }
  `,
})
export class PlanReviewComponent {
  readonly review = input.required<PlanReview>();
  protected readonly num = num;
  protected readonly rows = computed(() => this.review().qualities.filter((q) => q.planned >= 1 || q.done >= 5));
  private readonly scale = computed(() => Math.max(1, ...this.rows().flatMap((q) => [q.planned, q.done])));
  protected width = (x: number) => Math.min(100, Math.round((100 * x) / this.scale()));
  protected tone = (q: QualityBalance) => (q.planned >= 10 && q.done < 0.6 * q.planned ? 'low' : null);
}
