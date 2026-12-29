import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import { sessionKey } from '../../engine/plan/links';
import { weekOf } from '../../engine/plan/match';
import { BlockCheck, compareStructure, doneBlocks, plannedWork } from '../../engine/plan/structure';
import { alignSteps, lapNotes, regroup, suggestLinks } from '../core/plan-slots';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { usePageTitle } from '../core/page-title';
import { COROS_ONLY_NOTE, PLAN_KIND_LABELS, PlanTarget, cycleTarget, goalTarget, hardNeighbour, planSessionByKey } from '../core/plan';
import { STATE_LABELS, blockKey, doneSteps, isStrayLap, manualLink, planWeekNumber, planWeekStarts, plannedBlocks, scoreColor, sessionAt, sessionLight, sessionLink, withLink, withoutLinks } from '../core/plan-view';
import { healthNow, hrvStatus, readinessFor, rhrStatus, sleepDebt } from '../core/health';
import { freshnessState, pmc } from '../core/insights';
import { dataAge } from '../core/freshness';
import { SessionFormComponent } from '../ui/forms/session-form';
import { clock, duration, num, pace } from '../core/format';
import { addDays, isoDay, parseDay } from '../core/stats';
import { Activity } from '../core/models';
import { IconComponent } from '../ui/icon';
import { RingComponent } from '../ui/ring';
import { PlanBlocksComponent } from '../ui/plan-blocks';
import { BlocksDialogComponent } from '../ui/forms/blocks-dialog';
import { LinkDialogComponent } from '../ui/forms/link-dialog';
import { errorList } from '../ui/forms/form-dialog';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

/**
 * Fiche d'une séance prévue (`/seance/:date/:n`) : à venir, ses étapes en graphique, son déroulé et ses repères ; faite,
 * sa complétion face au prévu et la sortie rapprochée, avec « Changer l'association ».
 */
