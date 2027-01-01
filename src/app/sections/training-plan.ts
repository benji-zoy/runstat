import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { corosSessions } from '../../engine/plan/coros-plan';
import { EntriesService } from '../core/entries.service';
import { planGap } from '../core/goals';
import { PlanTarget, planOf, toPlanned } from '../core/plan';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { SyncService } from '../core/sync.service';
import { isoDay, parseDay } from '../core/stats';
import { IconComponent } from '../ui/icon';
import { PlanAlertsComponent } from '../ui/plan-alerts';
import { AiExportDialogComponent } from '../ui/forms/ai-export-dialog';
import { PlanImportComponent } from '../ui/forms/plan-import';
import { PlanWizardComponent } from '../ui/forms/plan-wizard';
import { SessionFormComponent } from '../ui/forms/session-form';
import { errorList } from '../ui/forms/form-dialog';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const day = (iso: string) => dayFmt.format(parseDay(iso));
const stamp = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Plan d'entraînement d'un objectif (partie Préparation de la fiche) : préparer le texte pour une IA (assistant), importer
 * sa réponse, l'envoyer dans COROS. Le plan se lit et se suit semaine par semaine dans Plan › Semaine.
 */
@Component({
  selector: 'app-training-plan',
  imports: [RouterLink, IconComponent, PlanAlertsComponent, PlanImportComponent, PlanWizardComponent, AiExportDialogComponent, SessionFormComponent],
  template: `
    <app-plan-wizard #wizard />
    <app-plan-import #importer />
    <app-ai-export-dialog #adjuster />
    <app-session-form #editor />
    @let t = target();
    <div class="head">
      <h3>{{ t.cycle ? 'Plan du cycle' : 'Mon plan d’entraînement' }}</h3>
      <div class="actions">
        <button type="button" class="btn small" (click)="prepare(wizard)"><app-icon name="chat" />{{ t.cycle ? 'Préparer le cycle avec une IA' : 'Préparer mon plan avec une IA' }}</button>
        @if (own().length) {
          <button type="button" class="btn small" (click)="adjuster.open({ adjust: t }, 'adjust')"><app-icon name="chat" />Ajuster avec une IA</button>
        }
        @if (entries.available()) {
          <button type="button" class="btn small" (click)="importer.open(t)"><app-icon name="list" />{{ own().length ? 'Mettre à jour le plan' : t.cycle ? 'Importer le cycle' : 'Importer le plan' }}</button>
        }
      </div>
    </div>

    @if (inherited()) {
      <p class="muted small">{{ t.goal?.cycle ? 'Test de fin de cycle' : 'Course de préparation' }} : elle suit le plan de {{ mainName() }}.</p>
      <a class="btn go" routerLink="/plan"><app-icon name="calendar" />Voir le plan semaine par semaine<app-icon name="arrow" /></a>
    }

    @if (own().length) {
      <p class="muted small">
        {{ own().length }} séances, du {{ day(own()[0].date) }} au {{ day(own().at(-1)!.date) }} · importé le {{ stamp(t.plan!.importedAt) }}.
      </p>
      <app-plan-alerts [checks]="alerts()" />
      @if (gap(); as g) {
        <p class="small">{{ g }}</p>
      }
      <a class="btn go" routerLink="/plan"><app-icon name="calendar" />Voir le plan semaine par semaine<app-icon name="arrow" /></a>

      @if (entries.available() && corosReady()) {
        <div class="coros">
          @if (coros()?.sentAt && coros()?.editedAt) {
            <p class="edited small" role="status"><app-icon name="warning" />Modifications à renvoyer dans COROS : le plan a changé depuis l'envoi du {{ stamp(coros()!.sentAt!) }}.</p>
          }
          <button type="button" class="btn small" [disabled]="entries.saving()" (click)="toCoros()"><app-icon name="sync" />{{ coros()?.sentAt ? 'Renvoyer dans COROS' : 'Envoyer dans COROS' }}</button>
          @if (confirming()) {
            <div class="confirm" role="alertdialog" aria-label="Envoyer dans COROS">
              <p>{{ corosSummary() }}</p>
              <div class="actions">
                <button type="button" class="btn small" (click)="confirming.set(false)">Annuler</button>
                <button type="button" class="btn small primary" [disabled]="entries.saving()" (click)="send()">{{ entries.saving() ? 'Envoi…' : 'Envoyer' }}</button>
              </div>
            </div>
          }
          @if (coros(); as c) {
            @if (c.sentAt) {
              <p class="muted small">Dans COROS depuis le {{ stamp(c.sentAt) }} : {{ c.sessions }} séances sur {{ c.weeks }} semaines{{ c.until ? ' (jusqu’au ' + day(c.until) + ', le reste à un prochain envoi)' : '' }}.</p>
            }
            @if (c.errorAt && (!c.sentAt || c.errorAt > c.sentAt)) {
              <p class="warn small">Dernier envoi refusé ({{ stamp(c.errorAt) }}) : {{ c.error }}</p>
            }
          }
          @if (notice(); as n) {
            <p class="small" role="status">{{ n }}</p>
          }
        </div>
      }

      @if (entries.available()) {
        <button type="button" class="btn small add" (click)="editor.open(t, null, today)"><app-icon name="plus" />Ajouter une séance</button>
        <button type="button" class="btn small danger del" (click)="remove()"><app-icon name="close" />Supprimer le plan</button>
      }
    } @else if (!inherited()) {
      <p class="muted small">Pas encore de plan : « {{ t.cycle ? 'Préparer le cycle' : 'Préparer mon plan' }} avec une IA » prépare le texte à lui donner (volume, séances, intensité, renfo{{ t.cycle ? '' : ', courses de préparation' }}), puis importe sa réponse ici. {{ t.cycle ? 'Le suivi du cycle comparera ensuite le prévu et le fait.' : 'L’indice de préparation en tiendra compte.' }}</p>
    }
  `,
  styles: `
    :host { display: grid; gap: 0.7rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.5rem; }
    h3 { margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .small { margin: 0; font-size: var(--fs-m); }
    .warn { color: var(--warning); }
    .coros { display: grid; gap: 0.4rem; justify-items: start; }
    .confirm { display: grid; gap: 0.5rem; padding: 0.7rem 0.85rem; border-radius: var(--radius); background: var(--surface-2); border: 1px solid var(--border); font-size: var(--fs-m); }
    .confirm p { margin: 0; }
    .del, .add { justify-self: start; }
    .edited { display: flex; gap: 0.4rem; align-items: center; padding: 0.5rem 0.7rem; border-radius: var(--radius); border: 1px solid var(--warning); color: var(--warning); }
    .go { justify-self: start; }
  `,
})
export class TrainingPlanComponent {
  readonly target = input.required<PlanTarget>();
  protected readonly entries = inject(EntriesService);
  private readonly sci = inject(ScienceService);
  private readonly sync = inject(SyncService);
  private readonly ref = inject(PeriodService).today;
  protected readonly today = isoDay(this.ref);
  protected readonly day = day;
  protected readonly stamp = stamp;
  protected readonly confirming = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected readonly own = computed(() => this.target().plan?.sessions ?? []);
  private readonly goals = computed(() => this.sci.goals().map((x) => x.goal));
  /** Course de préparation ou test de fin de cycle : suit le plan d'un autre */
  protected readonly inherited = computed(() => {
    const g = this.target().goal;
    return !!g && !this.own().length && (!!g.parent || !!g.cycle) && planOf(g, this.goals(), this.sci.cycles()).length > 0;
  });
  protected readonly mainName = computed(() => {
    const g = this.target().goal;
    return this.goals().find((x) => x.id === g?.parent)?.name ?? this.sci.cycles().find((c) => c.id === g?.cycle)?.name ?? '';
  });
  protected readonly coros = computed(() => this.target().plan?.coros ?? null);
  /** Alertes de surcharge, sur les séances à venir de ce plan */
  protected readonly alerts = computed(() => this.sci.pause() ? [] : this.sci.planAlerts(this.own().map((s) => toPlanned(s, this.sci.loadRates())), this.target().goal ?? null));
  /** Plan sans effet sur la confiance ; jamais à côté d'une alerte grave, qui demande d'en faire moins */
  protected readonly gap = computed(() => {
    const e = this.target().ev;
    return e && !this.alerts().some((c) => c.level === 'serious') ? planGap(e) : null;
  });
  protected readonly corosReady = computed(() => !!this.sync.status()?.corosConnected);
  protected readonly corosSummary = computed(() => {
    const plan = this.target().plan;
    if (!plan) return '';
    const running = corosSessions(plan).filter((s) => s.date >= this.today);
    const strength = plan.sessions.filter((s) => s.kind === 'strength' && s.date >= this.today).length;
    return `${running.length} séances de course à partir d'aujourd'hui (16 semaines au plus), dans un plan COROS « RunStat · ${this.target().name} »${this.coros()?.sentAt ? ' réécrit d’un bloc à partir d’aujourd’hui' : ''}. ${strength ? `Le renfo (${strength} séances) reste dans RunStat. ` : ''}Il apparaîtra dans le calendrier de la montre.`;
  });

  protected prepare(wizard: PlanWizardComponent): void {
    const t = this.target();
    if (t.ev) wizard.open(t.ev);
    else if (t.cycle) wizard.openCycle(t.cycle);
  }


  protected toCoros(): void {
    this.notice.set(null);
    this.confirming.set(true);
  }

  protected async send(): Promise<void> {
    try {
      this.notice.set(await this.entries.sendPlanToCoros(this.target().id));
      this.confirming.set(false);
    } catch (e) {
      this.notice.set(errorList(e).join(' ; '));
      this.confirming.set(false);
    }
  }

  protected async remove(): Promise<void> {
    if (!confirm(`Supprimer le plan de ${this.target().name} ? Il reste dans COROS s'il y a été envoyé.`)) return;
    try {
      await this.entries.deletePlan(this.target().id);
    } catch (e) {
      this.notice.set(errorList(e).join(' ; '));
    }
  }
}
