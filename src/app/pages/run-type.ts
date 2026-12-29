import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { DataService } from '../core/data.service';
import { EntriesService, EntryError } from '../core/entries.service';
import { SESSION_TYPES, SessionType } from '../core/science';
import { ScienceService } from '../core/science.service';
import { num } from '../core/format';
import { parseDay } from '../core/stats';
import { IconComponent } from '../ui/icon';
import { RunEntryHeadComponent } from '../ui/run-entry-head';

const ORDER: SessionType[] = ['easy', 'recovery', 'long', 'tempo', 'interval', 'trail', 'race'];
const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Retour à la page d'avant ; ouverte directement (lien, notification), à la fiche de la sortie */
export function leaveEntry(location: Location, router: Router, id: string): void {
  if (((location.getState() as { navigationId?: number } | null)?.navigationId ?? 1) > 1) location.back();
  else void router.navigate(['/sortie', id], { replaceUrl: true });
}

/** « Quel type de séance ? » : corrige le type reconnu par RunStat, ou y revient */
@Component({
  selector: 'app-run-type',
  imports: [IconComponent, RunEntryHeadComponent],
  template: `
    <app-run-entry-head [id]="id" heading="Quel type de séance ?" [lede]="lede()" />
    @if (activity(); as a) {
      <fieldset [disabled]="!entries.available()">
        <legend class="sr-only">Type de séance</legend>
        @for (t of types; track t.key) {
          <label [class.on]="choice() === t.key">
            <input type="radio" name="type" class="sr-only" [value]="t.key" [checked]="choice() === t.key" (change)="choice.set(t.key)" />
            <i [style.background]="t.color" aria-hidden="true"></i>
            <span>{{ t.label }}</span>
            @if (detected() === t.key) { <small class="muted">reconnu</small> }
            @if (choice() === t.key) { <app-icon name="check" /> }
          </label>
        }
      </fieldset>
      @if (entries.available()) {
        <p class="info" role="status"><app-icon name="info" />{{ effect() }}</p>
        @if (errors().length) { <ul class="form-errors" role="alert">@for (e of errors(); track e) { <li>{{ e }}</li> }</ul> }
        <button type="button" class="btn primary" [disabled]="entries.saving()" (click)="save(choice())">Enregistrer</button>
        @if (a.journal?.type) {
          <button type="button" class="btn" [disabled]="entries.saving()" (click)="save(detected())">Revenir à la détection automatique</button>
        }
      } @else {
        <p class="info"><app-icon name="info" />La saisie n'est pas disponible ici : le type ne peut pas être changé.</p>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; max-width: 640px; }
    fieldset { display: grid; gap: 0.5rem; margin: 0; padding: 0; border: 0; min-width: 0; }
    label { display: flex; align-items: center; gap: 0.75rem; min-height: 52px; padding: 0 1rem; border: 2px solid var(--border); border-radius: var(--radius); background: var(--surface-1); font-weight: 600; cursor: pointer; }
    label.on { border-color: var(--accent); background: var(--accent-soft); }
    label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
    fieldset:disabled label { cursor: default; }
    label i { flex: none; width: 0.75rem; height: 0.75rem; border-radius: 3px; }
    label small { margin-left: auto; font-size: var(--fs-s); font-weight: 400; }
    label app-icon { color: var(--accent-text); }
    label span + app-icon { margin-left: auto; }
    .info { display: flex; gap: 0.75rem; margin: 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .info app-icon { flex: none; margin-top: 0.15rem; }
    .btn { justify-content: center; min-height: 50px; }
  `,
})
export class RunTypePage {
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  protected readonly entries = inject(EntriesService);
  protected readonly types = ORDER.map((key) => ({ key, ...SESSION_TYPES[key] }));
  protected readonly errors = signal<string[]>([]);

  protected readonly activity = computed(() => this.store.activities().find((a) => a.id === this.id) ?? null);
  protected readonly detected = computed(() => this.sci.detectedTypes().get(this.id) ?? 'easy');
  protected readonly choice = linkedSignal(() => this.sci.types().get(this.id) ?? 'easy');
  protected readonly lede = computed(() => {
    const a = this.activity();
    if (!a) return '';
    const d = longDate.format(parseDay(a.date));
    return `${d.charAt(0).toUpperCase()}${d.slice(1)}, ${num(a.distanceKm, 1)} km`;
  });

  /** Ce que changera l'enregistrement */
  protected readonly effect = computed(() => {
    const [to, from] = [this.choice(), this.detected()];
    if (to === from) return this.activity()?.journal?.type ? 'C\'est le type reconnu par RunStat : ta correction sera retirée.' : 'C\'est le type reconnu par RunStat. Rien ne change.';
    if (to === 'race') return 'Cette course servira de référence pour tes chronos : prédictions, records et niveau.';
    const lost = from === 'race' ? ' Elle ne servira plus de référence pour tes chronos.' : '';
    return `Cette sortie comptera comme « ${SESSION_TYPES[to].label} » dans le journal, son verdict et le suivi du plan.${lost}`;
  });

  protected async save(type: SessionType): Promise<void> {
    this.errors.set([]);
    try {
      // Le type reconnu n'est pas une correction : rien à garder
      await this.entries.saveRunNote(this.id, { type: type === this.detected() ? undefined : type });
      leaveEntry(this.location, this.router, this.id);
    } catch (e) {
      this.errors.set(e instanceof EntryError ? e.errors : [String(e)]);
    }
  }
}
