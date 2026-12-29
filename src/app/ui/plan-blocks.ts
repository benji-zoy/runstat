import { Component, computed, input } from '@angular/core';
import { clock, num } from '../core/format';
import { Slot } from '../core/plan-slots';

/** Couleur d'un niveau d'intensité (1 facile → 5 très intense), adoucie par le style ; Z1 et Z2 ne diffèrent que par la hauteur */
const LEVEL_COLOR = ['var(--series-1)', 'var(--series-1)', 'var(--series-3)', 'var(--amber)', 'var(--series-4)'];
const LEVEL_LABEL = ['Z1-Z2 facile', 'Z1-Z2 facile', 'Z3 tempo', 'Z4 seuil', 'Z5 VMA'];
/** Écart écrit sous la case à partir de 30 s, ou de 100 m et 5 % pour une étape en distance */
const DELTA_SEC = 30;
const DELTA_M = 100;
/** Part de la largeur en deçà de laquelle une case ne porte pas de texte */
const LABEL_SHARE = 0.12;

type Look = { level: number; rest: boolean };
/** Hauteur (%) : Z1 14 → Z5 94, récupération 12 */
const heightOf = (b: Look) => (b.rest ? 12 : 14 + (b.level - 1) * 20);
const colorOf = (b: Look) => (b.rest ? 'var(--neutral)' : LEVEL_COLOR[b.level - 1]);

/**
 * Graphique d'une séance structurée : une case par étape prévue (largeur = durée, la plus longue du prévu et du fait ; hauteur
 * et couleur = intensité). Avec `compare`, le prévu en clair, le fait posé dedans, et en plus soutenu ce qui dépasse le prévu
 * (plus long ou plus intense). Les cases s'élargissent : la largeur totale n'est pas une échelle de temps exacte.
 */
@Component({
  selector: 'app-plan-blocks',
  template: `
    <div class="plot" role="img" [attr.aria-label]="aria()">
      <div class="row bars">
        @for (s of view(); track $index) {
          <div class="slot" [style.flex-grow]="s.grow" [title]="s.title">
            @if (s.planned; as p) { <i [class]="compare() ? 'ghost' : 'fill'" [style.--c]="p.color" [style.height.%]="p.h" [style.width.%]="p.w"></i> }
            @for (d of s.parts; track $index) {
              <i [class]="d.over ? 'over' : 'fill'" [class.next]="d.x > 0" [style.--c]="d.color" [style.height.%]="d.h" [style.left.%]="d.x" [style.width.%]="d.w">
                @if (d.high) { <b [style.height.%]="d.high"></b> }
              </i>
            }
            @if (s.off) { <em></em> }
          </div>
        }
      </div>
      @if (compare()) {
        <div class="row texts">
          @for (s of view(); track $index) {
            <span [style.flex-grow]="s.grow">@if (s.text) { {{ s.text }}@if (s.delta) { <small>{{ s.delta }}</small> } }</span>
          }
        </div>
      }
    </div>
    @if (!bare()) {
    <div class="total">{{ total() }}</div>
    <div class="legend">
      @if (compare()) {
        <span><i class="ghost-key"></i>prévu</span>
        <span><i class="fill-key"></i>fait</span>
        @if (hasOver()) { <span><i class="over-key"></i>en plus du prévu</span> }
        @if (hasOff()) { <span><i class="off-key"></i>hors cible</span> }
      }
      @for (l of levels(); track l.label) { <span><i class="fill-key" [style.--c]="l.color"></i>{{ l.label }}</span> }
      @if (hasRest()) { <span><i class="fill-key" style="--c: var(--neutral)"></i>récup</span> }
    </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 0.4rem; }
    .row { display: flex; gap: 2px; }
    .bars { height: var(--bars-h, 104px); padding-bottom: 8px; }
    .slot { position: relative; flex: 0 1 0; min-width: 4px; }
    .slot > i { position: absolute; bottom: 0; left: 0; box-sizing: border-box; border-radius: var(--radius-s); overflow: hidden; }
    .fill, .fill-key { background: color-mix(in srgb, var(--c, var(--text-muted)) 80%, var(--surface-1)); }
    .ghost, .ghost-key { background: color-mix(in srgb, var(--c, var(--text-muted)) 14%, transparent); border: 1px solid color-mix(in srgb, var(--c, var(--text-muted)) 50%, transparent); }
    .over, .over-key, .slot b { background: color-mix(in srgb, var(--c, var(--text-muted)) 65%, var(--text-primary)); }
    /* Filet entre deux morceaux d'une même case */
    .slot > i.next { border-left: 2px solid var(--surface-1); }
    .slot b { position: absolute; inset: 0 0 auto; }
    .slot em { position: absolute; bottom: -8px; left: 50%; width: 5px; height: 5px; margin-left: -2.5px; border-radius: 50%; background: var(--amber); }
    .texts span { flex: 0 1 0; min-width: 4px; overflow: visible; white-space: nowrap; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--text-secondary); }
    .texts small { display: block; font-size: inherit; color: var(--text-primary); }
    .total { font-size: var(--fs-xs); color: var(--text-secondary); }
    .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; font-size: var(--fs-xs); color: var(--text-secondary); }
    .legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
    .legend i { width: 11px; height: 11px; border-radius: 4px; box-sizing: border-box; }
    .legend i.off-key { width: 5px; height: 5px; border-radius: 50%; background: var(--amber); }
  `,
})
export class PlanBlocksComponent {
  readonly slots = input.required<Slot[]>();
  /** Durée des sorties faites (s), même quand leurs blocs ne sont pas lus */
  readonly doneSec = input<number | null>(null);
  /** Barres seules, sans total ni légende (Aujourd'hui) */
  readonly bare = input(false);

