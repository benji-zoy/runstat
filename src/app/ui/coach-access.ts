import { Component, computed, inject, input, signal } from '@angular/core';
import { FriendsService } from '../core/friends.service';

/** Ouvrir ou retirer l'accès coach d'un ami : ce qu'il verra est dit avant, la santé est une case à part, décochée */
@Component({
  selector: 'app-coach-access',
  template: `
    <div class="head">
      <span><b>{{ name() }}</b><small class="muted">{{ grant() ? 'Accès coach ouvert' : 'Aucun accès' }}</small></span>
      @if (grant()) {
        <button type="button" class="btn small" (click)="friends.revokeCoach(friendId())" [disabled]="friends.loading()" [attr.aria-label]="'Retirer l’accès coach de ' + name()">Retirer</button>
      } @else if (!open()) {
        <button type="button" class="btn small" (click)="open.set(true)" [attr.aria-label]="'Ouvrir un accès coach à ' + name()">Ouvrir un accès coach</button>
      }
    </div>
    @if (open() && !grant()) {
      <div class="small">
        <p><b>{{ name() }} pourra lire :</b> tes kilomètres, ton temps et tes séances des 8 dernières semaines, le détail des
          14 derniers jours, tes séances des 14 prochains jours, ta prochaine course et ta confiance.</p>
        <p class="muted">Jamais tes lieux, le nom de tes sorties, ton poids, ton cœur ni ton sommeil. C’est gardé en clair sur le
          serveur RunStat qui vous héberge : la personne qui l’héberge peut le lire.</p>
      </div>
    }
    @if (grant() || open()) {
      <label class="small">
        <input type="checkbox" [checked]="grant()?.health ?? health()" (change)="pick($any($event.target))" [disabled]="friends.loading()" />
        <span><b>Montrer aussi mon ressenti et mes gênes</b><small class="muted">Données de santé : l’effort noté de 1 à 10 et la zone
          d’une gêne. Lisibles en clair par la personne qui héberge le serveur.</small></span>
      </label>
    }
    @if (open() && !grant()) {
      <div class="actions">
        <button type="button" class="btn small primary" (click)="grantAccess()" [disabled]="friends.loading()">Ouvrir l’accès</button>
        <button type="button" class="btn small" (click)="open.set(false)">Annuler</button>
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 0.5rem; padding: 0.6rem 0; border-top: 1px solid var(--border); }
    p { margin: 0 0 0.4rem; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .head span, label span { display: flex; flex-direction: column; gap: 0.1rem; }
    .head span { flex: 1 1 10rem; min-width: 0; }
    label { display: flex; gap: 0.7rem; align-items: flex-start; cursor: pointer; }
    input { margin-top: 0.15rem; accent-color: var(--accent-fill); width: 1.05rem; height: 1.05rem; flex: none; }
    .actions { display: flex; gap: 0.5rem; }
  `,
})
export class CoachAccessComponent {
  protected readonly friends = inject(FriendsService);
  readonly friendId = input.required<string>();
  readonly name = input.required<string>();
  protected readonly grant = computed(() => this.friends.state()?.coach?.granted[this.friendId()]);
  protected readonly open = signal(false);
  protected readonly health = signal(false);

  protected async pick(box: HTMLInputElement): Promise<void> {
    if (!this.grant()) return this.health.set(box.checked);
    // Échec : la case revient à ce que le serveur garde
    if (!(await this.friends.setCoach(this.friendId(), box.checked))) box.checked = !!this.grant()?.health;
  }

  protected async grantAccess(): Promise<void> {
    if (!(await this.friends.setCoach(this.friendId(), this.health()))) return;
    this.open.set(false);
    this.health.set(false);
  }
}
