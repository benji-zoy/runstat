import { Component, computed, input } from '@angular/core';
import { StepBlock } from '../core/plan-view';

/** Couleur d'un niveau d'intensité (1 facile → 5 très intense) */
const LEVEL_COLOR = ['var(--series-1)', 'var(--series-3)', 'var(--accent-fill)', 'var(--amber)', 'var(--bad)'];
const LEVEL_LABEL = ['Z1 facile', 'Z2 endurance', 'Z3 tempo', 'Z4 seuil', 'Z5 VMA'];
const REST_COLOR = 'color-mix(in srgb, var(--neutral) 60%, transparent)';

let uid = 0;

/**
 * Graphique d'une séance structurée : un bloc par étape, largeur = durée, hauteur et couleur = intensité ; les
 * récupérations entre deux répétitions en gris, plus basses. Avec `done`, une jauge sur le même axe de temps : le prévu
 * en transparence (la jauge vide), le réalisé qui la remplit en plein ; ce qui dépasse le prévu (plus intense, plus long)
 * est hachuré et un trait garde la hauteur de la barre prévue. Bloc hors de la cible : souligné sous l'axe.
 */
@Component({
  selector: 'app-plan-blocks',
  template: `
    <svg [attr.viewBox]="'0 0 300 ' + (H + 6)" preserveAspectRatio="none" role="img" [attr.aria-label]="aria()">
      @if (done()) {
        <defs>
          <clipPath [attr.id]="id + '-in'">
            @for (b of layout(); track $index) { <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w + 1" [attr.height]="b.h" /> }
          </clipPath>
          <mask [attr.id]="id + '-out'" maskUnits="userSpaceOnUse" x="0" y="0" width="300" [attr.height]="H">
            <rect width="300" [attr.height]="H" fill="white" />
            @for (b of layout(); track $index) { <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w + 1" [attr.height]="b.h" fill="black" /> }
          </mask>
          <pattern [attr.id]="id + '-hatch'" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2" height="5" class="hatch" />
          </pattern>
        </defs>
        <!-- La jauge vide : le prévu en transparence -->
        @for (b of layout(); track $index) {
          <rect class="ghost" [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [style.fill]="b.color" />
        }
        <!-- Le réalisé qui la remplit -->
        <g [attr.clip-path]="'url(#' + id + '-in)'">
          @for (b of doneLayout(); track $index) {
            <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w" [attr.height]="b.h" [style.fill]="b.color" />
          }
        </g>
        <!-- Ce qui dépasse le prévu -->
        <g [attr.mask]="'url(#' + id + '-out)'">
          @for (b of doneLayout(); track $index) {
            <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w" [attr.height]="b.h" [style.fill]="b.color" />
            <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w" [attr.height]="b.h" [attr.fill]="'url(#' + id + '-hatch)'" />
          }
        </g>
        <!-- Le haut de la barre prévue -->
        @for (b of layout(); track $index) {
          <line class="top" [attr.x1]="b.x" [attr.x2]="b.x + b.w" [attr.y1]="H - b.h" [attr.y2]="H - b.h" vector-effect="non-scaling-stroke" />
        }
        @for (b of doneLayout(); track $index) {
          @if (b.off) { <rect class="off" [attr.x]="b.x" [attr.y]="H + 2.5" [attr.width]="b.w" height="3.5" rx="1" /> }
        }
      } @else {
        @for (b of layout(); track $index) {
          <rect [attr.x]="b.x" [attr.y]="H - b.h" [attr.width]="b.w" [attr.height]="b.h" rx="2" [style.fill]="b.color" />
        }
      }
    </svg>
    <div class="axis"><span>0</span><span>{{ totalLabel() }}</span></div>
    <div class="legend">
      @if (done()) {
        <span><i class="ghost-key"></i>prévu</span>
        <span><i class="fill-key"></i>réalisé{{ estimated() ? ' (allure moyenne)' : '' }}</span>
        @if (hasOver()) { <span><i class="over-key"></i>au-delà du prévu</span> }
        @if (hasOff()) { <span><i class="off-key"></i>hors cible</span> }
      }
      @for (l of levels(); track l) {
        <span><i [style.background]="color(l)"></i>{{ label(l) }}</span>
      }
      @if (hasRest()) { <span><i class="rest"></i>récup</span> }
    </div>
  `,
  styles: `
    :host { display: grid; gap: 0.3rem; }
    svg { width: 100%; height: 96px; display: block; overflow: visible; }
    .ghost { opacity: 0.22; }
    .top { stroke: var(--text-primary); stroke-width: 1.5; opacity: 0.8; }
    .hatch { fill: var(--bg); opacity: 0.6; }
    .off { fill: var(--bad); }
    .axis { display: flex; justify-content: space-between; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--text-muted); }
    .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; font-size: var(--fs-xs); color: var(--text-secondary); }
    .legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
    .legend i { width: 10px; height: 10px; border-radius: 2px; }
    .legend i.rest { background: var(--neutral); opacity: 0.6; }
    .legend i.ghost-key { background: color-mix(in srgb, var(--text-secondary) 25%, transparent); border-top: 1.5px solid var(--text-primary); border-radius: 0; }
    .legend i.fill-key { background: var(--text-secondary); }
    .legend i.over-key { background: repeating-linear-gradient(45deg, var(--text-secondary) 0 2px, var(--bg) 2px 4px); }
    .legend i.off-key { height: 3px; background: var(--bad); }
  `,
})
export class PlanBlocksComponent {
  readonly blocks = input.required<StepBlock[]>();
  /** Déroulé réalisé (même format), qui remplit la jauge du prévu */
  readonly done = input<StepBlock[] | null>(null);

