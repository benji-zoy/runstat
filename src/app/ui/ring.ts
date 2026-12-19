import { Component, computed, input } from '@angular/core';

/**
 * Anneau qui se remplit (séances de la semaine, km, complétion d'une séance) : valeur face à un maximum, texte au centre.
 * Se remplit à sa première apparition (déplacement : désactivé par « Réduire les animations », `--move` à 0).
 * Couleur : une variable CSS (`var(--accent-fill)`, `var(--series-1)`…).
 */
@Component({
  selector: 'app-ring',
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 100 100" role="img" [attr.aria-label]="aria()">
      <circle class="track" cx="50" cy="50" [attr.r]="r()" [attr.stroke-width]="thickness()" />
      @if (frac() > 0) {
        <circle class="fill" cx="50" cy="50" [attr.r]="r()" [attr.stroke-width]="thickness()" [style.stroke]="color()"
          [attr.stroke-dasharray]="circ()" [style.--off]="circ() * (1 - frac())" [style.--circ]="circ()" />
      }
      <text x="50" y="50" class="center" [class.long]="text().length > 3">{{ text() }}</text>
    </svg>
    @if (label()) {
      <span class="label">{{ label() }}</span>
    }
    @if (sub()) {
      <span class="sub">{{ sub() }}</span>
    }
  `,
  styles: `
    :host { display: inline-grid; justify-items: center; gap: 0.15rem; text-align: center; }
    svg { display: block; overflow: visible; }
    .track { fill: none; stroke: var(--surface-3); }
    .fill {
      fill: none; stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%;
      stroke-dashoffset: var(--off);
      animation: ring-fill calc(var(--dur-long) * 1.6 * var(--move)) var(--ease-arrivee) backwards;
      transition: stroke-dashoffset var(--dur-long) var(--ease-arrivee);
    }
    @keyframes ring-fill { from { stroke-dashoffset: var(--circ); } }
    .center {
      fill: var(--text-primary); text-anchor: middle; dominant-baseline: central;
      font-family: var(--font-mono); font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums;
    }
    .center.long { font-size: 19px; }
    .label { font-size: var(--fs-s); font-weight: 600; }
    .sub { font-size: var(--fs-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
  `,
})
export class RingComponent {
  readonly value = input.required<number>();
  readonly max = input.required<number>();
  /** Texte au centre (sinon la valeur) */
  readonly center = input<string | null>(null);
  readonly label = input<string>('');
  readonly sub = input<string>('');
  readonly color = input<string>('var(--accent)');
  readonly size = input<number>(72);
  readonly thickness = input<number>(10);

  protected readonly r = computed(() => 50 - this.thickness() / 2);
  protected readonly circ = computed(() => 2 * Math.PI * this.r());
  protected readonly frac = computed(() => (this.max() > 0 ? Math.min(1, Math.max(0, this.value() / this.max())) : 0));
  protected readonly text = computed(() => this.center() ?? String(Math.round(this.value())));
  protected readonly aria = computed(() => `${this.label() || 'Progression'} : ${Math.round(this.value())} sur ${Math.round(this.max())}`);
}
