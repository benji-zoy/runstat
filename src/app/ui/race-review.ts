import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Activity } from '../core/models';
import { ScienceService } from '../core/science.service';
import { FindingsComponent } from './findings';
import { IconComponent } from './icon';

const SOURCE = { officiel: 'temps officiel', puce: 'temps puce', montre: 'temps de la montre' } as const;

/** « Bilan de la course » sur la fiche d'une sortie classée course (core/run-review.ts, raceReview) */
@Component({
  selector: 'app-race-review',
  imports: [FindingsComponent, IconComponent, RouterLink],
  template: `
    @if (view(); as v) {
      <section class="card">
        <span class="label">Bilan de la course</span>
        <div class="head">
          <b class="time">{{ v.r.headline }}</b>
          <small class="muted">{{ source[v.r.timeSource] }}</small>
        </div>
        <ul class="facts">
          @if (v.r.record; as rec) {
            <li [class.best]="rec.best">@if (rec.best) {<app-icon name="trophy" />}{{ rec.text }}</li>
          }
          @if (v.r.predicted; as p) { <li>{{ p.text }}</li> }
          @if (v.r.level) { <li>{{ v.r.level }}</li> }
        </ul>
        @if (v.goal; as g) {
          <a class="more" [routerLink]="['/courses', g.id]" [queryParams]="{ partie: 'bilan' }">Bilan complet de {{ g.name }} : km par km, face au plan <app-icon name="arrow" /></a>
        }
        <details class="fold-row">
          <summary>Le détail du bilan<span class="muted">gestion, effort, récupération</span><app-icon name="plus" /></summary>
          <div class="why">
        <app-findings [keep]="v.r.keep" [fix]="v.r.fix" />
        @if (v.r.effort) {
          <p class="small"><b>Effort de la course</b> : {{ v.r.effort }}. Il compte dans tes qualités, à part de l'entraînement
            (une course teste ce que tu as construit).</p>
        }
        <p class="small">{{ v.r.recovery }}.</p>
        <details class="method">
          <summary>Méthode</summary>
          <p>Temps : officiel s'il est saisi, sinon le temps puce du bilan, sinon la montre. Record : face à tes courses d'avant sur la
            même distance (route) ; en trail, face à la dernière fois sur le même parcours (même départ, distance et D+ voisins). Prédiction : le chrono que donnaient tes modèles la veille (route, du 5 km à 50 km, sans la montre) ;
            un écart que les conditions (chaleur, vent, dénivelé, altitude) expliquent n'est pas compté contre toi. Gestion : allure de
            la deuxième moitié face à la première (ajustée à la pente en trail) ; départ trop rapide au-delà de 3 % sur route, en trail
            de 8 % jusqu'à 3 h, 15 % jusqu'à 8 h, 20 % au-delà (la fatigue, la nuit et le terrain ralentissent même les meilleurs).
            Dérive de la FC : sur route seulement. Récupération : 7 jours jusqu'à 12 km, 10 jusqu'à 25, 21 jusqu'à 45, davantage en ultra.</p>
        </details>
          </div>
        </details>
      </section>
    }
  `,
  styles: `
    .card { display: grid; gap: 0.6rem; }
    .why { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.7rem; }
    .fold-row { margin-bottom: -0.6rem; }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.6rem; }
    .time { font-family: var(--font-display); font-stretch: var(--display-stretch); font-size: 1.5rem; }
    .facts { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-size: 0.92rem; }
    .facts li { display: flex; align-items: center; gap: 0.35rem; }
    .facts li.best { color: var(--accent-text); font-weight: 600; }
    .facts app-icon { width: 1rem; height: 1rem; }
    .small { margin: 0; font-size: 0.88rem; }
    .more { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.9rem; }
    .more app-icon { width: 0.9rem; height: 0.9rem; }
  `,
})
export class RaceReviewComponent {
  private readonly sci = inject(ScienceService);
  readonly activity = input.required<Activity>();
  protected readonly source = SOURCE;
  protected readonly view = computed(() => {
    const x = this.sci.raceReview(this.activity());
    return x ? { r: x.review, goal: x.goal } : null;
  });
}