  /** Le fait est connu bloc par bloc : prévu en clair, fait par-dessus */
  protected readonly compare = computed(() => this.slots().some((s) => s.parts.length));

  protected readonly view = computed(() => {
    const widths = this.slots().map((s) => Math.max(1, s.planned?.sec ?? 0, s.parts.reduce((t, p) => t + p.size, 0)));
    const total = widths.reduce((a, b) => a + b, 0);
    return this.slots().map((s, i) => {
      const w = widths[i];
      const p = s.planned;
      const ph = p ? heightOf(p) : 0;
      let x = 0;
      const parts = s.parts.map((d) => {
        const h = heightOf(d);
        const out = { x, w: (100 * d.size) / w, h, color: colorOf(d), over: d.over, high: p && !d.over && h > ph ? (100 * (h - ph)) / h : 0 };
        x += out.w;
        return out;
      });
      const dm = p?.m ? s.m - p.m : 0;
      const ds = p ? s.sec - p.sec : 0;
      const delta = !p || !s.parts.length ? '' : p.m
        ? Math.abs(dm) >= DELTA_M && Math.abs(dm) >= 0.05 * p.m ? `${dm > 0 ? '+' : '−'}${num(Math.abs(dm))} m` : ''
        : Math.abs(ds) >= DELTA_SEC ? `${ds > 0 ? '+' : '−'}${clock(Math.abs(ds))}` : '';
      const text = s.parts.length ? clock(s.sec) : 'non fait';
      return {
        grow: w,
        planned: p ? { h: ph, w: (100 * p.sec) / w, color: colorOf(p) } : null,
        parts,
        off: s.off,
        text: w / total >= LABEL_SHARE ? text : '',
        delta,
        title: `${p ? p.label : 'En plus du prévu'}${this.compare() ? ` : ${text}${delta ? ` (${delta})` : ''}` : ''}`,
      };
    });
  });

  private readonly looks = computed<Look[]>(() => this.slots().flatMap((s): Look[] => [...(s.planned ? [s.planned] : []), ...s.parts]));
  protected readonly levels = computed(() => {
    const seen = [...new Set(this.looks().filter((b) => !b.rest).map((b) => Math.max(2, b.level)))].sort();
    return seen.map((l) => ({ label: LEVEL_LABEL[l - 1], color: LEVEL_COLOR[l - 1] }));
  });
  protected readonly hasRest = computed(() => this.looks().some((b) => b.rest));
  protected readonly hasOff = computed(() => this.slots().some((s) => s.off));
  protected readonly hasOver = computed(() => this.view().some((s) => s.parts.some((d) => d.over || d.high > 0)));
  protected readonly total = computed(() => {
    const planned = this.slots().reduce((t, s) => t + (s.planned?.sec ?? 0), 0);
    const done = this.doneSec();
    return `Prévu ≈ ${Math.round(planned / 60)} min${done ? ` · fait ${Math.round(done / 60)} min` : ''}`;
  });
  protected readonly aria = computed(() => `Étapes de la séance : ${this.view().map((s) => s.title).join(', ')}. ${this.total()}`);
}
