import { Component, computed, input } from '@angular/core';
import { LoadCheck } from '../core/plan-checks';
import { IconComponent } from './icon';

/** Alertes de charge d'un plan (core/plan-checks.ts) : une ligne, le détail replié ; `open` : tout montrer (aperçu d'un import) */
@Component({
  selector: 'app-plan-alerts',
  imports: [IconComponent],
  template: `
    @if (checks().length) {
      <details [open]="open()" [class.info]="!fixes()">
        <summary><app-icon name="warning" /><span>{{ checks()[0].title }}{{ more() }}</span></summary>
        <ul>
          @for (c of checks(); track c.title) {
            <li>
              @if (checks().length > 1) { <b>{{ c.title }}</b> }
              <span>{{ c.text }}</span>
              @if (c.ask; as a) { <span class="ask">À demander à l'IA : « {{ a }} »</span> }
            </li>
          }
        </ul>
      </details>
    }
  `,
  styles: `
    :host:empty { display: none; }
    details { border-left: 3px solid var(--warning); border-radius: var(--radius-s); background: var(--surface-2); padding: 0 0.8rem; font-size: var(--fs-m); }
    details.info { border-left-color: var(--border); }
    summary { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; font-weight: 600; cursor: pointer; --icon: 1.1rem; }
    summary app-icon { flex: none; color: var(--warning); }
    .info summary app-icon { color: var(--text-muted); }
    ul { list-style: none; margin: 0; padding: 0 0 0.7rem; display: grid; gap: 0.7rem; }
    li { display: grid; gap: 0.15rem; line-height: 1.45; }
    .ask { color: var(--text-secondary); }
  `,
})
export class PlanAlertsComponent {
  readonly checks = input.required<LoadCheck[]>();
  readonly open = input(false);
  protected readonly fixes = computed(() => this.checks().filter((c) => c.level !== 'info').length);
  protected readonly more = computed(() => {
    const n = this.checks().length - 1;
    return n ? `, et ${n} autre${n > 1 ? 's points' : ' point'} à voir` : '';
  });
}
