import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MeService } from '../core/me.service';
import { ShellService } from '../core/shell.service';
import { errorList } from '../ui/forms/form-dialog';

/** Première ouverture d'un compte hébergé d'un proche : le propriétaire du NAS peut lire ses données, il doit le savoir */
@Component({
  selector: 'app-consent',
  imports: [RouterLink],
  template: `
    <section class="card">
      <h1>Avant de commencer</h1>
      <p>Ton compte est hébergé chez la personne qui t’a invité. <b>Elle peut lire tes données</b> : tes sorties et leurs tracés,
        ta santé (cœur, sommeil, poids) et ce que tu notes. Elles sont gardées en clair sur son serveur.</p>
      <p>Tes amis ne voient que ce que tu choisis de partager. Tu peux exporter tes données ou supprimer ton compte à tout moment.</p>
      <p><a routerLink="/confidentialite">Tout le détail</a></p>
      <button type="button" class="btn primary" [disabled]="busy()" (click)="accept()">J’accepte</button>
      <div class="actions">
        <a class="btn" href="api/export" download>Exporter mes données</a>
        <button type="button" class="btn" (click)="shell.open('athlete')">Supprimer mon compte</button>
      </div>
      @for (e of errors(); track $index) {
        <p class="error" role="alert">{{ e }}</p>
      }
    </section>
  `,
  styles: `
    section { max-width: 560px; margin: 1.5rem auto; display: grid; gap: 0.8rem; }
    h1 { margin: 0; font-family: var(--font-display); font-stretch: var(--display-stretch); font-size: var(--fs-2xl); }
    p { margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    a.btn { text-decoration: none; }
    .error { color: var(--critical-text); }
  `,
})
export class ConsentComponent {
  private readonly me = inject(MeService);
  protected readonly shell = inject(ShellService);
  protected readonly busy = signal(false);
  protected readonly errors = signal<string[]>([]);

  protected async accept(): Promise<void> {
    this.busy.set(true);
    this.errors.set([]);
    try {
      await this.me.accept();
    } catch (e) {
      this.errors.set(errorList(e));
    } finally {
      this.busy.set(false);
    }
  }
}