@Component({
  selector: 'app-session',
  imports: [RouterLink, IconComponent, RingComponent, PlanBlocksComponent, BlocksDialogComponent, LinkDialogComponent, SessionFormComponent],
  template: `
    <button type="button" class="back" (click)="back()"><app-icon name="back" />Retour</button>
    <app-link-dialog #links />
    <app-blocks-dialog #blocksDlg />
    <app-session-form #editor (saved)="afterEdit($event)" />

    @if (session(); as s) {
      @let p = planned();
      <header class="page-head">
        <p class="kicker">Semaine {{ weekNumber() }} · {{ kindLabel() }}{{ s.isKey ? ' · séance clé' : '' }}</p>
        <h1>{{ s.name }}</h1>
        <p class="lede">{{ whenText() }}</p>
      </header>

      @if (light(); as l) {
        <section class="card light" [attr.data-color]="l.color" role="status">
          <span class="lamp" aria-hidden="true"></span>
          <div class="l-txt">
            <b>{{ l.title }}</b>
            <span class="muted small">{{ capitalize(l.reasons.join(', ')) }}.{{ l.freshOnly ? ' Sans données de santé, le feu ne lit que ta fraîcheur.' : '' }}</span>
            @if (l.planB) { <p class="planb"><span class="label">Plan B</span> {{ l.planB }}</p> }
          </div>
        </section>
      } @else if (lightNote(); as n) {
        <p class="muted small note">{{ n }}</p>
      }

      @if (s.completion && (s.state === 'done' || s.state === 'adapted')) {
        @let c = s.completion;
        <section class="card done">
          <app-ring [value]="c.global ?? 100" [max]="100" [size]="92" [thickness]="11" [color]="ringColor()" [center]="c.global !== null ? '' + c.global : '✓'" />
          <div class="parts">
            <span class="state" [attr.data-state]="s.state">{{ stateText() }}</span>
            @if (c.volume !== null) {
              <div class="part"><span>Volume</span><span class="m">{{ c.ratio !== null ? num(c.ratio * 100) + ' %' : '' }}</span></div>
              <div class="bar"><i [style.width.%]="c.volume"></i></div>
            }
            @if (c.intensity !== null) {
              <div class="part"><span>Intensité</span><span class="m">{{ c.intensity }}</span></div>
              <div class="bar"><i [style.width.%]="c.intensity" [class.warn]="c.intensity < 80"></i></div>
            }
            @if (c.structure !== null) {
              <div class="part"><span>Structure</span><span class="m">{{ c.structure }}</span></div>
              <div class="bar"><i [style.width.%]="c.structure" [class.warn]="c.structure < 80"></i></div>
            }
            @if (c.estimated) {
              <span class="muted small">Note estimée : pas de zones de FC (FIT) pour juger l'intensité.</span>
            }
          </div>
        </section>
      }

      @if (runs().length) {
        <section class="card">
          <span class="label">{{ runs().length > 1 ? 'Sorties rapprochées' : 'Sortie rapprochée' }}{{ s.origin === 'manual' ? ' · choisie par toi' : s.confidence === 'doubt' ? ' · à confirmer' : '' }}</span>
          @for (a of runs(); track a.id) {
            <a class="run" [routerLink]="['/sortie', a.id]">
              <b>{{ a.name || 'Sortie' }}</b>
              <span class="muted small">{{ day(a.date) }} · {{ num(a.distanceKm, 1) }} km · {{ duration(a.durationSec) }} · {{ pace(a.durationSec / a.distanceKm) }} /km{{ a.avgHr ? ' · ' + a.avgHr + ' bpm' : '' }}</span>
            </a>
          }
        </section>
      }

      @if (slots(); as b) {
        <section class="card">
          <span class="label">{{ done() ? 'Prévu et réalisé' : 'Déroulé' }}</span>
          <app-plan-blocks [slots]="b.slots" [doneSec]="doneSec()" />
          @for (n of b.notes; track n) { <p class="muted small note">{{ n }}</p> }
          @for (g of b.suggestions; track g.key) {
            <p class="small note hint"><app-icon name="link" /><span>{{ g.kind === 'missing'
              ? 'Le bloc de ' + clock(g.sec) + ' en plus ressemble à la répétition ' + g.rep + ', manquante.'
              : 'Le bloc de ' + clock(g.sec) + ' en plus semble finir la répétition ' + g.rep + ', coupée en deux.' }}</span>
              @if (canFix()) { <button type="button" class="btn" (click)="blocksDlg.open(s, g)">Associer</button> }
            </p>
          }
          @if (doneEstimated()) {
            <p class="muted small note">{{ runs().every((a) => a.fit) ? 'Les blocs de travail de la sortie seront lus à la prochaine analyse de son FIT (synchro suivante).' : 'Les blocs de travail de la sortie ne sont pas lus : il faut son FIT (« Affiner avec le tracé » sur la sortie).' }}</p>
          }
        </section>
      }

      @if (s.completion?.checks; as checks) {
        <section class="card">
          <span class="label">Répétitions{{ s.completion!.extra ? ' · ' + s.completion!.extra + ' bloc' + (s.completion!.extra! > 1 ? 's' : '') + ' de plus que prévu' : '' }}</span>
          <div class="table-wrap">
            <table class="reps">
              <thead><tr><th>#</th><th>Prévu</th><th>Fait</th><th>Allure</th><th>FC</th><th></th></tr></thead>
              <tbody>
                @for (c of checks; track $index) {
                  <tr [attr.data-status]="c.status">
                    <td class="m">{{ $index + 1 }}</td>
                    <td>{{ c.planned.label }}</td>
                    @if (c.done; as d) {
                      <td class="m">{{ num(d.m) }} m · {{ clock(d.sec) }}</td>
                      <td class="m">{{ pace(d.pace) }}</td>
                      <td class="m" [title]="c.hr ? hrHint[c.hr.by] : ''">{{ c.hr && c.hr.by !== 'mean' ? hrWord[c.hr.by] + ' ' + c.hr.bpm : (d.hr ?? '–') }}</td>
                    } @else {
                      <td colspan="3" class="muted">non fait</td>
                    }
                    <td><span class="st">{{ c.hr && c.status === 'fast' ? 'FC haute' : c.hr && c.status === 'slow' ? 'FC basse' : statusLabel[c.status] }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (canFix()) {
            <button type="button" class="btn fix" (click)="blocksDlg.open(s)"><app-icon name="edit" />Corriger les blocs</button>
          }
          @if (shortHr(checks)) {
            <p class="muted small note">Le cœur met une à deux minutes à monter : un bloc de 2 min au plus est jugé sur son pic de FC (jusqu'à 20 s après), un bloc de 2 à 4 min sans sa première minute (« stable »).</p>
          }
        </section>
      }

      @if (p) {
        <div class="figures">
          @if (p.distanceKm) { <div class="card fig"><span class="label">Distance</span><span class="v">{{ num(p.distanceKm, p.distanceKm % 1 ? 1 : 0) }}<small> km</small></span></div> }
          @if (p.durationSec) { <div class="card fig"><span class="label">Durée</span><span class="v">{{ duration(p.durationSec) }}</span></div> }
          @if (p.load) { <div class="card fig"><span class="label">Charge</span><span class="v">≈ {{ p.load }}</span></div> }
        </div>
        @if (p.steps || p.phase) {
          <section class="card">
            @if (p.steps) {
              <span class="label">Étapes</span>
              <ol class="steps">
                @for (st of stepLines(); track $index) { <li>{{ st }}</li> }
              </ol>
            }
            @if (p.phase) {
              <p class="muted small phase">Phase : {{ p.phase }}{{ p.imported ? '' : ' · calendrier COROS' }}</p>
            }
          </section>
        }
      }

      @if (entries.available()) {
        <div class="row-actions">
          @if (target(); as t) {
            <button type="button" class="btn" (click)="editor.open(t, s.key)"><app-icon name="edit" />Modifier</button>
            @if (!s.runs.length && s.state !== 'done') {
              <button type="button" class="btn" [attr.aria-expanded]="shifting()" (click)="shifting.set(!shifting())"><app-icon name="calendar" />Décaler</button>
            }
          }
          @if (s.kind === 'strength') {
            @if (s.date <= today()) {
              <button type="button" class="btn" (click)="toggleStrength()">{{ s.state === 'done' ? 'Décocher' : 'Cocher faite' }}</button>
            }
          } @else {
            @if (s.state === 'skipped') {
              <button type="button" class="btn" (click)="auto()">Annuler « sautée »</button>
            } @else if (!s.runs.length && s.state !== 'missed') {
              <button type="button" class="btn" (click)="skip()">Je la saute</button>
            }
            <button type="button" class="btn" (click)="links.openSession(s.key)"><app-icon name="link" />{{ s.runs.length ? 'Changer l’association' : 'Associer une sortie' }}</button>
          }
        </div>
        @if (shifting() && target()) {
          <section class="card shift">
            <span class="label">Décaler à un autre jour de la semaine</span>
            <div class="days">
              @for (d of shiftDays(); track d.date) {
                <button type="button" class="day-btn" [disabled]="entries.saving()" [class.warn]="d.hard" (click)="shiftTo(d.date)">
                  <b>{{ d.name }}</b><span>{{ d.num }}</span>
                </button>
              }
            </div>
            @if (shiftWarning(); as w) { <p class="muted small note">{{ w }}</p> }
          </section>
        }
        @if (!target() && planned() && !planned()!.imported) { <p class="muted small note">{{ corosNote }} pour la changer.</p> }
        @if (error().length) { <p class="error small" role="alert">{{ error()[0] }}</p> }
      }
      <a class="go" routerLink="/journal" [queryParams]="{ section: 'plan' }">Voir la semaine <app-icon name="arrow" /></a>
    } @else {
      <div class="card missing">
        <p>Cette séance n'existe pas (ou plus) : le plan a peut-être changé.</p>
        <a class="btn" routerLink="/journal" [queryParams]="{ section: 'plan' }">Voir le plan</a>
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; padding: 0; border: 0; background: none; color: var(--accent-text); font: inherit; font-weight: 600; cursor: pointer; }
    .kicker { margin: 0 0 0.2rem; font-size: var(--fs-xs); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
    .card { display: grid; gap: 0.6rem; }
    .done { grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 1.1rem; }
    .parts { display: grid; gap: 0.3rem; font-size: var(--fs-m); }
    .state { font-weight: 700; }
    .state[data-state='adapted'] { color: var(--amber); }
    .part { display: flex; justify-content: space-between; color: var(--text-secondary); }
    .m { font-family: var(--font-mono); color: var(--text-primary); }
    .bar { height: 5px; border-radius: 3px; background: var(--surface-3); overflow: hidden; margin-bottom: 0.25rem; }
    .bar i { display: block; height: 100%; border-radius: 3px; background: var(--accent-fill); }
    .bar i.warn { background: var(--amber); }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
    .run { display: grid; gap: 0.1rem; color: inherit; text-decoration: none; min-height: 44px; align-content: center; }
    .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(30%, 110px), 1fr)); gap: 0.6rem; }
    .fig { gap: 0.15rem; padding: 0.7rem 0.85rem; }
    .v { font-family: var(--font-mono); font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .v small { font-size: max(0.7em, var(--fs-xs)); color: var(--text-secondary); }
    .steps { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.25rem; font-size: var(--fs-m); }
    .phase { margin: 0; }
    .row-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .shift .days { display: grid; grid-template-columns: repeat(auto-fit, minmax(3.4rem, 1fr)); gap: 0.4rem; }
    .day-btn { display: grid; justify-items: center; gap: 0.05rem; min-height: 48px; padding: 0.35rem 0.2rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); color: var(--text-primary); font: inherit; cursor: pointer; }
    .day-btn b { font-size: var(--fs-s); text-transform: capitalize; }
    .day-btn span { font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--text-secondary); }
    .day-btn:hover:not(:disabled) { border-color: var(--accent-text); }
    .day-btn.warn { border-color: var(--amber); }
    .day-btn:disabled { opacity: 0.5; cursor: default; }
    .go { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; color: var(--accent-text); font-weight: 600; text-decoration: none; min-height: 44px; }
    .missing { justify-items: start; }
    .note { margin: 0; }
    .hint { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; color: var(--accent-text); }
    .hint span { flex: 1 1 12rem; }
    .fix { justify-self: start; }
    .light { grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 0.9rem; }
    .lamp { width: 18px; height: 18px; margin-top: 0.15rem; border-radius: 50%; background: var(--accent-fill); box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent-fill) 22%, transparent); }
    .light[data-color='orange'] .lamp { background: var(--amber); box-shadow: 0 0 0 5px color-mix(in srgb, var(--amber) 22%, transparent); }
    .light[data-color='red'] .lamp { background: var(--bad); box-shadow: 0 0 0 5px color-mix(in srgb, var(--bad) 22%, transparent); }
    .l-txt { display: grid; gap: 0.25rem; }
    .planb { margin: 0.3rem 0 0; font-size: var(--fs-m); }
    .planb .label { margin-right: 0.35rem; }
    .table-wrap { overflow-x: auto; }
    .reps { width: 100%; border-collapse: collapse; font-size: var(--fs-s); }
    .reps th { text-align: left; font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); padding: 0 0.5rem 0.35rem 0; }
    .reps td { padding: 0.35rem 0.5rem 0.35rem 0; border-top: 1px solid var(--border); white-space: nowrap; }
    .reps .st { font-size: var(--fs-xs); font-weight: 600; padding: 0.1rem 0.45rem; border-radius: 99px; background: color-mix(in srgb, var(--accent-fill) 20%, transparent); color: var(--accent-text); }
    .reps tr[data-status='fast'] .st, .reps tr[data-status='slow'] .st { background: color-mix(in srgb, var(--amber) 18%, transparent); color: var(--amber); }
    .reps tr[data-status='missing'] .st { background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--bad); }
    .reps tr[data-status='free'] .st { background: var(--surface-3); color: var(--text-secondary); }
    .small { font-size: var(--fs-s); }
    .error { color: var(--bad); margin: 0; }
  `,
})
export class SessionPage {
  private readonly sci = inject(ScienceService);
  private readonly data = inject(DataService);
  protected readonly entries = inject(EntriesService);
  private readonly period = inject(PeriodService);
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly links = viewChild.required<LinkDialogComponent>('links');

