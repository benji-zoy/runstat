import { Component, computed, input } from '@angular/core';
import { StepBlock } from '../core/plan-view';

/** Couleur d'un niveau d'intensité (1 facile → 5 très intense) */
const LEVEL_COLOR = ['var(--series-1)', 'var(--series-3)', 'var(--accent-fill)', 'var(--amber)', 'var(--bad)'];
const LEVEL_LABEL = ['Z1 facile', 'Z2 endurance', 'Z3 tempo', 'Z4 seuil', 'Z5 VMA'];

/**
 * Graphique d'une séance structurée : un bloc par étape, largeur = durée, hauteur et couleur = intensité ; les
 * récupérations entre deux répétitions en gris, plus basses.
 */
@Component({
  selector: 'app-plan-blocks',
  template: `
    <svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" [attr.aria-label]="aria()">
      @for (b of layout(); track $index) {
        <rect [attr.x]="b.x" [attr.y]="100 - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [style.fill]="b.color" />
      }
    </svg>
    <div class="axis"><span>0</span><span>{{ totalLabel() }}</span></div>
    <div class="legend">
      @for (l of levels(); track l) {
        <span><i [style.background]="color(l)"></i>{{ label(l) }}</span>
      }
      @if (hasRest()) { <span><i class="rest"></i>récup</span> }
    </div>
  `,
  styles: `
    :host { display: grid; gap: 0.3rem; }
    svg { width: 100%; height: 88px; display: block; }
    .axis { display: flex; justify-content: space-between; font-family: var(--font-mono); font-size: 0.7rem; color: var(--text-muted); }
    .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; font-size: 0.75rem; color: var(--text-secondary); }
    .legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
    .legend i { width: 10px; height: 10px; border-radius: 2px; }
    .legend i.rest { background: var(--neutral); opacity: 0.6; }
  `,
})
export class PlanBlocksComponent {
  readonly blocks = input.required<StepBlock[]>();

  private readonly total = computed(() => this.blocks().reduce((t, b) => t + b.sec, 0));
  protected readonly layout = computed(() => {
    const total = this.total() || 1;
    const gap = this.blocks().length > 1 ? 1 : 0;
    let x = 0;
    return this.blocks().map((b) => {
      const w = Math.max(1, (b.sec / total) * 300 - gap);
      const out = { x, w, h: b.rest ? 12 : 14 + (b.level - 1) * 20, color: b.rest ? 'color-mix(in srgb, var(--neutral) 60%, transparent)' : LEVEL_COLOR[b.level - 1] };
      x += w + gap;
      return out;
    });
  });
  protected readonly levels = computed(() => [...new Set(this.blocks().filter((b) => !b.rest).map((b) => b.level))].sort());
  protected readonly hasRest = computed(() => this.blocks().some((b) => b.rest));
  protected readonly totalLabel = computed(() => `${Math.round(this.total() / 60)} min`);
  protected readonly aria = computed(() => `Étapes de la séance : ${this.blocks().map((b) => b.label).join(', ')}`);
  protected color = (l: number) => LEVEL_COLOR[l - 1];
  protected label = (l: number) => LEVEL_LABEL[l - 1];
}
