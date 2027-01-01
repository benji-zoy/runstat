import { Injectable, computed, inject } from '@angular/core';
import { addDays, isoDay } from './stats';
import { QUALITY_INFO } from './qualities';
import { DataService } from './data.service';
import { PeriodService } from './period.service';
import { ScienceService } from './science.service';
import { hasFeeling } from './feeling';
import { Activity } from './models';
import { GoalEvaluation } from './goals';
import { PlanTarget } from './plan';
import { AiInput, AiOptions, followOf } from './ai/context';
import { AiDoc, AiExportKind, CycleRequest, PlanRequest, cycleExport, debriefExport, goalExport, planAdjustExport, planExport, profileExport, runExport } from './ai/exports';

/** Ce dont on veut discuter : une sortie, un objectif (à venir ou passé) ou le profil */
export type AiSubject = { run: Activity } | { goal: GoalEvaluation } | { profile: true } | { adjust: PlanTarget };

export const KIND_LABELS: Record<AiExportKind, string> = {
  run: 'Cette sortie',
  goal: 'L\'objectif',
  plan: 'Plan d\'entraînement',
  adjust: 'Ajuster mon plan',
  debrief: 'Bilan de course',
  profile: 'Mon profil',
};

/**
 * Exports Markdown pour une IA (core/ai/) à partir des calculs déjà faits pour l'interface (ScienceService) :
 * rien ne quitte l'appareil, la personne copie, télécharge ou partage le texte elle-même.
 */
@Injectable({ providedIn: 'root' })
export class AiExportService {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly today = inject(PeriodService).today;

  /** La santé n'est proposée que si l'instance en a : mesurée (source choisie et données présentes) ressenti saisi ou blessure déclarée */
  readonly hasHealth = computed(() => this.measured() || !!this.sci.pause() || this.store.activities().some((a) => hasFeeling(a.journal)) || !!this.store.data()?.planLinks?.links.some((l) => l.reason));
  private readonly measured = computed(() => this.sci.sources().health !== 'none' && !!this.store.data()?.health && Object.keys(this.store.data()!.health!.days).length > 0);

  private readonly input = computed<AiInput>(() => ({
    acts: this.store.activities(),
    types: this.sci.types(),
    athlete: this.sci.athlete(),
    health: this.measured() ? this.store.data()?.health ?? null : null,
    fitness: this.store.data()?.fitness ?? null,
    caps: this.sci.caps(),
    today: this.today,
    follow: this.follow(),
    pause: this.sci.pause(),
    comeback: this.sci.comeback(),
    qualitiesOf: (a) => this.sci.qualities(a).doses.map((d) => ({ label: QUALITY_INFO[d.quality].label, dose: d.dose, detail: d.detail })),
    qualityLevels: this.levels(),
    reviewOf: (a) => this.review(a),
  }));

  /** Bilan d'une course, ou constats d'une sortie d'entraînement (sans nom de sortie : seuls ceux des séances prévues) */
  private review(a: Activity) {
    const race = this.sci.raceReview(a);
    if (race) {
      const r = race.review;
      return {
        race: true,
        facts: [`${r.headline} (${r.timeSource === 'officiel' ? 'temps officiel' : r.timeSource === 'puce' ? 'temps puce' : 'temps de la montre'})`, r.record?.text, r.predicted?.text, r.level, r.recovery]
          .filter((x): x is string => !!x),
        keep: r.keep, fix: r.fix,
      };
    }
    const r = this.sci.runReview(a);
    return r ? { race: false, facts: [], keep: r.keep, fix: r.fix } : null;
  }

  /** Qualités acquises face à la prochaine course (sinon face aux repères d'un 10 km) */
  private levels() {
    const ql = this.sci.qualityLoad();
    if (!ql) return null;
    return {
      race: ql.goal?.name ?? 'un 10 km (aucune course à venir)',
      items: ql.report.qualities.filter((q) => q.weight > 0).map((q) => ({
        label: QUALITY_INFO[q.quality].label, weight: q.weight, level: q.level, levelBefore: q.levelBefore, weeklyNow: q.weeklyNow, weekly: q.weekly,
      })),
    };
  }

  /** Suivi des 4 dernières semaines, avec le bilan du plan (prévu, fait, constats) */
  private follow() {
    const f = followOf(this.sci.planMatch(), this.today);
    if (!f) return f;
    const r = this.sci.planReview(isoDay(addDays(this.today, -27)), isoDay(this.today));
    return {
      ...f,
      review: r && r.due ? { verdict: r.verdict, qualities: r.qualities, keep: r.keep, fix: r.fix } : null,
    };
  }

  /** Le plan suivi, nommé d'après l'objectif ou le plan dont on parle */
  private named(name: string): AiInput {
    const i = this.input();
    return { ...i, follow: i.follow ? { ...i.follow, name } : i.follow };
  }

  /** Exports possibles pour un sujet, le premier par défaut */
  kinds(subject: AiSubject): AiExportKind[] {
    if ('run' in subject) return ['run'];
    if ('profile' in subject) return ['profile'];
    if ('adjust' in subject) return subject.adjust.plan?.sessions.length ? ['adjust'] : [];
    const e = subject.goal;
    if (e.daysLeft < 0 || e.result) return this.sci.debriefs().has(e.goal.id) ? ['debrief'] : [];
    // Le plan d'entraînement a son propre assistant (ui/forms/plan-wizard.ts)
    return ['goal'];
  }

  /** Export « Plan d'entraînement » à partir des choix de l'assistant */
  buildPlan(e: GoalEvaluation, opts: AiOptions, request: PlanRequest): AiDoc {
    return planExport(e, this.named(e.goal.name), { ...opts, health: opts.health && this.hasHealth() }, request);
  }

  /** Export « Cycle d'entraînement » (sans course) */
  buildCycle(opts: AiOptions, request: CycleRequest): AiDoc {
    return cycleExport(this.input(), { ...opts, health: opts.health && this.hasHealth() }, request);
  }

  build(subject: AiSubject, kind: AiExportKind, opts: AiOptions): AiDoc | null {
    const input = this.input();
    const o = { ...opts, health: opts.health && this.hasHealth() };
    if ('run' in subject) return runExport(subject.run, input, o, this.sci.conditions(subject.run));
    if ('adjust' in subject) {
      const t = subject.adjust;
      return t.plan ? planAdjustExport(t.name, t.plan, this.named(t.name), o) : null;
    }
    if ('profile' in subject) return profileExport(input, o, this.sci.matrix(), this.sci.goals());
    const e = subject.goal;
    if (kind === 'debrief') {
      const d = this.sci.debriefs().get(e.goal.id);
      return d ? debriefExport(e, d, input, o, this.sci.conditions(d.activity)) : null;
    }
    return goalExport(e, input, o);
  }
}
