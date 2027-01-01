import { Component, input, output, signal } from '@angular/core';

/** « Je n'ai plus rien » : ce qui est perdu, ce qui ne l'est pas, qui appeler ; avec `canReset`, repartir à neuf */
@Component({
  selector: 'app-lost-access',
  template: `
    <details>
      <summary>Je n’ai plus rien (phrase, code ou téléphone)</summary>
      <p><b>Perdu</b> : la sauvegarde gardée sur le serveur. Personne ne peut l’ouvrir sans ta phrase ni ton code.</p>
      <p><b>Pas perdu</b> : ce qui est encore sur cet appareil, et tes sorties chez ta montre ou Strava, que tu peux resynchroniser.</p>
      <p><b>Qui appeler</b> : la personne qui t’a invité. Si tu n’as plus ta passkey, elle peut « Réinitialiser l’accès » et t’envoyer
        un nouveau lien d’invitation.</p>
      @if (canReset()) {
        @if (!sure()) {
          <button type="button" class="btn" (click)="sure.set(true)">Repartir d’une sauvegarde neuve…</button>
        } @else {
          <p>L’ancienne sauvegarde sera supprimée (gardée 30 jours sur le serveur, illisible). Ta passkey est redemandée.</p>
          <span class="actions">
            <button type="button" class="btn danger" [disabled]="busy()" (click)="reset.emit()">Supprimer et repartir</button>
            <button type="button" class="btn" (click)="sure.set(false)">Annuler</button>
          </span>
        }
      }
    </details>
  `,
  styles: `
    details { display: block; }
    summary { cursor: pointer; min-height: 2rem; }
    p { margin: 0.5rem 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  `,
})
export class LostAccessComponent {
  readonly canReset = input(false);
  readonly busy = input(false);
  readonly reset = output<void>();
  protected readonly sure = signal(false);
}
