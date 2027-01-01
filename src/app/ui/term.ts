import { Component, input } from '@angular/core';
import type { Term } from '../core/plain-words';
import { IconComponent } from './icon';

let count = 0;

/**
 * Terme technique expliqué au toucher : `<app-term [term]="TERMS.hrv">VFC 62 ms</app-term>`. API popover native : doigt, clavier
 * (Entrée, Échap, le focus revient au bouton) et lecteur d'écran (le focus entre dans l'explication, qui est lue).
 */
@Component({
  selector: 'app-term',
  imports: [IconComponent],
  template: `
    <button type="button" aria-haspopup="dialog" [attr.popovertarget]="id"><span><ng-content /></span><app-icon name="info" /></button>
    <div popover role="dialog" tabindex="-1" autofocus [id]="id" [attr.aria-labelledby]="id + '-t'" [attr.aria-describedby]="id + '-d'">
      <b [id]="id + '-t'">{{ term().title }}</b>
      <p [id]="id + '-d'">{{ term().text }}</p>
      <button type="button" class="btn" [attr.popovertarget]="id" popovertargetaction="hide">Fermer</button>
    </div>
  `,
  styles: `
    :host { display: inline-block; }
    button:not(.btn) {
      display: inline-flex; align-items: center; gap: 0.3rem; min-height: 24px; padding: 0; border: 0; background: none;
      font: inherit; letter-spacing: inherit; text-transform: inherit; text-align: left; color: inherit; cursor: pointer;
    }
    button:not(.btn):hover { color: var(--text-primary); }
    app-icon { flex: none; --icon: 1em; }
    [popover] {
      width: min(22rem, calc(100vw - 2rem)); padding: 1rem 1.1rem; border: 1px solid var(--border); border-radius: var(--radius);
      background: var(--surface-1); color: var(--text-primary); box-shadow: var(--shadow-lift);
      font: 400 var(--fs-m)/1.5 var(--font-body); letter-spacing: 0; text-transform: none; outline: none;
    }
    [popover]::backdrop { background: rgb(0 0 0 / 0.4); }
    p { margin: 0.35rem 0 0.9rem; color: var(--text-secondary); }
  `,
})
export class TermComponent {
  readonly term = input.required<Term>();
  protected readonly id = `terme-${++count}`;
}
