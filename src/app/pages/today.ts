import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { Activity, PlannedSession } from '../core/models';
import { PLAN_KIND_LABELS } from '../core/plan';
import { currentCycle } from '../core/cycle';
import { confidenceText } from '../core/goals';
import { EntriesService } from '../core/entries.service';
import { PlanWizardComponent } from '../ui/forms/plan-wizard';
import { addDays, fastestOver, inRange, isoDay, maxBy, parseDay, startOfWeek, summarize, weekly } from '../core/stats';
import { freshnessState, pmc, yearProjection } from '../core/insights';
import { healthNow, hrvStatus, readinessFor, rhrStatus } from '../core/health';
import { clock, day, duration, fixed, km, num, pace } from '../core/format';
import { dataAge, dayVerdict } from '../core/freshness';
import { Brief, BriefComponent } from '../ui/brief';
import { IconComponent } from '../ui/icon';
import { ConditionsCardComponent } from '../ui/conditions-card';
import { CountUpDirective } from '../ui/count-up';
import { MorphDirective, MotionService, SignatureDirective } from '../ui/motion';
import { RingComponent } from '../ui/ring';
import { planWeek, sessionLink } from '../core/plan-view';
import { sessionKey } from '../../engine/plan/links';
import { weekOf } from '../../engine/plan/match';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const runDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;

