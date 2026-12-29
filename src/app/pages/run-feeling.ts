import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { LEGS, Legs, PAINS, Pain } from '../../engine/journal';
import { DataService } from '../core/data.service';
import { EntriesService, EntryError } from '../core/entries.service';
import { LEGS_LABELS, PAIN_LABELS, hasFeeling, rpeWord } from '../core/feeling';
import { RunEntryHeadComponent } from '../ui/run-entry-head';
import { leaveEntry } from './run-type';

/** « C'était comment ? » : effort de 1 à 10, jambes, douleur, note libre ; un seul champ suffit */
@Component({
  selector: 'app-run-feeling',
  imports: [RunEntryHeadComponent],
  template: `
    <app-run-entry-head [id]="id" heading="C'était comment ?" [lede]="entries.available() ? 'Un chiffre suffit. Le reste est facultatif.' : 'Lecture seule : la saisie n\\'est pas disponible ici.'" />
    @if (activity(); as a) {
      <fieldset [disabled]="!entries.available()">
        <legend>Effort <span class="word" aria-live="polite">{{ rpe() ? word(rpe()!) : '' }}</span></legend>
        <div class="grid5">
          @for (n of scale; track n) {
            <button type="button" class="num" [attr.aria-pressed]="rpe() === n" [attr.aria-label]="n + ' sur 10, ' + word(n).toLowerCase()" (click)="rpe.set(rpe() === n ? undefined : n)">{{ n }}</button>
          }
        </div>
      </fieldset>
      <fieldset [disabled]="!entries.available()">
        <legend>Jambes</legend>
        <div class="grid2">
          @for (l of legsList; track l) {
            <button type="button" [attr.aria-pressed]="legs() === l" (click)="legs.set(legs() === l ? undefined : l)">{{ legsLabels[l] }}</button>
          }
        </div>
      </fieldset>
      <fieldset [disabled]="!entries.available()">
        <legend>Douleur</legend>
        <div class="grid2">
          <button type="button" [attr.aria-pressed]="!pain()" (click)="pain.set(undefined)">Aucune</button>
          @for (p of painList; track p) {
            <button type="button" [attr.aria-pressed]="pain() === p" (click)="pain.set(p)">{{ painLabels[p] }}</button>
          }
        </div>
      </fieldset>
      <label class="field">Une note
        <textarea rows="2" maxlength="500" placeholder="Vent de face sur le dernier bloc…" [readOnly]="!entries.available()" [value]="note()" (input)="note.set($any($event.target).value)"></textarea>
      </label>
      @if (entries.available()) {
        @if (errors().length) { <ul class="form-errors" role="alert">@for (e of errors(); track e) { <li>{{ e }}</li> }</ul> }
        <button type="button" class="btn primary" [disabled]="entries.saving() || (!filled() && !hasFeeling(a.journal))" (click)="save()">Enregistrer</button>
        @if (hasFeeling(a.journal)) {
          <button type="button" class="btn danger" [disabled]="entries.saving()" (click)="clear()">Effacer mon ressenti</button>
        }
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1.25rem; max-width: 640px; }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend, .field { font-size: var(--fs-base); font-weight: 600; color: var(--text-primary); }
    legend { display: flex; justify-content: space-between; width: 100%; padding: 0 0 0.6rem; }
    .word { color: var(--accent-text); }
    .grid5 { display: grid; grid-template-columns: repeat(5, 1fr); gap: 0.5rem; }
    .grid2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem; }
    fieldset button { min-height: 46px; padding: 0.4rem; border: 2px solid transparent; border-radius: var(--radius-s); background: var(--surface-2); color: var(--text-primary); font: 600 var(--fs-m) var(--font-body); cursor: pointer; }
    fieldset button:hover:not(:disabled) { border-color: var(--border); }
    fieldset button:disabled { cursor: default; }
    fieldset button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-text); }
    fieldset button.num { min-height: 52px; font: 600 var(--fs-l) var(--font-mono); }
    fieldset button.num[aria-pressed='true'] { background: var(--accent-fill); border-color: var(--accent-fill); color: var(--on-accent); }
    .btn { justify-content: center; min-height: 50px; }
  `,
})
export class RunFeelingPage {
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly store = inject(DataService);
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  protected readonly entries = inject(EntriesService);
  protected readonly scale = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  protected readonly legsList = LEGS;
  protected readonly painList = PAINS;
  protected readonly legsLabels = LEGS_LABELS;
  protected readonly painLabels = PAIN_LABELS;
  protected readonly word = rpeWord;
  protected readonly hasFeeling = hasFeeling;
  protected readonly errors = signal<string[]>([]);

  protected readonly activity = computed(() => this.store.activities().find((a) => a.id === this.id) ?? null);
  private readonly saved = computed(() => this.activity()?.journal, { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  protected readonly rpe = linkedSignal<number | undefined>(() => this.saved()?.rpe);
  protected readonly legs = linkedSignal<Legs | undefined>(() => this.saved()?.legs);
  protected readonly pain = linkedSignal<Pain | undefined>(() => this.saved()?.pain);
  protected readonly note = linkedSignal(() => this.saved()?.note ?? '');
  protected readonly filled = computed(() => !!(this.rpe() || this.legs() || this.pain() || this.note().trim()));

  protected save(): Promise<void> {
    return this.write({ rpe: this.rpe(), legs: this.legs(), pain: this.pain(), note: this.note().trim() || undefined });
  }
  protected clear(): Promise<void> {
    return this.write({ rpe: undefined, legs: undefined, pain: undefined, note: undefined });
  }

  private async write(patch: Parameters<EntriesService['saveRunNote']>[1]): Promise<void> {
    this.errors.set([]);
    try {
      await this.entries.saveRunNote(this.id, patch);
      leaveEntry(this.location, this.router, this.id);
    } catch (e) {
      this.errors.set(e instanceof EntryError ? e.errors : [String(e)]);
    }
  }
}
