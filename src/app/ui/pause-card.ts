import { Component, computed, inject, input, signal } from '@angular/core';
import { PAINS, type Pain } from '../../engine/journal';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PAIN_AT, PAIN_LABELS } from '../core/feeling';
import { declare, resume } from '../core/pause';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { parseDay } from '../core/stats';
import { errorList } from './forms/form-dialog';

const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });

/**
 * Blessure et coupure sur Aujourd'hui : la pause en cours et « Je reprends », la question après deux semaines sans courir, ou le
 * lien discret « Je suis blessé ». Jamais un diagnostic.
 */
@Component({
  selector: 'app-pause-card',
  template: `
    @if (asking()) {
      <section class="card">
        <h2 id="zone">Où as-tu mal ?</h2>
        <p class="soft">Facultatif. Tes séances passent en pause, aucune ne sera comptée manquée.</p>
        <div class="chips" role="group" aria-labelledby="zone">
          @for (z of PAINS; track z) { <button type="button" class="chip" [class.active]="zone() === z" [attr.aria-pressed]="zone() === z" (click)="zone.set(zone() === z ? null : z)">{{ PAIN_LABELS[z] }}</button> }
        </div>
        <div class="actions">
          <button type="button" class="btn primary" [disabled]="entries.saving()" (click)="injured()">Mettre en pause</button>
          <button type="button" class="btn" (click)="asking.set(false)">Annuler</button>
        </div>
      </section>
    } @else if (sci.pause(); as p) {
      <section class="card">
        <h2 class="kicker">En pause</h2>
        <p class="display title">Depuis le {{ day(p.since) }}</p>
        <p class="soft">{{ p.zone ? 'Gêne ' + PAIN_AT[p.zone] + '. ' : '' }}Prends le temps qu’il faut : tes séances t’attendent, aucune n’est comptée manquée.</p>
        <p class="soft">Si la douleur dure ou revient, vois un professionnel de santé.</p>
        @if (entries.available()) { <button type="button" class="btn primary start" [disabled]="entries.saving()" (click)="back()">Je reprends</button> }
      </section>
    } @else if (sci.unexplainedStop(); as n) {
      <section class="card">
        <h2 class="kicker">Aujourd’hui</h2>
        <p class="display title">{{ n }} jours sans courir</p>
        <p class="soft">Coupure, blessure ? Dis-le, et la suite s’adapte.</p>
        @if (entries.available()) {
          <div class="actions">
            <button type="button" class="btn" (click)="ask()">Je suis blessé</button>
            <button type="button" class="btn" [disabled]="entries.saving()" (click)="pausedOnly()">Simple coupure</button>
          </div>
        }
      </section>
    } @else if (entries.available()) {
      <button type="button" class="link" (click)="ask()">Je suis blessé</button>
    }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  `,
  styles: `
    :host { display: grid; gap: 0.5rem; }
    p { margin: 0; }
    .card { display: grid; gap: 0.8rem; }
    h2 { margin: 0; font: 700 var(--fs-l)/1.3 var(--font-body); }
    .kicker { font: 700 var(--fs-xs)/1.3 var(--font-body); letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); }
    .title { font-size: var(--fs-2xl); line-height: 1.1; }
    .soft { font-size: var(--fs-m); color: var(--text-secondary); }
    .chips, .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .chip { min-height: 44px; }
    .btn { min-height: 46px; justify-content: center; }
    .start { justify-self: start; }
    .link { justify-self: start; min-height: 44px; padding: 0 0.2rem; border: 0; background: none; color: var(--text-secondary); font: 500 var(--fs-s) var(--font-body); text-decoration: underline; cursor: pointer; }
    .error { font-size: var(--fs-s); color: var(--critical-text); }
  `,
})
export class PauseCardComponent {
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly data = inject(DataService);
  private readonly today = inject(PeriodService).today;
  /** La personne reprend : proposer le cycle « Reprendre » (une fonction, pas un `output` : la pause finie, cette carte n'existe plus) */
  readonly resumed = input<() => void>();

  protected readonly PAINS = PAINS;
  protected readonly PAIN_AT = PAIN_AT;
  protected readonly PAIN_LABELS = PAIN_LABELS;
  protected readonly asking = signal(false);
  protected readonly zone = signal<Pain | null>(null);
  protected readonly error = signal<string | null>(null);
  protected day = (iso: string) => dayMonth.format(parseDay(iso));
  private readonly pauses = computed(() => this.data.data()?.pauses ?? []);

  /** Zone de la dernière gêne notée, déjà cochée */
  protected ask(): void {
    this.zone.set(this.data.activities().filter((a) => a.journal?.rpe || a.journal?.legs || a.journal?.pain).at(-1)?.journal?.pain ?? null);
    this.asking.set(true);
  }
  protected async injured(): Promise<void> {
    // Données en retard : la dernière sortie connue ne dit pas depuis quand
    const acts = this.sci.frozen() ? [] : this.data.activities();
    if (await this.save(declare(this.pauses(), acts, this.today, 'injury', this.zone() ?? undefined))) this.asking.set(false);
  }
  protected async pausedOnly(): Promise<void> {
    await this.save(declare(this.pauses(), this.data.activities(), this.today, 'break'));
  }
  protected async back(): Promise<void> {
    const resumed = this.resumed();
    if (await this.save(resume(this.pauses(), this.today))) resumed?.();
  }

  private async save(pauses: Parameters<EntriesService['savePauses']>[0]): Promise<boolean> {
    this.error.set(null);
    try {
      await this.entries.savePauses(pauses);
      return true;
    } catch (e) {
      this.error.set(errorList(e)[0]);
      return false;
    }
  }
}
