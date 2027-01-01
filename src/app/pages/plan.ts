import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatchDoubt, PlanMatch, SessionMatch, weekOf } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { STATE_LABELS, plannedBlocks, scoreColor, planWeek, planWeekNumber, planWeekStarts, sessionLink, sessionTarget, withLink, withoutLinks } from '../core/plan-view';
import { PlanTarget, cycleLastDay, cycleTarget, goalTarget, planSessionByKey } from '../core/plan';
import { alignSteps } from '../core/plan-slots';
import { confidenceText } from '../core/goals';
import { clock, duration, num, pace } from '../core/format';
import { isoDay, parseDay } from '../core/stats';
import { Activity, PlannedSession } from '../core/models';
import { IconComponent } from '../ui/icon';
import { PlanAlertsComponent } from '../ui/plan-alerts';
import { PlanBlocksComponent } from '../ui/plan-blocks';
import { SessionHintsComponent } from '../ui/session-hints';
import { SessionFormComponent } from '../ui/forms/session-form';
import { LinkDialogComponent } from '../ui/forms/link-dialog';
import { errorList } from '../ui/forms/form-dialog';
import { FreeWeekComponent } from '../sections/free-week';
import { PlanReviewComponent } from '../ui/plan-review';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
const raceFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' });
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Plan › Semaine : la semaine du plan suivi, une carte par séance (sept colonnes sur ordinateur), rapprochée des sorties faites
 * (même dans le désordre) ; un doute se lève d'un geste, un lien se corrige dans « Quelle sortie correspond ? ».
 */