/** Aujourd'hui : où j'en suis. Le résumé du jour, la prochaine course, la forme, l'année et les dernières sorties. */
@Component({
  selector: 'app-today',
  imports: [RouterLink, BriefComponent, IconComponent, ConditionsCardComponent, CountUpDirective, MorphDirective, SignatureDirective, PlanWizardComponent, RingComponent],
  template: `
    <header class="page-head lanes">
      <h1>{{ title() }}</h1>
      <p class="lede">{{ lede() }}</p>
    </header>

    <app-brief [brief]="brief()" />
    <app-plan-wizard #wizard />

    @if (agenda(); as ag) {
      <section class="card session" [class.done]="ag.done.length > 0">
        <div class="label head"><h2>{{ ag.done.length ? 'Faite aujourd’hui' : 'Séance du jour' }}</h2>
          @if (planLink(); as link) { <a class="go" [routerLink]="link" [queryParams]="{ partie: 'preparation' }">Mon plan <app-icon name="arrow" /></a> }
        </div>
        @if (ag.done.length) {
          @for (a of ag.done; track a.id) {
            <a class="today-run" [routerLink]="['/sortie', a.id]">
              <app-icon name="check" />
              <b>{{ a.name || 'Sortie' }}</b>
              <span class="muted">{{ num(a.distanceKm, 1) }} km · {{ clock(a.durationSec) }} · {{ pace(a.durationSec / a.distanceKm) }} /km{{ a.avgHr ? ' · ' + a.avgHr + ' bpm' : '' }}</span>
            </a>
          }
          @if (linkedTo(ag.done); as linked) {
            <span class="muted small">Séance du plan : {{ linked }}</span>
          } @else if (ag.today.length) {
            <span class="muted small">Prévu : {{ names(ag.today) }}</span>
          }
        } @else if (ag.today.length) {
          @for (s of ag.today; track $index) {
            <a class="planned" [routerLink]="sessionRoute(s)">
              <span class="kind" [attr.data-kind]="s.kind">{{ kindLabel(s) }}</span>
              <b class="p-name">{{ s.name }}</b>
              <span class="muted">{{ sessionLine(s) }}</span>
              @if (s.steps) { <code class="steps">{{ s.steps }}</code> }
            </a>
          }
        } @else {
          <p class="rest">Repos prévu aujourd'hui.</p>
        }
        @if (weekRings(); as wr) {
          <a class="week-rings" routerLink="/journal" [queryParams]="{ section: 'plan' }" aria-label="Semaine du plan">
            <app-ring [value]="wr.sessions.value" [max]="wr.sessions.max" [center]="wr.sessions.value + '/' + wr.sessions.max" label="Séances" [size]="56" />
            <app-ring [value]="wr.km.value" [max]="wr.km.max" label="km" [sub]="'sur ' + wr.km.max" [size]="56" />
            <app-ring [value]="wr.quality.value" [max]="wr.quality.max" label="min qualité" [sub]="'sur ' + wr.quality.max" [size]="56" />
          </a>
        }
        <span class="tomorrow muted small">Demain : {{ ag.tomorrow.length ? names(ag.tomorrow) + (sessionLine(ag.tomorrow[0]) ? ' (' + sessionLine(ag.tomorrow[0]) + ')' : '') : 'repos' }}</span>
      </section>
    }

    <div class="row">
      @if (nextGoal(); as e) {
        <a class="card race" [routerLink]="['/courses', e.goal.id]" [appMorph]="'goal:' + e.goal.id">
          <div class="label head"><h2>Prochaine course</h2> <span class="go">Plan de course <app-icon name="arrow" /></span></div>
          <div class="race-id">
            <span class="display days">{{ e.daysLeft ? 'J-' + e.daysLeft : 'Jour J' }}</span>
            <div>
              <b class="name">{{ e.goal.name }}</b>
              <span class="muted small">
                {{ fmtDay(e.goal.date) }} · {{ num(e.goal.distanceKm, e.goal.distanceKm % 1 ? 1 : 0) }} km
                @if (e.goal.elevGain) { · {{ num(e.goal.elevGain) }} m D+ }
              </span>
            </div>
          </div>
          <div class="race-stats">
            <div><span class="display v" [appCountUp]="clock(e.predicted)"></span><span class="muted small">niveau le jour J</span></div>
            <div><span class="display v"><span>{{ e.index }}</span><small>{{ e.goal.targetSec ? '%' : '/100' }}</small></span><span class="muted small">confiance</span></div>
          </div>
          <div class="progress" aria-hidden="true"><span [style.width.%]="e.index"></span></div>
        </a>
      } @else if (cycleNow(); as x) {
        <a class="card race" [routerLink]="['/cycles', x.c.id]">
          <div class="label head"><h2>{{ x.st.status === 'active' ? 'Cycle en cours' : 'Cycle à venir' }}</h2> <span class="go">Suivi <app-icon name="arrow" /></span></div>
          <div class="race-id">
            <span class="display days">{{ x.st.status === 'active' ? 'S' + x.st.week : 'J-' + x.wait }}</span>
            <div>
              <b class="name">{{ x.c.name }}</b>
              <span class="muted small">{{ x.st.status === 'active' ? 'semaine ' + x.st.week + ' sur ' + x.c.weeks : 'commence le ' + fmtDay(x.c.start) }} · jusqu'au {{ fmtDay(x.st.end) }}</span>
            </div>
          </div>
          <div class="race-stats">
            <div><span class="display v">{{ x.t.doneToDate }}<small> / {{ x.t.plannedToDate }}</small></span><span class="muted small">séances faites</span></div>
            <div><span class="display v">{{ num(x.t.doneKmToDate) }}<small> km</small></span><span class="muted small">courus</span></div>
          </div>
          <div class="progress" aria-hidden="true"><span [style.width.%]="x.t.plannedToDate ? (x.t.doneToDate / x.t.plannedToDate) * 100 : 0"></span></div>
        </a>
      } @else if (entries.available()) {
        <section class="card race">
          <h2 class="label head">Pas de course prévue</h2>
          <p class="muted">Prépare un cycle d'entraînement sans course : reprendre, endurance, vitesse, entretien ou trail, de 4 à 16 semaines, avec un test chronométré à la fin si tu veux.</p>
          <div class="cta">
            <button type="button" class="btn primary" (click)="wizard.openCycle(null)"><app-icon name="training" />Préparer un cycle</button>
            <a class="btn" routerLink="/courses">Ajouter une course</a>
          </div>
        </section>
      }

      <a class="card vitals" [class.stale]="age()?.stale" [routerLink]="health() ? '/comprendre/recuperation' : '/comprendre/charge'">
        <div class="label head"><h2>Forme du jour</h2>
          @if (health(); as h) { <span class="muted src">{{ sci.healthLabel() }} · {{ age()?.label ?? shortDay(h.date) }}</span> }
        </div>
        @if (age()?.stale) { <span class="muted small stale-note">Données de {{ age()!.days }} jours : synchronise pour les valeurs du jour.</span> }
        <div class="grid4">
          @if (readiness(); as r) {
            <div class="vital"><span class="display v"><span>{{ r.score }}</span><small>/100</small></span><span class="muted small">préparation{{ r.estimated ? ' estimée' : '' }}</span></div>
          }
          @if (health()?.hrv?.avg7; as hrv) {
            <div class="vital">
              <span class="display v"><span>{{ num(hrv) }}</span><small> ms</small></span>
              @if (hrvState(); as s) { <span class="pill" [attr.data-tone]="s.tone">VFC {{ s.label.toLowerCase() }}</span> }
            </div>
          }
          @if (health()?.rhr?.avg7; as rhr) {
            <div class="vital">
              <span class="display v"><span>{{ fixed(rhr, 1) }}</span><small> bpm</small></span>
              @if (rhrState(); as s) { <span class="pill" [attr.data-tone]="s.tone">{{ s.label }} vs base</span> }
            </div>
          }
          @if (pmcNow(); as n) {
            <div class="vital">
              <span class="display v">{{ (n.tsb > 0 ? '+' : '') + num(n.tsb) }}</span>
              <span class="pill" [attr.data-tone]="fresh().tone">fraîcheur {{ fresh().label.toLowerCase() }}</span>
            </div>
          }
        </div>
      </a>
    </div>

    <section class="section">
      <h2>{{ year }} <small>depuis le 1er janvier</small></h2>
      <a class="kpis" routerLink="/journal" [queryParams]="{ section: 'volume', vue: null, date: null }">
        <div class="kpi hero">
          <span class="display v"><span [appCountUp]="num(ytd().km)"></span><small>km</small></span>
          @if (ytdDiff(); as d) {
            <span class="delta" [class.down]="d < 0">{{ d >= 0 ? '+' : '−' }}{{ km(Math.abs(d)) }} sur {{ year - 1 }} à la même date</span>
          }
          @if (projection(); as p) {
            <span class="muted small">fin d'année vers {{ km(p.projected) }}</span>
          }
        </div>
        <div class="kpi"><span class="label">Sorties</span><span class="display v" [appCountUp]="'' + ytd().count"></span></div>
        <div class="kpi"><span class="label">Temps</span><span class="display v" [appCountUp]="duration(ytd().sec)"></span></div>
        <div class="kpi"><span class="label">Dénivelé +</span><span class="display v"><span [appCountUp]="num(ytd().elev)"></span><small> m</small></span></div>
        <div class="kpi"><span class="label">Cette semaine</span><span class="display v"><span [appCountUp]="num(week().km, 1)"></span><small> km</small></span>
          <span class="muted small">{{ week().count }} sortie{{ week().count > 1 ? 's' : '' }}</span>
        </div>
      </a>
    </section>

    <div class="row row2">
      <section class="card runs">
        <div class="label head"><h2>Dernières sorties</h2> <a class="go" routerLink="/journal">Journal <app-icon name="arrow" /></a></div>
        @for (a of latest(); track a.id) {
          <a class="run" [routerLink]="['/sortie', a.id]" [appMorph]="'run:' + a.id" [class.fresh]="motion.fresh().has(a.id)">
            <span class="run-date muted">{{ fmtDate(a.date) }}</span>
            <span class="run-name">{{ a.name || 'Sortie' }}</span>
            <span class="run-stat"><b>{{ num(a.distanceKm, 1) }}</b> km</span>
            <span class="run-stat muted">{{ clock(a.durationSec) }}</span>
            <span class="run-stat muted">{{ pace(a.durationSec / a.distanceKm) }}</span>
          </a>
          @if ($first && hasConditions()) {
            <div class="last-cond">
              <span class="label">Coût des conditions</span>
              <app-conditions [activity]="a" [compact]="true" />
            </div>
          }
        } @empty {
          <p class="muted">Aucune sortie pour l'instant.</p>
        }
      </section>

      <section class="card highlights">
        <div class="label head"><h2>Moments forts {{ year }}</h2> <a class="go" routerLink="/comprendre/records">Records <app-icon name="arrow" /></a></div>
        @for (h of highlights(); track h.label) {
          @if (h.recent) {
            <div class="hl" [appSignature]="'hl:' + h.label + ':' + h.value">
              <span class="label">{{ h.label }} <span class="new">nouveau</span></span>
              <span class="display v">{{ h.value }}</span>
              <span class="muted small">{{ h.detail }}</span>
            </div>
          } @else {
          <div class="hl">
            <span class="label">{{ h.label }}</span>
            <span class="display v">{{ h.value }}</span>
            <span class="muted small">{{ h.detail }}</span>
          </div>
          }
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .row { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); margin-top: 1rem; }
    .row2 { margin-top: 2.5rem; grid-template-columns: minmax(0, 3fr) minmax(min(100%, 280px), 2fr); }
    @media (max-width: 860px) { .row2 { grid-template-columns: minmax(0, 1fr); margin-top: 2rem; } }
    a.card { color: inherit; text-decoration: none; }
    .card { display: grid; gap: 0.9rem; align-content: start; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .head h2, h2.head { font: 600 var(--fs-xs) var(--font-body); letter-spacing: 0.08em; color: inherit; }
    .go { display: inline-flex; align-items: center; min-height: 24px; gap: 0.25rem; color: var(--accent); text-transform: none; letter-spacing: 0; font-size: var(--fs-s); text-decoration: none; }
    .src { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .v { font-size: var(--fs-2xl); font-variant-numeric: tabular-nums; }
    .v small { font-family: var(--font-body); font-size: max(0.4em, var(--fs-xs)); font-weight: 600; color: var(--text-secondary); margin-left: 0.1em; }
    .small { font-size: var(--fs-s); }

    .session { margin-top: 1rem; gap: 0.55rem; }
    .today-run { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.3rem 0.6rem; color: inherit; text-decoration: none; font-size: var(--fs-base); }
    .today-run app-icon { color: var(--good-text); align-self: center; }
    .planned { display: grid; gap: 0.2rem; color: inherit; text-decoration: none; }
    .week-rings { display: flex; justify-content: space-around; gap: 0.4rem; padding: 0.4rem 0 0.2rem; border-top: 1px solid var(--border); color: inherit; text-decoration: none; }
    .p-name { font-size: var(--fs-l); }
    .kind { justify-self: start; font-size: var(--fs-xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
    .kind[data-kind='quality'], .kind[data-kind='race'] { color: var(--accent-text); }
    .steps { font: var(--fs-xs)/1.4 var(--font-mono); color: var(--text-secondary); overflow-wrap: anywhere; }
    .rest { margin: 0; font-weight: 600; }
    .tomorrow { border-top: 1px solid var(--border); padding-top: 0.5rem; }

    .cta { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .race-id { display: flex; align-items: center; gap: 1rem; }
    .days { font-size: var(--fs-4xl); color: var(--accent); }
    .race-id > div { display: grid; gap: 0.15rem; min-width: 0; }
    .name { font-size: var(--fs-l); }
    .race-stats { display: flex; gap: 2rem; flex-wrap: wrap; }
    .race-stats > div, .vital { display: grid; gap: 0.25rem; align-content: start; }

    .vitals.stale .grid4 { opacity: 0.55; }
    .vitals.stale .grid4 .v, .vitals.stale .pill { color: var(--text-muted); }
    .vitals.stale .pill { background: var(--surface-2); }
    .grid4 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 1.25rem; }
    .pill { justify-self: start; font-size: var(--fs-xs); font-weight: 700; padding: 0.1rem 0.5rem; border-radius: 999px; background: var(--surface-2); color: var(--text-secondary); }
    .pill[data-tone='good'] { color: var(--good-text); background: color-mix(in srgb, var(--good) 14%, transparent); }
    .pill[data-tone='warning'] { color: var(--warning); background: color-mix(in srgb, var(--warning) 14%, transparent); }
    .pill[data-tone='critical'] { color: var(--critical-text); background: color-mix(in srgb, var(--critical) 14%, transparent); }

    .kpis {
      display: grid; grid-template-columns: 1.5fr repeat(4, minmax(0, 1fr)); color: inherit; text-decoration: none;
      background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden;
      box-shadow: inset 0 1px 0 var(--edge), var(--shadow);
    }
    .kpi { display: grid; gap: 0.3rem; align-content: start; padding: 1rem 1.1rem; box-shadow: -1px -1px 0 var(--border); }
    .kpi.hero .v { font-size: var(--fs-4xl); }
    .kpi.hero .v small { color: var(--accent); font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: max(0.45em, var(--fs-xs)); }
    .kpi .v { font-size: var(--fs-2xl); }
    .delta { font-size: var(--fs-s); font-weight: 600; color: var(--good-text); }
    .delta.down { color: var(--serious); }
    @media (max-width: 760px) {
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpi.hero { grid-column: 1 / -1; }
    }

    .runs { gap: 0; }
    .runs .head { margin-bottom: 0.4rem; }
    .run {
      display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 4.8rem 4.6rem 3.4rem; gap: 0.75rem; align-items: baseline;
      padding: 0.6rem 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums;
      color: inherit; text-decoration: none; min-height: 44px;
    }
    .run { margin: 0 -0.6rem; padding-inline: 0.6rem; border-radius: var(--radius-s); transition: background-color var(--dur-moyen) var(--ease-arrivee); }
    .run:hover { background: var(--surface-2); }
    .run:hover .run-name { color: var(--accent-text); }
    .run-date { font-size: var(--fs-s); }
    .run-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .run-stat { text-align: right; }
    @media (max-width: 600px) {
      .run { grid-template-columns: minmax(0, 1fr) auto auto; row-gap: 0.1rem; column-gap: 0.6rem; }
      .run-date { grid-column: 1 / -1; font-size: var(--fs-s); }
      .run-stat:last-child { display: none; }
    }
    .last-cond { display: grid; gap: 0.35rem; padding: 0 0 0.7rem; }
    .highlights { gap: 1rem; }
    .hl { display: grid; gap: 0.15rem; }
    .hl.signature { margin: -0.5rem -0.6rem; padding: 0.5rem 0.6rem 0.6rem; border-radius: var(--radius-s); }
    .new { margin-left: 0.3rem; padding: 0.05rem 0.4rem; border-radius: 999px; background: var(--accent-fill); color: var(--on-accent); letter-spacing: 0.04em; font-size: var(--fs-xs); }
    .hl .v { font-size: var(--fs-2xl); }
  `,
})
export class TodayPage {
  private readonly store = inject(DataService);
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly today = inject(PeriodService).today;
  protected readonly motion = inject(MotionService);

