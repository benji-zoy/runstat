import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';
import { usePageTitle } from '../core/page-title';
import { ScienceService } from '../core/science.service';
import { EntriesService } from '../core/entries.service';
import { GoalEvaluation, confidenceNote, confidenceText } from '../core/goals';
import { RaceDebrief } from '../core/debrief';
import { clock, fixed, num, pace } from '../core/format';
import { parseDay } from '../core/stats';
import { GoalCardComponent, GoalPart } from '../sections/goal-card';
import { RaceResultComponent } from '../sections/race-result';
import { RaceResultInput } from '../core/race-result';
import { RaceDebriefComponent } from '../sections/race-debrief';
import { ConfidenceHistoryComponent } from '../sections/confidence-history';
import { GoalFormComponent } from '../ui/forms/goal-form';
import { DebriefFormComponent } from '../ui/forms/debrief-form';
import { IconComponent } from '../ui/icon';
import { AiExportDialogComponent } from '../ui/forms/ai-export-dialog';
import { MotionService } from '../ui/motion';
import { TrainingPlanComponent } from '../sections/training-plan';
import { goalTarget, toPlanned } from '../core/plan';
import { loadRace, raceRunning } from '../core/race-day';
import { RaceSplitsComponent } from '../ui/race-splits';
import { PaceBandComponent } from '../ui/pace-band';
import { PlanReviewComponent } from '../ui/plan-review';
import { PlanAlertsComponent } from '../ui/plan-alerts';

type Part = GoalPart | 'confiance' | 'bilan';

interface PartTile {
  id: Part;
  title: string;
  value: string;
  note: string;
}

const TONE: Record<string, string> = { good: 'var(--good)', neutral: 'var(--series-1)', warning: 'var(--warning)', serious: 'var(--serious)' };
const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
/** Anciennes parties (avant le regroupement), toujours acceptées dans `?partie=` */
const LEGACY_PARTS: Record<string, Part> = { references: 'origine', modeles: 'origine', ajustements: 'origine', conseils: 'leviers' };

/**
 * Fiche d'un objectif (`/courses/:id`) : l'essentiel en tête (indice et chrono probable, ou le bilan d'une course passée),
 * puis une petite carte par partie ; la carte touchée ouvre la partie en dessous (`?partie=`).
 */