  protected readonly num = num;
  protected readonly clock = clock;
  protected readonly duration = duration;
  protected readonly pace = pace;
  protected readonly today = computed(() => isoDay(this.period.today));
  protected readonly error = signal<string[]>([]);

  protected readonly session = computed(() => {
    const m = this.sci.planMatch();
    const p = this.params();
    if (!m || !p) return null;
    return sessionAt(m, p.get('date') ?? '', Number(p.get('n') ?? 0));
  });
  private readonly pageTitle = usePageTitle(() => this.session()?.name);

  protected readonly planned = computed(() => {
    const s = this.session();
    return s ? (this.sci.planCalendar().find((p) => sessionKey(p.date, p.name) === s.key) ?? null) : null;
  });
  protected readonly runs = computed(() => {
    const ids = this.session()?.runs ?? [];
    return ids.map((id) => this.data.activities().find((a) => a.id === id)).filter((a): a is Activity => !!a);
  });
  /** Déroulé réalisé (fit.blocks des sorties rapprochées) */
  protected readonly done = computed(() => doneSteps(this.runs(), this.sci.loadRates().easyPace));
  protected readonly doneSec = computed(() => this.runs().reduce((t, a) => t + a.durationSec, 0) || null);
  protected readonly statusLabel = { ok: 'dans la cible', fast: 'trop vite', slow: 'trop lent', missing: 'manquant', free: 'fait' } as const;
  protected readonly hrWord = { peak: 'pic', settled: 'stable', mean: '' } as const;
  protected readonly hrHint = { peak: 'Pic de FC du bloc', settled: 'FC moyenne sans la première minute', mean: 'FC moyenne' } as const;
  protected shortHr = (checks: BlockCheck[]) => checks.some((c) => c.hr && c.hr.by !== 'mean');

