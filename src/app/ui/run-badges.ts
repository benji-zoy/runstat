import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { runBadges } from '../core/badges';
import { DataService } from '../core/data.service';
import type { Activity } from '../core/models';
import { IconComponent } from './icon';

/** Badges gagnés sur une sortie, repliés comme le reste de sa fiche. Rien si elle n'en a donné aucun. */
@Component({
  selector: 'app-run-badges',
  imports: [RouterLink, IconComponent],
  template: `
    @if (badges().length) {
      <details class="fold-row">
        <summary>Badges gagnés<span class="muted">{{ hint() }}</span><app-icon name="plus" /></summary>
        <ul>
          @for (b of badges(); track b.badge.id) {
            <li [class.new]="b.isNew">
              <span class="b-icon"><app-icon [name]="b.badge.icon" /></span>
              <div>
                <b>{{ b.badge.name }}</b>
                <span class="tag">{{ b.isNew ? 'Première fois' : '×' + b.times }}</span>
                <span class="muted desc">{{ b.badge.description }}</span>
              </div>
            </li>
          }
        </ul>
        <a class="all" routerLink="/album" [queryParams]="{ section: 'badges' }">Tous mes badges <app-icon name="arrow" /></a>
      </details>
    }
  `,
  styles: `
    ul { list-style: none; margin: 0; padding: 0.25rem 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); gap: 0.9rem; }
    li { display: grid; grid-template-columns: 2.6rem 1fr; gap: 0.75rem; align-items: start; }
    .b-icon { width: 2.6rem; height: 2.6rem; border-radius: 50%; display: grid; place-items: center; --icon: 1.2rem; background: var(--surface-2); border: 2px solid var(--border); color: var(--text-secondary); }
    .new .b-icon { border-color: var(--accent); color: var(--accent-text); }
    .tag { margin-left: 0.4rem; font-size: var(--fs-xs); color: var(--text-muted); }
    .new .tag { color: var(--accent-text); font-weight: 600; }
    .desc { display: block; font-size: var(--fs-s); }
    .all { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; color: var(--accent-text); font-size: var(--fs-m); font-weight: 600; text-decoration: none; --icon: 0.85rem; }
  `,
})
export class RunBadgesComponent {
  readonly run = input.required<Activity>();
  private readonly store = inject(DataService);

  // routes.json (tours de piste) est chargé par la fiche
  protected readonly badges = computed(() =>
    runBadges(this.store.activities(), this.run().id, { goals: this.store.data()?.goals ?? [], routes: this.store.routes() })
      // « ×538 » n'apprend rien : les premières fois, et les badges encore rares
      .filter((b) => b.isNew || b.times <= 10),
  );
  protected readonly hint = computed(() => {
    const n = this.badges().length, fresh = this.badges().filter((b) => b.isNew).length;
    return fresh ? `${n}, dont ${fresh} pour la première fois` : `${n}`;
  });
}
