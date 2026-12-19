import { Injectable, Signal, computed, inject } from '@angular/core';
import { DataService } from './data.service';
import { PeriodService } from './period.service';
import { SessionType, bestEfforts, classifyAll, criticalSpeed, personalExponentFromRaces, references } from './science';
import { GoalEvaluation, evaluateGoal, goalContext, goalResult, planFollow } from './goals';
import { RaceDebrief, raceDebrief } from './debrief';
import { runnerMatrix } from './matrix';
import { Activity, Athlete, Cycle, Goal, TrainingPlan } from './models';
import { goalPlanned, loadRates, planCalendar, upcomingPlanned } from './plan';
import { MatchRun, PlanMatch, SessionState, matchPlan } from '../../engine/plan/match';
import { isoDay } from './stats';
import { CycleState, CycleTracking, FOCUS, cycleState, cycleTest, cycleTracking } from './cycle';
import { CycleBilan } from './ai/exports';
import { ConditionsReport, conditionsCost, personalCoefficients } from './conditions';
import { CAPABILITIES, HEALTH_LABELS, sourcesOf } from './sources';

const DEFAULT_ATHLETE: Athlete = { hrMax: 190, hrRest: 55, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };

/** Résultats d'analyse partagés entre les onglets (calculés une seule fois). */
@Injectable({ providedIn: 'root' })
export class ScienceService {
  private readonly store = inject(DataService);
  private readonly today = inject(PeriodService).today;

  readonly athlete = computed(() => this.store.data()?.athlete ?? DEFAULT_ATHLETE);
  /** Sources de l'instance et ce qu'elles fournissent (core/sources.ts) */
  readonly sources = computed(() => sourcesOf(this.store.data()));
  readonly caps = computed(() => CAPABILITIES[this.sources().activities]);
  readonly healthLabel = computed(() => HEALTH_LABELS[this.sources().health]);
  /** Types de séance ; la sortie d'un objectif passé est une course, quel que soit son nom */
  readonly types = computed<Map<string, SessionType>>(() => {
    const acts = this.store.activities();
    const types = classifyAll(acts, this.athlete());
    for (const g of this.store.data()?.goals ?? []) {
      const r = goalResult(g, acts);
      if (r) types.set(r.id, 'race');
    }
    // Une sortie déclarée course officielle (classement saisi, même à compléter), ou marquée « course » dans Strava, est une course
    for (const a of acts) if (a.result || a.race) types.set(a.id, 'race');
    return types;
  });
  readonly references = computed(() => references(this.store.activities(), this.types(), this.today));
  readonly exponent = computed(() => personalExponentFromRaces(this.store.activities(), this.types(), this.athlete(), this.today));

  /** Meilleurs efforts FIT ajustés à la pente sur 16 semaines (fenêtre de Smyth & Muniz-Pumares) */
  readonly recentEfforts = computed(() => bestEfforts(this.store.activities(), this.today, 112));
  readonly criticalSpeed = computed(() =>
    criticalSpeed([...this.recentEfforts().entries()].map(([dist, e]) => ({ dist, time: e.time }))),
  );
  readonly fitCount = computed(() => this.store.activities().filter((a) => a.fit).length);

  /** Runner Matrix : six branches par rapport à ton propre historique, et grille durée × terrain */
  readonly matrix = computed(() =>
    runnerMatrix({
      acts: this.store.activities(),
      athlete: this.athlete(),
      types: this.types(),
      health: this.store.data()?.health ?? null,
      today: this.today,
      corosVo2max: this.store.data()?.fitness?.vo2max ?? null,
    }),
  );

  /** Coût des conditions : coefficients perso (dénivelé, chaleur) mesurés une fois sur tout l'historique */
  readonly conditionsCoef = computed(() => personalCoefficients(this.store.activities(), this.types()));
  conditions(a: Activity): ConditionsReport | null {
    return conditionsCost(a, this.athlete(), this.conditionsCoef());
  }

  /** Charge par minute de tes séances récentes : charge estimée des séances du plan importé */
  readonly loadRates = computed(() => loadRates(this.store.activities(), this.types(), this.today));

  /** Séances prévues à venir (plans importés prioritaires, calendrier COROS), renfo compris */
  readonly upcomingPlanned = computed(() => {
    const d = this.store.data();
    return upcomingPlanned(d?.goals ?? [], d?.planned, this.loadRates(), this.today, d?.cycles ?? []);
  });

  /** Toutes les séances prévues, passées et à venir (historique COROS, plans, cycles), renfo compris */
  readonly planCalendar = computed(() => planCalendar(this.store.data(), this.loadRates(), this.today));

  /** Sorties au format du rapprochement (nature classée, zones de FC du FIT) */
  readonly matchRuns = computed<MatchRun[]>(() => {
    const types = this.types();
    return this.store.activities().map((a) => ({
      id: a.id,
      date: a.date,
      startSec: a.start,
      durationSec: a.durationSec,
      distanceKm: a.distanceKm,
      type: types.get(a.id) ?? 'easy',
      zones5: a.fit?.zones5 ?? null,
      blocks: a.fit?.blocks ?? null,
    }));
  });

  /** Rapprochement séances prévues ↔ sorties faites (src/engine/plan/match.ts) ; null sans plan */
  readonly planMatch = computed<PlanMatch | null>(() => {
    const cal = this.planCalendar();
    if (!cal.length) return null;
    return matchPlan(cal, this.matchRuns(), this.store.data()?.planLinks?.links ?? [], isoDay(this.today));
  });
  /** État de chaque séance, par clé */
  readonly planStates = computed(() => new Map<string, SessionState>((this.planMatch()?.sessions ?? []).map((m) => [m.key, m.state])));