  /** Plan importé (objectif ou cycle) qui contient la séance : elle se modifie dans RunStat */
  protected readonly target = computed<PlanTarget | null>(() => {
    const s = this.session();
    if (!s) return null;
    const targets = [...this.sci.goals().map(goalTarget), ...this.sci.cycles().map(cycleTarget)];
    return targets.find((t) => planSessionByKey(t, s.key)) ?? null;
  });
  protected readonly corosNote = COROS_ONLY_NOTE;

  // Décaler la séance dans sa semaine (plan importé)
  protected readonly shifting = signal(false);
  protected readonly shiftDays = computed(() => {
    const s = this.session();
    const t = this.target();
    if (!s || !t) return [];
    const monday = parseDay(weekOf(s.date));
    const plan = t.plan?.sessions ?? [];
    // Une séance à venir ne recule pas dans le passé ; une séance passée se range n'importe quel jour de sa semaine
    const from = s.date >= this.today() ? this.today() : '';
    const hardKinds = ['quality', 'long', 'race'];
    return Array.from({ length: 7 }, (_, i) => isoDay(addDays(monday, i)))
      .filter((d) => d !== s.date && d <= t.end && d >= from)
      .map((date) => ({
        date,
        name: shortDay.format(parseDay(date)).slice(0, 3),
        num: String(parseDay(date).getDate()),
        hard:
          hardNeighbour(plan, date, s.kind, s.key) ??
          (hardKinds.includes(s.kind) ? (plan.find((x) => x.date === date && hardKinds.includes(x.kind)) ?? null) : null),
      }));
  });
  protected readonly shiftWarning = computed(() => {
    const hard = this.shiftDays().filter((d) => d.hard);
    return hard.length
      ? `Bordé en orange : ce jour-là, la veille ou le lendemain a déjà une séance dure (${[...new Set(hard.map((d) => d.hard!.name))].join(', ')}).`
      : null;
  });

