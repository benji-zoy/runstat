import { Component, ElementRef, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { PlanSession, mergePlan, mergePlanDays, parsePlanMarkdown } from '../../../engine/plan/plan';
import { EntriesService } from '../../core/entries.service';
import { confidenceText } from '../../core/goals';
import { PeriodService } from '../../core/period.service';
import { PLAN_KIND_LABELS, PlanTarget, toPlanned } from '../../core/plan';
import { ScienceService } from '../../core/science.service';
import { isoDay, parseDay } from '../../core/stats';
import { IconComponent } from '../icon';
import { PlanAlertsComponent } from '../plan-alerts';
import { errorList } from './form-dialog';

const dayName = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const describe = (ss: PlanSession[]) =>
  ss.map((s) => `${PLAN_KIND_LABELS[s.kind]} ${s.name}${s.durationMin ? ` · ${s.durationMin} min` : ''}${s.distanceKm ? ` · ${s.distanceKm} km` : ''}`).join(' + ');

const short = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

/**
 * Import du plan rendu par l'IA (fichier .md / .txt ou texte collé) : lu sur l'appareil (src/engine/plan/plan.ts), aperçu
 * (séances lues, lignes ignorées, effet sur l'indice, alertes de surcharge : une grave cache l'effet et demande une confirmation),
 * puis enregistré. Les jours couverts par le nouveau plan remplacent
 * ceux de l'ancien, les autres sont gardés.
 */
@Component({
  selector: 'app-plan-import',
  imports: [IconComponent, PlanAlertsComponent],
  template: `
    <dialog #dlg class="sheet" aria-label="Importer le plan" (close)="target.set(null)">
      @if (target(); as t) {
        <form novalidate (submit)="$event.preventDefault(); save()">
          <header>
            <h2>{{ parsed().update ? 'Mettre à jour le plan' : 'Importer le plan' }}</h2>
            <button type="button" class="icon-btn" (click)="close()" aria-label="Fermer"><app-icon name="close" /></button>
          </header>
          <div class="body">
            <p class="muted small">Le fichier ou la réponse de l'IA, avec le bloc <code>runstat-plan</code> demandé à la fin de l'export.</p>
            <label class="btn file">Choisir un fichier .md ou .txt
              <input type="file" accept=".md,.txt,text/markdown,text/plain" (change)="pick($event)" hidden />
            </label>
            <label class="field">ou colle le texte
              <textarea rows="6" [value]="text()" (input)="text.set($any($event.target).value)" placeholder="\`\`\`runstat-plan&#10;2026-11-17 | facile | Footing | 45 min | 8 km | 45' Z2 | Foncier&#10;…"></textarea>
            </label>

            @if (text().trim()) {
              @let p = parsed();
              @if (p.update) {
                @if (days().length) {
                  <ul class="facts">
                    <li><app-icon name="check" /> Mise à jour de {{ days().length }} jour{{ days().length > 1 ? 's' : '' }} : le reste du plan ne change pas</li>
                    @if (updatePast()) {
                      <li class="warn"><app-icon name="warning" /> {{ updatePast() }} jour{{ updatePast() > 1 ? 's' : '' }} avant aujourd'hui ignoré{{ updatePast() > 1 ? 's' : '' }}</li>
                    }
                    @if (p.ignored.length) {
                      <li class="warn"><app-icon name="warning" /> {{ p.ignored.length }} ligne{{ p.ignored.length > 1 ? 's' : '' }} ignorée{{ p.ignored.length > 1 ? 's' : '' }} :
                        <code class="ignored">{{ p.ignored.slice(0, 3).join(' · ') }}{{ p.ignored.length > 3 ? ' …' : '' }}</code></li>
                    }
                  </ul>
                  <ul class="diff" aria-label="Jour par jour">
                    @for (d of days(); track d.date) {
                      <li>
                        <b>{{ dayName(d.date) }}</b>
                        <span class="before">{{ d.before || 'rien de prévu' }}</span>
                        <span class="arrow" aria-hidden="true">→</span>
                        <span class="after" [class.cleared]="!d.after">{{ d.after || 'jour vidé' }}</span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="warn" role="alert">Aucun jour à modifier à partir d'aujourd'hui : il faut des lignes « date | type | nom | … » ou « date | repos ».</p>
                }
              } @else if (p.sessions.length) {
                <ul class="facts">
                  <li><app-icon name="check" /> {{ p.sessions.length }} séance{{ p.sessions.length > 1 ? 's' : '' }} lue{{ p.sessions.length > 1 ? 's' : '' }}
                    ({{ running() }} de course{{ strength() ? ', ' + strength() + ' de renfo' : '' }}) sur {{ weeks() }} semaine{{ weeks() > 1 ? 's' : '' }},
                    du {{ short(p.sessions[0].date) }} au {{ short(p.sessions.at(-1)!.date) }}</li>
                  @if (!p.fenced) {
                    <li class="warn"><app-icon name="warning" /> Pas de bloc <code>runstat-plan</code> : lu depuis les tableaux du texte, vérifie l'aperçu.</li>
                  }
                  @if (replaced()) {
                    <li>↺ remplace {{ replaced() }} séance{{ replaced() > 1 ? 's' : '' }} du plan actuel sur ces dates</li>
                  }
                  @if (past()) {
                    <li class="warn"><app-icon name="warning" /> {{ past() }} séance{{ past() > 1 ? 's' : '' }} avant aujourd'hui</li>
                  }
                  @if (after()) {
                    <li class="warn"><app-icon name="warning" /> {{ after() }} séance{{ after() > 1 ? 's' : '' }} après {{ t.endLabel }} ({{ short(t.end) }})</li>
                  }
                  @if (p.ignored.length) {
                    <li class="warn"><app-icon name="warning" /> {{ p.ignored.length }} ligne{{ p.ignored.length > 1 ? 's' : '' }} ignorée{{ p.ignored.length > 1 ? 's' : '' }} :
                      <code class="ignored">{{ p.ignored.slice(0, 3).join(' · ') }}{{ p.ignored.length > 3 ? ' …' : '' }}</code></li>
                  }
                </ul>
              } @else {
                <p class="warn" role="alert">Aucune séance lue : il faut des lignes « date | type | nom | durée | distance | étapes | phase ».</p>
              }
            }
            @if (canSave()) {
              @if (effect(); as fx) {
                <p class="effect">Confiance {{ fx.before }} → <b>{{ fx.after }}</b> avec {{ parsed().update ? 'ces changements' : 'ce plan' }}</p>
              }
              <app-plan-alerts [checks]="checks()" [open]="true" />
              @if (serious()) {
                <p class="small">Ce plan risque de te blesser ou de t'épuiser avant d'aider : RunStat n'annonce aucun gain de confiance. Le mieux est de le faire corriger par l'IA.</p>
                <label class="accept">
                  <input type="checkbox" [checked]="accepted()" (change)="accepted.set($any($event.target).checked)" />
                  <span>J'ai lu ces alertes, je veux quand même enregistrer ce plan</span>
                </label>
              }
            }
            @if (errors().length) {
              <ul class="form-errors" role="alert">
                @for (x of errors(); track $index) {
                  <li>{{ x }}</li>
                }
              </ul>
            }
          </div>
          <footer>
            <span class="spacer"></span>
            <button type="button" class="btn" (click)="close()">Annuler</button>
            <button type="submit" class="btn primary" [disabled]="!canSave() || (serious() && !accepted()) || entries.saving()">{{ entries.saving() ? 'Enregistrement…' : parsed().update ? 'Appliquer les changements' : 'Enregistrer le plan' }}</button>
          </footer>
        </form>
      }
    </dialog>
  `,
  styles: `
    .small { margin: 0; font-size: var(--fs-m); }
    .file { justify-self: start; cursor: pointer; }
    .facts { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; font-size: var(--fs-m); }
    .warn { color: var(--warning); }
    li app-icon { vertical-align: -0.15em; --icon: 1em; }
    .ignored { font-size: var(--fs-xs); overflow-wrap: anywhere; }
    .diff { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; font-size: var(--fs-m); }
    .diff li { display: grid; grid-template-columns: 6rem 1fr auto 1fr; gap: 0.4rem; align-items: baseline; padding-bottom: 0.45rem; border-bottom: 1px solid var(--border); }
    .before { color: var(--text-muted); }
    .after.cleared { color: var(--warning); }
    .arrow { color: var(--text-muted); }
    @media (max-width: 600px) { .diff li { grid-template-columns: 1fr; gap: 0.1rem; } .arrow { display: none; } }
    .accept { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; font-size: var(--fs-m); cursor: pointer; }
    .accept input { flex: none; width: 1.15rem; height: 1.15rem; accent-color: var(--accent-fill); }
    .effect { margin: 0; padding: 0.6rem 0.8rem; border-radius: var(--radius); background: var(--accent-soft); font-size: var(--fs-base); }
  `,
})
export class PlanImportComponent {
  protected readonly entries = inject(EntriesService);
  private readonly sci = inject(ScienceService);
  private readonly today = isoDay(inject(PeriodService).today);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  readonly target = signal<PlanTarget | null>(null);
  protected readonly text = signal('');
  protected readonly errors = signal<string[]>([]);
  protected readonly short = short;
  protected readonly dayName = dayName;

  protected readonly parsed = computed(() => parsePlanMarkdown(this.text()));
  protected readonly running = computed(() => this.parsed().sessions.filter((s) => s.kind !== 'strength').length);
  protected readonly strength = computed(() => this.parsed().sessions.filter((s) => s.kind === 'strength').length);
  protected readonly weeks = computed(() => {
    const s = this.parsed().sessions;
    return s.length ? Math.floor((parseDay(s.at(-1)!.date).getTime() - parseDay(s[0].date).getTime()) / 604_800_000) + 1 : 0;
  });
  protected readonly past = computed(() => this.parsed().sessions.filter((s) => s.date < this.today).length);
  protected readonly after = computed(() => this.parsed().sessions.filter((s) => s.date > (this.target()?.end ?? '9999')).length);
  protected readonly replaced = computed(() => {
    const s = this.parsed().sessions;
    const old = this.target()?.plan?.sessions ?? [];
    if (!s.length) return 0;
    return old.filter((o) => o.date >= s[0].date && o.date <= s.at(-1)!.date).length;
  });
  private readonly merged = computed(() => {
    const t = this.target();
    const p = this.parsed();
    if (!t) return null;
    if (p.update) return this.days().length ? mergePlanDays(t.plan ?? null, t.id, p.sessions, p.restDays, new Date(parseDay(this.today))) : null;
    return p.sessions.length ? mergePlan(t.plan ?? null, t.id, p.sessions) : null;
  });
  protected readonly canSave = computed(() => !!this.merged());
  /** Mise à jour : jours touchés depuis aujourd'hui, avec ce qu'il y avait et ce qu'il y aura */
  protected readonly days = computed(() => {
    const p = this.parsed();
    if (!p.update) return [];
    const old = this.target()?.plan?.sessions ?? [];
    const dates = [...new Set([...p.sessions.map((s) => s.date), ...p.restDays])].filter((d) => d >= this.today).sort();
    return dates.map((date) => ({
      date,
      before: describe(old.filter((s) => s.date === date)),
      after: describe(p.sessions.filter((s) => s.date === date)),
    }));
  });
  protected readonly updatePast = computed(() => {
    const p = this.parsed();
    return new Set([...p.sessions.map((s) => s.date), ...p.restDays].filter((d) => d < this.today)).size;
  });
  /** Le plan tel qu'il serait enregistré pousse-t-il à la surcharge ? */
  protected readonly checks = computed(() => {
    const m = this.merged();
    return m ? this.sci.planAlerts(m.sessions.map((s) => toPlanned(s, this.sci.loadRates())), this.target()?.goal ?? null) : [];
  });
  protected readonly serious = computed(() => this.checks().some((c) => c.level === 'serious'));
  /** Confirmation à redonner si le texte change */
  protected readonly accepted = linkedSignal({ source: this.text, computation: () => false });
  protected readonly effect = computed(() => {
    // Effet sur la confiance : seulement pour une course (un cycle n'en a pas)
    const e = this.target()?.ev;
    const m = this.merged();
    if (!e || !m || this.serious() || this.sci.pause()) return null;
    const next = this.sci.evaluate(e.goal, m);
    if (!next) return null;
    return { before: confidenceText(e), after: confidenceText(next) };
  });

  open(t: PlanTarget): void {
    this.target.set(t);
    this.text.set('');
    this.errors.set([]);
    const d = this.dlg().nativeElement;
    if (!d.open) d.showModal();
  }

  close(): void {
    this.dlg().nativeElement.close();
  }

  protected async pick(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return this.errors.set(['Fichier trop volumineux (2 Mo au plus)']);
    this.text.set(await file.text());
    this.errors.set([]);
  }

  protected async save(): Promise<void> {
    const m = this.merged();
    if (!m || (this.serious() && !this.accepted())) return;
    try {
      await this.entries.savePlan(m);
      this.close();
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