  /** Évaluation d'un objectif ; `plan` remplace le plan importé (aperçu d'un import avant de l'enregistrer) */
  evaluate(g: Goal, plan?: TrainingPlan | null): GoalEvaluation | null {
    const d = this.store.data();
    if (!d) return null;
    const acts = this.store.activities();
    const goals = d.goals ?? [];
    const goal = plan === undefined ? g : { ...g, plan: plan ?? undefined };
    const planned = goalPlanned(goal, goals.map((x) => (x.id === g.id ? goal : x)), d.planned, this.loadRates(), this.today, d.cycles ?? []);
    return evaluateGoal(goal, goalContext(goal, acts, this.types(), this.athlete(), this.today, d.fitness?.predictions ?? {}, d.health, planned, planFollow(this.planMatch(), this.today)), this.today, acts);
  }

  private readonly evaluations = new Map<string, Signal<GoalEvaluation | null>>();

  /** Évaluation d'un seul objectif, mémorisée : les autres ne sont pas calculés (page d'un objectif, carte « Prochaine course ») */
  evaluation(id: string): Signal<GoalEvaluation | null> {
    let c = this.evaluations.get(id);
    if (!c) {
      c = computed(() => {
        const g = this.store.data()?.goals?.find((x) => x.id === id);
        return g ? this.evaluate(g) : null;
      });
      this.evaluations.set(id, c);
    }
    return c;
  }

  /**
   * Premier objectif à venir (ni passé, ni terminé) dont l'objectif vérifie `accept`, du plus proche au plus lointain, en
   * n'évaluant que les objectifs à venir jusqu'à lui : mêmes résultats que `upcomingGoals().find(…)` sans tout calculer.
   */
  firstUpcoming(accept: (g: Goal) => boolean = () => true): GoalEvaluation | null {
    const goals = this.store.data()?.goals ?? [];
    const today = isoDay(this.today);
    const ordered = goals.filter((g) => g.date >= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const g of ordered) {
      if (!accept(g)) continue;
      const e = this.evaluation(g.id)();
      if (e && !isArchived(e)) return e;
    }
    return null;
  }

  /** Objectifs évalués : à venir (du plus proche au plus lointain), puis passés (du plus récent) */
  readonly goals = computed<GoalEvaluation[]>(() => {
    const d = this.store.data();
    if (!d?.goals?.length) return [];
    const evals = d.goals.map((g) => this.evaluation(g.id)()).filter((e): e is GoalEvaluation => e !== null);
    const upcoming = evals.filter((e) => e.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft);
    const past = evals.filter((e) => e.daysLeft < 0).sort((a, b) => b.daysLeft - a.daysLeft);
    return [...upcoming, ...past];
  });

  /** Objectifs à venir et terminés (sous-onglet Archives : dès que le résultat est synchronisé) */
  readonly upcomingGoals = computed(() => this.goals().filter((e) => !isArchived(e)));
  readonly archivedGoals = computed(() => this.goals().filter(isArchived));

  /** Bilan d'un objectif terminé (sans évaluer les autres) ; null si l'objectif n'est pas terminé */
  debrief(id: string): RaceDebrief | null {
    const e = this.evaluation(id)();
    if (!e || !isArchived(e) || !e.result) return null;
    return raceDebrief(e, e.result, this.athlete(), this.store.activities(), this.firstUpcoming()?.goal ?? null);
  }

  /** Bilans des objectifs terminés, par identifiant d'objectif */
  readonly debriefs = computed(() => {
    const acts = this.store.activities();
    const next = this.upcomingGoals()[0]?.goal ?? null;
    const out = new Map<string, RaceDebrief>();
    for (const e of this.archivedGoals()) {
      if (e.result) out.set(e.goal.id, raceDebrief(e, e.result, this.athlete(), acts, next));
    }
    return out;
  });

  /** Cycles d'entraînement sans course */
  readonly cycles = computed(() => this.store.data()?.cycles ?? []);

  /** Suivi d'un cycle : prévu face à fait, charge, EF, VDOT */
  cycleTracking(c: Cycle): CycleTracking {
    return cycleTracking(c, this.store.data()?.goals ?? [], this.store.activities(), this.types(), this.loadRates(), this.today, this.planStates());
  }

  cycleState(c: Cycle): CycleState {
    return cycleState(c, this.store.data()?.goals ?? [], this.today);
  }

  /** Bilan d'un cycle (pour l'export du cycle suivant et la fiche) */
  cycleBilan(c: Cycle): CycleBilan {
    const t = this.cycleTracking(c);
    const goals = this.store.data()?.goals ?? [];
    const test = cycleTest(c, goals);
    const ev = test ? this.evaluation(test.id)() : null;
    const d = test ? this.debrief(test.id) : null;
    return {
      name: c.name,
      focus: FOCUS[c.focus].label,
      start: c.start,
      end: this.cycleState(c).end,
      done: t.doneToDate,
      planned: t.plannedToDate,
      doneKm: t.doneKmToDate,
      plannedKm: t.plannedKmToDate,
      test: test ? { label: test.name, time: d?.official ?? null, predicted: ev?.predicted ?? null } : null,
      ef: t.ef,
      vdot: t.vdot,
    };
  }
}

function isArchived(e: GoalEvaluation): boolean {
  return e.daysLeft < 0 || e.result !== null;
}