  protected async shiftTo(date: string): Promise<void> {
    const s = this.session();
    const t = this.target();
    if (!s || !t) return;
    if (t.plan?.sessions.some((x) => sessionKey(x.date, x.name) === sessionKey(date, s.name))) {
      this.error.set(['Une séance du même nom existe déjà ce jour-là']);
      return;
    }
    this.error.set([]);
    try {
      await this.entries.editPlanSession(t.id, s.key, { date });
      this.shifting.set(false);
      this.afterEdit(sessionKey(date, s.name));
    } catch (e) {
      this.error.set(errorList(e));
    }
  }

  /** Feu : seulement pour une séance d'aujourd'hui ou de demain encore à faire */
  private readonly lightDue = computed(() => {
    const s = this.session();
    return !!s && s.state === 'upcoming' && s.date <= isoDay(addDays(this.period.today, 1));
  });
  private readonly healthToday = computed(() => {
    const h = this.data.data()?.health;
    return h ? healthNow(h) : null;
  });
  private readonly healthStale = computed(() => {
    const h = this.healthToday();
    return h ? dataAge(h.date, this.period.today) : null;
  });
  protected readonly light = computed(() => {
    const s = this.session();
    if (!s || !this.lightDue() || this.healthStale()?.stale) return null;
    const h = this.data.data()?.health;
    const now = this.healthToday();
    const tsb = pmc(this.data.activities(), this.period.today).at(-1)?.tsb ?? 0;
    return sessionLight({
      kind: s.kind,
      fresh: freshnessState(tsb),
      hrv: hrvStatus(now?.hrv)?.tone ?? null,
      rhr: rhrStatus(now?.rhr)?.tone ?? null,
      readiness: h && now ? (readinessFor(h, now.date)?.score ?? null) : null,
      sleepAvg: h ? (sleepDebt(h, this.period.today)?.avg ?? null) : null,
    });
  });
  protected readonly lightNote = computed(() => {
    const s = this.session();
    if (!s || s.state !== 'upcoming') return null;
    if (this.lightDue() && this.healthStale()?.stale) return `Données de santé ${this.healthStale()!.label ?? 'anciennes'} : synchronise pour le feu du jour.`;
    return this.lightDue() ? null : 'Le feu (VFC, FC de repos, sommeil, fraîcheur) s’allume la veille de la séance.';
  });
  protected capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

