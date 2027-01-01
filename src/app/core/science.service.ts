import { Injectable, Signal, computed, inject } from '@angular/core';
import { DataService } from './data.service';
import { PeriodService } from './period.service';
import { SessionType, bestEfforts, classifyAll, criticalSpeed, goalKmEffort, personalExponentFromRaces, raceDistance, references } from './science';
import { Doses, QualityContext, SessionQualities, intenseEfforts, plannedQualities, sessionQualities, speedOfPace, strengthDose, typicalRates } from './qualities';
import { PlanReview, planReview } from './plan-review';
import { type PlanLink, sessionKey } from '../../engine/plan/links';
import type { PlanSession } from '../../engine/plan/plan';
import { GoalContext, GoalEvaluation, consensus, evaluateGoal, goalContext, goalResult, planFollow, raceCategory, roadModels } from './goals';
import { RaceReview, RunReview, SessionPurpose, previousHardOf, raceReview, runReview, sessionPurpose } from './run-review';
import { ffaGrade } from './ffa';
import { worldPct } from './friend-card';
import { LoadCheck, loadChecks, raceRecovery } from './plan-checks';
import { predictionPoint } from './history';
import { DatedDoses, QualityReport, RaceContribution, qualityReport, raceContribution, raceDemand } from './quality-load';
import { paceTable } from './training-mix';
import { RaceDebrief, raceDebrief } from './debrief';
import { runnerMatrix } from './matrix';
import { Activity, Athlete, Cycle, Goal, PlannedSession, TrainingPlan } from './models';
import { PlanTarget, cycleTarget, goalPlanned, goalTarget, loadRates, planCalendar, planOf, upcomingPlanned } from './plan';
import { MatchRun, PlanMatch, SessionState, kindOf, matchPlan } from '../../engine/plan/match';
import { addDays, isoDay, parseDay } from './stats';
import { CycleState, CycleTracking, FOCUS, cycleState, cycleTest, cycleTracking } from './cycle';
import { CycleBilan } from './ai/exports';
import { ConditionsReport, conditionsCost, personalCoefficients } from './conditions';
import { isFrozen, knownUntil } from './freshness';
import { DayLight, dayLight } from './light';
import type { PlanKind } from '../../engine/plan/plan';
import { activePause, comeback, injuriesOf, unexplainedStop } from './pause';
import { SyncService } from './sync.service';
import { ShoeHint, recommendShoe } from './shoes';
import { SessionWeather, sessionWeather } from './session-weather';
import { startHour } from './insights';
import { CAPABILITIES, HEALTH_LABELS, sourcesOf } from './sources';

const DEFAULT_ATHLETE: Athlete = { hrMax: 190, hrRest: 55, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };

/** Résultats d'analyse partagés entre les onglets (calculés une seule fois). */
@Injectable({ providedIn: 'root' })
export class ScienceService {
  private readonly store = inject(DataService);
  private readonly today = inject(PeriodService).today;
  private readonly sync = inject(SyncService);

  /** Jour jusqu'où les données sont connues : dernière synchro réussie, sinon instantané (core/freshness.ts) */
  private readonly known = computed(() => {
    const s = this.sync.status()?.state;
    return knownUntil({
      lastSuccess: s?.[this.sources().activities]?.lastSuccess ?? s?.stravaArchive?.importedAt,
      generatedAt: this.store.generatedAt(),
      lastRun: this.store.activities().at(-1)?.date,
      today: this.today,
    });
  });
  /** Plus de trois jours sans synchro réussie : les calculs sont figés à `asOf` */
  readonly frozen = computed(() => isFrozen(this.known(), this.today));
  /** Jour auquel la forme et la confiance sont calculées : aujourd'hui, sauf données en retard */
  readonly asOf = computed(() => (this.frozen() ? parseDay(this.known()) : this.today));

