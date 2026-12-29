import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { NO_SHOE } from '../../engine/journal';
import { ScienceService } from '../core/science.service';
import type { Activity } from '../core/models';
import { shoeOf } from '../core/shoes';
import { errorList } from './forms/form-dialog';
import { IconComponent } from './icon';

/** Paire d'une sortie : celle de la montre, corrigée ou choisie à la main parmi les paires. Rien sans paire ni saisie possible. */
@Component({
  selector: 'app-run-shoe',
  imports: [RouterLink, IconComponent],
  template: `
    @if (entries.available() && shoes().length) {
      <label class="line"><app-icon name="shoe" /><span>Chaussures</span>
        <select [disabled]="entries.saving()" (change)="save($any($event.target).value)">
          @if (auto(); as n) { <option value="" [selected]="!manual()">{{ n }}</option> }
          <option [value]="auto() ? none : ''" [selected]="auto() ? manual() === none : !manual()">Aucune paire</option>
          @for (s of choices(); track s.id) {
            <option [value]="s.id" [selected]="manual() === s.id">{{ s.name }}{{ s.retired ? ' (retirée)' : '' }}</option>
          }
        </select>
      </label>
      @if (error()) { <span class="err" role="alert">{{ error() }}</span> }
    } @else if (current(); as name) {
      <span class="line"><app-icon name="shoe" /><span>Chaussures</span><b>{{ name }}</b></span>
    } @else if (entries.available()) {
      <a class="line" routerLink="/chaussures"><app-icon name="shoe" /><span>Ajouter mes chaussures</span></a>
    }
  `,
  styles: `
    :host { display: grid; gap: 0.3rem; }
    :host:empty { display: none; }
    .line { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; min-width: 0; font-size: var(--fs-m); color: var(--text-secondary); }
    b { margin-left: auto; font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
    select { margin-left: auto; min-width: 0; max-width: 65%; min-height: 40px; padding: 0.4rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-s); background: var(--surface-2); color: var(--text-primary); font: 600 var(--fs-m) var(--font-body); text-overflow: ellipsis; }
    .err { font-size: var(--fs-s); color: var(--critical-text); }
  `,
})
export class RunShoeComponent {
  readonly run = input.required<Activity>();
  private readonly store = inject(DataService);
  protected readonly entries = inject(EntriesService);
  private readonly sci = inject(ScienceService);
  protected readonly none = NO_SHOE;
  protected readonly error = signal('');

  protected readonly shoes = computed(() => this.store.data()?.shoes ?? []);
  /** Paire choisie à la main, si elle existe encore */
  protected readonly manual = computed(() => (this.run().journal?.shoe === NO_SHOE ? NO_SHOE : (this.shoes().find((s) => s.id === this.run().journal?.shoe)?.id ?? null)));
  /** Sans choix à la main : la paire de la source sous le nom donné dans Mes chaussures, ou la seule possible (corrigeable) */
  protected readonly auto = computed(() => {
    const { journal, ...run } = this.run();
    const name = shoeOf(run, this.shoes(), this.sci.types())?.name;
    return run.gear ? `${name ?? run.gear} (${this.sci.caps().label})` : name ? `${name} (par défaut)` : null;
  });
  protected readonly current = computed(() => (this.manual() === NO_SHOE ? null : (shoeOf(this.run(), this.shoes(), this.sci.types())?.name ?? this.run().gear)));
  protected readonly choices = computed(() => this.shoes().filter((s) => !s.retired || s.id === this.manual()));

  protected async save(id: string): Promise<void> {
    this.error.set('');
    try {
      await this.entries.saveRunNote(this.run().id, { shoe: id || undefined });
    } catch (e) {
      this.error.set(errorList(e).join(' '));
    }
  }
}
