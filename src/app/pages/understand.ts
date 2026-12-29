import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AnswersService } from '../core/answers';
import { QUESTIONS } from '../core/topics';
import { IconComponent } from '../ui/icon';
import { SparkComponent } from '../ui/spark';

/** Comprendre : cinq questions, une réponse chacune ; la carte ouvre la question avec ses analyses. */
@Component({
  selector: 'app-understand',
  imports: [RouterLink, IconComponent, SparkComponent],
  template: `
    <header class="page-head">
      <h1>Comprendre</h1>
      <p class="lede">Cinq questions, une réponse chacune.</p>
    </header>

    <div class="cards">
      @for (q of questions; track q.id) {
        @let a = answers.answer(q.id);
        <a class="card question" [routerLink]="'/comprendre/' + q.id">
          <div class="text">
            <h2>{{ q.question }}</h2>
            <span class="answer" [class.warning]="a.warning" [class.unknown]="!a.known">{{ a.title }}</span>
            <span class="reason">{{ a.reason }}</span>
          </div>
          @if (a.spark; as s) { <app-spark [spark]="s" /> }
        </a>
      }
      <a class="card all" routerLink="/comprendre/analyses">
        <app-icon name="list" />
        <div class="text">
          <b>Toutes les analyses</b>
          <span class="reason">Chaque graphique, sans passer par les questions</span>
        </div>
        <app-icon name="arrow" />
      </a>
    </div>
  `,
  styles: `
    .cards { display: grid; gap: 0.9rem; margin-top: 1.25rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); }
    .card { display: grid; align-items: center; gap: 1rem; color: inherit; text-decoration: none; }
    .card:focus-visible { outline-offset: 3px; }
    .question { grid-template-columns: minmax(0, 1fr) auto; }
    .text { display: grid; gap: 0.3rem; min-width: 0; }
    h2 { font: 400 var(--fs-m) var(--font-body); font-stretch: normal; text-transform: none; color: var(--text-muted); }
    .answer {
      font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: var(--fs-2xl);
      line-height: 1.1; text-wrap: balance;
    }
    .answer.warning { color: var(--warning); }
    .answer.unknown { color: var(--text-secondary); font-size: var(--fs-xl); }
    .reason { color: var(--text-secondary); font-size: var(--fs-m); line-height: 1.35; }
    app-spark { width: 5.5rem; }
    .all { grid-template-columns: auto minmax(0, 1fr) auto; background: var(--surface-2); }
  `,
})
export class UnderstandPage {
  protected readonly answers = inject(AnswersService);
  protected readonly questions = QUESTIONS;
}