  protected readonly Math = Math;
  protected readonly km = km;
  protected readonly num = num;
  protected readonly fixed = fixed;
  protected readonly clock = clock;
  protected readonly pace = pace;
  protected readonly duration = duration;
  protected readonly year = this.today.getFullYear();
  protected fmtDate = (iso: string) => runDate.format(parseDay(iso));
  protected fmtDay = (iso: string) => day(parseDay(iso));
  protected shortDay = (d: Date) => day(d);

  private readonly acts = this.store.activities;

  protected readonly title = computed(() => {
    const t = longDate.format(this.today);
    return t.charAt(0).toUpperCase() + t.slice(1);
  });

  private readonly lastRun = computed(() => this.acts().at(-1) ?? null);
  /** Rapport des conditions de la dernière sortie (absent sur tapis) */
  protected readonly hasConditions = computed(() => {
    const a = this.lastRun();
    return a ? this.sci.conditions(a) !== null : false;
  });

  protected readonly lede = computed(() => {
    const wk = isoWeek(this.today);
    const last = this.lastRun();
    if (!last) return `Semaine ${wk}`;
    const ago = Math.round((this.today.getTime() - parseDay(last.date).getTime()) / DAY_MS);
    const when = ago === 0 ? "aujourd'hui" : ago === 1 ? 'hier' : `il y a ${ago} jours`;
    return `Semaine ${wk} · dernière sortie ${when} : ${last.name || 'sortie'}, ${km(last.distanceKm)}`;
  });

