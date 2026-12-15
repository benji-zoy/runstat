import { Component, computed, input } from '@angular/core';
import { StepBlock } from '../core/plan-view';

/** Couleur d'un niveau d'intensité (1 facile → 5 très intense) */
const LEVEL_COLOR = ['var(--series-1)', 'var(--series-3)', 'var(--accent-fill)', 'var(--amber)', 'var(--bad)'];
const LEVEL_LABEL = ['Z1 facile', 'Z2 endurance', 'Z3 tempo', 'Z4 seuil', 'Z5 VMA'];
const REST_COLOR = 'color-mix(in srgb, var(--neutral) 60%, transparent)';

let uid = 0;

/**
 * Graphique d'une séance structurée : un bloc par étape, largeur = durée, hauteur et couleur = intensité ; les
 * récupérations entre deux répétitions en gris, plus basses. Avec `done` : le prévu en pointillés, le réalisé en blocs
 * pleins sur le même axe, hachurés quand ils sont hors de la cible.
 */
@Component({
  selector: 'app-plan-blocks',
  template: `
    <svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" [attr.aria-label]="aria()">
      <defs>
        <pattern [attr.id]="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="3" height="6" class="hatch" />
        </pattern>
      </defs>
      @for (b of doneLayout(); track $index) {
        <rect [attr.x]="b.x" [attr.y]="100 - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [style.fill]="b.color" />
        @if (b.off) {
          <rect [attr.x]="b.x" [attr.y]="100 - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [attr.fill]="'url(#' + hatch + ')'" />
        }
      }
      @for (b of layout(); track $index) {
        @if (done()) {
          <rect class="planned" [attr.x]="b.x + 0.5" [attr.y]="100.5 - b.h" [attr.width]="b.w - 1" [attr.height]="b.h - 1" rx="2" [style.stroke]="b.color" vector-effect="non-scaling-stroke" />
        } @else {
          <rect [attr.x]="b.x" [attr.y]="100 - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [style.fill]="b.color" />
        }
      }
    </svg>
    <div class="axis"><span>0</span><span>{{ totalLabel() }}</span></div>
    <div class="legend">
      @if (done()) {
        <span><i class="dash"></i>prévu</span>
        <span><i [style.background]="'var(--text-secondary)'"></i>réalisé</span>
        @if (hasOff()) { <span><i class="off"></i>hors cible</span> }
      }
      @for (l of levels(); track l) {
        <span><i [style.background]="color(l)"></i>{{ label(l) }}</span>
      }
      @if (hasRest()) { <span><i class="rest"></i>récup</span> }
    </div>
  `,
  styles: `
    :host { display: grid; gap: 0.3rem; }
    svg { width: 100%; height: 88px; display: block; overflow: visible; }
    .planned { fill: none; stroke-width: 1.5; stroke-dasharray: 4 3; }
    .hatch { fill: var(--bg); opacity: 0.55; }
    .axis { display: flex; justify-content: space-between; font-family: var(--font-mono); font-size: 0.7rem; color: var(--text-muted); }
    .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; font-size: 0.75rem; color: var(--text-secondary); }
    .legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
    .legend i { width: 10px; height: 10px; border-radius: 2px; }
    .legend i.rest { background: var(--neutral); opacity: 0.6; }
    .legend i.dash { border: 1.5px dashed var(--text-secondary); }
    .legend i.off { background: repeating-linear-gradient(45deg, var(--amber) 0 3px, var(--bg) 3px 5px); }
  `,
})
export class PlanBlocksComponent {
  readonly blocks = input.required<StepBlock[]>();
  /** Déroulé réalisé (même format), dessiné sous le prévu */
  readonly done = input<StepBlock[] | null>(null);

  protected readonly hatch = `hatch-${++uid}`;
  private readonly sum = (list: StepBlock[]) => list.reduce((t, b) => t + b.sec, 0);
  private readonly total = computed(() => Math.max(this.sum(this.blocks()), this.sum(this.done() ?? [])));

  private place(list: StepBlock[]) {
    const total = this.total() || 1;
    const gap = list.length > 1 ? 1 : 0;
    let x = 0;
    return list.map((b) => {
      const w = Math.max(1, (b.sec / total) * 300 - gap);
      const out = { x, w, h: b.rest ? 12 : 14 + (b.level - 1) * 20, color: b.rest ? REST_COLOR : LEVEL_COLOR[b.level - 1], off: !!b.off };
      x += w + gap;
      return out;
    });
  }
  protected readonly layout = computed(() => this.place(this.blocks()));
  protected readonly doneLayout = computed(() => (this.done() ? this.place(this.done()!) : []));
  private readonly all = computed(() => [...this.blocks(), ...(this.done() ?? [])]);
  protected readonly levels = computed(() => [...new Set(this.all().filter((b) => !b.rest).map((b) => b.level))].sort());
  protected readonly hasRest = computed(() => this.all().some((b) => b.rest));
  protected readonly hasOff = computed(() => (this.done() ?? []).some((b) => b.off));
  protected readonly totalLabel = computed(() => `${Math.round(this.total() / 60)} min`);
  protected readonly aria = computed(
    () =>
      `Étapes de la séance : ${this.blocks().map((b) => b.label).join(', ')}` +
      (this.done() ? `. Réalisé : ${this.done()!.filter((b) => !b.rest && b.level >= 3).length} blocs de travail` : ''),
  );
  protected color = (l: number) => LEVEL_COLOR[l - 1];
  protected label = (l: number) => LEVEL_LABEL[l - 1];
}
