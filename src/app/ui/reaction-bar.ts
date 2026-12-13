import { Component, computed, inject, input } from '@angular/core';
import { REACTIONS, REACTION_LABELS, type Reaction } from '../../engine/social/challenge';
import { FriendsService } from '../core/friends.service';
import { IconComponent } from './icon';

/** Quatre encouragements fixes sur un élément d'un ami ; un seul par personne, un second clic le retire */
@Component({
  selector: 'app-reaction-bar',
  imports: [IconComponent],
  template: `
    <span class="bar" role="group" [attr.aria-label]="'Encourager ' + name()">
      @for (r of reactions; track r) {
        <button type="button" [class.on]="mine() === r" [attr.aria-pressed]="mine() === r" [attr.aria-label]="labels[r]" [title]="labels[r]" (click)="toggle(r)">
          <app-icon [name]="r" />
        </button>
      }
    </span>
  `,
  styles: `
    :host { display: inline-block; }
    .bar { display: inline-flex; gap: 0.15rem; }
    button {
      display: grid; place-items: center; width: 2rem; height: 2rem; padding: 0; border: 1px solid transparent; border-radius: 50%;
      background: none; color: var(--text-muted); cursor: pointer; --icon: 1rem;
    }
    button:hover { color: var(--accent-text); background: var(--accent-soft); }
    button.on { color: var(--accent-text); background: var(--accent-soft); border-color: var(--accent-text); }
  `,
})
export class ReactionBarComponent {
  /** Identifiant du compte de l'ami, et élément encouragé (voir ITEM du moteur) */
  readonly to = input.required<string>();
  readonly item = input.required<string>();
  readonly name = input('cet ami');
  private readonly friends = inject(FriendsService);
  protected readonly reactions = REACTIONS;
  protected readonly labels = REACTION_LABELS;
  protected readonly mine = computed(() => this.friends.reactions()?.given.find((g) => g.to === this.to() && g.item === this.item())?.kind ?? null);

  protected toggle(r: Reaction): void {
    void this.friends.react(this.to(), this.item(), this.mine() === r ? null : r);
  }
}
