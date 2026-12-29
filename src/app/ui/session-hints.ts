import { Component, computed, inject, input } from '@angular/core';
import type { PlannedSession } from '../core/models';
import { ScienceService } from '../core/science.service';
import { IconComponent } from './icon';

/** Sous une séance à venir : paire conseillée et météo. Rien quand on ne sait pas. */
@Component({
  selector: 'app-session-hints',
  imports: [IconComponent],
  template: `
    @if (shoe(); as s) {
      <span class="hint"><app-icon name="shoe" /><span class="sr-only">Paire conseillée : </span>{{ s.name }}{{ s.worn ? ' (à remplacer)' : '' }}</span>
    }
    @if (weather(); as w) {
      <span class="hint" [class.warn]="w.warn"><app-icon [name]="w.icon" />{{ w.text }}{{ w.better ? '. ' + w.better : '' }}</span>
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; gap: 0.15rem 0.9rem; }
    :host:empty { display: none; }
    .hint { display: inline-flex; align-items: flex-start; gap: 0.35rem; font-size: var(--fs-s); color: var(--text-secondary); }
    app-icon { flex: none; margin-top: 0.1em; }
    .hint.warn { color: var(--warning); }
  `,
})
export class SessionHintsComponent {
  readonly session = input.required<PlannedSession>();
  private readonly sci = inject(ScienceService);
  protected readonly shoe = computed(() => this.sci.shoeFor(this.session()));
  protected readonly weather = computed(() => this.sci.weatherFor(this.session()));
}
