import { Component, computed, inject, input, signal, effect } from '@angular/core';
import { FriendsService } from '../core/friends.service';
import { DataService } from '../core/data.service';
import type { Activity } from '../core/models';
import { declaredRace, traceIdOf } from '../core/shared-trace';
import { IconComponent } from './icon';

/**
 * Fiche d'une course déclarée : partager son tracé entier (sans FC) avec les amis, ou ne plus le partager. Affiché seulement
 * avec un service d'amis, pour une course que la personne a déclarée (classement saisi, sortie d'un objectif) et qui a un tracé.
 */
@Component({
  selector: 'app-share-trace',
  imports: [IconComponent],
  template: `
    @if (visible(); as race) {
      <div class="share">
        <span class="muted">
          @if (shared()) {
            Ton tracé de {{ race.event }} est visible de tes amis (sans fréquence cardiaque), qui peuvent le comparer à leurs passages.
          } @else {
            Partage le tracé entier de cette course avec tes amis (sans fréquence cardiaque) : ils pourront le comparer à leurs passages.
          }
        </span>
        @if (shared()) {
          <button type="button" class="btn small" (click)="toggle()" [disabled]="friends.loading()"><app-icon name="close" />Ne plus partager</button>
        } @else {
          <button type="button" class="btn small" (click)="toggle()" [disabled]="friends.loading()"><app-icon name="users" />Partager avec mes amis</button>
        }
      </div>
      @if (friends.error(); as e) {
        <p class="error small" role="alert">{{ e }}</p>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .share {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem;
      padding: 0.6rem 0.9rem; border: 1px dashed var(--border); border-radius: var(--radius);
    }
    .error { margin: 0.4rem 0 0; color: var(--bad); }
  `,
})
export class ShareTraceComponent {
  readonly activity = input.required<Activity>();
  protected readonly friends = inject(FriendsService);
  private readonly store = inject(DataService);
  private readonly id = signal<string | null>(null);

  /** La course déclarée, si cette sortie peut se partager (tracé, hors tapis, amis disponibles) */
  protected readonly visible = computed(() => {
    const a = this.activity();
    if (!this.friends.available() || !a.fit || a.sportType === 101) return null;
    return declaredRace(a, this.store.data()?.goals ?? [], this.store.activities());
  });
  protected readonly shared = computed(() => {
    const id = this.id();
    return !!id && !!this.friends.traces()?.some((t) => t.id === id);
  });

  constructor() {
    effect(() => {
      const a = this.activity();
      this.id.set(null);
      void traceIdOf(a.id).then((id) => this.activity().id === a.id && this.id.set(id));
    });
    effect(() => {
      if (this.visible() && this.friends.traces() === null) void this.friends.loadTraces();
    });
  }

  protected async toggle(): Promise<void> {
    const race = this.visible();
    const id = this.id();
    if (!race || !id) return;
    this.friends.error.set(null);
    if (this.shared()) await this.friends.unshareTrace(id);
    else await this.friends.shareTrace(this.activity(), race);
  }
}
