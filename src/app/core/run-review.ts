/**
 * Ce qui est bien, ce qui est à corriger, pour une sortie ; et le bilan d'une course (docs/spec-qualites.md, retours du 19 déc.).
 * Calcul pur : la sortie, sa séance prévue liée, ses voisines et ce que l'interface a déjà calculé (qualités, prédiction).
 */
import type { SessionMatch } from '../../engine/plan/match';
import { type BlockCheck, hrTarget, paceTolerance } from '../../engine/plan/structure';
import { Activity } from './models';
import { SessionType } from './science';
import { EASY_ABOVE_LT1, FADE, FAST_SHARE, ReviewFinding, fadeOf } from './plan-review';
import { HILL_NAME, QUALITY_INFO, Quality, QualityDose, SessionQualities, fastFinish } from './qualities';
import { clock, pace } from './format';
import { addDays, isoDay, parseDay } from './stats';

/** Au plus autant de constats de chaque côté */
export const RUN_FINDINGS = 3;
/** Dérive cardiaque (découplage Pa:HR, %) : au-delà, l'endurance n'est pas encore là ; en deçà, sortie tenue */
export const DRIFT_HIGH = 5;
export const DRIFT_OK = 3;
/** Footing : part du temps au-dessus de LT1 sous laquelle il est vraiment facile */
export const EASY_OK = 0.1;
/**
 * Course : écart entre les deux moitiés (allure ajustée à la pente en trail) au-delà duquel le départ était trop rapide ; plus il
 * dure, plus un trail ralentit sans erreur de gestion (fatigue, nuit, terrain) : même les meilleurs perdent 10 à 20 % sur un ultra
 */
export function splitLimit(trail: boolean, durationSec: number): number {
  if (!trail) return 0.03;
  return durationSec <= 3 * 3600 ? 0.08 : durationSec <= 8 * 3600 ? 0.15 : 0.2;
}
/** Course : plus lente que la prédiction de la veille au-delà de cette part du temps (conditions mises à part) */
export const MISS_PREDICTION = 0.03;

const HARD: SessionType[] = ['interval', 'tempo', 'race', 'long'];
const fr = (x: number, d = 0) => x.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const day = (a: Activity) => a.date.slice(0, 10);
const sum = (xs: number[] | null | undefined) => (xs ?? []).reduce((s, x) => s + x, 0);
const monthYear = (d: string) => parseDay(d).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export interface RunReviewInput {
  activity: Activity;
  type: SessionType;
  lt1: number;
  /** Séance prévue liée à la sortie (rapprochement), null sans plan ou sortie non prévue */
  match: SessionMatch | null;
  /** Séance dure faite la veille, et si le plan les avait mises ainsi */
  previousHard: { name: string; planned: boolean } | null;
}

export interface RunReview {
  keep: ReviewFinding[];
  fix: ReviewFinding[];
}

type Ranked = ReviewFinding & { rank: number };
const trim = (xs: Ranked[]): ReviewFinding[] =>
  xs.sort((a, b) => a.rank - b.rank).slice(0, RUN_FINDINGS).map(({ id, text, proof }) => ({ id, text, proof }));

export interface SessionPurpose {
  /** « Séance de seuil » */
  label: string;
  /** À quoi elle sert, en mots simples */
  text: string;
}