  /** Chaque bloc fait dans la case de son étape prévue */
  protected readonly slots = computed(() => {
    const p = this.planned();
    const blocks = plannedBlocks(p, this.sci.loadRates().easyPace, this.sci.athlete().hrMax);
    if (!blocks) return null;
    // Hors séance de qualité (lignes droites d'un footing), les blocs sont placés mais pas jugés
    const checks = this.session()?.completion?.checks ??
      compareStructure(plannedWork(p?.steps) ?? [], doneBlocks(this.runs().flatMap((a) => a.fit?.blocks ?? [])) ?? []).checks.map((c) => ({ ...c, status: 'free' as const }));
    const roles = this.roles();
    // Blocs corrigés à la main : le graphique suit la correction, plus rien à proposer
    const ignored = new Set(roles ? this.runs().flatMap((a) => (doneBlocks(a.fit?.blocks, roles[a.id]) ?? []).filter((b) => b.rep === 0).map(blockKey)) : []);
    const raw = this.done();
    const done = raw && roles ? regroup(raw, checks, ignored) : raw;
    const slots = alignSteps(blocks, done, checks);
    const strays = this.runs().flatMap((a) => (a.fit?.watchLaps ?? []).filter(isStrayLap));
    const notes = lapNotes(slots, strays);
    if (roles) notes.push(`Blocs corrigés par toi${ignored.size ? `, ${ignored.size} ignoré${ignored.size > 1 ? 's' : ''}` : ''}.`);
    return { slots, notes, suggestions: roles ? [] : suggestLinks(blocks, done, checks) };
  });
  /** Correction des blocs enregistrée avec le lien de la séance */
  private readonly roles = computed(() => {
    const s = this.session();
    return s?.completion?.checks ? manualLink(this.data.data()?.planLinks, s.key)?.blocks : undefined;
  });
  /** Blocs repérés par leur chrono de départ : il faut une analyse récente du FIT */
  protected readonly canFix = computed(() => {
    const blocks = this.runs().flatMap((a) => a.fit?.blocks ?? []);
    return this.entries.available() && blocks.length > 0 && blocks.every((b) => typeof b[5] === 'number');
  });
  protected readonly doneEstimated = computed(() => !!this.done()?.some((b) => b.estimated));
  protected readonly stepLines = computed(() => (this.planned()?.steps ?? '').split(/\s\+\s/).map((x) => x.trim()).filter(Boolean));
  protected readonly weekNumber = computed(() => {
    const m = this.sci.planMatch();
    const s = this.session();
    if (!m || !s) return 0;
    const starts = planWeekStarts(m);
    const i = starts.indexOf(weekOf(s.date));
    return i < 0 ? 0 : planWeekNumber(starts, i).n;
  });
  protected readonly kindLabel = computed(() => (this.session() ? PLAN_KIND_LABELS[this.session()!.kind] : ''));

