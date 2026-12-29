import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatchDoubt, SessionMatch, weekOf } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { STATE_LABELS, isRunning, scoreColor, planWeek, planWeekNumber, planWeekStarts, sessionLink, withLink, withoutLinks } from '../core/plan-view';
import { PLAN_KIND_LABELS, PlanTarget, cycleLastDay, cycleTarget, goalTarget, planSessionByKey } from '../core/plan';
import { duration, num } from '../core/format';
import { isoDay, parseDay } from '../core/stats';
import { Activity, PlannedSession } from '../core/models';
import { IconComponent } from '../ui/icon';
import { RingComponent } from '../ui/ring';
import { LinkDialogComponent } from '../ui/forms/link-dialog';
import { errorList } from '../ui/forms/form-dialog';
import { PlanReviewComponent } from '../ui/plan-review';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Journal › Plan : la semaine du plan suivi, séance par séance, rapprochée des sorties faites (même dans le désordre),
 * anneaux de la semaine, assiduité ; un doute se lève d'un geste, un lien se corrige dans « Quelle sortie correspond ? ».
 */
@Component({
  selector: 'app-plan',
  imports: [RouterLink, IconComponent, RingComponent, LinkDialogComponent, PlanReviewComponent],
  template: `
    <app-link-dialog #links />
    @if (match(); as m) {
      @let w = week()!;
      <section class="card head">
        <div class="nav">
          <button type="button" class="icon-btn" [disabled]="index() === 0" (click)="step(-1)" aria-label="Semaine précédente"><app-icon name="back" /></button>
          <div class="title">
            <span class="kicker">{{ planName() }}</span>
            <b class="display">Semaine {{ weekNo().n }}<small> sur {{ weekNo().of }}</small></b>
            <span class="muted small">du {{ date(w.start) }} au {{ date(plus(w.start, 6)) }}{{ w.phase ? ' · ' + w.phase : '' }}</span>
          </div>
          <button type="button" class="icon-btn fwd" [disabled]="index() === starts().length - 1" (click)="step(1)" aria-label="Semaine suivante"><app-icon name="back" /></button>
        </div>
        <div class="rings">
          <app-ring [value]="w.rings.sessions.value" [max]="w.rings.sessions.max" [center]="w.rings.sessions.value + '/' + w.rings.sessions.max" label="Séances" />
          <app-ring [value]="w.rings.km.value" [max]="w.rings.km.max" label="km" [sub]="'sur ' + w.rings.km.max" />
          <app-ring [value]="w.rings.quality.value" [max]="w.rings.quality.max" label="min de qualité" [sub]="'sur ' + w.rings.quality.max" />
        </div>
        <div class="tiles">
          <div><span class="label">Assiduité 4 sem.</span><span class="v">{{ pct(m.adherence.last4.pct) }}</span>
            <span class="muted small">{{ m.adherence.last4.done }} / {{ m.adherence.last4.due }} séances</span></div>
          <div><span class="label">Séances clés</span><span class="v">{{ m.adherence.keyLast4.done }}<small>/{{ m.adherence.keyLast4.due }}</small></span>
            <span class="muted small">qualité, longues, courses · 4 sem.</span></div>
          <div><span class="label">Série</span><span class="v">{{ m.adherence.streak }}<small> sem.</small></span>
            <span class="muted small">complètes d'affilée</span></div>
          @if (m.adherence.strength.due) {
            <div><span class="label">Renfo</span><span class="v">{{ m.adherence.strength.done }}<small>/{{ m.adherence.strength.due }}</small></span>
              <span class="muted small">à part de l'assiduité</span></div>
          }
        </div>
        @if (m.adherence.skipped) {
          <p class="muted small note">{{ m.adherence.skipped }} séance{{ m.adherence.skipped > 1 ? 's sautées' : ' sautée' }} volontairement : comptée{{ m.adherence.skipped > 1 ? 's' : '' }} comme manquée{{ m.adherence.skipped > 1 ? 's' : '' }}, mais c'était peut-être la bonne décision.</p>
        }
      </section>

      <section class="card days">
        @for (d of days(); track d.date) {
          <div class="day" [class.today]="d.date === today()">
            <span class="dname">{{ dname(d.date) }}<small>{{ dnum(d.date) }}</small></span>
            <div class="items">
              @if (!d.sessions.length && !d.unplanned.length) {
                <span class="muted rest">Repos</span>
              }
              @for (s of d.sessions; track s.key) {
                @let doubt = doubtOf(s);
                @if (doubt && entries.available()) {
                  <div class="doubt">
                    <p><b>C'était laquelle ?</b> {{ doubtText(doubt) }}</p>
                    <div class="actions">
                      <button type="button" class="btn small" (click)="confirm(doubt, false)">{{ s.name }}</button>
                      @if (doubt.altSession || doubt.altRuns) {
                        <button type="button" class="btn small" (click)="confirm(doubt, true)">{{ altLabel(doubt) }}</button>
                      }
                      <button type="button" class="btn small ghost" (click)="links.openSession(s.key)">Autre…</button>
                    </div>
                  </div>
                } @else {
                  <a class="item" [routerLink]="link(s.key)" [attr.data-state]="s.state">
                    <span class="txt">
                      <span class="name">{{ s.name }}
                        @if (s.isKey) { <span class="pill key">clé</span> }
                      </span>
                      <span class="muted small">{{ line(s) }}</span>
                    </span>
                    @if (s.completion?.global != null && (s.state === 'done' || s.state === 'adapted')) {
                      <span class="pill c" [attr.data-color]="scoreColor(s.completion!.global)">{{ s.completion!.global }} %</span>
                    } @else if (s.kind === 'strength' && entries.available() && s.date <= today()) {
                      <button type="button" class="btn small" (click)="$event.preventDefault(); $event.stopPropagation(); toggleStrength(s)">{{ s.state === 'done' ? 'Fait' : 'Cocher' }}</button>
                    } @else {
                      <span class="pill" [attr.data-state]="s.state">{{ stateLabel(s) }}</span>
                    }
                  </a>
                }
              }
              @if (canAddStrength(d)) {
                <button type="button" class="add-str" [disabled]="entries.saving()" (click)="addStrength(d.date)"><app-icon name="plus" />Renfo fait</button>
              }
              @for (a of d.unplanned; track a.id) {
                <div class="item extra">
                  <span class="txt">
                    <a class="name" [routerLink]="['/sortie', a.id]">{{ a.name || 'Sortie' }}</a>
                    <span class="muted small">non prévue · {{ num(a.distanceKm, 1) }} km · {{ duration(a.durationSec) }}</span>
                  </span>
                  @if (entries.available()) {
                    <button type="button" class="btn small ghost" (click)="links.openRun(a.id)">Associer</button>
                  }
                </div>
              }
            </div>
          </div>
        }
        @if (error().length) { <p class="error small" role="alert">{{ error()[0] }}</p> }
      </section>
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
        </section>
      }
      <p class="muted small foot">Une sortie est rapprochée de la séance qu'elle réalise dans la semaine, même un autre jour ou dans le désordre. En cas de doute, la question est posée ici.</p>
    } @else {
      <section class="card empty">
        <h2>Pas encore de plan</h2>
        <p class="muted">Prépare un plan pour une course (Courses › fiche de l'objectif) ou un cycle sans course, ou connecte le calendrier COROS : tes séances prévues apparaîtront ici, rapprochées de tes sorties.</p>
        <a class="btn" routerLink="/courses">Voir les courses et les cycles</a>
      </section>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; margin-top: 1rem; }
    .head { display: grid; gap: 1.1rem; }
    .bilan { display: grid; gap: 0.9rem; }
    .bilan-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.6rem; }
    .bilan-head h2 { margin: 0; }
    .nav { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
    .nav .icon-btn { flex: none; border-color: var(--border); }
    .nav .icon-btn:disabled { opacity: 0.35; pointer-events: none; }
    .fwd app-icon { transform: scaleX(-1); display: inline-flex; }
    .title { display: grid; justify-items: center; text-align: center; gap: 0.1rem; }
    .kicker { font-size: var(--fs-xs); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
    .display { font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: var(--fs-2xl); line-height: 1.05; }
    .display small { font-size: max(0.55em, var(--fs-xs)); color: var(--text-secondary); font-weight: 600; }
    .rings { display: flex; justify-content: space-around; gap: 0.5rem; }
    .tiles { display: grid; gap: 0.6rem; grid-template-columns: repeat(auto-fit, minmax(min(46%, 130px), 1fr)); }
    .tiles > div { display: grid; gap: 0.1rem; padding: 0.6rem 0.7rem; border-radius: var(--radius); background: var(--surface-2); }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
    .v { font-family: var(--font-mono); font-size: var(--fs-l); font-weight: 600; font-variant-numeric: tabular-nums; }
    .v small { font-size: max(0.65em, var(--fs-xs)); color: var(--text-secondary); }
    .note { margin: 0; }
    .days { display: grid; padding-top: 0.3rem; padding-bottom: 0.3rem; }
    .day { display: grid; grid-template-columns: 3.2rem minmax(0, 1fr); gap: 0.6rem; padding: 0.6rem 0; border-top: 1px solid var(--border); }
    .day:first-child { border-top: 0; }
    .day.today { margin: 0 -1rem; padding-left: 1rem; padding-right: 1rem; background: color-mix(in srgb, var(--accent-fill) 7%, transparent); }
    .day.today .dname { color: var(--accent-text); }
    .dname { display: grid; align-content: start; font-family: var(--font-mono); font-size: var(--fs-s); text-transform: uppercase; color: var(--text-secondary); padding-top: 0.15rem; }
    .dname small { font-size: var(--fs-xs); color: var(--text-muted); text-transform: none; }
    .items { display: grid; gap: 0.45rem; }
    .rest { font-size: var(--fs-m); padding-top: 0.1rem; }
    .item { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; color: inherit; text-decoration: none; min-height: 44px; }
    .txt { display: grid; gap: 0.1rem; min-width: 0; }
    .name { font-weight: 600; color: inherit; text-decoration: none; display: inline-flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
    .item[data-state='missed'] .name, .item[data-state='skipped'] .name { color: var(--text-secondary); text-decoration: line-through; text-decoration-color: var(--text-muted); }
    .pill { flex: none; font-size: var(--fs-xs); font-weight: 600; padding: 0.15rem 0.55rem; border-radius: 99px; background: var(--surface-3); color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    .pill.key { padding: 0.05rem 0.45rem; font-size: var(--fs-xs); color: var(--amber); background: color-mix(in srgb, var(--amber) 14%, transparent); }
    .pill.c[data-color='green'], .pill.c:not([data-color]) { background: color-mix(in srgb, var(--accent-fill) 22%, transparent); color: var(--accent-text); }
    .pill.c[data-color='yellow'] { background: color-mix(in srgb, var(--amber) 18%, transparent); color: var(--amber); }
    .pill.c[data-color='orange'] { background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--bad); }
    .pill[data-state='late'] { color: var(--amber); }
    .pill[data-state='missed'] { color: var(--bad); }
    .extra .name { font-weight: 500; }
    .add-str { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 32px; padding: 0 0.6rem; border: 1px dashed var(--border); border-radius: 99px; background: none; color: var(--text-secondary); font: inherit; font-size: var(--fs-s); cursor: pointer; }
    .add-str:hover:not(:disabled) { color: var(--accent-text); border-color: var(--accent-text); }
    .doubt { display: grid; gap: 0.5rem; padding: 0.7rem; border-radius: var(--radius); border: 1px dashed var(--series-1); background: var(--surface-2); }
    .doubt p { margin: 0; font-size: var(--fs-m); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .foot { margin: 0; }
    .empty { display: grid; gap: 0.6rem; justify-items: start; }
    .empty h2 { margin: 0; }
    .small { font-size: var(--fs-s); }
    .error { color: var(--bad); margin: 0.5rem 0 0; }
  `,
})
export class PlanPage {
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly data = inject(DataService);
  private readonly period = inject(PeriodService);
  protected readonly links = viewChild.required<LinkDialogComponent>('links');

