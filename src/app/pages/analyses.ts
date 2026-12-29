import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { DisplayService } from '../core/display.service';
import { ScienceService } from '../core/science.service';
import { ANALYSES, QUESTIONS, SOUVENIRS, analysisLink } from '../core/topics';
import { IconComponent } from '../ui/icon';

/** Toutes les analyses de Comprendre par leur nom, rangées par question ; chacune ouvre sa page au bon endroit. */
@Component({
  selector: 'app-analyses',
  imports: [RouterLink, IconComponent],
  template: `
    <a class="back" routerLink="/comprendre"><app-icon name="back" />Comprendre</a>
    <header class="page-head">
      <h1>Toutes les analyses</h1>
      <p class="lede">Tout ce que RunStat calcule, au même endroit.</p>
    </header>

    @for (g of groups(); track g.label) {
      <section class="section">
        <h2>{{ g.label }}</h2>
        <ul>
          @for (a of g.items; track a.id) {
            <li>
              <a class="card" [routerLink]="a.link.path" [queryParams]="a.link.queryParams" [fragment]="a.link.fragment">
                {{ a.label }}
                @if (a.expert && !display.expert()) { <span class="expert">Expert</span> }
              </a>
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .back { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    .section { gap: 0.6rem; margin-top: 1.5rem; }
    h2 { font: 700 var(--fs-l) var(--font-body); font-stretch: normal; text-transform: none; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fill, minmax(min(calc(50% - 0.25rem), 220px), 1fr)); }
    .card {
      display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; height: 100%; min-height: 48px; padding: 0.5rem 0.75rem;
      color: inherit; font-size: var(--fs-m); line-height: 1.3; text-decoration: none;
    }
    .expert { flex: none; padding: 0.05rem 0.45rem; border-radius: 999px; background: var(--surface-2); color: var(--text-muted); font-size: var(--fs-xs); font-weight: 700; }
  `,
})
export class AnalysesPage {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  protected readonly display = inject(DisplayService);

  /** Sans ce que la source ne fournit pas : santé, focus et VO₂max de la montre */
  protected readonly groups = computed(() => {
    const health = !!this.store.data()?.health, caps = this.sci.caps();
    return [...QUESTIONS.map((q) => ({ label: q.question, topics: q.topics })), { label: 'Souvenirs', topics: SOUVENIRS }].map((g) => ({
      label: g.label,
      items: g.topics.filter((t) => health || !t.health)
        .flatMap((t) => ANALYSES.filter((a) => a.topic === t.id && (!a.needs || caps[a.needs])))
        .map((a) => ({ ...a, link: analysisLink(a) })),
    }));
  });
}