  protected readonly id = `pb-${++uid}`;
  /** Hauteur du repère : blocs de 14 (Z1) à 94 (Z5) */
  protected readonly H = 100;
  private readonly sum = (list: StepBlock[]) => list.reduce((t, b) => t + b.sec, 0);
  private readonly total = computed(() => Math.max(this.sum(this.blocks()), this.sum(this.done() ?? [])));

  private place(list: StepBlock[]) {
    const total = this.total() || 1;
    const gap = list.length > 1 ? 1 : 0;
    let x = 0;
    return list.map((b) => {
      const w = Math.max(1, (b.sec / total) * 300 - gap);
      const out = { x, w, h: b.rest ? 12 : 14 + (b.level - 1) * 20, color: b.rest ? REST_COLOR : LEVEL_COLOR[b.level - 1], off: !!b.off, estimated: !!b.estimated };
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
  /** Un bloc fait dépasse-t-il le prévu (plus haut que le bloc prévu à ce moment, ou au-delà de sa fin) ? */
  protected readonly hasOver = computed(() => {
    const planned = this.layout();
    const at = (x: number) => planned.find((p) => x >= p.x && x <= p.x + p.w + 1)?.h ?? 0;
    return this.doneLayout().some((d) => [d.x + 0.5, d.x + d.w / 2, d.x + d.w - 0.5].some((x) => d.h > at(x) + 0.5));
  });
  protected readonly estimated = computed(() => (this.done() ?? []).some((b) => b.estimated));
  protected readonly totalLabel = computed(() => `${Math.round(this.total() / 60)} min`);
  protected readonly aria = computed(
    () =>
      `Étapes de la séance : ${this.blocks().map((b) => b.label).join(', ')}` +
      (this.done()
        ? this.estimated()
          ? `. Réalisé : ${Math.round(this.done()!.reduce((t, b) => t + b.sec, 0) / 60)} min, sans le détail des blocs`
          : `. Réalisé : ${this.done()!.filter((b) => !b.rest && b.level >= 3).length} blocs de travail`
        : ''),
  );
  protected color = (l: number) => LEVEL_COLOR[l - 1];
  protected label = (l: number) => LEVEL_LABEL[l - 1];
}