const PURPOSES = {
  hills: { label: 'Séance de côtes', text: 'Elle développe la force de tes jambes et ton souffle, avec moins de chocs que de la vitesse sur le plat.' },
  longHill: { label: 'Longue montée', text: 'Elle t\'apprend à tenir un effort régulier en côte et renforce tes jambes.' },
  descents: { label: 'Séance de descente', text: 'Elle habitue tes cuisses aux chocs et te rend plus à l\'aise en descente.' },
  longPaced: { label: 'Sortie longue avec du rythme', text: 'Elle t\'apprend à courir vite sur des jambes déjà fatiguées.' },
  long: { label: 'Sortie longue', text: 'Elle construit ton endurance : tenir plus longtemps, et finir avec la même allure.' },
  trail: { label: 'Sortie trail', text: 'Elle travaille l\'endurance, la force en montée et l\'appui sur terrain varié.' },
  vo2: { label: 'Séance de VO₂max', text: 'Des efforts courts et très soutenus : ils augmentent ton souffle et ta vitesse maximale en endurance.' },
  threshold: { label: 'Séance de seuil', text: 'Elle repousse le moment où l\'effort devient trop dur : tu tiendras une allure rapide plus longtemps.' },
  strides: { label: 'Footing avec accélérations', text: 'De l\'endurance facile, et quelques accélérations courtes pour garder une foulée vive.' },
  speed: { label: 'Fractionné', text: 'Des changements d\'allure : ils développent ta vitesse et ta foulée.' },
  tempo: { label: 'Footing soutenu', text: 'Elle construit ton endurance à une allure rythmée, mais demande plus de récupération qu\'un footing facile.' },
  recovery: { label: 'Footing de récupération', text: 'Elle aide ton corps à récupérer sans ajouter de fatigue.' },
  easy: { label: 'Footing', text: 'Elle construit ton endurance de fond, la base de tout le reste.' },
} satisfies Record<string, SessionPurpose>;

/** Dose (minutes équivalentes) dès laquelle le seuil ou la VO₂max donne son nom à la séance */
const NAMED_DOSE = { threshold: 10, vo2: 6 };
/** Footing soutenu : plus de la moitié du temps au-dessus de LT1 ; en deçà, un footing, au besoin signalé trop rapide */
const STEADY_ABOVE_LT1 = 0.5;

/** Séance devinée d'après ce que la sortie a vraiment travaillé (côtes, blocs, durée, FC ; sans FIT, nom et FC moyenne), pas d'après un plan ni une course */
export function sessionPurpose(a: Activity, type: SessionType, q: SessionQualities): SessionPurpose {
  const dose = (k: Quality) => q.doses.find((d) => d.quality === k)?.dose ?? 0;
  const vo2 = dose('vo2') >= NAMED_DOSE.vo2 && dose('vo2') >= dose('threshold');
  const paced = vo2 || dose('threshold') >= NAMED_DOSE.threshold;
  // Type choisi à la main : il nomme la séance, ce qu'elle a travaillé ne fait que le préciser
  if (a.journal?.type) {
    if (type === 'interval') return q.hill === 'repeats' ? PURPOSES.hills : q.hill === 'descent' ? PURPOSES.descents : vo2 ? PURPOSES.vo2 : PURPOSES.speed;
    if (type === 'tempo') return PURPOSES.threshold;
    if (type === 'long') return paced ? PURPOSES.longPaced : PURPOSES.long;
    if (type !== 'race') return PURPOSES[type];
  }
  // Sans FIT, les côtes ne se voient que dans le nom
  if (q.hill === 'repeats' || (!a.fit && type !== 'trail' && HILL_NAME.test(a.name))) return PURPOSES.hills;
  if (q.hill === 'descent') return PURPOSES.descents;
  if (type === 'trail') return PURPOSES.trail;
  if (q.hill === 'long') return PURPOSES.longHill;
  if (type === 'long') return paced ? PURPOSES.longPaced : PURPOSES.long;
  if (vo2) return PURPOSES.vo2;
  if (paced) return PURPOSES.threshold;
  if ((a.fit?.blocks ?? []).filter((b) => b[2] != null && b[2]! < 30).length >= 3) return PURPOSES.strides;
  if (type === 'interval') return PURPOSES.speed;
  const z = a.fit?.zones3;
  if (type === 'tempo' || (z && sum(z) > 600 && (z[1] + z[2]) / sum(z) > STEADY_ABOVE_LT1)) return PURPOSES.tempo;
  return type === 'recovery' ? PURPOSES.recovery : PURPOSES.easy;
}