@Component({
  selector: 'app-goal',
  imports: [RouterLink, NgTemplateOutlet, RaceResultComponent, GoalCardComponent, RaceDebriefComponent, ConfidenceHistoryComponent, GoalFormComponent, DebriefFormComponent, IconComponent, AiExportDialogComponent, TrainingPlanComponent, PlanReviewComponent, PaceBandComponent, RaceSplitsComponent, PlanAlertsComponent],
  template: `
    @if (archived()) {
      <a class="back" routerLink="/journal" [queryParams]="{ section: 'courses' }"><app-icon name="back" />Courses passées</a>
    } @else {
      <a class="back" routerLink="/plan" [queryParams]="{ section: 'courses' }"><app-icon name="back" />Courses</a>
    }
    <app-goal-form #goalForm />
    <app-debrief-form #debriefForm />
    <app-ai-export-dialog #aiDialog />

    @if (ev(); as e) {
      @let g = e.goal;
      @if (result(); as r) {
        <app-race-result class="result" [of]="r" (details)="open('bilan', true)" />
        <p class="lede after"><ng-container [ngTemplateOutlet]="facts" /></p>
      } @else {
      <header class="page-head vt-hero">
        <div>
          <h1>{{ g.name }}</h1>
          <p class="lede"><ng-container [ngTemplateOutlet]="facts" /></p>
        </div>
        <span class="countdown display">{{ archived() ? 'Terminé' : e.daysLeft > 0 ? 'J-' + e.daysLeft : 'Jour J' }}</span>
      </header>
      }
      <ng-template #facts>
            {{ dateLabel(g.date) }}{{ g.startTime ? ' · départ ' + startLabel(g.startTime) : '' }} ·
            {{ num(g.distanceKm, g.distanceKm % 1 ? 1 : 0) }} km{{ g.elevGain ? ' · ' + num(g.elevGain) + ' m D+' + (g.elevLoss ? ' / ' + num(g.elevLoss) + ' m D−' : '') : '' }}
            @if (g.kind === 'trail') {
              · {{ num(e.ke) }} km-effort, ≈ {{ num(e.effortKm) }} km équivalent plat pour toi
            }
            @if (g.targetSec) {
              · objectif {{ clock(g.targetSec) }}
            }
            @if (g.cutoffSec) {
              · barrière horaire {{ clock(g.cutoffSec) }}
            }
      </ng-template>

      <div class="row-actions">
        @if ((!e.result && (!archived() || raceRunning(g.id))) || loadRace(g.id)) {
          <a class="btn small" [routerLink]="['/courses', g.id, 'jour-j']"><app-icon name="flag" />Jour de course</a>
        }
        @if (!archived()) {
          @if (!pause()) { <a class="btn small" [routerLink]="['/courses', g.id, 'et-si']"><app-icon name="trend" />Et si… ?</a> }
          <button type="button" class="btn small" (click)="aiDialog.open({ goal: e }, 'goal')"><app-icon name="chat" />En discuter avec une IA</button>
          <button type="button" class="btn small" (click)="open('preparation')"><app-icon name="list" />Plan d'entraînement</button>
        } @else if (debrief()) {
          <button type="button" class="btn small" (click)="aiDialog.open({ goal: e }, 'debrief')"><app-icon name="chat" />Bilan avec une IA</button>
        }
        @if (entries.available()) {
          @if (archived()) {
            <button type="button" class="btn small" (click)="debriefForm.open(g)">
              <app-icon [name]="g.debrief ? 'edit' : 'plus'" />{{ g.debrief ? 'Modifier le bilan' : 'Temps puce, gels, ressenti' }}
            </button>
          }
          <button type="button" class="btn small" (click)="goalForm.open(g)"><app-icon name="edit" />Modifier l'objectif</button>
        }
      </div>

      @if (pause()) {
        <section class="card">
          <h2>{{ sci.pauseText() }}</h2>
          <p>La confiance reprendra avec toi. Tes séances de la pause ne comptent pas comme manquées.</p>
        </section>
      } @else if (!archived()) {
        @if (risky().length) {
          <div class="risky">
            <p>Ce plan risque de te blesser ou de t'épuiser : la confiance ci-dessous suppose que tu le tiennes en entier.</p>
            <app-plan-alerts [checks]="risky()" />
          </div>
        }
        <app-goal-card [ev]="e" part="chrono" [framed]="true" />
      }

      <div class="tiles" role="tablist" aria-label="Parties">
        @for (t of tiles(); track t.id) {
          <button type="button" role="tab" class="card tile" [class.active]="part() === t.id" [attr.aria-selected]="part() === t.id"
            [style.--tone]="t.id === 'confiance' ? tone(e) : null" (click)="open(t.id)">
            <span class="t-title">{{ t.title }}</span>
            <span class="t-value" [class.tone]="t.id === 'confiance'">{{ t.value }}</span>
            <span class="t-note muted">{{ t.note }}</span>
          </button>
        }
      </div>

      <section class="card panel" #panel>
        <h2>{{ currentTitle() }}</h2>
        @switch (part()) {
          @case ('bilan') {
            <app-race-splits [goalId]="g.id" />
            @if (debrief(); as d) {
              @if (d.activity.fit && d.activity.sportType !== 101) {
                <a class="btn small compare" [routerLink]="['/comparer', d.activity.id]" [queryParams]="{ objectif: g.id }">
                  <app-icon name="compare" />Comparer avec mes autres passages
                </a>
              }
              <app-race-debrief [ev]="e" [debrief]="d" [framed]="false" />
              @if (prepReview(); as r) {
                <h3 class="sub">La préparation vue après coup</h3>
                <app-plan-review [review]="r" />
              }
            } @else {
              <p>Pas de sortie trouvée pour {{ g.name }} le jour de la course (même jour ou lendemain, distance à ±15 %) : synchronise les données {{ sci.caps().label }}.</p>
            }
          }
          @case ('confiance') { <app-confidence-history [ev]="e" /> }
          @default {
            @if (part() === 'preparation' && !archived()) {
              <app-training-plan [target]="planTarget()!" />
            }
            @if (part() === 'strategie' && !archived()) {
              <app-pace-band [ev]="e" />
            }
            @if (!pause() || part() !== 'preparation') { <app-goal-card [ev]="e" [part]="cardPart()" /> }
          }
        }
      </section>
    } @else if (unrated(); as t) {
      <header class="page-head vt-hero">
        <div>
          <h1>{{ t.name }}</h1>
          <p class="lede">{{ raceDay(t.end) }} · {{ num(t.goal!.distanceKm, t.goal!.distanceKm % 1 ? 1 : 0) }} km</p>
        </div>
      </header>
      @if (entries.available()) {
        <div class="card missing">
          <p>Pas encore de chrono probable : il faut quelques sorties de plus. Le plan, lui, peut déjà se faire.</p>
          <button type="button" class="btn small" (click)="goalForm.open(t.goal)"><app-icon name="edit" />Modifier l'objectif</button>
        </div>
      }
      <section class="card"><app-training-plan [target]="t" /></section>
    } @else {
      <div class="card missing">
        <p>Cette course n'existe pas (ou plus) dans tes objectifs.</p>
        <a class="btn" routerLink="/courses">Voir toutes les courses</a>
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 1.1rem; }
    .risky { display: grid; gap: 0.5rem; }
    .risky p { margin: 0; font-weight: 600; }
    .compare { justify-self: start; margin-bottom: 0.9rem; }
    a.btn { text-decoration: none; }
    .back {
      justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem;
      color: var(--accent-text); font-weight: 600; text-decoration: none;
    }
    .page-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; }
    .page-head .lede { margin-top: 0.3rem; }
    .countdown { font-size: var(--fs-3xl); color: var(--accent); white-space: nowrap; }
    .row-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin: -0.4rem 0 -0.3rem; }
    /* Toutes les parties sur une ligne dès que la place le permet ; à deux colonnes (téléphone), la dernière impaire prend la ligne */
    .tiles { display: grid; gap: 0.6rem; grid-template-columns: repeat(auto-fit, minmax(min(46%, 128px), 1fr)); }
    @media (max-width: 640px) { .tiles > :last-child:nth-child(odd) { grid-column: 1 / -1; } }
    .tile { display: grid; gap: 0.25rem; align-content: start; text-align: left; font: inherit; color: inherit; cursor: pointer; padding: 0.85rem 0.95rem; }
    .tile.active { border-color: var(--accent); background: var(--accent-soft); }
    .tile.active .t-title, .tile.active .t-note { color: var(--text-secondary); }
    .t-title { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
    .t-value { font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; font-size: var(--fs-2xl); color: var(--text-primary); }
    .t-value.tone { color: var(--tone); }
    .t-note { font-size: var(--fs-s); line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .result { margin-top: 1rem; }
    .after { margin: 0; font-size: var(--fs-m); }
    .panel { display: grid; gap: 1rem; scroll-margin-top: 1rem; }
    .panel h2 { margin: 0; }
    .panel .sub { margin: 0.6rem 0 0; font-size: 1rem; }
    .missing { display: grid; gap: 0.75rem; justify-items: start; }
    @media (max-width: 600px) {
      .countdown { font-size: var(--fs-2xl); }
      .tile { padding: 0.7rem 0.8rem; }
      .t-value { font-size: var(--fs-l); }
    }
  `,
})
export class GoalPage {
  protected readonly loadRace = loadRace;
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);
  /** Partie touchée (prioritaire sur `?partie=`, lu à l'arrivée sur la page) */
  private readonly picked = signal<Part | null>(null);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly clock = clock;
  protected readonly num = num;
  protected raceDay = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  protected readonly raceRunning = raceRunning;

  protected readonly ev = computed(() => this.sci.evaluation(this.params()?.get('id') ?? '')());
  private readonly pageTitle = usePageTitle(() => this.ev()?.goal.name ?? this.unrated()?.name);
  protected readonly planTarget = computed(() => {
    const e = this.ev();
    return e ? goalTarget(e.goal, e) : null;
  });
  /** Course à venir sans chrono probable (trop peu de sorties connues) : son plan, rien d'inventé */
  protected readonly unrated = computed(() => {
    const g = this.ev() ? null : this.sci.unratedGoals().find((x) => x.id === this.params()?.get('id'));
    return g ? goalTarget(g, null) : null;
  });

  constructor() {
    // Au retour, la carte de cet objectif (Courses, Aujourd'hui) reprend la place de l'en-tête
    const motion = inject(MotionService);
    effect(() => {
      const id = this.params()?.get('id');
      if (id) motion.last = 'goal:' + id;
    });
    // « Ajuster mon plan » d'« Et si… ? » (`#plan`) : droit au plan, sous les cartes ; au retour arrière, la place d'avant est gardée
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof Scroll && !e.position && e.anchor === 'plan') this.open('preparation', true);
    });
  }
  protected readonly archived = computed(() => {
    const e = this.ev();
    return !!e && (e.daysLeft < 0 || e.result !== null);
  });
  protected readonly debrief = computed<RaceDebrief | null>(() => this.sci.debrief(this.ev()?.goal.id ?? ''));
  /** Bilan du plan qui a préparé la course (prévu, fait, constats, efficacité des footings avant / après) */
  protected readonly prepReview = computed(() => (this.debrief() && this.ev() ? this.sci.goalPlanReview(this.ev()!.goal) : null));

  /** Course passée avec sa sortie : ce que lit l'en-tête « résultat » */
  protected readonly result = computed<RaceResultInput | null>(() => {
    const e = this.ev(), d = this.debrief();
    return e && d && this.archived()
      ? { goal: e.goal, debrief: d, review: this.sci.raceReview(d.activity)?.review ?? null, prep: this.prepReview(), conditions: this.sci.conditions(d.activity) }
      : null;
  });

  /** Alertes graves du plan importé pour cette course : à lire avant la confiance */
  protected readonly risky = computed(() => {
    const g = this.ev()?.goal;
    return g?.plan ? this.sci.planAlerts(g.plan.sessions.map((s) => toPlanned(s, this.sci.loadRates())), g).filter((c) => c.level === 'serious') : [];
  });
  /** Blessure en cours : ni confiance, ni chrono probable, ni leviers */
  protected readonly pause = computed(() => (this.archived() ? null : this.sci.pause()));

  protected readonly tiles = computed<PartTile[]>(() => {
    const e = this.ev();
    if (!e) return [];
    const g = e.goal;
    const archived = this.archived();
    const out: PartTile[] = [];
    if (archived) {
      const d = this.debrief();
      const gap = d && g.targetSec ? d.official - g.targetSec : null;
      out.push({
        id: 'bilan',
        title: 'Bilan',
        value: d ? clock(d.official) : '–',
        note: !d ? 'sortie non trouvée' : gap === null ? `prédit ${clock(e.predicted)}` : gap <= 0 ? 'objectif atteint' : `à ${clock(gap)} de l'objectif`,
      });
    }
    out.push({
      id: 'confiance',
      title: archived ? 'Confiance jusqu\'à la veille' : 'Évolution de la confiance',
      value: confidenceText(e),
      note: confidenceNote(e).toLowerCase() + (e.withoutPlan ? ` · sans le plan ${confidenceText(e.withoutPlan).toLowerCase()}` : ''),
    });
    if (archived) {
      out.push({ id: 'chrono', title: 'Prédiction de la veille', value: clock(e.predicted), note: `8 chances sur 10 entre ${clock(e.low)} et ${clock(e.high)}` });
    }
    const cruise = g.targetSec ?? e.predicted;
    out.push({
      id: 'strategie',
      title: 'Stratégie',
      value: `${pace(cruise / g.distanceKm)} /km`,
      note: `${g.targetSec ? 'allure cible' : 'allure probable'} · ${e.plan.segments.length} tronçons, ${e.plan.blocks.length} fiches`,
    });
    const ok = e.readiness.filter((r) => r.score >= 0.95 || (e.plannedPrep && r.projected >= 0.95)).length;
    out.push({
      id: 'preparation',
      title: 'Préparation',
      value: `${ok}/${e.readiness.length}`,
      note: (e.plannedPrep ? 'critères couverts avec le plan' : 'critères acquis')
        + (g.plan?.sessions.length ? ` · plan de ${g.plan.sessions.length} séances` : ''),
    });
    const train = e.projection.factor - 1;
    out.push({
      id: 'origine',
      title: 'D\'où vient le chrono',
      value: clock(e.predicted),
      note: `aujourd'hui ${clock(e.base)}` + (Math.abs(train) >= 0.0005 ? `, entraînement ${train > 0 ? '+' : '−'}${fixed(Math.abs(train) * 100, 1)} %` : '')
        + (e.raceRefs.length ? ` · ${e.raceRefs.length} course${e.raceRefs.length > 1 ? 's' : ''} de référence` : ''),
    });
    if (!archived && (e.levers.length || e.advice.length)) {
      out.push({
        id: 'leviers',
        title: 'Leviers',
        value: e.levers.length && e.probability !== null ? `+${e.levers[0].gain} pt${e.levers[0].gain > 1 ? 's' : ''}` : String(e.levers.length || e.advice.length),
        note: e.levers.length ? e.levers[0].label : e.advice[0],
      });
    }
    return this.pause()
      ? out.filter((t) => t.id === 'strategie' || t.id === 'preparation').map((t) => (t.id === 'preparation' ? { ...t, value: 'En pause', note: 'ton plan t’attend' } : t))
      : out;
  });

  protected readonly part = computed<Part>(() => {
    const q = this.query()?.get('partie') ?? null;
    const asked = this.picked() ?? (q && LEGACY_PARTS[q]) ?? q;
    const tiles = this.tiles();
    return tiles.find((t) => t.id === asked)?.id ?? tiles[0]?.id ?? 'confiance';
  });
  protected readonly cardPart = computed(() => this.part() as GoalPart);
  protected readonly currentTitle = computed(() => this.tiles().find((t) => t.id === this.part())?.title ?? '');

  protected open(id: Part, show = false): void {
    // L'adresse suit la partie ouverte, sans navigation du routeur (qui remonterait en haut de page)
    this.picked.set(id);
    const url = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { partie: id }, queryParamsHandling: 'merge' });
    this.location.replaceState(this.router.serializeUrl(url));
    // Sur téléphone, la partie ouverte est sous les cartes : la faire apparaître
    setTimeout(() => {
      const el = this.panel()?.nativeElement;
      if (el && (show || el.getBoundingClientRect().top > window.innerHeight * 0.6)) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  protected tone = (e: GoalEvaluation) => TONE[e.verdict.tone];
  protected dateLabel = (iso: string) => {
    const d = longDate.format(parseDay(iso));
    return d.charAt(0).toUpperCase() + d.slice(1);
  };
  protected startLabel = (t: string) => (t === '00:00' ? 'à minuit' : `${Number(t.slice(0, 2))} h ${t.slice(3)}`);
}
