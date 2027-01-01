import { kindOf } from '../../engine/plan/match';
import { parseSteps } from '../../engine/plan/plan';
import { GoalEvaluation, taperDays } from './goals';
import { Activity, Goal, PlannedSession } from './models';
import { SessionType, goalKmEffort, kmEffort, raceDistance } from './science';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';

/**
 * Objectifs secondaires face à l'objectif principal : trop proches, trop rapprochés, trop longs, trop ambitieux. Ordres de
 * grandeur d'entraîneur (récupération ≈ 1 jour par km de course au-delà du semi, une semaine pour un 10 km), affichés dans
 * l'assistant de plan et écrits dans l'export pour que l'IA en tienne compte.
 */
export interface PlanCheck {
  /** Objectif secondaire concerné, null pour une remarque d'ensemble */
  goalId: string | null;
  level: 'warning' | 'info';
  text: string;
}

const DAY = 86_400_000;
const gapDays = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / DAY);
const fr = (x: number) => x.toLocaleString('fr-FR', { maximumFractionDigits: 0 });

/** km-effort pour un trail, distance sinon */
export const effortKm = (e: GoalEvaluation) => (e.goal.kind === 'trail' ? e.ke : e.goal.distanceKm);

/** Jours pour récupérer d'une course faite à fond */
export function recoveryDays(km: number): number {
  if (km <= 12) return 7;
  if (km <= 25) return 10;
  if (km <= 45) return 21;
  return Math.min(42, Math.round(28 + (km - 45) / 5));
}

/** Récupération d'une course : la même durée et la même date partout (bilan, alertes du plan) ; l'objectif couru prime sur la montre */
export function raceRecovery(a: Activity, goal: Goal | null): { days: number; until: string } {
  const km = goal ? (goal.kind === 'trail' ? goalKmEffort(goal) : goal.distanceKm) : a.kind === 'trail' ? kmEffort(a) : raceDistance(a) / 1000;
  const days = recoveryDays(km);
  return { days, until: isoDay(addDays(parseDay(goal?.date ?? a.date), days)) };
}

