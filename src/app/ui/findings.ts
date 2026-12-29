import { Component, input } from '@angular/core';
import { ReviewFinding } from '../core/plan-review';
import { IconComponent } from './icon';

/** « À garder » / « À corriger » : constats d'une sortie ou d'une course, chacun avec le chiffre qui le prouve */
@Component({
  selector: 'app-findings',
  imports: [IconComponent],
  template: `
    @if (keep().length || fix().length) {
      <div class="review">
        @if (keep().length) {
          <div>
            <span class="sub good"><app-icon name="check" />À garder</span>
            <ul>
              @for (f of keep(); track f.id) { <li><b>{{ f.text }}</b><small class="muted">{{ f.proof }}</small></li> }
            </ul>
          </div>
        }
        @if (fix().length) {
          <div>
            <span class="sub fix"><app-icon name="warning" />À corriger</span>
            <ul>
              @for (f of fix(); track f.id) { <li><b>{{ f.text }}</b><small class="muted">{{ f.proof }}</small></li> }
            </ul>
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host:empty { display: none; }
    .review { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.25rem; }
    .sub { display: inline-flex; align-items: center; gap: 0.3rem; font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .sub app-icon { width: 0.95rem; height: 0.95rem; }
    .sub.good { color: var(--good); }
    .sub.fix { color: var(--amber); }
    ul { list-style: none; margin: 0.3rem 0 0; padding: 0; display: grid; gap: 0.4rem; }
    li { font-size: 0.9rem; }
    small { display: block; font-size: 0.8rem; }
  `,
})
export class FindingsComponent {
  readonly keep = input<ReviewFinding[]>([]);
  readonly fix = input<ReviewFinding[]>([]);
}
