import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { PlannedSession } from '../core/models';
import { nameInWords, stepsInWords } from '../core/plain-words';
import { ScienceService } from '../core/science.service';
import { sessionIcs, watchBlocks, watchText } from '../core/watch';
import { IconComponent } from './icon';
import { downloadFile } from './snapshot';

/** Sur une séance à venir sans envoi possible (Garmin, Strava) : la recopier sur la montre, ou la mettre au calendrier */
@Component({
  selector: 'app-watch-sheet',
  imports: [IconComponent],
  template: `
    <div class="row">
      <button type="button" class="btn" (click)="open()"><app-icon name="training" />Recopier sur ma montre</button>
      <button type="button" class="btn" (click)="calendar()"><app-icon name="calendar" />Ajouter à mon calendrier</button>
    </div>
    <p class="muted note">{{ note() }}</p>

    <dialog #dlg class="sheet" aria-labelledby="watch-title">
      <header>
        <h2 id="watch-title">{{ name() }}</h2>
        <button type="button" class="icon-btn" (click)="dlg.close()" aria-label="Fermer"><app-icon name="close" /></button>
      </header>
      <div class="content">
        <p class="muted">Crée une séance dans l’appli de ta montre et ajoute les étapes dans cet ordre.</p>
        @if (words(); as w) { <p>{{ w }}</p> }
        <ol>
          @for (b of blocks(); track $index) {
            <li>
              <b>{{ b.title }}</b>
              @for (l of b.lines; track $index) { <span>{{ l }}</span> }
              @if (b.steps) {
                <ol>
                  @for (s of b.steps; track $index) {
                    <li><b>{{ s.title }}</b>@for (l of s.lines; track $index) { <span>{{ l }}</span> }</li>
                  }
                </ol>
              }
            </li>
          }
        </ol>
      </div>
      <footer>
        <button type="button" class="btn" (click)="copy()">{{ copied() ? 'Copié' : 'Copier' }}</button>
        @if (canShare) { <button type="button" class="btn primary" (click)="share()">Partager</button> }
      </footer>
    </dialog>
  `,
  styles: `
    :host { display: grid; gap: 0.4rem; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .row .btn, footer .btn { min-height: 46px; }
    .note { margin: 0; font-size: var(--fs-s); }
    dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; width: min(640px, 100vw); height: 100dvh; max-width: 100vw; max-height: 100dvh; }
    header, footer { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.75rem 1rem; }
    footer { justify-content: flex-end; border-top: 1px solid var(--border); }
    h2 { margin: 0; font-size: var(--fs-l); overflow-wrap: anywhere; }
    .content { overflow-y: auto; padding: 0 1rem 1rem; font-size: var(--fs-l); }
    ol { display: grid; gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
    ol ol { margin-top: 0.5rem; padding-left: 0.9rem; border-left: 3px solid var(--accent); }
    li { display: grid; gap: 0.15rem; }
    li > b { font-size: var(--fs-xl); }
  `,
})
export class WatchSheetComponent {
  readonly session = input.required<PlannedSession>();
  private readonly sci = inject(ScienceService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected readonly copied = signal(false);
  protected readonly canShare = typeof navigator.share === 'function';
  protected readonly name = computed(() => nameInWords(this.session().name));
  protected readonly blocks = computed(() => watchBlocks(this.session()));
  protected readonly words = computed(() => {
    const s = this.session().steps;
    return s ? stepsInWords(s) : null;
  });
  protected readonly note = computed(() => (this.sci.sources().activities === 'garmin'
    ? 'Garmin ne permet pas à RunStat d’envoyer la séance.'
    : 'Avec Strava, RunStat ne peut pas envoyer la séance sur ta montre.'));
  private readonly text = computed(() => watchText(this.session().name, this.blocks()));

  protected open(): void {
    this.copied.set(false);
    this.dlg().nativeElement.showModal();
  }
  protected copy(): void {
    navigator.clipboard?.writeText(this.text()).then(() => this.copied.set(true), () => undefined);
  }
  protected share(): void {
    void navigator.share({ text: this.text() }).catch(() => undefined);
  }
  protected calendar(): void {
    const { date, name } = this.session();
    downloadFile(new File([sessionIcs(date, name, this.text(), new Date())], `seance-${date}.ics`, { type: 'text/calendar' }));
  }
}
