import { Injectable, inject, signal } from '@angular/core';
import { DataService } from './data.service';
import { PeriodService } from './period.service';
import { ScienceService, strengthOf } from './science.service';
import { GoalEvaluation } from './goals';
import { ConfidencePoint, PredictionPoint, confidenceDates, confidencePoint, currentPoint, predictionPoint } from './history';
import { RaceCheck, countsAsTest, raceCheck } from './model-accuracy';
import { goalPlanned, planOf } from './plan';
import { isoDay } from './stats';

/** Temps de calcul d'affilée avant de rendre la main au navigateur (ms) */
const SLICE_MS = 25;

/**
 * Historiques recalculés (core/history.ts) : chaque point coûte une évaluation complète, ils sont donc calculés par petits
 * morceaux sans figer l'écran, et gardés tant que les données ne changent pas (changer de période ou revenir sur une
 * course est immédiat). Les lectures renvoient `null` tant que le calcul est en cours.
 */
@Injectable({ providedIn: 'root' })
export class HistoryService {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly today = inject(PeriodService).today;

  /** Incrémenté à la fin de chaque série de calculs : les lectures en dépendent */
  private readonly version = signal(0);
  private inputs: unknown[] = [];
  private readonly cache = new Map<string, unknown>();
  private readonly queued = new Set<string>();
  private queue: [string, () => unknown][] = [];

  /** Chrono estimé sur les distances de référence à chaque date */
  predictions(dates: Date[]): PredictionPoint[] | null {
    const [acts, types, athlete] = this.fresh();
    return this.read(dates.map((d) => [`p|${isoDay(d)}`, () => predictionPoint(acts, types, athlete, d)]));
  }

  /** Indice de préparation d'un objectif semaine après semaine, terminé par l'évaluation affichée */
  confidence(e: GoalEvaluation): ConfidencePoint[] | null {
    const [acts, types, athlete, health] = this.fresh();
    const g = e.goal;
    const data = this.store.data();
    const goals = data?.goals ?? [];
    const cycles = data?.cycles ?? [];
    // Plan importé (le sien, celui de l'objectif principal ou d'un cycle) : rejoué à partir du jour de son import
    const owner = g.plan?.sessions.length ? g.plan : goals.find((x) => x.id === g.parent)?.plan;
    const sessions = planOf(g, goals, cycles);
    const since = owner?.importedAt ? isoDay(new Date(owner.importedAt)) : sessions[0]?.date ?? null;
    const rates = this.sci.loadRates();
    const plannedAt = (d: Date) => (since && sessions.length && isoDay(d) >= since ? goalPlanned(g, goals, null, rates, d, cycles) : null);
    const thr = data?.fitness?.thresholdPace ?? null;
    const strength = this.sci.strengthDone();
    const key = `c|${JSON.stringify(g)}|${since ?? ''}|${thr ?? ''}|${strength.length}|`;
    const points = this.read<ConfidencePoint | null>(
      confidenceDates(g, this.today).map((d) => [key + isoDay(d), () => confidencePoint(g, d, acts, types, athlete, health, plannedAt(d), thr, strength, strengthOf(sessions))]),
    );
    return points && [...points.filter((p): p is ConfidencePoint => p !== null), currentPoint(e, this.today)];
  }

  /** Ce que chaque modèle annonçait la veille de chaque course courue à fond, face au temps réel (officiel, sinon puce, sinon montre) */
  raceChecks(): RaceCheck[] | null {
    const [acts, types, athlete] = this.fresh();
    const chip = this.sci.chip();
    const checks = this.read<RaceCheck | null>(acts.filter((a) => countsAsTest(a, types, athlete)).map((a) => {
      const sec = a.result?.officialSec ?? chip.get(a.id) ?? a.durationSec;
      return [`m|${a.id}|${sec}`, () => raceCheck(a, sec, acts, types, athlete)];
    }));
    return checks && checks.filter((c) => c !== null);
  }

  /** Données du calcul ; le cache est vidé quand elles changent (synchro, saisie) */
  private fresh() {
    const now = [this.store.activities(), this.sci.types(), this.sci.athlete(), this.store.data()?.health ?? null] as const;
    if (now.some((x, i) => x !== this.inputs[i])) {
      this.inputs = [...now];
      this.cache.clear();
      this.queued.clear();
      this.queue = [];
    }
    return now;
  }

  private read<T>(jobs: [string, () => T][]): T[] | null {
    this.version();
    const missing = jobs.filter(([k]) => !this.cache.has(k));
    if (!missing.length) return jobs.map(([k]) => this.cache.get(k) as T);
    const start = !this.queue.length;
    for (const job of missing) {
      if (this.queued.has(job[0])) continue;
      this.queued.add(job[0]);
      this.queue.push(job);
    }
    if (start) setTimeout(() => this.run());
    return null;
  }

  private run(): void {
    const t = performance.now();
    while (this.queue.length && performance.now() - t < SLICE_MS) {
      const [k, fn] = this.queue.shift()!;
      this.cache.set(k, fn());
      this.queued.delete(k);
    }
    if (this.queue.length) setTimeout(() => this.run());
    else this.version.update((v) => v + 1);
  }
}