  protected readonly num = num;
  protected readonly duration = duration;
  protected readonly plus = plusDays;
  protected readonly today = computed(() => isoDay(this.period.today));

  protected readonly match = computed(() => this.sci.planMatch());
  protected readonly starts = computed(() => (this.match() ? planWeekStarts(this.match()!) : []));
  protected readonly weekNo = computed(() => planWeekNumber(this.starts(), this.index()));
  private readonly calendar = computed(() => new Map<string, PlannedSession>(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p])));
  /** Semaine affichée : celle d'aujourd'hui, sinon la plus proche avant */
  private readonly chosen = signal<number | null>(null);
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
    if (goal) return `Plan · ${goal.goal.name}`;
    const cycle = this.sci.cycles().find((c) => c.start <= this.today() && cycleLastDay(c) >= this.today());
    if (cycle) return `Cycle · ${cycle.name}`;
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

  /** Plan importé (objectif ou cycle) de la semaine affichée : celui qui contient ses séances */
  private readonly weekTarget = computed<PlanTarget | null>(() => {
    const w = this.week();
    if (!w) return null;
    const targets = [...this.sci.goals().map(goalTarget), ...this.sci.cycles().map(cycleTarget)];
    return targets.find((t) => w.sessions.some((s) => planSessionByKey(t, s.key))) ?? null;
  });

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
  protected date = (iso: string) => dateFmt.format(parseDay(iso));
  protected dname = (iso: string) => dayFmt.format(parseDay(iso)).replace('.', '');
  protected dnum = (iso: string) => String(parseDay(iso).getDate());
  protected pct = (p: number | null) => (p === null ? '–' : `${p} %`);
  protected stateLabel = (s: SessionMatch) => (s.moved && s.state !== 'upcoming' ? `${STATE_LABELS[s.state]}, déplacée` : STATE_LABELS[s.state]);

  protected line(s: SessionMatch): string {
    const p = this.calendar().get(s.key);
    const what = [p?.durationSec ? duration(p.durationSec) : null, p?.distanceKm ? `${num(p.distanceKm, 1)} km` : null].filter(Boolean).join(' · ');
    const kind = PLAN_KIND_LABELS[s.kind];
    if (!s.runs.length) return [kind, what].filter(Boolean).join(' · ');
    const acts = s.runs.map((id) => this.data.activities().find((a) => a.id === id)).filter((a): a is Activity => !!a);
    // Rangée au jour de la sortie dans la semaine : on rappelle le jour prévu ; faite la semaine voisine : le jour où elle l'a été
    const sameWeek = acts[0] && weekOf(acts[0].date) === weekOf(s.date);
    const when = !acts[0] || acts[0].date === s.date ? '' : sameWeek ? `prévue ${dayFmt.format(parseDay(s.date))} · ` : `faite ${dayFmt.format(parseDay(acts[0].date))} · `;
    return `${when}${num(acts.reduce((t, a) => t + a.distanceKm, 0), 1)} km · ${duration(acts.reduce((t, a) => t + a.durationSec, 0))}${s.origin === 'manual' ? ' · choisie par toi' : ''}`;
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

  protected readonly isRunning = isRunning;
  protected readonly scoreColor = scoreColor;
}
