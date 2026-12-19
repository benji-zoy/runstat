import { Component, input } from '@angular/core';

export interface Brief {
  title: string;
  points: string[];
  /** Données anciennes : bloc atténué */
  stale?: boolean;
}

/** « En bref » : le constat d'une page en une phrase et quelques points, avant le détail */
@Component({
  selector: 'app-brief',
  template: `
    @if (brief(); as b) {
      <div class="card brief" [class.stale]="b.stale">
        <span class="label">En bref</span>
        <b class="title">{{ b.title }}</b>
        @if (b.points.length) {
          <ul>
            @for (p of b.points; track p) {
              <li>{{ p }}</li>
            }
          </ul>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; margin-top: 1.25rem; }
    :host:empty { display: none; }
    .brief {
      display: grid; gap: 0.4rem;
      border-left: 3px solid var(--accent);
      background: linear-gradient(90deg, var(--accent-soft), var(--surface-1) 45%);
    }
    .brief.stale { border-left-color: var(--border); background: var(--surface-1); }
    .brief.stale .title, .brief.stale ul { color: var(--text-muted); }
    .label { color: var(--accent); }
    .title { font-family: var(--font-display); font-stretch: var(--display-stretch); font-size: var(--fs-xl); font-weight: 700; line-height: 1.15; text-wrap: balance; }
    ul { margin: 0.15rem 0 0; padding-left: 1.1rem; display: grid; gap: 0.3rem; color: var(--text-secondary); font-size: var(--fs-m); }
    @media (max-width: 600px) { .title { font-size: var(--fs-l); } ul { font-size: var(--fs-m); } }
  `,
})
export class BriefComponent {
  readonly brief = input<Brief | null>(null);
}