export function secondaryChecks(main: GoalEvaluation, secondaries: GoalEvaluation[]): PlanCheck[] {
  const out: PlanCheck[] = [];
  const mainKm = effortKm(main);
  const taper = taperDays(main.goal);
  const list = [...secondaries].filter((s) => s.goal.date < main.goal.date).sort((a, b) => a.goal.date.localeCompare(b.goal.date));
  list.forEach((s, i) => {
    const g = s.goal;
    const km = effortKm(s);
    const rec = recoveryDays(km);
    const gap = gapDays(g.date, main.goal.date);
    if (gap <= taper) {
      out.push({
        goalId: g.id,
        level: km <= 10 ? 'info' : 'warning',
        text: `${g.name} tombe pendant l'affûtage de ${main.goal.name} (${gap} jours avant) : à courir comme une séance, sans aller au bout de toi.`,
      });
    } else if (gap - rec < taper + 7) {
      out.push({
        goalId: g.id,
        level: 'warning',
        text: `${g.name} est proche de ${main.goal.name} (${gap} jours avant) : il faut ≈ ${rec} jours pour en récupérer, il reste peu de temps pour s'entraîner avant l'affûtage.`,
      });
    }
    if (km >= mainKm * 0.9) {
      out.push({
        goalId: g.id,
        level: 'warning',
        text: `${g.name} (${fr(km)} km${s.goal.kind === 'trail' ? '-effort' : ''}) est aussi long que ${main.goal.name} : la fatigue risque de déborder sur la préparation.`,
      });
    }
    const next = list[i + 1];
    if (next) {
      const between = gapDays(g.date, next.goal.date);
      if (between < rec) {
        out.push({
          goalId: next.goal.id,
          level: 'warning',
          text: `${g.name} et ${next.goal.name} sont à ${between} jours d'écart : il en faut ≈ ${rec} pour récupérer du premier.`,
        });
      }
    }
    if (g.targetSec && s.probability !== null && s.probability < 0.25) {
      out.push({
        goalId: g.id,
        level: 'warning',
        text: `Le chrono visé sur ${g.name} est très ambitieux (${fr(s.probability * 100)} % de chances) : risque d'une course à fond qui coûte plus qu'elle n'apporte.`,
      });
    }
  });
  const long = list.filter((s) => effortKm(s) >= 21 && gapDays(s.goal.date, main.goal.date) <= 84);
  if (long.length > 2) {
    out.push({
      goalId: null,
      level: 'warning',
      text: `${long.length} courses de 21 km ou plus dans les 12 semaines avant ${main.goal.name} : c'est beaucoup, garde-en une ou deux à fond au plus.`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Charge du plan (aperçu de l'import, Plan › Semaine, partie Préparation)
// ---------------------------------------------------------------------------

export interface LoadCheck {
  /** `serious` : l'import demande une confirmation et n'annonce aucun gain de confiance */
  level: 'serious' | 'warning' | 'info';
  title: string;
  text: string;
  /** Ce qu'il faut demander à l'IA */
  ask?: string;
}

export interface LoadCheckInput {
  /** Séances prévues (renfo et passé ignorés) */
  sessions: PlannedSession[];
  today: string;
  acts: Activity[];
  types: Map<string, SessionType>;
  /** Course que le plan prépare : affûtage vérifié */
  race?: Goal | null;
  goals: Goal[];
  /** Vitesse au seuil (m/s), mesurée ou déduite du chrono probable ; null : allures non vérifiées */
  thresholdSpeed: number | null;
}

/** Hausse d'une semaine face à l'habitude : au-delà de +30 %, plus de blessures (Nielsen 2014) ; prudent à +25 %, grave à +50 % */
const WEEK_UP = { warning: 1.25, serious: 1.5 };
/** Sortie face à la plus longue des 30 derniers jours : risque accru dès +10 %, doublé au-delà du double (Frandsen 2025) */
const LONG_UP = { warning: 1.3, serious: 1.7 };
/** Affûtage : la dernière semaine baisse de 40 à 60 % (Bosquet 2007) ; on alerte au-dessus de 75 % du volume d'avant */
const TAPER_MAX = 0.75;
/** Volume (km/sem) et sortie (km) planchers : sous eux, un pourcentage ne veut rien dire */
const FLOOR = { week: 10, run: 5 };
/** Vitesse tenable face au seuil selon la durée de l'effort (loi puissance, ordres de grandeur de Daniels) */
const maxRatio = (sec: number) => (sec < 60 ? 1.4 : sec < 180 ? 1.2 : sec < 480 ? 1.12 : sec < 1200 ? 1.05 : 1);
/** Allure plus rapide que ce repère : alerte à 3 %, grave à 8 % */
const PACE_OVER = { warning: 1.03, serious: 1.08 };

const dayText = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
const paceText = (speed: number) => {
  const s = Math.round(1000 / speed);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`;
};

/** Dernière course dont la récupération n'est pas finie (la plus tardive) ; null sinon */
export function currentRecovery(acts: Activity[], types: Map<string, SessionType>, goals: Goal[], today: string): { name: string; days: number; until: string } | null {
  let best: { name: string; days: number; until: string } | null = null;
  const from = isoDay(addDays(parseDay(today), -43));
  for (const a of acts) {
    if (a.date < from || a.date > today || types.get(a.id) !== 'race') continue;
    const goal = goals.find((g) => isGoalRun(g, a)) ?? null;
    const r = raceRecovery(a, goal);
    if (r.until > today && (!best || r.until > best.until)) best = { name: goal?.name ?? a.name, ...r };
  }
  return best;
}
/** Même règle que `goalResult` : le jour même ou le lendemain, à ± 15 % de la distance */
const isGoalRun = (g: Goal, a: Activity) => {
  const d = gapDays(g.date, a.date);
  return d >= 0 && d <= 1 && Math.abs(a.distanceKm - g.distanceKm) / g.distanceKm < 0.15;
};

/** Le plan pousse-t-il à la surcharge ? Une alerte au plus par sujet, la plus grave, les graves d'abord. */
export function loadChecks(i: LoadCheckInput): LoadCheck[] {
  const out: LoadCheck[] = [];
  const todayDay = parseDay(i.today);
  const ranToday = i.acts.some((a) => a.date === i.today);
  const ahead = i.sessions
    .filter((s) => (s.date > i.today || (s.date === i.today && !ranToday)) && kindOf(s) !== 'strength' && (!i.race || s.date <= i.race.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  const recovery = currentRecovery(i.acts, i.types, i.goals, i.today);
  const training = ahead.filter((s) => kindOf(s) !== 'race');
  /** Km faits puis prévus entre deux jours compris, hors courses prévues */
  const km = (from: string, to: string) =>
    i.acts.filter((a) => a.date >= from && a.date <= to && a.date <= i.today).reduce((t, a) => t + a.distanceKm, 0)
    + training.filter((s) => s.date >= from && s.date <= to).reduce((t, s) => t + (s.distanceKm ?? 0), 0);

  // Volume : chaque semaine face aux quatre d'avant (faites ou prévues), mi-moyenne mi-plus grosse : une semaine légère n'alerte pas
  if (training.length) {
    const first = startOfWeek(todayDay);
    const weeks = Array.from({ length: Math.floor(gapDays(isoDay(first), training.at(-1)!.date) / 7) + 5 }, (_, w) => {
      const start = addDays(first, (w - 4) * 7);
      return { start: isoDay(start), km: km(isoDay(start), isoDay(addDays(start, 6))) };
    });
    const lately = weeks.slice(0, 4).reduce((t, x) => t + x.km, 0) / 4;
    const jumps = weeks.slice(4).flatMap((w, k) => {
      // La semaine en cours n'est pas finie : elle compte au moins comme d'habitude
      const before = weeks.slice(k, k + 4).map((x, j) => (k + j === 4 ? Math.max(x.km, lately) : x.km));
      const usual = (before.reduce((t, x) => t + x, 0) / 4 + Math.max(...before)) / 2;
      const ratio = w.km / Math.max(FLOOR.week, usual);
      const up = w.km - usual;
      // Semaines à venir seulement : ce qui est déjà couru ne se corrige plus
      if (!training.some((s) => s.date >= w.start && s.date <= isoDay(addDays(parseDay(w.start), 6)))) return [];
      return ratio > WEEK_UP.warning && up >= 5 ? [{ ...w, usual, ratio, level: ratio >= WEEK_UP.serious && up >= 10 ? 'serious' as const : 'warning' as const }] : [];
    });
    const worst = jumps.find((x) => x.level === 'serious') ?? jumps[0];
    if (worst) {
      out.push({
        level: worst.level,
        title: 'Le volume monte trop vite',
        text: `Semaine du ${dayText(worst.start)} : ${fr(worst.km)} km, contre ≈ ${fr(worst.usual)} km par semaine juste avant${jumps.length > 1 ? ` (${jumps.length} semaines dans ce cas)` : ''}.`,
        ask: `Repars de ${fr(Math.max(worst.usual, 5))} km par semaine et n'ajoute pas plus de 10 % d'une semaine à l'autre, avec une semaine plus légère toutes les 3 ou 4.`,
      });
    }
  }

  // Jours durs : trois de suite ou quatre par semaine ; deux de suite se défend (week-end long d'un trail), simple remarque
  const hard = ahead.filter((s) => ['quality', 'long', 'race'].includes(kindOf(s)));
  const hardDays = [...new Set(hard.map((s) => s.date))];
  const perWeek = new Map<string, number>();
  for (const d of hardDays) {
    const w = isoDay(startOfWeek(parseDay(d)));
    perWeek.set(w, (perWeek.get(w) ?? 0) + 1);
  }
  const full = [...perWeek].find(([, n]) => n >= 4);
  const follows = (d: string, n: number) => hardDays.includes(isoDay(addDays(parseDay(d), n)));
  const three = hardDays.find((d) => follows(d, 1) && follows(d, 2));
  const two = i.race?.kind === 'trail' ? undefined : hardDays.find((d) => follows(d, 1));
  if (full || three || two) {
    out.push({
      level: full || three ? 'serious' : 'warning',
      title: 'Trop de jours durs rapprochés',
      text: full ? `Semaine du ${dayText(full[0])} : ${full[1]} séances dures (qualité, sortie longue, course). Deux ou trois suffisent.`
        : three ? `Au moins trois jours durs de suite à partir du ${dayText(three)}.` : `Deux jours durs de suite à partir du ${dayText(two!)}.`,
      ask: 'Mets au moins un jour facile ou de repos entre deux séances dures, et trois séances dures par semaine au plus, sortie longue comprise.',
    });
  }

  // Sortie la plus longue : face à la plus longue des 30 jours d'avant, faite ou prévue
  const runs = [...i.acts.filter((a) => a.date <= i.today), ...training].map((x) => ({ date: x.date, km: x.distanceKm ?? 0 }));
  const spikes = training.flatMap((s) => {
    const from = isoDay(addDays(parseDay(s.date), -30));
    const best = runs.reduce((m, r) => (r.date >= from && r.date < s.date ? Math.max(m, r.km) : m), 0);
    const dist = s.distanceKm ?? 0;
    const ratio = dist / Math.max(FLOOR.run, best);
    return ratio > LONG_UP.warning && dist - best >= 3 ? [{ s, best, dist, level: ratio >= LONG_UP.serious && dist - best >= 6 ? 'serious' as const : 'warning' as const }] : [];
  });
  const spike = spikes.find((x) => x.level === 'serious') ?? spikes[0];
  if (spike) {
    out.push({
      level: spike.level,
      title: 'Une sortie bien plus longue que d’habitude',
      text: `${fr(spike.dist)} km le ${dayText(spike.s.date)}, ${spike.best ? `alors que ta plus longue sortie des 30 jours d'avant fait ${fr(spike.best)} km` : 'sans aucune sortie dans les 30 jours d’avant'}.`,
      ask: 'Allonge la sortie longue de 10 à 15 minutes à la fois, à partir de ma plus longue sortie récente.',
    });
  }

  // Affûtage : la semaine de la course face aux semaines 3 à 6 d'avant ; rien si le plan s'arrête avant
  if (i.race && i.race.distanceKm >= 10 && !i.race.cycle && training.some((s) => gapDays(s.date, i.race!.date) <= 7 && s.date !== i.race!.date)) {
    const at = (n: number) => isoDay(addDays(parseDay(i.race!.date), -n));
    const last = km(at(7), at(1));
    const usual = km(at(42), at(15)) / 4;
    if (usual >= FLOOR.week && last > TAPER_MAX * usual) {
      out.push({
        level: i.race.distanceKm >= 21 && last >= usual ? 'serious' : 'warning',
        title: 'Pas d’affûtage avant la course',
        text: `${fr(last)} km dans les 7 jours avant ${i.race.name}, contre ≈ ${fr(usual)} km par semaine avant : tu arriverais fatigué.`,
        ask: `Allège les ${taperDays(i.race)} derniers jours avant la course : volume réduit de moitié la dernière semaine, en gardant un peu d'allure.`,
      });
    }
  }

  // Récupération d'une course passée : rien de dur avant la fin ; grave dans la première moitié d'une récupération de 3 semaines ou plus
  if (recovery) {
    const early = hard.filter((s) => s.date <= recovery.until);
    const half = isoDay(addDays(parseDay(recovery.until), -Math.floor(recovery.days / 2)));
    const until = `Tu récupères de ${recovery.name} jusqu'au ${dayText(recovery.until)}`;
    out.push(early.length
      ? {
          level: recovery.days >= 21 && early[0].date <= half ? 'serious' : 'warning',
          title: 'Encore en récupération de ta course',
          text: `${until}, et « ${early[0].name} » est prévue le ${dayText(early[0].date)}${early.length > 1 ? ` (${early.length} séances dures avant cette date)` : ''}.`,
          ask: `Ne mets que des footings faciles et du repos jusqu'au ${dayText(recovery.until)} : je récupère d'une course.`,
        }
      : { level: 'info', title: `Encore en récupération de ta course jusqu'au ${dayText(recovery.until)}`, text: `${until} : seulement des footings faciles d'ici là.` });
  }

  // Allures écrites dans les étapes, face à ce que tu tiens (route : en trail, l'allure dépend de la pente)
  const thr = i.thresholdSpeed;
  if (thr && i.race?.kind !== 'trail') {
    let top: { s: PlannedSession; speed: number; over: number } | null = null;
    for (const s of training) {
      for (const part of (s.steps && parseSteps(s.steps)) || []) {
        for (const st of 'step' in part ? [part.step] : part.steps) {
          if (st.intensity?.type !== 'pace') continue;
          const speed = 2000 / (st.intensity.from + st.intensity.to);
          const over = speed / thr / maxRatio(st.target.type === 'time' ? st.target.sec : st.target.m / speed);
          if (over > PACE_OVER.warning && (!top || over > top.over)) top = { s, speed, over };
        }
      }
    }
    if (top) {
      out.push({
        level: top.over >= PACE_OVER.serious ? 'serious' : 'warning',
        title: 'Des allures au-dessus de ton niveau',
        text: `« ${top.s.name} » (${dayText(top.s.date)}) demande ${paceText(top.speed)}, trop rapide pour cette durée : ton allure au seuil est d'environ ${paceText(thr)}.`,
        ask: `Cale les allures sur mon niveau actuel : allure au seuil d'environ ${paceText(thr)}.`,
      });
    }
  }
  const rank = { serious: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