/** Ce qui est bien et ce qui est à corriger dans une sortie d'entraînement (pas une course : voir raceReview) */
export function runReview(i: RunReviewInput): RunReview {
  const a = i.activity;
  const m = i.match && (i.match.state === 'done' || i.match.state === 'adapted') ? i.match : null;
  const keep: Ranked[] = [];
  const fix: Ranked[] = [];

  // Face à la séance prévue
  const c = m?.completion;
  if (m && c?.global != null) {
    if (c.global >= 90) keep.push({ rank: 1, id: 'plan', text: 'Séance faite comme prévue', proof: `${c.global} % de « ${m.name} »` });
    else if (c.global < 80) {
      const short = c.ratio != null && c.ratio < 0.8 ? `, ${Math.round(c.ratio * 100)} % du volume prévu` : '';
      fix.push({ rank: 1, id: 'plan', text: 'En dessous de la séance prévue', proof: `${c.global} % de « ${m.name} »${short}` });
    }
  }

  // Footing : vraiment facile, ou trop rapide
  const easy = i.type === 'easy' || i.type === 'recovery' || m?.kind === 'easy';
  const z = a.fit?.zones3;
  if (easy && z && sum(z) > 600) {
    const above = (z[1] + z[2]) / sum(z);
    if (above > EASY_ABOVE_LT1) {
      fix.push({ rank: 2, id: 'easy-fast', text: 'Trop rapide pour un footing', proof: `${Math.round(above * 100)} % du temps au-dessus de ${i.lt1} bpm, la limite de ton allure facile (LT1). Ton endurance progresse quand même, mais tu te fatigues plus pour le même bénéfice : ralentis jusqu'à pouvoir parler en phrases complètes` });
    } else if (above <= EASY_OK) {
      keep.push({ rank: 3, id: 'easy-fast', text: 'Vraiment facile', proof: `presque tout du long sous ${i.lt1} bpm, la limite de ton allure facile (LT1) : tu construis ton endurance sans te fatiguer` });
    }
  }

  // Blocs : dans la cible, trop rapides
  const checks = (c?.checks ?? []).filter((x) => x.status === 'ok' || x.status === 'fast' || x.status === 'slow');
  const fast = checks.filter((x) => x.status === 'fast').length;
  const ok = checks.filter((x) => x.status === 'ok').length;
  if (checks.length >= 3 && fast >= 2 && fast / checks.length >= FAST_SHARE) {
    fix.push({ rank: 3, id: 'reps-fast', text: 'Fractions plus intenses que la cible', proof: `${fast} blocs sur ${checks.length} : plus fort ne travaille pas mieux la qualité visée, et fatigue pour la suivante` });
  } else if (checks.length >= 3 && ok / checks.length >= 0.8) {
    keep.push({ rank: 2, id: 'reps-fast', text: 'Fractions dans la cible', proof: `${ok} blocs sur ${checks.length}` });
  }

  // Blocs tenus jusqu'au bout, ou qui s'effondrent
  const drop = m ? fadeOf(m) : HARD.includes(i.type) && i.type !== 'long' ? blockFade(a) : null;
  if (drop != null && drop > FADE) {
    fix.push({ rank: 4, id: 'reps-fade', text: 'Le dernier bloc un peu plus lent', proof: `${fr(drop * 100)} % plus lent que les premiers : départ trop vite ou séance trop ambitieuse` });
  } else if (drop != null) {
    keep.push({ rank: 4, id: 'reps-held', text: 'Blocs tenus jusqu\'au bout', proof: drop < -0.01 ? `le dernier ${fr(-drop * 100)} % plus rapide que les premiers` : 'sans baisse sur le dernier' });
  }

  // Sortie longue : fin, dérive cardiaque (pas en trail : l'allure n'y dit pas l'effort)
  const long = i.type === 'long' || m?.kind === 'long' || a.durationSec >= 75 * 60;
  if (long) {
    const f = fastFinish(a);
    if (f.bonus > 0) keep.push({ rank: 2, id: 'long-held', text: 'Finie plus vite, sans perte d\'efficacité', proof: f.text });
    const drift = a.kind === 'trail' ? null : a.fit?.decoupling;
    if (drift != null && drift > DRIFT_HIGH) {
      fix.push({ rank: 5, id: 'drift', text: 'Ton cœur accélère en fin de sortie, à allure égale', proof: `+${fr(drift, 1)} % de dérive cardiaque (au-delà de ${DRIFT_HIGH} %) : fatigue, chaleur ou hydratation, ou une durée encore à construire` });
    } else if (drift != null && drift <= DRIFT_OK && !f.bonus) {
      keep.push({ rank: 5, id: 'drift', text: 'Cœur stable jusqu\'au bout', proof: `${fr(drift, 1)} % de dérive cardiaque seulement : l'endurance tient sur cette durée` });
    }
  }

  // Deux séances dures d'affilée, hors du plan
  if (HARD.includes(i.type) && i.previousHard && !i.previousHard.planned) {
    fix.push({ rank: 6, id: 'hard-row', text: 'Deuxième séance dure d\'affilée', proof: `après « ${i.previousHard.name} » la veille : un jour facile entre deux permet d'en tirer profit` });
  }

  // « Faite comme prévue » ne tient pas si l'intensité est à corriger (la note du plan juge surtout le volume)
  const intensityOff = fix.some((f) => f.id === 'easy-fast' || f.id === 'reps-fast');
  return { keep: trim(keep.filter((f) => !(intensityOff && f.id === 'plan'))), fix: trim(fix) };
}

