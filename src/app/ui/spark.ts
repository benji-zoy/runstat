import { Component, computed, input } from '@angular/core';
import { Spark } from '../core/answers';

const W = 80, H = 40, PAD = 4;

/** Petite courbe sans axes d'une réponse, avec la zone habituelle en fond ; décorative, le texte à côté dit la même chose. */
@Component({
  selector: 'app-spark',
  template: `
    @if (shape(); as s) {
      <svg viewBox="0 0 80 40" aria-hidden="true">
        @if (s.band; as b) {
          <rect x="0" width="80" [attr.y]="b.y" [attr.height]="b.h" rx="2" />
        }
        <polyline [attr.points]="s.points" [attr.stroke]="spark().color" />
        <circle [attr.cx]="s.end[0]" [attr.cy]="s.end[1]" r="2.6" [attr.fill]="spark().color" />
      </svg>
    }
  `,
  styles: `
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; overflow: visible; }
    rect { fill: var(--surface-2); }
    polyline { fill: none; stroke-width: 1.8; stroke-linejoin: round; stroke-linecap: round; }
  `,
})
export class SparkComponent {
  readonly spark = input.required<Spark>();

  protected readonly shape = computed(() => {
    const { values, band } = this.spark();
    const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
    if (pts.length < 2) return null;
    const all = [...pts.map((p) => p.v), ...(band ?? [])];
    const min = Math.min(...all), span = Math.max(...all) - min;
    const y = (v: number) => (span ? H - PAD - ((v - min) / span) * (H - 2 * PAD) : H / 2);
    const [i0, n] = [pts[0].i, pts.at(-1)!.i - pts[0].i];
    const xy = pts.map((p) => [PAD + ((p.i - i0) / n) * (W - 2 * PAD), y(p.v)].map((c) => Math.round(c * 10) / 10));
    return { points: xy.map((p) => p.join(',')).join(' '), end: xy.at(-1)!, band: band ? { y: y(band[1]), h: y(band[0]) - y(band[1]) } : null };
  });
}
