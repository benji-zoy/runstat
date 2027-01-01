import { Component, computed, input } from '@angular/core';
import { frameAt, toPath } from '../../engine/compare/geo';

const SIZE = 64, PAD = 5;

/** Petit dessin d'un tracé, sans fond de carte (point = départ) ; décoratif, le texte à côté dit l'essentiel. */
@Component({
  selector: 'app-route-shape',
  template: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <polyline [attr.points]="shape().points" />
      <circle [attr.cx]="shape().start[0]" [attr.cy]="shape().start[1]" r="3.2" />
    </svg>
  `,
  styles: `
    :host { display: block; flex: none; width: 64px; }
    svg { display: block; width: 100%; height: auto; }
    polyline { fill: none; stroke: var(--accent-text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    circle { fill: var(--text-primary); }
  `,
})
export class RouteShapeComponent {
  readonly route = input.required<[number, number][]>();

  protected readonly shape = computed(() => {
    const route = this.route();
    const { x, y } = toPath(frameAt(route[0][0], route[0][1]), route);
    const [x0, x1, y0, y1] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
    const k = (SIZE - 2 * PAD) / Math.max(x1 - x0, y1 - y0, 1);
    const at = (i: number) => [SIZE / 2 + (x[i] - (x0 + x1) / 2) * k, SIZE / 2 - (y[i] - (y0 + y1) / 2) * k].map((v) => Math.round(v * 10) / 10);
    return { points: x.map((_, i) => at(i).join(',')).join(' '), start: at(0) };
  });
}