  readonly athlete = computed<Athlete>(() => ({ ...DEFAULT_ATHLETE, ...this.store.data()?.athlete }));
  /** Sources de l'instance et ce qu'elles fournissent (core/sources.ts) */
  readonly sources = computed(() => sourcesOf(this.store.data()));
  readonly caps = computed(() => CAPABILITIES[this.sources().activities]);
  readonly healthLabel = computed(() => HEALTH_LABELS[this.sources().health]);
  /** Types reconnus, avant toute correction ; la sortie d'un objectif passé est une course, quel que soit son nom */
  readonly detectedTypes = computed<Map<string, SessionType>>(() => {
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
  /** Types de séance : le type corrigé par l'athlète l'emporte sur toute détection */
  readonly types = computed<Map<string, SessionType>>(() => {
    const types = new Map(this.detectedTypes());
    for (const a of this.store.activities()) if (a.journal?.type) types.set(a.id, a.journal.type);
    return types;
  });

  /** Temps puce notés dans les bilans d'objectifs, par sortie */
  readonly chip = computed(() => {
    const acts = this.store.activities();
    const out = new Map<string, number>();
    for (const g of this.store.data()?.goals ?? []) {
      const r = goalResult(g, acts);
      if (r && g.debrief?.chipSec) out.set(r.id, g.debrief.chipSec);
    }
    return out;
  });

  readonly references = computed(() => references(this.store.activities(), this.types(), this.asOf()));
  readonly exponent = computed(() => personalExponentFromRaces(this.store.activities(), this.types(), this.athlete(), this.asOf()));

  /** Meilleurs efforts FIT ajustés à la pente sur 16 semaines (fenêtre de Smyth & Muniz-Pumares) */
  readonly recentEfforts = computed(() => bestEfforts(this.store.activities(), this.asOf(), 112));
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
      today: this.asOf(),
      corosVo2max: this.store.data()?.fitness?.vo2max ?? null,
    }),
  );

  /** Coût des conditions : coefficients perso (dénivelé, chaleur) mesurés une fois sur tout l'historique */
  readonly conditionsCoef = computed(() => personalCoefficients(this.store.activities(), this.types()));
  conditions(a: Activity): ConditionsReport | null {
    return conditionsCost(a, this.athlete(), this.conditionsCoef());
  }

  /** Charge par minute de tes séances récentes : charge estimée des séances du plan importé */
  readonly loadRates = computed(() => loadRates(this.store.activities(), this.types(), this.asOf()));

  /** Séances prévues à venir (plans importés prioritaires, calendrier COROS), renfo compris */
  readonly upcomingPlanned = computed(() => {
    const d = this.store.data();
    return upcomingPlanned(d?.goals ?? [], d?.planned, this.loadRates(), this.today, d?.cycles ?? []);
  });

  /**
   * Le plan pousse-t-il à la surcharge (core/plan-checks.ts) ? Séances à venir seulement ; `race` : course préparée (affûtage).
   * Sans allure au seuil connue, celle que donne le niveau actuel sur cette course (vitesse tenue une heure, Riegel).
   */
  planAlerts(sessions: PlannedSession[], race: Goal | null = null): LoadCheck[] {
    const base = race && this.evaluation(race.id)()?.base;
    return loadChecks({
      sessions, race, today: isoDay(this.today), acts: this.store.activities(), types: this.types(), goals: this.store.data()?.goals ?? [],
      thresholdSpeed: this.qualityBase().thresholdSpeed ?? (base && race.kind === 'road' ? (race.distanceKm * 1000 * Math.pow(3600 / base, 1 / 1.06)) / 3600 : null),
    });
  }

  /** Alertes du plan en cours (rien pendant une blessure) : toutes les séances à venir, pour la prochaine course qui a un plan */
  readonly upcomingAlerts = computed(() => this.pause() ? [] : this.planAlerts(this.upcomingPlanned(), this.firstUpcoming((g) => !!g.plan?.sessions.length && !g.cycle)?.goal ?? null));

  /** Paire conseillée pour une séance prévue (core/shoes.ts) */
  shoeFor(s: PlannedSession): ShoeHint | null {
    const d = this.store.data();
    return recommendShoe(s, d?.shoes ?? [], this.store.activities(), d?.goals ?? [], this.types());
  }

  /** Heure de départ habituelle (médiane des 30 dernières sorties), pour lire la météo d'une séance prévue */
  readonly usualHour = computed(() => {
    const starts = this.store.activities().slice(-30).map(startHour).filter((h) => h !== null).sort((a, b) => a - b);
    return starts.length ? starts[starts.length >> 1] : null;
  });

  /** Météo d'une séance prévue (core/session-weather.ts) */
  weatherFor(s: PlannedSession): SessionWeather | null {
    return sessionWeather(s, this.store.data()?.weekForecast, this.usualHour());
  }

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
      name: a.name,
      zones5: a.fit?.zones5 ?? null,
      blocks: a.fit?.blocks ?? null,
    }));
  });

  /** Séances de renfo faites (cochées dans le suivi du plan) et leur dose d'économie de course (`strengthDose`, selon le nom) */
  readonly strengthDone = computed(() => (this.planMatch()?.sessions ?? [])
    .filter((s) => s.kind === 'strength' && s.state === 'done')
    .map((s) => ({ date: s.date, dose: strengthDose(s.name) })));

  /** Rapprochement séances prévues ↔ sorties faites (src/engine/plan/match.ts) ; null sans plan */
  readonly planMatch = computed<PlanMatch | null>(() => this.matchWith(this.store.data()?.planLinks?.links ?? []));
  private matchWith(links: PlanLink[]): PlanMatch | null {
    const cal = this.planCalendar();
    return cal.length ? matchPlan(cal, this.matchRuns(), links, isoDay(this.today), this.athlete().hrMax, isoDay(this.asOf()), injuriesOf(this.store.data()?.pauses ?? [])) : null;
  }
  /** État de chaque séance, par clé */
  readonly planStates = computed(() => new Map<string, SessionState>((this.planMatch()?.sessions ?? []).map((m) => [m.key, m.state])));

  /** Blessure déclarée en cours (core/pause.ts) */
  readonly pause = computed(() => activePause(this.store.data()?.pauses ?? []));
  /** « En pause depuis le 12 mars », à la place de toute confiance ; null sans blessure en cours */
  readonly pauseText = computed(() => {
    const p = this.pause();
    return p && `En pause depuis le ${parseDay(p.since).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  });
  /** Jours sans courir pas encore expliqués : Aujourd'hui pose la question ; null si les données sont en retard */
  readonly unexplainedStop = computed(() => (this.frozen() ? null : unexplainedStop(this.store.activities(), this.store.data()?.pauses ?? [], this.today)));
  /** Reprise après un arrêt : pas de séance dure proposée */
  readonly comeback = computed(() => comeback(this.store.activities(), this.store.data()?.pauses ?? [], this.asOf()));

  /** Feu du jour (core/light.ts), pour la première séance prévue aujourd'hui ; null sans données, données en retard ou en pause */
  readonly light = computed<DayLight | null>(() => {
    const today = isoDay(this.today);
    const kinds = this.upcomingPlanned().filter((s) => s.date === today).map(kindOf);
    return this.lightFor(kinds.find((k) => k !== 'strength') ?? kinds[0] ?? null);
  });

  /** Le même feu, pour une séance de cette nature */
  lightFor(kind: PlanKind | null): DayLight | null {
    if (this.frozen() || this.pause()) return null;
    return dayLight({
      today: this.today,
      kind,
      pauses: this.store.data()?.pauses,
      health: this.store.data()?.health ?? null,
      acts: this.store.activities(),
      types: this.types(),
    });
  }

  /**
   * Évaluation d'un objectif ; `plan` remplace le plan importé (aperçu d'un import avant de l'enregistrer), `d` les objectifs,
   * cycles et liens du plan (« Ajuster » une séance). Une séance sautée ne compte plus dans ce que le calendrier promet.
   */
  evaluate(g: Goal, plan?: TrainingPlan | null, d = this.store.data()): GoalEvaluation | null {
    const x = this.goalInputs(g, plan, d);
    const at = this.asOf();
    const e = x && evaluateGoal(x.goal, x.ctx, at, this.store.activities());
    // Confiance figée à la dernière synchro, mais les jours restants sont ceux d'aujourd'hui
    return e && at !== this.today ? { ...e, daysLeft: Math.round((parseDay(g.date).getTime() - this.today.getTime()) / 86_400_000) } : e;
  }

  /** Ce que lit l'évaluation d'un objectif : « Et si… ? » le garde d'un réglage à l'autre (rien n'y dépend du chrono visé) */
  goalInputs(g: Goal, plan?: TrainingPlan | null, d = this.store.data()): { goal: Goal; ctx: GoalContext } | null {
    if (!d) return null;
    const acts = this.store.activities();
    const goals = d.goals ?? [];
    const goal = plan === undefined ? g : { ...g, plan: plan ?? undefined };
    const at = this.asOf();
    const all = goalPlanned(goal, goals.map((x) => (x.id === g.id ? goal : x)), d.planned, this.loadRates(), at, d.cycles ?? []);
    const skipped = new Set(d.planLinks?.links.filter((l) => l.skipped).map((l) => l.session));
    const planned = all && { ...all, sessions: all.sessions.filter((s) => !skipped.has(sessionKey(s.date, s.name))) };
    const match = d.planLinks === this.store.data()?.planLinks ? this.planMatch() : this.matchWith(d.planLinks?.links ?? []);
    const ctx = goalContext(goal, acts, this.types(), this.athlete(), at, d.fitness?.predictions ?? {}, d.health, planned, planFollow(match, at), d.fitness?.thresholdPace ?? null, this.strengthDone(), strengthOf(planOf(goal, goals, d.cycles ?? [])));
    return { goal, ctx };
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
  /** Courses à venir sans chrono probable (trop peu de sorties connues) : absentes de `goals()` */
  readonly unratedGoals = computed(() => (this.store.data()?.goals ?? [])
    .filter((g) => g.date >= isoDay(this.today) && !this.evaluation(g.id)()).sort((a, b) => a.date.localeCompare(b.date)));
  /** Tout ce qui peut porter un plan : objectifs, évalués ou non, puis cycles */
  readonly planTargets = computed<PlanTarget[]>(() => [
    ...(this.store.data()?.goals ?? []).map((g) => goalTarget(g, this.evaluation(g.id)())),
    ...this.cycles().map(cycleTarget),
  ]);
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
    return cycleTracking(c, this.store.data()?.goals ?? [], this.store.activities(), this.types(), this.loadRates(), this.asOf(), this.planStates());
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

  /** Repères des qualités (allure au seuil COROS, sinon vitesse critique ; LT1 et LT2), sans la course préparée */
  private readonly qualityBase = computed(() => {
    const ath = this.athlete();
    const coros = speedOfPace(this.store.data()?.fitness?.thresholdPace);
    const lt2 = ath.lt2Hr ?? Math.round(0.89 * ath.hrMax);
    const cs = intenseEfforts(this.recentEfforts(), this.types(), lt2) ? this.criticalSpeed()?.cs ?? null : null;
    return {
      thresholdSpeed: coros ?? cs,
      thresholdSource: coros ? 'coros' : cs ? 'cs' : null,
      lt1: ath.lt1Hr ?? Math.round(0.8 * ath.hrMax),
      lt2,
    } satisfies Omit<QualityContext, 'goal'>;
  });

  /** Limites de FC (bpm) : allure facile sous LT1, effort intense au-delà de LT2 */
  readonly hrLimits = computed(() => ({ lt1: this.qualityBase().lt1, lt2: this.qualityBase().lt2 }));

  /** « ton allure au seuil (4:22 /km) », pour dire à quoi les blocs sont comparés */
  readonly thresholdLabel = computed(() => {
    const b = this.qualityBase();
    if (!b.thresholdSpeed) return 'ta FC au seuil (pas d\'allure au seuil connue)';
    const s = Math.round(1000 / b.thresholdSpeed);
    const p = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`;
    return b.thresholdSource === 'coros' ? `ton allure au seuil (${p}, COROS)` : `ta vitesse critique (${p})`;
  });

  /**
   * Qualités travaillées par une sortie (core/qualities.ts), la qualité spécifique face à la course préparée à cette date :
   * le premier objectif à venir ce jour-là, à son chrono visé, sinon à son chrono probable.
   */
  qualities(a: Activity): SessionQualities {
    return sessionQualities(a, { ...this.qualityBase(), goal: this.specificAt(a.date) });
  }

  /**
   * Apport d'une sortie pour la course qu'elle prépare (la première à venir à sa date, dans les 26 semaines) : part de ce que la
   * course demande en une semaine (`raceContribution`). Null sans course, ou pour la course elle-même.
   */
  contribution(a: Activity): { goal: Goal; c: RaceContribution } | null {
    const day = a.date.slice(0, 10);
    const goal = (this.store.data()?.goals ?? [])
      .filter((g) => g.date > day && g.date <= isoDay(addDays(parseDay(day), 182)))
      .sort((x, y) => (x.date < y.date ? -1 : 1))[0];
    if (!goal || this.types().get(a.id) === 'race') return null;
    const { easy } = this.plannedRates();
    const demand = raceDemand(goal, raceCategory(goal), this.evaluation(goal.id)()?.demand.factor ?? 1, easy);
    return { goal, c: raceContribution(dosesOf(this.qualities(a)), demand) };
  }

  /** Séance devinée et ce à quoi elle sert (core/run-review.ts), sans plan ni course */
  purpose(a: Activity): SessionPurpose {
    return sessionPurpose(a, this.types().get(a.id) ?? 'easy', this.qualities(a));
  }

  /** Ce qui est bien et à corriger dans une sortie d'entraînement (core/run-review.ts) ; null pour une course (voir raceReview) */
  runReview(a: Activity): RunReview | null {
    const type = this.types().get(a.id) ?? 'easy';
    if (type === 'race') return null;
    const sessions = this.planMatch()?.sessions ?? [];
    const match = sessions.find((m) => m.runs.includes(a.id)) ?? null;
    const prev = previousHardOf(a, this.store.activities(), this.types());
    const prevMatch = prev ? sessions.find((m) => m.runs.includes(prev.id)) ?? null : null;
    return runReview({
      activity: a, type, lt1: this.athlete().lt1Hr ?? Math.round(0.8 * this.athlete().hrMax), match,
      previousHard: prev ? { name: prevMatch?.name ?? typeName(this.types().get(prev.id)), planned: !!(prevMatch && match && !prevMatch.moved && !match.moved) } : null,
    });
  }

  /**
   * Bilan d'une course (sortie classée course) : temps, record sur la distance, niveau, face au chrono prédit la veille (route),
   * gestion de l'allure, effort compté à part, récupération ; et l'objectif dont elle est le résultat, pour son bilan complet.
   */
  raceReview(a: Activity): { review: RaceReview; goal: Goal | null } | null {
    if (this.types().get(a.id) !== 'race') return null;
    const acts = this.store.activities();
    const types = this.types();
    const goal = (this.store.data()?.goals ?? []).find((g) => g.date.slice(0, 10) === a.date.slice(0, 10) && goalResult(g, acts)?.id === a.id) ?? null;
    const trail = a.kind === 'trail';
    const distM = raceDistance(a);
    const chip = goal?.debrief?.chipSec ?? null;
    const sec = a.result?.officialSec ?? chip ?? a.durationSec;
    const timeSource = a.result?.officialSec ? 'officiel' : chip ? 'puce' : 'montre';
    // Route : même distance ; trail : même parcours (départ à moins de 2 km, distance à 5 % et D+ à 15 % près)
    const sameCourse = (x: Activity) => trail
      ? x.kind === 'trail' && Math.abs(x.distanceKm - a.distanceKm) / a.distanceKm < 0.05
        && Math.abs((x.elevGain ?? 0) - (a.elevGain ?? 0)) <= 0.15 * Math.max(a.elevGain ?? 0, x.elevGain ?? 0, 100)
        && (a.lat == null || x.lat == null || haversineKm(a.lat, a.lon!, x.lat, x.lon!) < 2)
      : x.kind !== 'trail' && Math.abs(raceDistance(x) - distM) / distM < 0.01;
    const previous = acts
      .filter((x) => x.date < a.date && types.get(x.id) === 'race' && sameCourse(x))
      .map((x) => ({ date: x.date.slice(0, 10), sec: x.result?.officialSec ?? x.durationSec }));
    const sex = this.athlete().sex === 'F' ? 'F' : 'M';
    const cond = this.conditions(a);
    const worst = cond?.factors.reduce<ConditionsReport['factors'][number] | null>((w, f) => (f.pct < 0 && (!w || f.pct < w.pct) ? f : w), null);
    const review = raceReview({
      activity: a, distM, sec, timeSource, trail, previous,
      predicted: trail ? null : this.predictedBefore(a, distM),
      conditions: cond ? { pct: -cond.totalPct, main: worst ? worst.label.toLowerCase() : null } : null,
      level: trail ? null : { ffa: ffaGrade(sex, distM, sec)?.level ?? null, world: worldPct(sex, distM, sec) },
      doses: this.qualities(a).doses,
      recoveryDays: raceRecovery(a, goal).days,
    });
    return { review, goal };
  }

  /** Chrono prédit la veille d'une course sur route (consensus des modèles, sans la montre), du 5 km à 50 km : les modèles partent du 5 km */
  private predictedBefore(a: Activity, distM: number): number | null {
    if (distM < 4900 || distM > 50000) return null;
    const ref = addDays(parseDay(a.date.slice(0, 10)), -1);
    const probe: Goal = { id: 'probe', name: '', date: a.date.slice(0, 10), distanceKm: distM / 1000, kind: 'road' };
    const ctx = goalContext(probe, this.store.activities(), this.types(), this.athlete(), ref, {}, null);
    return consensus(roadModels(probe, ctx))?.seconds ?? null;
  }

  /** Course préparée à une date (qualité spécifique) : le premier objectif à venir ce jour-là, chrono visé sinon probable */
  private specificAt(date: string): QualityContext['goal'] {
    const g = (this.store.data()?.goals ?? [])
      .filter((x) => x.date >= date.slice(0, 10))
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))[0];
    if (!g) return null;
    const sec = g.targetSec ?? this.evaluation(g.id)()?.predicted ?? null;
    const trail = g.kind === 'trail';
    return sec ? { name: g.name, paceSec: sec / (trail ? goalKmEffort(g) : g.distanceKm), trail } : null;
  }

  /** Doses prévues d'une séance du calendrier : d'après ses étapes, sinon les doses types de tes séances des 120 derniers jours */
  private readonly plannedRates = computed(() => {
    const acts = this.store.activities();
    const since = isoDay(new Date(this.asOf().getTime() - 120 * 86_400_000));
    const base = this.qualityBase();
    const sessions = acts.filter((a) => a.date >= since).map((a) => ({ activity: a, doses: dosesOf(sessionQualities(a, { ...base, goal: null })) }));
    return { rates: typicalRates(sessions, this.types()), easy: paceTable(acts, this.types(), this.asOf())?.easy ?? 360 };
  });

  /**
   * Bilan du plan sur une période (core/plan-review.ts) : prévu face au fait, qualité par qualité, constats à garder et à
   * corriger ; `effect` : efficacité des footings avant / après (cycle, course). Null sans plan suivi.
   */
  /**
   * La préparation d'une course vue après coup : du début de son plan (le sien, celui de l'objectif principal ou d'un cycle ;
   * sinon les 12 semaines du calendrier qui précèdent) à la veille de la course, avec l'effet mesuré. Null sans séance échue.
   */
  goalPlanReview(g: Goal): PlanReview | null {
    const d = this.store.data();
    const dates = planOf(g, d?.goals ?? [], d?.cycles ?? []).map((s) => s.date).filter((x) => x < g.date).sort();
    const day = parseDay(g.date);
    const to = isoDay(addDays(day, -1));
    const from = dates[0] ?? isoDay(addDays(day, -84));
    const r = this.planReview(from, to, true);
    return r && r.due >= 3 ? r : null;
  }

  planReview(from: string, to: string, effect = false): PlanReview | null {
    const match = this.planMatch();
    if (!match) return null;
    // Rien à juger au-delà des jours synchronisés
    if (to > this.known()) to = this.known();
    const base = this.qualityBase();
    const { rates, easy } = this.plannedRates();
    const calendar = new Map(this.planCalendar().map((p) => [sessionKey(p.date, p.name), p]));
    return planReview({
      from, to, today: isoDay(this.today), match, calendar, acts: this.store.activities(), types: this.types(),
      doneDoses: (a) => dosesOf(this.qualities(a)),
      plannedDoses: (p) => plannedQualities(p, { ...base, goal: this.specificAt(p.date) }, rates, easy),
      strengthDose, lt1: base.lt1, easyPace: this.loadRates().easyPace, effect, trail: !!this.specificAt(from)?.trail,
    });
  }

  /**
   * Qualités acquises face à la prochaine course (core/quality-load.ts) : doses des sorties des 200 derniers jours (la
   * spécifique face à cette course), poids et repères de la course proportionnés à l'ambition. Sans course à venir : repères
   * et allure probable d'un 10 km (`goal` null). Mêmes calculs que la préparation de la confiance (`qualityItems` de goals.ts).
   */
  readonly qualityLoad = computed((): { goal: Goal | null; report: QualityReport; sessions: DatedDoses[]; at: string } | null => {
    const acts = this.store.activities();
    if (!acts.length) return null;
    const at = isoDay(this.asOf());
    const e = this.firstUpcoming();
    const goal = e?.goal ?? null;
    const target: Goal = goal ?? { id: 'repere-10km', name: '10 km', date: at, distanceKm: 10, kind: 'road' };
    const easy = paceTable(acts, this.types(), this.asOf())?.easy ?? 360;
    const demand = raceDemand(target, raceCategory(target), e?.demand.factor ?? 1, easy);
    let specific: QualityContext['goal'] = null;
    const sec = goal?.targetSec ?? e?.predicted ?? null;
    if (!goal) {
      const ten = predictionPoint(acts, this.types(), this.athlete(), this.asOf()).times['10k'];
      if (ten) specific = { name: 'un 10 km', paceSec: ten / 10, trail: false };
    } else if (sec) specific = { name: goal.name, paceSec: sec / (goal.kind === 'trail' ? goalKmEffort(goal) : goal.distanceKm), trail: goal.kind === 'trail' };
    const from = isoDay(new Date(this.asOf().getTime() - 200 * 86_400_000));
    const ctx = { ...this.qualityBase(), goal: specific };
    const sessions = acts
      .filter((a) => a.date >= from && a.date.slice(0, 10) <= at)
      .map((a): DatedDoses => ({
        activity: a,
        doses: Object.fromEntries(sessionQualities(a, ctx).doses.map((d) => [d.quality, d.dose])) as DatedDoses['doses'],
      }));
    const strength = this.strengthDone().filter((x) => x.dose > 0 && x.date >= from && x.date <= at)
      .map((x) => ({ date: x.date, doses: { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: x.dose } }));
    return { goal, report: qualityReport([...sessions, ...strength], demand, at), sessions, at };
  });

}

const dosesOf = (q: SessionQualities) => Object.fromEntries(q.doses.map((d) => [d.quality, d.dose])) as Doses;

/** Renfo d'un plan, avec sa dose d'économie de course (`strengthDose`, selon le nom) */
export const strengthOf = (sessions: PlanSession[]) =>
  sessions.filter((s) => s.kind === 'strength').map((s) => ({ date: s.date, dose: strengthDose(s.name) }));

function isArchived(e: GoalEvaluation): boolean {
  return e.daysLeft < 0 || e.result !== null;
}

/** Nom d'une séance d'après son type, quand elle n'est pas liée au plan */
function typeName(t: SessionType | undefined): string {
  return t === 'interval' ? 'fractionné' : t === 'tempo' ? 'tempo' : t === 'long' ? 'sortie longue' : t === 'race' ? 'course' : 'séance';
}

/** Distance à vol d'oiseau (km) */
function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