@Component({
  selector: 'app-plan',
  imports: [RouterLink, IconComponent, PlanAlertsComponent, LinkDialogComponent, PlanReviewComponent, PlanBlocksComponent, SessionHintsComponent, SessionFormComponent, FreeWeekComponent],
  template: `
    <app-link-dialog #links />
    <app-session-form #editor />
    @if (match(); as m) {
      @let w = week()!;
      <section class="head">
        <div class="nav">
          <button type="button" class="icon-btn" [disabled]="index() === 0" (click)="step(-1)" aria-label="Semaine précédente"><app-icon name="back" /></button>
          <div class="title">
            <h2>{{ range(w.start) }}</h2>
            <span class="muted small"><span class="wide">{{ planName() }} · </span>Semaine {{ weekNo().n }} sur {{ weekNo().of }}{{ w.phase ? ' · ' + w.phase : '' }}</span>
          </div>
          <button type="button" class="icon-btn fwd" [disabled]="index() === starts().length - 1" (click)="step(1)" aria-label="Semaine suivante"><app-icon name="back" /></button>
        </div>
        <div class="totals">
          <div><span class="v">{{ w.rings.km.value }} / {{ w.rings.km.max }}</span><span class="muted small">km</span></div>
          <div><span class="v">{{ w.rings.sessions.value }} / {{ w.rings.sessions.max }}</span><span class="muted small">séances</span></div>
          @if (m.adherence.last4.pct !== null) {
            <div><span class="v" [attr.data-color]="scoreColor(m.adherence.last4.pct)">{{ m.adherence.last4.pct }} %</span><span class="muted small">suivi sur 4 sem.</span></div>
          }
        </div>
      </section>

      <app-plan-alerts [checks]="sci.upcomingAlerts()" />

      <div class="days">
        @for (d of days(); track d.date) {
          @let rest = !d.sessions.length && !d.unplanned.length;
          <section class="day" [class.today]="d.date === today()" [class.rest]="rest" [class.bare]="rest && !canAddStrength(d)">
            <h3 [attr.aria-current]="d.date === today() ? 'date' : null">{{ dname(d.date) }} <b>{{ dnum(d.date) }}</b></h3>
            <div class="items">
              @if (rest) { <span class="muted off">Repos</span> }
              @for (s of d.sessions; track s.key) {
                @let doubt = doubtOf(s);
                @let p = planned(s);
                @if (doubt && entries.available()) {
                  <div class="doubt">
                    <p><b>C'était laquelle ?</b> {{ doubtText(doubt) }}</p>
                    <div class="actions">
                      <button type="button" class="btn small" (click)="confirm(doubt, false)">{{ s.name }}</button>
                      @if (doubt.altSession || doubt.altRuns) {
                        <button type="button" class="btn small" (click)="confirm(doubt, true)">{{ altLabel(doubt) }}</button>
                      }
                      <button type="button" class="btn small" (click)="links.openSession(s.key)">Autre…</button>
                    </div>
                  </div>
                } @else {
                  <div class="item" [attr.data-kind]="s.kind" [attr.data-state]="s.state">
                    @if (blocks(p); as b) { <app-plan-blocks class="mini" [slots]="b" [bare]="true" /> }
                    <div class="txt">
                      <span class="marks"><a class="name" [routerLink]="link(s.key)">{{ s.name }}</a>@if (s.isKey) { <span class="pill">clé</span> }</span>
                      <span class="soft small">{{ line(s) }}</span>
                      @if (s.state !== 'upcoming') {
                        <span class="marks">
                          <span class="state" [attr.data-state]="s.state">@if (s.state === 'done') { <app-icon name="check" /> }{{ stateLabel(s) }}</span>
                          @if (s.completion?.global != null) {
                            <span class="pill" [attr.data-color]="scoreColor(s.completion!.global)">{{ s.completion!.global }} %</span>
                          }
                        </span>
                      }
                      @if (p && !s.runs.length && s.state !== 'skipped' && s.date >= today()) { <app-session-hints [session]="p" /> }
                    </div>
                    @if (s.kind === 'strength' && entries.available() && s.date <= today()) {
                      <button type="button" class="btn small" [disabled]="entries.saving()" (click)="toggleStrength(s)">{{ s.state === 'done' ? 'Décocher' : 'Cocher' }}</button>
                    }
                  </div>
                }
              }
              @for (a of d.unplanned; track a.id) {
                <div class="item">
                  <div class="txt">
                    <a class="name" [routerLink]="['/sortie', a.id]">{{ a.name || 'Sortie' }}</a>
                    <span class="soft small">non prévue · {{ num(a.distanceKm, 1) }} km · {{ duration(a.durationSec) }}</span>
                  </div>
                  @if (entries.available()) {
                    <button type="button" class="btn small" (click)="links.openRun(a.id)">Associer</button>
                  }
                </div>
              }
              @if (canAddStrength(d)) {
                <button type="button" class="add-str" [disabled]="entries.saving()" (click)="addStrength(d.date)"><app-icon name="plus" />Renfo fait</button>
              }
            </div>
          </section>
        }
      </div>
      @if (error().length) { <p class="error small" role="alert">{{ error()[0] }}</p> }
      @if (entries.available() && target(); as t) {
        <button type="button" class="btn add" (click)="editor.open(t, null, newDate())"><app-icon name="plus" />Ajouter une séance</button>
      }
      @if (hasShoes()) {
        <p class="muted small foot shoes"><app-icon name="shoe" />Paire conseillée selon la séance. {{ coros() ? 'Tu choisis la vraie sur ta montre.' : 'Tu choisis la vraie sur la fiche de la sortie.' }}</p>
      }

      <div class="desk">
        <section class="card volume">
          <div class="card-head"><h2 class="label">Volume du plan</h2><span class="muted small">km par semaine</span></div>
          <div class="bars">
            @for (b of volume(); track b.start) {
              <button type="button" [class.on]="b.on" [attr.aria-current]="b.on" [attr.aria-label]="b.label + ', ' + b.planned + ' km prévus' + (b.done ? ', ' + b.done + ' km faits' : '')" (click)="chosen.set(b.index)">
                <b>{{ b.planned }}</b>
                <span class="col"><i class="plan" [style.height.%]="b.plannedPct"></i><i class="done" [style.height.%]="b.donePct"></i></span>
                <small>{{ b.short }}</small>
              </button>
            }
          </div>
          <span class="muted small keys"><i class="done"></i>fait <i class="plan"></i>prévu</span>
        </section>
        @if (nextRace(); as e) {
          <section class="card race">
            <div class="card-head"><h2 class="label">Prochaine course</h2><a class="go" [routerLink]="['/courses', e.goal.id]" [queryParams]="{ partie: 'strategie' }">Stratégie <app-icon name="arrow" /></a></div>
            <div class="race-id">
              <span class="display">{{ e.daysLeft ? 'J-' + e.daysLeft : 'Jour J' }}</span>
              <div><b>{{ e.goal.name }}</b><span class="muted small">{{ raceDate(e.goal.date) }}{{ e.goal.targetSec ? ' · objectif ' + clock(e.goal.targetSec) : '' }}</span></div>
            </div>
            @if (sci.pauseText(); as t) {
              <p class="muted small">{{ t }}</p>
            } @else {
              <div class="progress" aria-hidden="true"><span [style.width.%]="e.index"></span></div>
              <div class="card-head small"><span><b>{{ confidenceText(e) }}</b> de confiance</span><b [attr.data-tone]="e.verdict.tone">{{ e.verdict.label }}</b></div>
            }
          </section>
        }
      </div>

      @if (review(); as r) {
        <section class="card bilan">
          <div class="bilan-head">
            <h2>{{ scope() === 'week' ? (r.partial ? 'Bilan de la semaine, à ce jour' : 'Bilan de la semaine') : 'Bilan du plan, à ce jour' }}</h2>
            <div class="seg" role="group" aria-label="Période du bilan">
              <button type="button" [class.active]="scope() === 'week'" [attr.aria-pressed]="scope() === 'week'" (click)="scope.set('week')">Semaine</button>
              <button type="button" [class.active]="scope() === 'plan'" [attr.aria-pressed]="scope() === 'plan'" (click)="scope.set('plan')">Tout le plan</button>
            </div>
          </div>
          <app-plan-review [review]="r" />
          <p class="muted small foot">{{ regularity(m) }}</p>
        </section>
      }
      <p class="muted small foot">Une sortie est rapprochée de la séance qu'elle réalise dans la semaine, même un autre jour ou dans le désordre. En cas de doute, la question est posée ici.</p>
    } @else {
      <app-free-week />
    }
  `,
  styles: `
    :host { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.9rem; margin-top: 1rem; }
    app-link-dialog, app-session-form { display: contents; }
    .head { display: grid; gap: 0.8rem; }
    .nav { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
    .nav .icon-btn { flex: none; width: 2.75rem; height: 2.75rem; border-color: var(--border); background: var(--surface-2); }
    .nav .icon-btn:disabled { opacity: 0.35; pointer-events: none; }
    .fwd app-icon { transform: scaleX(-1); }
    .title { display: grid; justify-items: center; text-align: center; gap: 0.1rem; }
    .title h2 { margin: 0; font: 700 var(--fs-l) var(--font-body); }
    .wide { display: none; }
    .totals { display: grid; grid-template-columns: repeat(3, auto); justify-content: space-between; gap: 0.6rem; }
    .totals > div { display: grid; }
    .v { font-family: var(--font-mono); font-size: var(--fs-xl); font-weight: 700; font-variant-numeric: tabular-nums; }
    .v[data-color='green'] { color: var(--good-text); }
    .v[data-color='yellow'] { color: var(--amber); }
    .v[data-color='orange'] { color: var(--bad); }

    .days { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; }
    .day { display: grid; grid-template-columns: 2.4rem minmax(0, 1fr); gap: 0.8rem; padding: 0.75rem 0.9rem; background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius); }
    .day.rest { padding-block: 0.4rem; background: none; border-color: transparent; align-items: center; }
    .day.bare { display: none; }
    .day.today { border-color: var(--text-primary); }
    h3 { margin: 0; display: grid; justify-items: center; align-content: start; font: 500 var(--fs-s) var(--font-body); color: var(--text-secondary); }
    h3 b { font: 700 var(--fs-l) var(--font-mono); color: var(--text-primary); }
    .items { display: grid; gap: 0.7rem; min-width: 0; }
    .rest .items { display: flex; align-items: center; justify-content: space-between; }
    .off { font-size: var(--fs-m); }
    .item { --kind: var(--neutral); position: relative; display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; min-height: 44px; padding-left: 0.9rem; }
    .item::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 4px; border-radius: 2px; background: var(--kind); }
    .item[data-kind='easy'] { --kind: var(--series-1); }
    .item[data-kind='quality'] { --kind: var(--series-4); }
    .item[data-kind='long'] { --kind: var(--series-3); }
    .item[data-kind='race'] { --kind: var(--accent-fill); }
    .txt { display: grid; gap: 0.2rem; min-width: 0; }
    .name { font-weight: 700; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
    /* Toute la carte ouvre la fiche ; les boutons restent au-dessus */
    .name::after { content: ''; position: absolute; inset: 0; border-radius: var(--radius-s); }
    .name:focus-visible { outline: none; }
    .name:focus-visible::after { outline: 2px solid var(--accent); }
    .item .btn { position: relative; flex: none; }
    .item:hover .name { color: var(--accent-text); }
    .item[data-state='missed'] .name, .item[data-state='skipped'] .name { color: var(--text-secondary); text-decoration: line-through; text-decoration-color: var(--text-muted); }
    .soft { color: var(--text-secondary); }
    .mini { display: none; --bars-h: 46px; }
    .marks { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; }
    .state { display: inline-flex; align-items: center; gap: 0.25rem; font-size: var(--fs-s); font-weight: 600; color: var(--text-secondary); }
    .state[data-state='done'] { color: var(--good-text); }
    .state[data-state='late'], .state[data-state='adapted'] { color: var(--amber); }
    .state[data-state='missed'] { color: var(--bad); }
    .pill { font-size: var(--fs-xs); font-weight: 600; padding: 0.05rem 0.45rem; border-radius: 99px; background: var(--surface-3); color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    .pill[data-color='green'] { background: color-mix(in srgb, var(--accent-fill) 22%, transparent); color: var(--accent-text); }
    .pill[data-color='yellow'] { background: color-mix(in srgb, var(--amber) 18%, transparent); color: var(--amber); }
    .pill[data-color='orange'] { background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--bad); }
    .add-str { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 32px; padding: 0 0.6rem; border: 1px dashed var(--border); border-radius: 99px; background: none; color: var(--text-secondary); font: inherit; font-size: var(--fs-s); cursor: pointer; }
    .add-str:hover:not(:disabled) { color: var(--accent-text); border-color: var(--accent-text); }
    .doubt { display: grid; gap: 0.5rem; padding: 0.7rem; border-radius: var(--radius); border: 1px dashed var(--series-1); background: var(--surface-2); }
    .doubt p { margin: 0; font-size: var(--fs-m); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .add { justify-content: center; min-height: 46px; font-size: var(--fs-base); }
    .foot { margin: 0; }
    .shoes { display: flex; gap: 0.6rem; }

    .desk { display: none; }
    .card { display: grid; gap: 0.9rem; align-content: start; }
    .card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 0.6rem; }
    .card-head .label { margin: 0; font: 600 var(--fs-xs) var(--font-body); letter-spacing: 0.08em; }
    .bars { display: flex; align-items: end; gap: 0.5rem; }
    .bars button { flex: 1 1 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.35rem; justify-items: center; padding: 0; border: 0; background: none; color: var(--text-secondary); font: inherit; cursor: pointer; }
    .bars b { font: 600 var(--fs-s) var(--font-mono); }
    .bars small { font-size: var(--fs-xs); }
    .col { position: relative; width: 100%; height: 96px; }
    .col i { position: absolute; inset: auto 0 0; border-radius: 4px; }
    i.plan { background: var(--surface-3); }
    i.done { background: var(--accent-fill); }
    .bars .on { color: var(--text-primary); }
    .bars .on .plan { outline: 2px solid var(--text-primary); outline-offset: 1px; }
    .keys { display: flex; align-items: center; gap: 0.35rem; }
    .keys i { width: 11px; height: 11px; border-radius: 4px; }
    .keys i + i, .keys .plan { margin-left: 0.6rem; }
    .go { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 24px; color: var(--accent-text); font-weight: 600; font-size: var(--fs-s); text-decoration: none; }
    .race-id { display: flex; align-items: center; gap: 0.9rem; }
    .race-id .display { font-size: var(--fs-3xl); color: var(--accent); }
    .race-id > div { display: grid; min-width: 0; }
    [data-tone='good'] { color: var(--good-text); }
    [data-tone='warning'] { color: var(--warning); }
    [data-tone='critical'] { color: var(--critical-text); }
    .bilan-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.6rem; }
    .bilan-head h2 { margin: 0; }
    .empty { justify-items: start; }
    .empty h2 { margin: 0; }
    .small { font-size: var(--fs-s); }
    .error { color: var(--bad); margin: 0; }

    @media (min-width: 1024px) {
      .head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.8rem 2.5rem; padding-right: 13rem; }
      .title { min-width: 17rem; }
      .wide { display: inline; }
      .totals { gap: 2rem; }
      .add { position: absolute; top: 0; right: 0; }
      .days { grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: start; }
      .day, .day.rest, .day.bare { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.45rem; padding: 0; background: none; border: 0; }
      h3 { display: block; }
      h3 b { font: inherit; }
      .today h3, .today h3 b { color: var(--text-primary); font-weight: 700; }
      .items, .rest .items { display: grid; justify-items: stretch; gap: 0.5rem; }
      .off { padding: 0.7rem 0.3rem; }
      .item { flex-direction: column; align-items: stretch; padding: 0.7rem; background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius); }
      .item::before { display: none; }
      .item .btn { align-self: start; }
      .today .item { border-color: var(--text-primary); }
      .mini { display: grid; }
      .desk { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 1rem; }
    }
  `,
})
export class PlanPage {
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly data = inject(DataService);
  protected readonly coros = computed(() => this.sci.sources().activities === 'coros');
  private readonly period = inject(PeriodService);
  protected readonly links = viewChild.required<LinkDialogComponent>('links');