/**
 * « Séance clé, réussie », « Sortie trop rapide » : l'apport pour la course (null sans course à venir) puis ce que disent la note
 * face au plan et les constats. Sans note ni constat, l'apport seul ; null si on ne sait rien dire.
 */
export function verdictTitle(share: 'key' | 'useful' | 'keep' | null, global: number | null, r: RunReview | null): string | null {
  const has = (...ids: string[]) => !!r?.fix.some((f) => ids.includes(f.id));
  const tail = has('easy-fast', 'reps-fast') ? 'trop rapide'
    : global !== null && global < 80 ? 'en dessous du prévu'
      : r?.fix.length ? `avec ${r.fix.length > 1 ? 'des points' : 'un point'} à corriger`
        : global !== null || r?.keep.length ? 'réussie' : null;
  const head = share && { key: 'Séance clé', useful: 'Séance utile', keep: 'Sortie d\'entretien' }[share];
  return head ? (tail ? `${head}, ${tail}` : head) : tail && `Sortie ${tail}`;
}

/** Un bloc face à sa cible : position (%) sur une jauge où la cible occupe le tiers central, de `BAND[0]` à `BAND[1]` */
export interface BlockGauge {
  n: number;
  pos: number;
  value: string;
  ok: boolean;
}
export const BAND = [35, 65] as const;

/** Jauges des blocs faits qui ont une cible d'allure ou de FC, et la cible en mots ; null sans bloc mesurable */
export function blockGauges(checks: BlockCheck[] | null | undefined, hrMax: number): { rows: BlockGauge[]; target: string } | null {
  const targets = new Set<string>();
  const rows = (checks ?? []).flatMap((c, i): BlockGauge[] => {
    const p = c.planned.pace;
    const t = p ?? (c.hr && hrTarget(c.planned, hrMax));
    if (!c.done || !t) return [];
    const v = p ? c.done.pace : c.hr!.bpm;
    let [lo, hi] = [t[0], Math.min(t[1], p ? Infinity : hrMax)];
    const say = p ? (x: number) => pace(x) : String;
    targets.add(`${lo === hi ? say(lo) : `${say(lo)} à ${say(hi)}`} ${p ? '/km' : 'bpm'}`);
    // Cible en un seul chiffre : sa tolérance fait la largeur de la zone
    if (hi <= lo) [lo, hi] = [lo - (p ? paceTolerance(c.done.m) : 3), lo + (p ? paceTolerance(c.done.m) : 3)];
    const pos = BAND[0] + ((v - lo) / (hi - lo)) * (BAND[1] - BAND[0]);
    return [{ n: i + 1, pos: Math.min(97, Math.max(3, pos)), value: p ? pace(v) : `${v} bpm`, ok: c.status === 'ok' }];
  });
  return rows.length ? { rows, target: targets.size === 1 ? [...targets][0] : 'celle de chaque bloc' } : null;
}