  protected readonly whenText = computed(() => {
    const s = this.session()!;
    const planned = `Prévue ${longDate.format(parseDay(s.date))}`;
    const first = this.runs()[0];
    if (first && first.date !== s.date) return `${planned} · faite ${shortDay.format(parseDay(first.date))}`;
    if (s.state === 'upcoming') return s.date === this.today() ? `Aujourd'hui · ${longDate.format(parseDay(s.date))}` : planned;
    return planned;
  });
  protected readonly stateText = computed(() => {
    const s = this.session()!;
    return `${STATE_LABELS[s.state]}${s.moved ? ', un autre jour' : ''}`;
  });
  protected readonly ringColor = computed(() => {
    const c = scoreColor(this.session()?.completion?.global);
    return c === 'orange' ? 'var(--bad)' : c === 'yellow' ? 'var(--amber)' : 'var(--accent)';
  });

  protected day = (iso: string) => longDate.format(parseDay(iso));

  /** Séance modifiée : suivre sa nouvelle adresse (date ou nom changés), ou revenir à la semaine si elle est supprimée */
  protected afterEdit(key: string | null): void {
    const m = this.sci.planMatch();
    const link = key && m ? sessionLink(m, key) : null;
    void this.router.navigate(link ?? ['/journal'], { replaceUrl: true, ...(link ? {} : { queryParams: { section: 'plan' } }) });
  }

  protected back(): void {
    this.location.back();
  }

  protected async skip(): Promise<void> {
    const s = this.session();
    if (!s) return;
    const reason = prompt('Pourquoi la sauter ? (facultatif : fatigue, gêne, malade…)')?.trim().slice(0, 120);
    await this.save(withLink(this.data.data()?.planLinks, { session: s.key, skipped: true, ...(reason ? { reason } : {}), at: new Date().toISOString() }));
  }

  protected async auto(): Promise<void> {
    const s = this.session();
    if (s) await this.save(withoutLinks(this.data.data()?.planLinks, { session: s.key }));
  }

  protected async toggleStrength(): Promise<void> {
    const s = this.session();
    if (!s) return;
    const file = this.data.data()?.planLinks;
    await this.save(s.state === 'done' ? withoutLinks(file, { session: s.key }) : withLink(file, { session: s.key, done: true, at: new Date().toISOString() }));
  }

  private async save(file: Parameters<EntriesService['savePlanLinks']>[0]): Promise<void> {
    this.error.set([]);
    try {
      await this.entries.savePlanLinks(file);
    } catch (e) {
      this.error.set(errorList(e));
    }
  }
}
