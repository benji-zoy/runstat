import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { clock, day, duration, fixed, km, num, pace } from '../core/format';
import { dataAge } from '../core/freshness';
import { DataService } from '../core/data.service';
import { DisplayService } from '../core/display.service';
import { healthNow, hrvStatus, readinessFor, rhrStatus } from '../core/health';
import { freshnessState, pmc, yearProjection } from '../core/insights';
import { Activity } from '../core/models';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { addDays, fastestOver, inRange, maxBy, parseDay, summarize, weekly } from '../core/stats';
import { TERMS, freshWords, hrvWords, readinessWords, rhrWords } from '../core/plain-words';
import { isoWeek } from '../core/today-view';
import { ConditionsCardComponent } from '../ui/conditions-card';
import { CountUpDirective } from '../ui/count-up';
import { IconComponent } from '../ui/icon';
import { MorphDirective, MotionService, SignatureDirective } from '../ui/motion';
import { TermComponent } from '../ui/term';

const runDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;

/** Bas d'Aujourd'hui : forme du jour en chiffres, année en cours, dernières sorties, moments forts */
@Component({
  selector: 'app-today-overview',
  imports: [RouterLink, IconComponent, ConditionsCardComponent, CountUpDirective, MorphDirective, SignatureDirective, TermComponent],
  template: `
    @if (!display.pleasure()) {
    <section class="card vitals" [class.stale]="age()?.stale">
      <div class="label head"><h2><a [routerLink]="health() ? '/comprendre/recuperation' : '/comprendre/charge'">Forme du jour</a></h2>
        @if (health(); as h) { <span class="muted src">{{ sci.healthLabel() }} · {{ age()?.label ?? shortDay(h.date) }}</span> }
      </div>
      @if (age()?.stale) { <span class="muted small stale-note">Données de {{ age()!.days }} jours : synchronise pour les valeurs du jour.</span> }
      <div class="grid4">
        @if (pmcNow(); as n) {
          <div class="vital"><b [attr.data-tone]="fresh().tone">{{ freshWords(fresh()) }}</b>
            <app-term [term]="TERMS.fresh">Fraîcheur {{ (n.tsb > 0 ? '+' : '') + num(n.tsb) }}</app-term></div>
        }
        @if (readiness(); as r) {
          <div class="vital"><b>{{ readinessWords(r.score) }}</b>
            <app-term [term]="TERMS.readiness">Préparation {{ r.estimated ? '≈ ' : '' }}{{ r.score }}/100</app-term></div>
        }
        @if (health()?.hrv?.avg7; as hrv) {
          <div class="vital">
            @if (hrvState(); as s) { <b [attr.data-tone]="s.tone">{{ hrvWords(s) }}</b> }
            <app-term [term]="TERMS.hrv">VFC {{ num(hrv) }} ms</app-term>
          </div>
        }
        @if (health()?.rhr?.avg7; as rhr) {
          <div class="vital">
            @if (rhrState(); as s) { <b [attr.data-tone]="s.tone">{{ rhrWords(s) }}</b> }
            <app-term [term]="TERMS.rhr">Cœur au repos {{ fixed(rhr, 1) }}@if (rhrState(); as s) { ({{ s.label.replace(' bpm', '') }}) }</app-term>
          </div>
        }
      </div>
    </section>
    }

    <section class="section">
      <h2>{{ year() }} <small>{{ past() ? 'toute l’année' : 'depuis le 1er janvier' }}</small></h2>
      <a class="kpis" routerLink="/journal" [queryParams]="{ section: 'volume', vue: null, date: null }">
        <div class="kpi hero">
          <span class="display v"><span [appCountUp]="num(ytd().km)"></span><small>km</small></span>
          @if (ytdDiff(); as d) {
            <span class="delta" [class.down]="d < 0">{{ d >= 0 ? '+' : '−' }}{{ km(Math.abs(d)) }} sur {{ year() - 1 }} à la même date</span>
          }
          @if (!past() && projection(); as p) {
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
        <div class="label head"><h2>Moments forts {{ year() }}</h2> <a class="go" routerLink="/comprendre/records">Records <app-icon name="arrow" /></a></div>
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
    /* Toute la carte mène au détail ; les explications passent devant */
    .vitals { position: relative; margin-top: 1rem; }
    .vitals h2 a { color: inherit; text-decoration: none; }
    .vitals h2 a::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
    .vitals app-term { position: relative; }
    .card { display: grid; gap: 0.9rem; align-content: start; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .head h2, h2.head { font: 600 var(--fs-xs) var(--font-body); letter-spacing: 0.08em; color: inherit; }
    .go { display: inline-flex; align-items: center; min-height: 24px; gap: 0.25rem; color: var(--accent); text-transform: none; letter-spacing: 0; font-size: var(--fs-s); text-decoration: none; }
    .src { text-transform: none; letter-spacing: 0; font-weight: 400; }
    .v { font-size: var(--fs-2xl); font-variant-numeric: tabular-nums; }
    .v small { font-family: var(--font-body); font-size: max(0.4em, var(--fs-xs)); font-weight: 600; color: var(--text-secondary); margin-left: 0.1em; }
    .small { font-size: var(--fs-s); }


    .vital { display: grid; gap: 0.1rem; align-content: start; font-size: var(--fs-s); color: var(--text-secondary); }
    .vital b { font-size: var(--fs-m); line-height: 1.3; color: var(--text-primary); }
    .vital b[data-tone='good'] { color: var(--good-text); }
    .vital b[data-tone='warning'] { color: var(--warning); }
    .vital b[data-tone='critical'] { color: var(--critical-text); }
    .vitals.stale .vital, .vitals.stale .vital b { color: var(--text-muted); }
    .grid4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 0.6rem 1.25rem; }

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
  protected readonly display = inject(DisplayService);
  private readonly today = inject(PeriodService).today;
  protected readonly motion = inject(MotionService);

  protected readonly Math = Math;
  protected readonly TERMS = TERMS;
  protected readonly freshWords = freshWords;
  protected readonly hrvWords = hrvWords;
  protected readonly rhrWords = rhrWords;
  protected readonly readinessWords = readinessWords;
  protected readonly km = km;
  protected readonly num = num;
  protected readonly fixed = fixed;
  protected readonly clock = clock;
  protected readonly pace = pace;
  protected readonly duration = duration;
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
  /** Année affichée : l'année en cours, sinon (encore sans sortie) la dernière remplie */
  protected readonly year = computed(() => Math.min(this.today.getFullYear(), Number(this.acts().at(-1)?.date.slice(0, 4) ?? this.today.getFullYear())));
  protected readonly past = computed(() => this.year() < this.today.getFullYear());
  private readonly yearStart = computed(() => new Date(this.year(), 0, 1));
  private readonly yearEnd = computed(() => (this.past() ? new Date(this.year() + 1, 0, 1) : addDays(this.sci.asOf(), 1)));
  protected readonly ytd = computed(() => summarize(inRange(this.acts(), this.yearStart(), this.yearEnd())));
  protected readonly ytdDiff = computed(() => {
    const year = this.year();
    const prev = summarize(inRange(this.acts(), new Date(year - 1, 0, 1), addDays(new Date(year - 1, this.sci.asOf().getMonth(), this.sci.asOf().getDate()), 1)));
    return prev.count && this.sci.asOf().getFullYear() === year ? this.ytd().km - prev.km : null;
  });
  protected readonly projection = computed(() => yearProjection(this.acts(), this.sci.asOf()));

  protected readonly latest = computed(() => [...this.acts()].reverse().slice(0, 5));

  /** Trois moments forts de l'année : la plus longue sortie, la meilleure allure sur la plus longue distance courue, la plus grosse semaine */
  protected readonly highlights = computed(() => {
    const acts = inRange(this.acts(), this.yearStart(), this.yearEnd());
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
        out.push({ label: `Meilleure allure sur ${label} ou plus`, value: `${pace(a.durationSec / a.distanceKm)} /km`, detail: describe(a), recent: recent(parseDay(a.date)) });
        break;
      }
    }
    const ref = this.past() ? new Date(this.year(), 11, 31) : this.today;
    const weeks = weekly(acts, ref, (this.past() ? 53 : isoWeek(ref)) + 1).filter((w) => w.count);
    const best = maxBy(weeks, (w) => w.km);
    if (best) out.push({ label: 'Plus grosse semaine', value: km(best.km), detail: `semaine du ${day(best.start)} · ${best.count} sorties`, recent: recent(best.start) && best.start <= this.today });
    return out;
  });
}