/**
 * Baisse sur le dernier bloc d'une séance structurée sans plan (fit.blocks) : blocs de longueur voisine de la médiane (± 25 %),
 * dernier face à la moyenne de la première moitié ; null sous quatre blocs comparables. Un bloc à moins de 85 % de la vitesse
 * médiane est un échauffement ou un retour au calme, pas une répétition.
 */
export function blockFade(a: Activity): number | null {
  const all = (a.fit?.blocks ?? []).filter((x) => x[1] != null && x[3]);
  const speeds = all.map((x) => x[3]!).sort((p, q) => p - q);
  const b = all.filter((x) => x[3]! >= 0.85 * speeds[speeds.length >> 1]);
  if (b.length < 4) return null;
  const dists = b.map((x) => x[1]!).sort((p, q) => p - q);
  const med = dists[dists.length >> 1];
  const same = b.filter((x) => Math.abs(x[1]! - med) <= 0.25 * med).map((x) => 1000 / x[3]!);
  if (same.length < 4) return null;
  const first = same.slice(0, Math.floor(same.length / 2));
  return same.at(-1)! / (first.reduce((s, x) => s + x, 0) / first.length) - 1;
}

// ---------------------------------------------------------------------------
// Bilan d'une course

export interface RaceReviewInput {
  activity: Activity;
  /** Distance retenue (m) : officielle saisie, sinon celle de la montre ramenée à une distance d'épreuve */
  distM: number;
  /** Temps retenu (s) et sa provenance */
  sec: number;
  timeSource: 'officiel' | 'puce' | 'montre';
  trail: boolean;
  /** Courses d'avant sur la même distance (route), ou sur le même parcours (trail : même départ, distance et D+ voisins) */
  previous: { date: string; sec: number }[];
  /** Chrono prédit la veille (route), null sans modèle */
  predicted: number | null;
  /** Coût des conditions (%, positif = plus dur que standard) et sa cause principale */
  conditions: { pct: number; main: string | null } | null;
  /** Niveau FFA et % du niveau mondial, déjà calculés */
  level: { ffa: string | null; world: number | null } | null;
  doses: QualityDose[];
  recoveryDays: number;
}

export interface RaceReview {
  /** « 10 km en 41:12 · 4:07 /km » */
  headline: string;
  timeSource: RaceReviewInput['timeSource'];
  /** `previousSec` : meilleur temps d'avant sur la distance, ou dernière fois sur le même parcours en trail ; null si première fois */
  record: { text: string; best: boolean; previousSec: number | null } | null;
  level: string | null;
  predicted: { sec: number; gap: number; text: string } | null;
  /** Écart de la deuxième moitié à la première (allure ajustée à la pente en trail), positif = plus lente */
  split: number | null;
  keep: ReviewFinding[];
  fix: ReviewFinding[];
  /** « 32 min de seuil, 8 de VO₂max » : l'effort de la course, compté à part de l'entraînement */
  effort: string | null;
  recovery: string;
}

/** Fin de course anormale : puissance effondrée (dernier tiers 15 % sous le premier) ou capteur cardio muet sur plus de 20 % des km */
export function brokenRace(a: { km?: number[][] | null }): { power: boolean; hr: boolean } {
  const km = (a.km ?? []).filter((k) => k[0] >= 900);
  if (km.length < 6) return { power: false, hr: false };
  const third = Math.floor(km.length / 3);
  const avg = (xs: number[][]) => {
    const w = xs.map((k) => k[6]).filter((x) => x > 0);
    return w.length ? w.reduce((s, x) => s + x, 0) / w.length : null;
  };
  const first = avg(km.slice(0, third)), last = avg(km.slice(-third));
  const hrs = km.map((k) => k[2]).filter((h) => h > 0).sort((x, y) => x - y);
  const floor = (hrs[hrs.length >> 1] ?? 0) - 25;
  const lost = km.filter((k) => !(k[2] > 0) || k[2] < floor).length;
  return { power: !!first && !!last && last / first < 0.85, hr: hrs.length > 0 && lost / km.length > 0.2 };
}

