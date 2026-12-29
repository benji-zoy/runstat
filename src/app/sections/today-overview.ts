import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { clock, day, duration, fixed, km, num, pace } from '../core/format';
import { dataAge } from '../core/freshness';
import { DataService } from '../core/data.service';
import { healthNow, hrvStatus, readinessFor, rhrStatus } from '../core/health';
import { freshnessState, pmc, yearProjection } from '../core/insights';
import { Activity } from '../core/models';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { addDays, fastestOver, inRange, maxBy, parseDay, summarize, weekly } from '../core/stats';
import { isoWeek } from '../core/today-view';
import { ConditionsCardComponent } from '../ui/conditions-card';
import { CountUpDirective } from '../ui/count-up';
import { IconComponent } from '../ui/icon';
import { MorphDirective, MotionService, SignatureDirective } from '../ui/motion';

const runDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;

/** Bas d'Aujourd'hui : forme du jour en chiffres, année en cours, dernières sorties, moments forts */
@Component({
  selector: 'app-today-overview',
  imports: [RouterLink, IconComponent, ConditionsCardComponent, CountUpDirective, MorphDirective, SignatureDirective],
  template: `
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
    .vitals { margin-top: 1rem; }
    .card { display: grid; gap: 0.9rem; align-content: start; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .head h2, h2.head { font: 600 var(--fs-xs) var(--font-body); letter-spacing: 0.08em; color: inherit; }
    .go { display: inline-flex; align-items: center; min-height: 24px; gap: 0.25rem; color: var(--accent); text-transform: none; letter-spacing: 0; font-size: var(--fs-s); text-decoration: none; }
    .src { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .v { font-size: var(--fs-2xl); font-variant-numeric: tabular-nums; }
    .v small { font-family: var(--font-body); font-size: max(0.4em, var(--fs-xs)); font-weight: 600; color: var(--text-secondary); margin-left: 0.1em; }
    .small { font-size: var(--fs-s); }



    .vital { display: grid; gap: 0.25rem; align-content: start; }
    .vitals.stale .grid4 { opacity: 0.55; }
    .vitals.stale .grid4 .v, .vitals.stale .pill { color: var(--text-muted); }
    .vitals.stale .pill { background: var(--surface-2); }
    .grid4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 1rem 1.25rem; }
    .pill { justify-self: start; font-size: var(--fs-xs); font-weight: 700; padding: 0.1rem 0.5rem; border-radius: 999px; background: var(--surface-2); color: var(--text-secondary); }
    .pill[data-tone='good'] { color: var(--good-text); background: color-mix(in srgb, var(--good) 14%, transparent); }
    .pill[data-tone='warning'] { color: var(--warning); background: color-mix(in srgb, var(--warning) 14%, transparent); }
    .pill[data-tone='critical'] { color: var(--critical-text); background: color-mix(in srgb, var(--critical) 14%, transparent); }

    .kpis {
      display: grid; grid-template-columns: 1.5fr repeat(3, minmax(0, 1fr)); color: inherit; text-decoration: none;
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
      .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .kpi { padding: 0.8rem 0.9rem; }
      .kpi .v { font-size: var(--fs-xl); }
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
export class TodayOverviewComponent {
  private readonly store = inject(DataService);
  protected readonly sci = inject(ScienceService);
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
  protected shortDay = (d: Date) => day(d);

  private readonly acts = this.store.activities;

  private readonly lastRun = computed(() => this.acts().at(-1) ?? null);
  /** Rapport des conditions de la dernière sortie (absent sur tapis) */
  protected readonly hasConditions = computed(() => {
    const a = this.lastRun();
    return a ? this.sci.conditions(a) !== null : false;
  });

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
  protected readonly pmcNow = computed(() => pmc(this.acts(), this.sci.asOf()).at(-1) ?? null);
  protected readonly fresh = computed(() => freshnessState(this.pmcNow()?.tsb ?? 0));

  // Année en cours
  private readonly yearStart = new Date(this.year, 0, 1);
  protected readonly ytd = computed(() => summarize(inRange(this.acts(), this.yearStart, addDays(this.sci.asOf(), 1))));
  protected readonly ytdDiff = computed(() => {
    const prev = summarize(inRange(this.acts(), new Date(this.year - 1, 0, 1), addDays(new Date(this.year - 1, this.sci.asOf().getMonth(), this.sci.asOf().getDate()), 1)));
    return prev.count && this.sci.asOf().getFullYear() === this.year ? this.ytd().km - prev.km : null;
  });
  protected readonly projection = computed(() => yearProjection(this.acts(), this.sci.asOf()));

  protected readonly latest = computed(() => [...this.acts()].reverse().slice(0, 5));

  /** Trois moments forts de l'année : la plus longue sortie, la meilleure allure sur la plus longue distance courue, la plus grosse semaine */
  protected readonly highlights = computed(() => {
    const acts = inRange(this.acts(), this.yearStart, addDays(this.sci.asOf(), 1));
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
}
