import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { IconComponent } from './icon';

/** En-tête des pages de saisie d'une sortie (type, ressenti) : retour à sa fiche, titre ; dit si la sortie n'existe pas */
@Component({
  selector: 'app-run-entry-head',
  imports: [RouterLink, IconComponent],
  template: `
    @if (activity(); as a) {
      <a class="back" [routerLink]="['/sortie', id()]" replaceUrl><app-icon name="back" />{{ a.name || 'Sortie' }}</a>
      <header class="page-head">
        <h1>{{ heading() }}</h1>
        <p class="lede">{{ lede() }}</p>
      </header>
    } @else {
      <div class="card missing">
        <p>Cette sortie n'existe pas (ou plus) dans tes données.</p>
        <a class="btn" routerLink="/journal">Ouvrir le journal</a>
      </div>
    }
  `,
  styles: `
    .back { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin-top: 1rem; color: var(--accent-text); font-weight: 600; font-size: 0.95rem; text-decoration: none; }
    .page-head { margin-top: 0.5rem; }
    .missing { display: grid; gap: 0.75rem; justify-items: start; margin-top: 1.5rem; }
  `,
})
export class RunEntryHeadComponent {
  readonly id = input.required<string>();
  readonly heading = input.required<string>();
  readonly lede = input('');
  private readonly store = inject(DataService);
  protected readonly activity = computed(() => this.store.activities().find((a) => a.id === this.id()) ?? null);
}