export function raceReview(i: RaceReviewInput): RaceReview {
  const a = i.activity;
  const km = i.distM / 1000;
  const keep: Ranked[] = [];
  const fix: Ranked[] = [];
  const dist = Math.abs(km - 42.195) < 0.1 ? 'Marathon' : Math.abs(km - 21.0975) < 0.1 ? 'Semi' : `${fr(km, km % 1 ? 1 : 0)} km`;
  const headline = i.trail
    ? `${fr(km, 1)} km${a.elevGain ? ` · ${fr(a.elevGain)} m D+` : ''} en ${clock(i.sec)}`
    : `${dist} en ${clock(i.sec)} · ${pace(i.sec / km)} /km`;

  // Record sur la distance (route)
  let record: RaceReview['record'] = null;
  if (!i.trail && i.previous.length) {
    const best = i.previous.reduce((x, y) => (y.sec < x.sec ? y : x));
    if (i.sec < best.sec) {
      record = { best: true, previousSec: best.sec, text: `Record sur la distance : ${clock(best.sec - i.sec)} de mieux que ${clock(best.sec)} (${monthYear(best.date)})` };
    } else {
      record = { best: false, previousSec: best.sec, text: `À ${clock(i.sec - best.sec)} de ton record (${clock(best.sec)}, ${monthYear(best.date)})` };
    }
  } else if (!i.trail) {
    record = { best: true, previousSec: null, text: 'Première course sur la distance : c\'est ton record' };
  } else if (i.previous.length) {
    // Trail : face à la dernière fois sur le même parcours (les temps d'un parcours à l'autre ne se comparent pas)
    const last = i.previous.reduce((x, y) => (y.date > x.date ? y : x));
    const year = last.date.slice(0, 4);
    const faster = i.sec < last.sec;
    record = { best: faster, previousSec: last.sec, text: `Même parcours en ${year} : ${clock(last.sec)}, ${clock(Math.abs(last.sec - i.sec))} ${faster ? 'de mieux cette fois' : 'de plus cette fois'}` };
  }

  // Face au niveau de la veille, les conditions mises à part
  let predicted: RaceReview['predicted'] = null;
  if (i.predicted) {
    const gap = i.sec / i.predicted - 1;
    const cond = i.conditions && i.conditions.pct >= 1 ? i.conditions : null;
    const condText = cond ? `, dont ≈ ${fr(cond.pct, 1)} % dus aux conditions${cond.main ? ` (${cond.main})` : ''}` : '';
    const diff = clock(Math.abs(i.sec - i.predicted));
    const text = `Prédit la veille : ${clock(i.predicted)}, soit ${Math.abs(gap) < 0.005 ? 'pile ton niveau' : gap < 0 ? `${diff} de mieux` : `${diff} de plus`}`;
    predicted = { sec: i.predicted, gap, text };
    if (gap >= MISS_PREDICTION) {
      const excused = cond && gap * 100 - cond.pct < MISS_PREDICTION * 100;
      (excused ? keep : fix).push({
        rank: excused ? 6 : 2, id: 'prediction',
        text: excused ? 'En dessous de la prédiction, mais les conditions l\'expliquent' : 'En dessous de ton niveau de la veille',
        proof: `${fr(gap * 100, 1)} % plus lent que les ${clock(i.predicted)} prédits${condText}`,
      });
    }
  }

  // Gestion de l'allure : deux moitiés
  const split = halves(a, i.trail);
  if (split != null) {
    const limit = splitLimit(i.trail, a.durationSec);
    const what = i.trail ? ' à allure ajustée à la pente' : '';
    const advice = i.trail ? 'garder de la marge dans les premières montées fait souvent gagner du temps sur la fin' : 'partir 1 à 2 % moins vite fait souvent gagner du temps à l\'arrivée';
    if (split <= 0) keep.push({ rank: 3, id: 'split', text: 'Course bien gérée : deuxième moitié plus rapide', proof: `${fr(-split * 100, 1)} % plus vite${what}` });
    else if (split <= limit / 2) keep.push({ rank: 4, id: 'split', text: 'Allure bien tenue', proof: `deuxième moitié ${fr(split * 100, 1)} % plus lente seulement${what}${i.trail && limit > 0.08 ? ` (jusqu'à ${fr(limit * 100)} % est courant sur cette durée)` : ''}` });
    else if (split <= limit && i.trail) {
      const broken = brokenRace(a);
      if (!broken.power && !broken.hr) keep.push({ rank: 5, id: 'split', text: 'Ralentissement normal sur cette durée', proof: `deuxième moitié ${fr(split * 100, 1)} % plus lente${what}, jusqu'à ${fr(limit * 100)} % est courant` });
    }
    else if (split > limit) fix.push({ rank: 3, id: 'split', text: 'Départ trop rapide', proof: `deuxième moitié ${fr(split * 100, 1)} % plus lente${what}, au-delà des ${fr(limit * 100)} % courants${i.trail ? ' sur cette durée' : ''} : ${advice}` });
  }

  // Dérive cardiaque sur une course longue sur route (en montagne, l'allure ne dit pas l'effort : la dérive n'y veut rien dire)
  const drift = a.fit?.decoupling;
  if (!i.trail && a.durationSec >= 90 * 60 && drift != null && drift > 8) {
    fix.push({ rank: 5, id: 'drift', text: 'La FC a beaucoup dérivé', proof: `+${fr(drift, 1)} % de FC à allure égale : chaleur, hydratation ou endurance à construire pour cette durée` });
  }

  const effort = i.doses
    .filter((d) => d.quality !== 'base' && d.dose >= 1)
    .sort((x, y) => y.dose - x.dose)
    .slice(0, 3)
    .map((d, k) => `${Math.round(d.dose)}${k ? '' : ' min'} ${QUALITY_INFO[d.quality].label === 'Économie et foulée' ? 'd\'économie' : `de ${lowerLabel(QUALITY_INFO[d.quality].label)}`}`);

  return {
    headline,
    timeSource: i.timeSource,
    record,
    level: i.level ? [i.level.ffa ? `Niveau FFA ${i.level.ffa}` : null, i.level.world ? `${fr(i.level.world, 1)} % du niveau mondial` : null].filter(Boolean).join(' · ') || null : null,
    predicted,
    split,
    keep: trim(keep),
    fix: trim(fix),
    effort: effort.length ? effort.join(', ') : null,
    recovery: `Récupération : ≈ ${i.recoveryDays} jours avant une nouvelle séance dure, footings faciles d'ici là`,
  };
}

const lowerLabel = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * Deuxième moitié face à la première (allure par distance des tours au km ; allure ajustée à la pente en trail) ;
 * null sans tours ou sous 3 km.
 */
export function halves(a: Activity, trail: boolean): number | null {
  const laps = (a.km ?? []).filter((k) => (k[0] ?? 0) > 0 && (k[1] ?? 0) > 0 && (!trail || k[5]));
  const total = laps.reduce((s, k) => s + k[0]!, 0);
  if (laps.length < 3 || total < 3000) return null;
  const half = total / 2;
  let d = 0;
  const side = [{ m: 0, s: 0 }, { m: 0, s: 0 }];
  for (const k of laps) {
    const m = k[0]!;
    const sec = trail ? (k[5]! * m) / 1000 : k[1]!;
    // Un tour à cheval sur la mi-course est partagé au prorata
    const inFirst = Math.max(0, Math.min(m, half - d));
    side[0].m += inFirst;
    side[0].s += (sec * inFirst) / m;
    side[1].m += m - inFirst;
    side[1].s += (sec * (m - inFirst)) / m;
    d += m;
  }
  if (!side[0].m || !side[1].m) return null;
  return side[1].s / side[1].m / (side[0].s / side[0].m) - 1;
}

/** Séance dure de la veille d'une sortie (null sinon) */
export function previousHardOf(a: Activity, acts: Activity[], types: Map<string, SessionType>): Activity | null {
  const iso = isoDay(addDays(parseDay(day(a)), -1));
  return acts.find((x) => day(x) === iso && HARD.includes(types.get(x.id) ?? 'easy')) ?? null;
}