  // Séance du jour : plan importé prioritaire, sinon calendrier COROS ; une fois faite, résumé de la sortie
  protected readonly agenda = computed(() => {
    const planned = this.sci.upcomingPlanned();
    const today = isoDay(this.today);
    const tomorrow = isoDay(addDays(this.today, 1));
    const done = this.acts().filter((a) => a.date === today);
    // La course d'abord, le renfo ensuite
    const order = (list: PlannedSession[]) => [...list].sort((a, b) => Number(a.kind === 'strength') - Number(b.kind === 'strength'));
    const todays = order(planned.filter((s) => s.date === today));
    const next = order(planned.filter((s) => s.date === tomorrow));
    // Rien de prévu nulle part : pas de carte (sauf une sortie faite alors qu'un plan existe)
    if (!planned.length) return null;
    return { done, today: todays, tomorrow: next };
  });
  /** Fiche d'une séance prévue (rapprochement du plan) */
  protected sessionRoute = (s: PlannedSession) => {
    const m = this.sci.planMatch();
    return m ? sessionLink(m, sessionKey(s.date, s.name)) : null;
  };
  /** Anneaux de la semaine du plan (séances, km, minutes de qualité), si la semaine a des séances */
  protected readonly weekRings = computed(() => {
    const m = this.sci.planMatch();
    if (!m) return null;
    const start = weekOf(isoDay(this.today));
    const w = planWeek(m, start, new Map(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p])), this.acts(), this.sci.loadRates().easyPace);
    return w.rings.sessions.max ? w.rings : null;
  });
  /** Fiche de l'objectif dont le plan est suivi */
  protected readonly planLink = computed(() => {
    const e = this.sci.firstUpcoming((g) => !!g.plan?.sessions.length);
    return e ? ['/courses', e.goal.id] : null;
  });
  protected names = (list: PlannedSession[]) => list.map((s) => s.name).join(' + ');
  /** Séances du plan que les sorties du jour réalisent, d'après le rapprochement (même vue que Journal › Plan) */
  protected linkedTo(done: Activity[]): string {
    const ids = new Set(done.map((a) => a.id));
    const today = isoDay(this.today);
    return (this.sci.planMatch()?.sessions ?? [])
      .filter((s) => s.runs.some((id) => ids.has(id)))
      .map((s) => (s.date === today ? s.name : `${s.name} (prévue ${this.fmtDate(s.date)})`))
      .join(' + ');
  }
  protected kindLabel = (s: PlannedSession) => (s.kind ? PLAN_KIND_LABELS[s.kind] : 'Calendrier COROS');
  protected sessionLine = (s: PlannedSession) =>
    [s.durationSec ? duration(s.durationSec) : null, s.distanceKm ? `${num(s.distanceKm, 1)} km` : null, s.phase ?? null].filter(Boolean).join(' · ');

  /** Sans course à venir : le cycle en cours (ou le prochain) */
  protected readonly cycleNow = computed(() => {
    const c = currentCycle(this.sci.cycles(), this.store.data()?.goals ?? [], this.today);
    if (!c) return null;
    const st = this.sci.cycleState(c);
    return { c, st, t: this.sci.cycleTracking(c), wait: Math.max(0, Math.round((parseDay(c.start).getTime() - this.today.getTime()) / DAY_MS)) };
  });

  // Prochaine course
  /** Prochaine vraie course (le test de fin d'un cycle s'affiche dans la carte du cycle) */
  protected readonly nextGoal = computed(() => this.sci.firstUpcoming((g) => !g.cycle));

  // Forme du jour
  protected readonly health = computed(() => {
    const h = this.store.data()?.health;
    return h ? healthNow(h) : null;
  });
  /** Préparation : score de la source, sinon estimée (l'API Google Health ne la fournit pas) */
  protected readonly readiness = computed(() => {
    const h = this.store.data()?.health, now = this.health();
    return h && now ? readinessFor(h, now.date) : null;
  });
  /** Âge de la donnée de santé (sans santé : de l'instantané) */
  protected readonly age = computed(() => {
    const h = this.health();
    if (h) return dataAge(h.date, this.today);
    const g = this.store.generatedAt();
    return g ? dataAge(new Date(g), this.today) : null;
  });
  protected readonly hrvState = computed(() => hrvStatus(this.health()?.hrv));
  protected readonly rhrState = computed(() => rhrStatus(this.health()?.rhr));
  protected readonly pmcNow = computed(() => pmc(this.acts(), this.today).at(-1) ?? null);
  protected readonly fresh = computed(() => freshnessState(this.pmcNow()?.tsb ?? 0));

  // Année en cours
  private readonly yearStart = new Date(this.year, 0, 1);
  protected readonly ytd = computed(() => summarize(inRange(this.acts(), this.yearStart, addDays(this.today, 1))));
  protected readonly ytdDiff = computed(() => {
    const prev = summarize(inRange(this.acts(), new Date(this.year - 1, 0, 1), addDays(new Date(this.year - 1, this.today.getMonth(), this.today.getDate()), 1)));
    return prev.count ? this.ytd().km - prev.km : null;
  });
  protected readonly projection = computed(() => yearProjection(this.acts(), this.today));
  protected readonly week = computed(() => summarize(inRange(this.acts(), startOfWeek(this.today), addDays(this.today, 1))));

  protected readonly latest = computed(() => [...this.acts()].reverse().slice(0, 5));

  /** Trois moments forts de l'année : la plus longue sortie, la meilleure allure sur la plus longue distance courue, la plus grosse semaine */
  protected readonly highlights = computed(() => {
    const acts = inRange(this.acts(), this.yearStart, addDays(this.today, 1));
    if (!acts.length) return [];
    const describe = (a: Activity) => `${a.name || 'Sortie'} · ${day(parseDay(a.date))}`;
    // Battu ces 7 derniers jours : moment signature (joué une fois)
    const recent = (d: Date) => this.today.getTime() - d.getTime() < 7 * DAY_MS;
    const out: { label: string; value: string; detail: string; recent: boolean }[] = [];
    const longest = maxBy(acts, (a) => a.distanceKm)!;
    out.push({ label: 'Plus longue sortie', value: km(longest.distanceKm), detail: describe(longest), recent: recent(parseDay(longest.date)) });
    for (const [label, min] of [['semi', 21.0975], ['10 km', 10], ['5 km', 5]] as const) {
      const a = fastestOver(acts, min);
      if (a) {
        out.push({ label: `Meilleure allure ≥ ${label}`, value: `${pace(a.durationSec / a.distanceKm)} /km`, detail: describe(a), recent: recent(parseDay(a.date)) });
        break;
      }
    }
    const weeks = weekly(acts, this.today, isoWeek(this.today) + 1).filter((w) => w.count);
    const best = maxBy(weeks, (w) => w.km);
    if (best) out.push({ label: 'Plus grosse semaine', value: km(best.km), detail: `semaine du ${day(best.start)} · ${best.count} sorties`, recent: recent(best.start) && best.start <= this.today });
    return out;
  });

  protected readonly brief = computed<Brief | null>(() => {
    const points: string[] = [];
    const n = this.pmcNow();
    const hrv = this.hrvState();
    const parts: string[] = [];
    if (n) parts.push(`fraîcheur ${n.tsb > 0 ? '+' : ''}${num(n.tsb)} (${this.fresh().label.toLowerCase()})`);
    if (hrv) parts.push(`VFC ${hrv.label.toLowerCase()}`);
    const rhr = this.rhrState();
    if (rhr && rhr.tone !== 'good') parts.push(`FC de repos ${rhr.label}`);
    let title = 'Ta journée';
    let stale = false;
    const v = dayVerdict({
      age: this.age(),
      freshLabel: this.fresh().label,
      freshTone: this.fresh().tone,
      freshText: this.fresh().text,
      hrvTone: hrv?.tone,
      rhrTone: rhr?.tone,
      readiness: this.readiness()?.score ?? null,
      parts,
    });
    if (v) {
      title = v.title;
      stale = v.stale;
      points.push(v.line);
    }
    const g = this.nextGoal();
    if (g) {
      points.push(
        `${g.goal.name} dans ${g.daysLeft} jour${g.daysLeft > 1 ? 's' : ''} : niveau ${clock(g.predicted)} le jour J, confiance ${confidenceText(g)}` +
          (g.goal.targetSec ? ` pour ${clock(g.goal.targetSec)} (${g.verdict.label.toLowerCase()}).` : ` (${g.verdict.label.toLowerCase()}).`),
      );
    }
    const y = this.ytd();
    const d = this.ytdDiff();
    points.push(
      `${this.year} : ${km(y.km)}` +
        (d !== null ? `, ${d >= 0 ? `${km(d)} d'avance` : `${km(-d)} de retard`} sur ${this.year - 1} à la même date` : '') +
        `, fin d'année vers ${km(this.projection().projected)}.`,
    );
    return { title, points, stale };
  });
}

/** Numéro de semaine ISO 8601 */
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}