  protected readonly num = num;
  protected readonly duration = duration;
  protected readonly clock = clock;
  protected readonly confidenceText = confidenceText;
  protected readonly scoreColor = scoreColor;
  protected readonly today = computed(() => isoDay(this.period.today));

  protected readonly match = computed(() => this.sci.planMatch());
  protected readonly starts = computed(() => (this.match() ? planWeekStarts(this.match()!) : []));
  protected readonly weekNo = computed(() => planWeekNumber(this.starts(), this.index()));
  private readonly calendar = computed(() => new Map<string, PlannedSession>(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p])));
  /** Semaine affichée : celle d'aujourd'hui, sinon la plus proche avant */
  protected readonly chosen = signal<number | null>(null);
  protected readonly index = computed(() => {
    const starts = this.starts();
    if (this.chosen() !== null) return Math.min(starts.length - 1, Math.max(0, this.chosen()!));
    const now = weekOf(this.today());
    const i = starts.findIndex((s) => s >= now);
    return i < 0 ? starts.length - 1 : starts[i] === now || i === 0 ? i : i - 1;
  });
  protected readonly week = computed(() => {
    const m = this.match();
    const start = this.starts()[this.index()];
    return m && start ? planWeek(m, start, this.calendar(), this.data.activities(), this.sci.loadRates().easyPace) : null;
  });
  protected readonly days = computed(() => {
    const w = this.week();
    if (!w) return [];
    // Une séance faite se range au jour où elle a été faite (dans la semaine) ; prévue ou manquée, à son jour prévu
    const shown = (s: SessionMatch) => {
      const d = s.runs.length ? this.data.activities().find((a) => a.id === s.runs[0])?.date : null;
      return d && d >= w.start && d <= plusDays(w.start, 6) ? d : s.date;
    };
    return Array.from({ length: 7 }, (_, i) => {
      const date = plusDays(w.start, i);
      return { date, sessions: w.sessions.filter((s) => shown(s) === date), unplanned: w.unplanned.filter((a) => a.date === date) };
    });
  });

  /** Plan suivi : course à venir qui a un plan, sinon cycle en cours, sinon calendrier COROS */
  protected readonly planName = computed(() => {
    const goal = this.sci.firstUpcoming((g) => !!g.plan?.sessions.length && !g.cycle);
    if (goal) return goal.goal.name;
    const cycle = this.sci.cycles().find((c) => c.start <= this.today() && cycleLastDay(c) >= this.today());
    if (cycle) return cycle.name;
    return this.data.data()?.planned?.sessions?.length ? 'Calendrier COROS' : 'Plan';
  });

  protected readonly error = signal<string[]>([]);

  /** Bilan : la semaine affichée (commencée), ou tout le plan jusqu'à aujourd'hui */
  protected readonly scope = signal<'week' | 'plan'>('week');
  protected readonly review = computed(() => {
    const w = this.week();
    const starts = this.starts();
    if (!w || !starts.length) return null;
    if (this.scope() === 'plan') return this.sci.planReview(starts[0], plusDays(starts.at(-1)!, 6));
    if (w.start > this.today()) return null;
    const r = this.sci.planReview(w.start, plusDays(w.start, 6));
    return r && (r.due || r.qualities.length) ? r : null;
  });

  private readonly targets = computed<PlanTarget[]>(() => [...this.sci.goals().map(goalTarget), ...this.sci.cycles().map(cycleTarget)]);
  /** Plan importé (objectif ou cycle) de la semaine affichée : celui qui contient ses séances */
  private readonly weekTarget = computed(() => this.targets().find((t) => this.week()?.sessions.some((s) => planSessionByKey(t, s.key))) ?? null);
  /** Plan qui reçoit une séance ajoutée : celui de la semaine, sinon un plan importé encore en cours */
  protected readonly target = computed(() => this.weekTarget() ?? this.targets().find((t) => t.plan?.sessions.length && t.end >= this.today()) ?? null);
  protected readonly newDate = computed(() => {
    const start = this.week()?.start ?? this.today();
    return start <= this.today() && this.today() <= plusDays(start, 6) ? this.today() : start;
  });

  /** Volume prévu et fait, semaine par semaine, du plan de la semaine affichée */
  protected readonly volume = computed(() => {
    const m = this.match();
    if (!m) return [];
    const { n, of } = this.weekNo();
    const first = this.index() - n + 1;
    const t = this.weekTarget();
    const weeks = this.starts().slice(first, first + of).map((start, i) => {
      const { value: done, max: planned } = planWeek(m, start, this.calendar(), this.data.activities(), this.sci.loadRates().easyPace).rings.km;
      const race = !!t?.goal && t.end >= start && t.end <= plusDays(start, 6);
      return { start, index: first + i, on: i === n - 1, done, planned, label: race ? 'Semaine de la course' : `Semaine ${i + 1}`, short: race ? 'Course' : `S${i + 1}` };
    });
    const top = Math.max(1, ...weeks.map((w) => Math.max(w.done, w.planned)));
    return weeks.map((w) => ({ ...w, plannedPct: (100 * w.planned) / top, donePct: (100 * w.done) / top }));
  });
  protected readonly nextRace = computed(() => this.sci.firstUpcoming());
  protected readonly hasShoes = computed(() => !!this.week()?.sessions.some((s) => s.date >= this.today() && this.planned(s) && this.sci.shoeFor(this.planned(s)!)));

  protected planned = (s: SessionMatch) => this.calendar().get(s.key) ?? null;
  protected blocks(p: PlannedSession | null) {
    const b = plannedBlocks(p, this.sci.loadRates().easyPace, this.sci.athlete().hrMax);
    return b && alignSteps(b, null, []);
  }

  /** Renfo fait un jour où le plan n'en prévoyait pas : jour passé ou aujourd'hui, sans renfo prévu */
  protected canAddStrength = (d: { date: string; sessions: SessionMatch[] }) =>
    this.entries.available() && !!this.weekTarget() && d.date <= this.today() && !d.sessions.some((s) => s.kind === 'strength');

  protected async addStrength(date: string): Promise<void> {
    const t = this.weekTarget();
    if (!t) return;
    const name = 'Renfo';
    this.error.set([]);
    try {
      await this.entries.addPlanSession(t.id, { date, kind: 'strength', name, durationMin: 30 });
      await this.entries.savePlanLinks(withLink(this.data.data()?.planLinks, { session: sessionKey(date, name), done: true, at: new Date().toISOString() }));
    } catch (e) {
      this.error.set(errorList(e));
    }
  }

  protected step(d: number): void {
    this.chosen.set(this.index() + d);
  }

  protected link = (key: string) => (this.match() ? sessionLink(this.match()!, key) : null);
  /** « 11 au 17 janvier », « 29 décembre au 4 janvier » */
  protected range(start: string): string {
    const [a, b] = [parseDay(start), parseDay(plusDays(start, 6))];
    const nth = (d: Date) => (d.getDate() === 1 ? '1er' : String(d.getDate()));
    return `${nth(a)}${a.getMonth() === b.getMonth() ? '' : ` ${monthFmt.format(a)}`} au ${nth(b)} ${monthFmt.format(b)}`;
  }
  protected raceDate = (iso: string) => raceFmt.format(parseDay(iso));
  protected dname = (iso: string) => dayFmt.format(parseDay(iso));
  protected dnum = (iso: string) => String(parseDay(iso).getDate());
  /** Assiduité sur 4 semaines : séances clés, série, renfo, séances sautées */
  protected regularity({ adherence: a }: PlanMatch): string {
    const parts = [
      `${a.last4.done} séance${a.last4.done > 1 ? 's' : ''} sur ${a.last4.due}`,
      ...(a.keyLast4.due ? [`${a.keyLast4.done} séance${a.keyLast4.done > 1 ? 's clés' : ' clé'} sur ${a.keyLast4.due}`] : []),
    ];
    return `Sur 4 semaines : ${parts.join(', ')}.${a.streak ? ` ${a.streak} semaine${a.streak > 1 ? 's complètes' : ' complète'} d'affilée.` : ''}${
      a.strength.due ? ` Renfo : ${a.strength.done} sur ${a.strength.due}, à part.` : ''}${
      a.skipped ? ` ${a.skipped} séance${a.skipped > 1 ? 's sautées' : ' sautée'} exprès, comptée${a.skipped > 1 ? 's' : ''} comme manquée${a.skipped > 1 ? 's' : ''} : c'était peut-être la bonne décision.` : ''}`;
  }
  protected stateLabel = (s: SessionMatch) => (s.moved && s.state !== 'upcoming' ? `${STATE_LABELS[s.state]}, déplacée` : STATE_LABELS[s.state]);

  protected line(s: SessionMatch): string {
    const p = this.calendar().get(s.key);
    if (!s.runs.length) {
      const target = p && sessionTarget(p);
      return [p?.distanceKm && s.kind !== 'strength' ? `${num(p.distanceKm, 1)} km` : null, target ?? (p?.durationSec ? duration(p.durationSec) : null)].filter(Boolean).join(' · ');
    }
    const acts = s.runs.map((id) => this.data.activities().find((a) => a.id === id)).filter((a): a is Activity => !!a);
    // Rangée au jour de la sortie dans la semaine : on rappelle le jour prévu ; faite la semaine voisine : le jour où elle l'a été
    const sameWeek = acts[0] && weekOf(acts[0].date) === weekOf(s.date);
    const when = !acts[0] || acts[0].date === s.date ? '' : sameWeek ? `prévue ${dayFmt.format(parseDay(s.date))} · ` : `faite ${dayFmt.format(parseDay(acts[0].date))} · `;
    const [km, sec] = [acts.reduce((t, a) => t + a.distanceKm, 0), acts.reduce((t, a) => t + a.durationSec, 0)];
    return `${when}${num(km, 1)} km · ${pace(sec / km)} /km${s.origin === 'manual' ? ' · choisie par toi' : ''}`;
  }

  // Doutes
  protected doubtOf = (s: SessionMatch) => this.match()?.doubts.find((d) => d.session === s.key) ?? null;
  protected doubtText(d: MatchDoubt): string {
    const acts = d.runs.map((id) => this.data.activities().find((a) => a.id === id)).filter((a): a is Activity => !!a);
    if (!acts.length) return '';
    const km = num(acts.reduce((t, a) => t + a.distanceKm, 0), 1);
    const when = dayFmt.format(parseDay(acts[0].date));
    return d.altSession
      ? `Ta sortie de ${when} (${km} km, ${duration(acts.reduce((t, a) => t + a.durationSec, 0))}) ressemble à deux séances.`
      : `Ta sortie de ${when} (${km} km) correspond-elle à cette séance ?`;
  }
  protected altLabel(d: MatchDoubt): string {
    if (d.altSession) return this.match()?.sessions.find((s) => s.key === d.altSession)?.name ?? 'L’autre séance';
    const a = d.altRuns?.length ? this.data.activities().find((x) => x.id === d.altRuns![0]) : null;
    return a ? `La sortie de ${dayFmt.format(parseDay(a.date))}` : 'Une autre sortie';
  }

  protected async confirm(d: MatchDoubt, alt: boolean): Promise<void> {
    const link = !alt
      ? { session: d.session, activities: d.runs }
      : d.altSession ? { session: d.altSession, activities: d.runs } : { session: d.session, activities: d.altRuns ?? [] };
    await this.saveLinks(withLink(this.data.data()?.planLinks, { ...link, at: new Date().toISOString() }));
  }

  protected async toggleStrength(s: SessionMatch): Promise<void> {
    const file = this.data.data()?.planLinks;
    await this.saveLinks(s.state === 'done' ? withoutLinks(file, { session: s.key }) : withLink(file, { session: s.key, done: true, at: new Date().toISOString() }));
  }

  private async saveLinks(file: Parameters<EntriesService['savePlanLinks']>[0]): Promise<void> {
    this.error.set([]);
    try {
      await this.entries.savePlanLinks(file);
    } catch (e) {
      this.error.set(errorList(e));
    }
  }
}
