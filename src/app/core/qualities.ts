// Qualités travaillées par une sortie (spec : docs/spec-qualites.md, lots 1 et 2).
//
// Une sortie ne nourrit pas une charge unique : elle travaille plusieurs qualités, plus ou moins. Chaque dose est en
// « minutes équivalentes », avec le détail qui la justifie. Calcul pur depuis le
// résumé FIT déjà présent pour chaque sortie (zones de FC, blocs de travail, tours au km, terrain, durabilité) : pas de
// nouvelle analyse. Cumulées (core/quality-load.ts), elles forment la préparation de la confiance (lot 4).
//
// Repères : allure au seuil (COROS), sinon vitesse critique ; LT1 et LT2 en FC. Fractionné : la vitesse des blocs prime
// sur la FC (qui n'a pas le temps de monter sur des répétitions courtes), sauf en côte où la vitesse ne dit plus l'effort.
// Séances de côte et de descente reconnues au D+ et au D− de chaque bloc (lot 2, FIT_VERSION 10).
// Séances prévues (lot 4) : doses lues dans les étapes (minutes à une intensité, fiables), sinon dose type de la nature de
// la séance d'après tes sorties de même nature (`typicalRates`).

import { minetti } from '../../engine/fit/analyse';
import { inferKind } from '../../engine/plan/match';
import { PlanKind, Step, parseSteps } from '../../engine/plan/plan';
import { Activity, PlannedSession } from './models';
import type { SessionType } from './science';

export type Quality = 'base' | 'threshold' | 'vo2' | 'durability' | 'specific' | 'climb' | 'descent' | 'economy';
export const QUALITIES: readonly Quality[] = ['base', 'threshold', 'vo2', 'durability', 'specific', 'climb', 'descent', 'economy'];

export const QUALITY_INFO: Record<Quality, { label: string; unit: string; ref: number; text: string }> = {
  base: { label: 'Base aérobie', unit: 'min', ref: 60, text: 'Ton endurance de fond : courir longtemps sans t\'essouffler et mieux récupérer.' },
  threshold: { label: 'Seuil', unit: 'min', ref: 25, text: 'Tenir longtemps une allure rapide, celle que tu garderais 45 à 60 min.' },
  vo2: { label: 'VO₂max', unit: 'min', ref: 18, text: 'Ta cylindrée : les allures très soutenues, tenables 3 à 10 min.' },
  durability: { label: 'Durabilité', unit: 'min', ref: 30, text: 'Tenir la distance : garder ton allure quand la sortie s\'allonge.' },
  specific: { label: 'Spécifique', unit: 'min', ref: 20, text: 'T\'habituer à ton allure de course.' },
  climb: { label: 'Montée', unit: 'min', ref: 12, text: 'Force et rendement en côte.' },
  descent: { label: 'Descente', unit: 'min', ref: 10, text: 'Technique et résistance des muscles en descente (trail).' },
  economy: { label: 'Économie et foulée', unit: 'min', ref: 15, text: 'Dépenser moins d\'énergie à la même vitesse : renfo et pliométrie, seuil et intervalles longs, côtes intenses, lignes droites et éducatifs.' },
};

export interface QualityDose {
  quality: Quality;
  /** Minutes équivalentes */
  dose: number;
  /** Ce qui la justifie, en clair */
  detail: string;
}

export interface QualityContext {
  /** Vitesse au seuil (m/s) : allure au seuil COROS, sinon vitesse critique ; null : blocs jugés à la FC */
  thresholdSpeed: number | null;
  /** D'où vient la vitesse au seuil, pour le dire */
  thresholdSource: 'coros' | 'cs' | null;
  lt1: number;
  lt2: number;
  /** Course préparée (qualité spécifique) : allure visée sur le plat (s/km), trail ramené à l'équivalent plat */
  goal: { name: string; paceSec: number; trail: boolean } | null;
}

export interface SessionQualities {
  doses: QualityDose[];
  /** Séance de côte reconnue : répétitions en montée, long bloc en côte (route), répétitions en descente (trail) */
  hill: 'repeats' | 'long' | 'descent' | null;
  /** Doses tirées de la FC moyenne et du nom (sortie sans FIT) */
  estimated: boolean;
}

/** Bornes des blocs, en part de la vitesse au seuil */
const THRESHOLD_LOW = 0.92;
const THRESHOLD_HIGH = 1.06;
const TEMPO_LOW = 0.85;
/** Une minute au-delà du seuil coûte et rapporte plus */
const VO2_FACTOR = 1.5;
/** Au-delà de 8 min, un effort ne se tient plus à la VO₂max : il compte pour le seuil */
const VO2_MAX_SEC = 480;
/** Travail continu (s) : au-delà, la FC dit l'effort */
const STEADY_SEC = 300;
/** Durabilité : à partir de 75 min ; bonus d'une fin plus rapide, × 1,3 au plus */
const LONG_FROM_MIN = 75;
const FINISH_MAX = 0.3;
/** Spécifique : noyau triangulaire, poids 1 à l'allure visée, 0 à ± 6 % */
const SPECIFIC_BAND = 0.06;
/**
 * Économie de course (minutes équivalentes), d'après la littérature : renfo lourd et pliométrie, 2 à 3 fois par semaine, ont
 * l'effet le plus net (méta-analyses de Balsalobre-Fernández 2016 et Llanos-Lagos 2024 : 2 à 8 %) ; course intensive continue et
 * intervalles longs, +3 % en 6 semaines, intervalles courts presque rien (Franch 1998) ; côtes intenses, +2,4 % (Barnes 2013) ;
 * lignes droites et éducatifs : stimulation neuromusculaire, preuve indirecte. Une séance de renfo cochée vaut `STRENGTH_DOSE`.
 */
const ECON = { threshold: 0.5, tempo: 0.25, longRep: 0.5, shortRep: 0.25, hillRepeats: 1, hillLong: 0.5, stride: 0.5, drills: 5 };
/** Répétition courte (s) : en deçà, l'effet sur l'économie est faible (Franch 1998) */
const SHORT_REP_SEC = 120;
/** Dose d'économie d'une séance de renfo du bas du corps ou de pliométrie (faite, ou prévue au plan) */
export const STRENGTH_DOSE = 15;

/**
 * Dose d'économie d'une séance de renfo d'après son nom : bas du corps, pliométrie ou corps entier `STRENGTH_DOSE` ; gainage
 * seul, un tiers ; haut du corps, mobilité, étirements : rien (les études portent sur les jambes : squats, fentes, sauts).
 */
export function strengthDose(name: string): number {
  const n = name.toLowerCase();
  if (/bas du corps|jambes?|pliom|sauts?|squat|fentes?|mollets?|lower|plyo/.test(n)) return STRENGTH_DOSE;
  if (/haut du corps|bras|[ée]paules?|pectoraux|upper|mobilit|[ée]tirements?|yoga|souplesse/.test(n)) return 0;
  if (/gainage|abdos?|tronc|core/.test(n)) return STRENGTH_DOSE / 3;
  return STRENGTH_DOSE;
}

/** Séance de côte : pente moyenne des blocs en montée (route, trail), en descente (trail) ; long bloc en côte */
const UP_GRADE = { road: 0.04, trail: 0.08 };
const DOWN_GRADE = 0.08;
const LONG_GRADE = 0.05;
const LONG_SEC = 360;

/** Bloc de travail : [début m, distance m, durée s, vitesse m/s, FC, début s, D+ m, D− m (FIT_VERSION 10)] */
type Block = { dist: number; dur: number; speed: number; hr: number | null; up: number | null; down: number | null };
const blocksOf = (a: Activity): Block[] =>
  (a.fit?.blocks ?? [])
    .filter((b) => b[1] != null && b[2] != null && b[3] != null && b[1] > 0)
    .map((b) => ({ dist: b[1]!, dur: b[2]!, speed: b[3]!, hr: b[4] ?? null, up: b[6] ?? null, down: b[7] ?? null }));
const upGrade = (b: Block) => (b.up != null ? b.up / b.dist : 0);
const downGrade = (b: Block) => (b.down != null ? b.down / b.dist : 0);
/** Vitesse du bloc ramenée au plat (Minetti, pente nette du bloc) ; telle quelle sans D+ par bloc */
const flatSpeed = (b: Block) => {
  if (b.up == null || b.down == null) return b.speed;
  const g = Math.max(-0.1, Math.min(0.1, (b.up - b.down) / b.dist));
  return (b.speed * minetti(g)) / minetti(0);
};

export const HILL_NAME = /c[oô]tes?\b|mont[ée]es?\b|hill|endurance de force/i;
const DESCENT_NAME = /descente/i;
const DRILL_NAME = /[ée]ducatifs?|gammes|pliom[ée]trie|foul[ée]e bondissante/i;

const cv = (xs: number[]) => {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return m > 0 ? Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) / m : 0;
};

/** Secondes par tranche de pente (terrain) : < −15 %, −15/−8, −8/−3, ±3 %, 3/8, 8/15, > 15 % */
const terrainSec = (a: Activity) => (a.fit?.terrain ?? []).map((t) => t[0] ?? 0);

/** Séance de côte reconnue et ses blocs */
interface Hill {
  kind: SessionQualities['hill'];
  blocks: Block[];
}

/**
 * Séance de côte, à sa structure plutôt qu'à son dénivelé total (une sortie vallonnée en a autant) : au moins 4 blocs de
 * durée voisine (± 25 % ; ± 40 % et pente moitié moindre avec un nom de côte), 8 min au plus, qui montent (pente moyenne
 * ≥ 4 % sur route, 8 % en trail), 6 blocs de travail sur 10 ou la moitié du temps de travail ; en trail, les mêmes en descente (≥ 8 %) ; sur route, un long bloc
 * continu (≥ 6 min à ≥ 5 %). Sans D+ par bloc (analyse d'avant FIT_VERSION 10) : temps de travail face au temps passé en
 * montée (pente ≥ 3 %), ou un nom de côte.
 */
function hillOf(a: Activity, blocks: Block[]): Hill {
  const trail = a.kind === 'trail';
  const work = blocks.filter((b) => b.dur >= 20);
  // Durées voisines (± 25 %, ± 40 % avec un nom de côte : pyramide), 8 min au plus
  const regular = (bs: Block[], named: boolean) => bs.length >= 4 && cv(bs.map((b) => b.dur)) <= (named ? 0.4 : 0.25) && bs.every((b) => b.dur <= VO2_MAX_SEC);
  // L'essentiel du travail : 6 blocs sur 10, ou la moitié du temps (côtes suivies d'un fartlek, d'un long échauffement)
  const mostly = (bs: Block[]) => bs.length >= 0.6 * work.length || 2 * bs.reduce((s, b) => s + b.dur, 0) >= work.reduce((s, b) => s + b.dur, 0);
  const none: Hill = { kind: null, blocks: [] };
  if (work.some((b) => b.up != null)) {
    const named = HILL_NAME.test(a.name);
    const upMin = (trail ? UP_GRADE.trail : UP_GRADE.road) * (named ? 0.5 : 1);
    const ups = work.filter((b) => upGrade(b) >= upMin);
    if (regular(ups, named) && mostly(ups)) return { kind: 'repeats', blocks: ups };
    if (trail) {
      const namedDown = DESCENT_NAME.test(a.name);
      const downs = work.filter((b) => downGrade(b) >= DOWN_GRADE * (namedDown ? 0.5 : 1));
      if (regular(downs, namedDown) && mostly(downs)) return { kind: 'descent', blocks: downs };
      return none;
    }
    const long = work.find((b) => b.dur >= LONG_SEC && upGrade(b) >= LONG_GRADE);
    return long ? { kind: 'long', blocks: [long] } : none;
  }
  const t = terrainSec(a);
  const up = (t[4] ?? 0) + (t[5] ?? 0) + (t[6] ?? 0);
  const sec = work.reduce((s, b) => s + b.dur, 0);
  if (regular(work, false) && (HILL_NAME.test(a.name) || (sec > 0 && up >= 0.6 * sec))) return { kind: 'repeats', blocks: work };
  // Long bloc en côte : sur route seulement (en trail, la montée est partout, comptée par le terrain)
  const long = trail ? null : work.find((b) => b.dur >= LONG_SEC);
  return long && up >= 0.7 * long.dur ? { kind: 'long', blocks: [long] } : none;
}

const minutes = (sec: number) => sec / 60;
/** « , 6 % de pente moyenne » d'après le D+ des blocs (FIT_VERSION 10) */
const climbText = (bs: Block[]) => {
  const withUp = bs.filter((b) => b.up != null);
  if (!withUp.length) return '';
  const g = withUp.reduce((s, b) => s + b.up!, 0) / withUp.reduce((s, b) => s + b.dist, 0);
  return `, ${Math.round(g * 100)} % de pente moyenne`;
};
const r1 = (x: number) => Math.round(x * 10) / 10;
const paceOf = (speed: number) => {
  const s = Math.round(1000 / speed);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const mn = (x: number) => `${Math.round(x)} min`;

/** Qualités travaillées par une sortie */
export function sessionQualities(a: Activity, ctx: QualityContext): SessionQualities {
  const f = a.fit;
  const out = new Map<Quality, { dose: number; parts: string[] }>(QUALITIES.map((q) => [q, { dose: 0, parts: [] }]));
  const add = (q: Quality, dose: number, part?: string) => {
    if (dose <= 0) return;
    const e = out.get(q)!;
    e.dose += dose;
    if (part) e.parts.push(part);
  };
  const trail = a.kind === 'trail';

  if (!f) {
    // Sans FIT : FC moyenne et nom de la séance
    const min = minutes(a.durationSec);
    const hr = a.avgHr ?? 0;
    add('base', hr && hr >= ctx.lt2 ? 0.3 * min : hr && hr >= ctx.lt1 ? 0.6 * min : min, 'durée et FC moyenne');
    if (hr >= ctx.lt1 && hr < ctx.lt2 && min >= 20) {
      add('threshold', 0.3 * min, `FC moyenne entre ${ctx.lt1} et ${ctx.lt2} bpm, allure soutenue`);
      add('economy', ECON.threshold * 0.3 * min, 'allure soutenue d\'après la FC moyenne');
    }
    if (min > LONG_FROM_MIN) add('durability', min - LONG_FROM_MIN, `${mn(min - LONG_FROM_MIN)} au-delà de 1 h 15`);
    if (HILL_NAME.test(a.name)) add('climb', Math.min(10, (a.elevGain ?? 0) / 15), `${a.elevGain ?? 0} m de D+, séance de côte d'après son nom`);
    return finish(out, null, true);
  }

  const z3 = f.zones3 ?? [0, 0, 0];
  const blocks = blocksOf(a);
  const hillInfo = hillOf(a, blocks);
  const hill = hillInfo.kind;
  const inHill = new Set(hillInfo.blocks);
  const hillSec = hillInfo.blocks.reduce((s, b) => s + b.dur, 0);

  // Base aérobie : toute minute d'endurance, celles au-delà du seuil anaérobie (LT2) pour moitié
  add('base', minutes(z3[0] + z3[1]) + 0.5 * minutes(z3[2]), [
    z3[0] >= 60 ? `${mn(minutes(z3[0]))} faciles (sous ${ctx.lt1} bpm)` : '',
    z3[1] >= 60 ? `${mn(minutes(z3[1]))} soutenues (${ctx.lt1} à ${ctx.lt2} bpm), qui comptent aussi mais fatiguent plus` : '',
    z3[2] >= 60 ? `${mn(minutes(z3[2]))} intenses (au-delà de ${ctx.lt2} bpm), comptées pour moitié` : '',
  ].filter(Boolean).join(' ; '));

  const src = ctx.thresholdSource === 'coros' ? 'ton allure au seuil' : 'ta vitesse critique';
  const ref = ctx.thresholdSpeed ? ` (${src} : ${paceOf(ctx.thresholdSpeed)} /km)` : '';

  // Blocs de travail. Ceux de la séance de côte se jugent à la FC (la vitesse n'y dit plus l'effort), les autres à leur
  // vitesse ramenée au plat face au seuil (sauf en trail, où le terrain et la FC disent l'effort)
  let intense = 0, strides = 0, shortHills = 0;
  let thr = 0, thrN = 0, vo2 = 0, vo2N = 0, vo2Short = 0, tempo = 0, hillVo2 = 0, hillThr = 0;
  for (const b of blocks) {
    if (inHill.has(b)) {
      if (b.dur < 45) shortHills++;
      if (hill === 'descent') continue;
      if (b.hr != null && b.hr >= ctx.lt2 - 3) {
        if (b.dur <= VO2_MAX_SEC) hillVo2 += b.dur; else hillThr += b.dur;
      } else if (b.hr != null && b.hr >= ctx.lt1) hillThr += 0.5 * b.dur;
      continue;
    }
    if (b.dur < 30 || b.dist < 150) { strides++; continue; }
    if (!ctx.thresholdSpeed || trail) continue;
    // Cinq minutes et plus sous LT1 : le cardio a eu le temps de monter, c'est du facile quelle que soit l'allure
    if (b.dur >= STEADY_SEC && b.hr != null && b.hr < ctx.lt1) continue;
    const r = flatSpeed(b) / ctx.thresholdSpeed;
    if (r >= THRESHOLD_HIGH && b.dur <= VO2_MAX_SEC) { vo2 += b.dur; vo2N++; if (b.dur < SHORT_REP_SEC) vo2Short += b.dur; }
    else if (r >= THRESHOLD_LOW) { thr += b.dur; thrN++; }
    else if (r >= TEMPO_LOW) tempo += b.dur;
  }
  if (hill === 'repeats' || hill === 'long') {
    add('climb', minutes(hillSec), hill === 'repeats'
      ? `${hillInfo.blocks.length} répétitions en côte, ${mn(minutes(hillSec))} de travail${climbText(hillInfo.blocks)}`
      : `long bloc en montée de ${mn(minutes(hillSec))}${climbText(hillInfo.blocks)}`);
  } else if (hill === 'descent') {
    const d = hillInfo.blocks.reduce((s, b) => s + (b.down ?? 0), 0);
    add('descent', minutes(hillSec), `${hillInfo.blocks.length} répétitions en descente, ${mn(minutes(hillSec))} de travail (${Math.round(d)} m de D−)`);
  }
  if (hillVo2) add('vo2', minutes(hillVo2), `${mn(minutes(hillVo2))} de côte près ou au-delà de ta FC au seuil (${ctx.lt2} bpm)`);
  if (hillThr) add('threshold', minutes(hillThr), `côtes à l'effort du seuil (FC), les plus faciles pour moitié`);
  if (thr) add('threshold', minutes(thr), `${thrN} bloc${thrN > 1 ? 's' : ''} au seuil, ${mn(minutes(thr))}${ref}`);
  if (tempo) add('threshold', 0.5 * minutes(tempo), `${mn(minutes(tempo))} un peu sous le seuil, comptées pour moitié`);
  if (vo2) add('vo2', VO2_FACTOR * minutes(vo2), `${vo2N} bloc${vo2N > 1 ? 's' : ''} au-delà du seuil, ${mn(minutes(vo2))} (× ${String(VO2_FACTOR).replace('.', ',')})${ref}`);
  intense = thr + vo2 + tempo + hillVo2 + hillThr;
  // Sortie continue, sans bloc : tours au km, à leur vitesse ajustée à la pente (sur route) ; sinon la FC
  if (!intense && !hill) {
    if (ctx.thresholdSpeed && a.km?.length && !trail) {
      let kThr = 0, kTempo = 0;
      for (const k of a.km) {
        const gap = k[5], sec = k[1];
        if (!gap || !sec || (k[0] ?? 0) < 500) continue;
        if (k[2] && k[2] < ctx.lt1) continue;
        const r = 1000 / gap / ctx.thresholdSpeed;
        if (r >= THRESHOLD_LOW) kThr += sec; else if (r >= TEMPO_LOW) kTempo += sec;
      }
      if (kThr >= 300) {
        add('threshold', minutes(kThr), `${mn(minutes(kThr))} en continu à l'allure du seuil ou plus vite${ref}`);
        add('economy', ECON.threshold * minutes(kThr), `${mn(minutes(kThr))} de course intensive continue, pour moitié`);
      }
      if (kTempo >= 600) {
        add('threshold', 0.5 * minutes(kTempo), `${mn(minutes(kTempo))} en continu un peu sous le seuil, comptées pour moitié`);
        add('economy', ECON.tempo * minutes(kTempo), `${mn(minutes(kTempo))} un peu sous le seuil, pour un quart`);
      }
    } else if (z3[2] >= 300) {
      add('threshold', minutes(z3[2]), `${mn(minutes(z3[2]))} au-delà de ta FC au seuil (${ctx.lt2} bpm)`);
      add('economy', ECON.threshold * minutes(z3[2]), `${mn(minutes(z3[2]))} de course intensive, pour moitié`);
    }
  }

  // Économie et foulée : seuil et intervalles longs, côtes intenses, lignes droites, éducatifs (le renfo coché s'ajoute à part)
  if (thr) add('economy', ECON.threshold * minutes(thr), `${mn(minutes(thr))} au seuil, pour moitié`);
  if (tempo) add('economy', ECON.tempo * minutes(tempo), `${mn(minutes(tempo))} un peu sous le seuil, pour un quart`);
  if (vo2 - vo2Short) add('economy', ECON.longRep * minutes(vo2 - vo2Short), `${mn(minutes(vo2 - vo2Short))} d'intervalles longs, pour moitié`);
  if (vo2Short) add('economy', ECON.shortRep * minutes(vo2Short), `${mn(minutes(vo2Short))} d'intervalles courts, pour un quart`);
  if (hill === 'repeats') add('economy', ECON.hillRepeats * minutes(hillSec), `${mn(minutes(hillSec))} de côtes en répétitions`);
  else if (hill === 'long') add('economy', ECON.hillLong * minutes(hillSec), `${mn(minutes(hillSec))} de long bloc en côte, pour moitié`);
  else if (shortHills >= 4 && hill !== 'descent') add('economy', ECON.stride * shortHills, `${shortHills} côtes courtes`);
  if (strides) add('economy', ECON.stride * strides, `${strides} lignes droites ou accélérations courtes (½ min chacune)`);
  if (DRILL_NAME.test(a.name)) add('economy', ECON.drills, 'éducatifs d\'après le nom de la séance');

  // Durabilité : au-delà de 1 h 15, plus si la fin est plus rapide sans dérive
  const min = minutes(a.durationSec);
  if (min > LONG_FROM_MIN) {
    const over = min - LONG_FROM_MIN;
    const fin = fastFinish(a);
    add('durability', over * (1 + fin.bonus), `${mn(over)} au-delà de 1 h 15${fin.bonus ? `, fin ${fin.text} (× ${String(r1(1 + fin.bonus)).replace('.', ',')})` : fin.text ? `, ${fin.text}` : ''}`);
  }

  // Spécifique : temps à l'allure de la course préparée (tours au km ajustés à la pente)
  if (ctx.goal && a.km?.length) {
    let sec = 0;
    for (const k of a.km) {
      const p = k[5] ?? (k[0] && k[1] ? (k[1] / k[0]) * 1000 : null);
      if (!p || !k[1]) continue;
      const w = Math.max(0, 1 - Math.abs(p - ctx.goal.paceSec) / (SPECIFIC_BAND * ctx.goal.paceSec));
      sec += w * k[1];
    }
    if (sec >= 60) add('specific', minutes(sec), `${mn(minutes(sec))} environ à l'allure visée pour ${ctx.goal.name} (${paceOf(1000 / ctx.goal.paceSec)} /km${ctx.goal.trail ? ' en équivalent plat' : ''})`);
  }

  // Montée et descente hors des blocs de la séance de côte, d'après le temps par tranche de pente (terrain). En trail, la
  // montée est le travail ; sur route, une côte de passage compte au rabais, et la descente ne compte pas (affichée en
  // trail seulement). Le temps des blocs de côte est retiré du terrain, d'abord des pentes raides, pour ne pas le compter deux fois.
  const t = terrainSec(a);
  const rest = (steep: number, mid: number, used: number) => [Math.max(0, steep - used), Math.max(0, mid - Math.max(0, used - steep))];
  const upUsed = hill === 'repeats' || hill === 'long' ? hillSec : 0;
  if (trail || !upUsed) {
    const [steep, mid] = rest((t[5] ?? 0) + (t[6] ?? 0), t[4] ?? 0, upUsed);
    const dose = trail ? minutes(steep) + 0.4 * minutes(mid) : 0.5 * minutes(steep) + 0.15 * minutes(mid);
    if (dose >= 1) add('climb', dose, `${mn(minutes(steep + mid))} en montée${upUsed ? ' hors répétitions' : ` (${a.elevGain ?? 0} m de D+)`}${trail ? '' : ', hors séance de côte, au rabais'}`);
  }
  const [downSteep, downMid] = rest((t[0] ?? 0) + (t[1] ?? 0), t[2] ?? 0, hill === 'descent' ? hillSec : 0);
  const down = (DESCENT_NAME.test(a.name) ? 1 : 0.5) * minutes(downSteep) + 0.1 * minutes(downMid);
  if (down >= 1) add('descent', down, `${mn(minutes(downSteep))} sur pente raide en descente${hill === 'descent' ? ' hors répétitions' : ` (${a.elevLoss ?? 0} m de D−)`}`);

  return finish(out, hill, false);
}

/** Fin plus rapide que le début (km ajustés à la pente), sans dérive de l'efficacité : bonus de 0 à 0,3 */
export function fastFinish(a: Activity): { bonus: number; text: string } {
  const km = (a.km ?? []).filter((k) => (k[0] ?? 0) >= 900 && k[5]);
  if (km.length < 8) return { bonus: 0, text: '' };
  const avg = (xs: number[][]) => xs.reduce((s, k) => s + k[5]!, 0) / xs.length;
  const first = avg(km.slice(0, Math.floor(km.length / 2)));
  const last = avg(km.slice(Math.floor(km.length * 0.75)));
  const gain = (first - last) / first;
  const eff = a.fit?.durability?.filter((x): x is number => x != null) ?? [];
  const lastEff = eff.length >= 3 ? eff[eff.length - 1] : null;
  if (gain < 0.01) return { bonus: 0, text: gain < -0.03 ? `fin ralentie de ${Math.round(-gain * 100)} %` : '' };
  if (lastEff != null && lastEff < 0.95) return { bonus: 0, text: `fin plus rapide mais efficacité en baisse de ${Math.round((1 - lastEff) * 100)} %` };
  const bonus = Math.min(FINISH_MAX, gain * 6);
  return { bonus, text: `plus rapide de ${Math.round(first - last)} s/km sur le dernier quart` };
}

function finish(out: Map<Quality, { dose: number; parts: string[] }>, hill: SessionQualities['hill'], estimated: boolean): SessionQualities {
  return {
    doses: QUALITIES.map((q) => ({ quality: q, dose: r1(out.get(q)!.dose), detail: out.get(q)!.parts.join(' ; ') })),
    hill,
    estimated,
  };
}

/**
 * La vitesse critique vaut une allure au seuil seulement si la moitié au moins des efforts qui la font (2 à 25 min) viennent de
 * sorties vraiment intenses : 3 min au-delà de LT2, ou une FC moyenne au-dessus ; sans cardio, une course ou une séance de qualité.
 * Calculée sur des footings, elle prendrait un footing pour du seuil.
 */
export function intenseEfforts(efforts: Map<number, { time: number; activity: Activity }>, types: Map<string, SessionType>, lt2: number): boolean {
  const used = [...efforts.values()].filter((e) => e.time >= 120 && e.time <= 1500);
  const intense = ({ activity: a }: { activity: Activity }) =>
    (a.avgHr ?? 0) > 0
      ? a.avgHr! >= lt2 || (a.fit?.zones3?.[2] ?? 0) >= 180
      : ['race', 'interval', 'tempo'].includes(types.get(a.id) ?? '');
  return used.length > 0 && 2 * used.filter(intense).length >= used.length;
}

/** « 4:22 » → vitesse (m/s) */
export function speedOfPace(p: string | null | undefined): number | null {
  const m = p?.match(/^(\d+):(\d{2})/);
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  return sec > 0 ? 1000 / sec : null;
}

// ---------------------------------------------------------------------------
// Séances prévues (lot 4)
// ---------------------------------------------------------------------------

export type Doses = Record<Quality, number>;
const zero = (): Doses => ({ base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: 0 });

/** Nature d'une séance prévue, pour les doses types : la course, le fractionné ou le tempo, la sortie longue, le reste */
type Nature = 'easy' | 'quality' | 'long' | 'race';
const NATURE_OF: Record<SessionType, Nature> = { race: 'race', interval: 'quality', tempo: 'quality', long: 'long', trail: 'easy', recovery: 'easy', easy: 'easy' };
const natureOfKind = (k: PlanKind): Nature | null => (k === 'strength' ? null : k === 'other' ? 'easy' : k);

/** Dose par minute de chaque qualité, par nature de séance (moyenne pondérée par la durée de tes sorties) */
export type TypicalRates = Record<Nature, Doses>;

/**
 * Doses types par minute, d'après tes sorties (doses déjà calculées) : c'est ce que vaut une séance prévue sans étapes, et
 * la montée et la descente d'une séance avec étapes (le terrain n'est jamais écrit). Un trail compte comme une sortie longue
 * au-delà de 1 h 30. Nature sans sortie : footing à 1 minute de base par minute.
 */
export function typicalRates(sessions: { activity: Activity; doses: Doses }[], types: Map<string, SessionType>): TypicalRates {
  const sum: Record<Nature, { d: Doses; min: number }> = { easy: { d: zero(), min: 0 }, quality: { d: zero(), min: 0 }, long: { d: zero(), min: 0 }, race: { d: zero(), min: 0 } };
  for (const { activity: a, doses } of sessions) {
    const t = types.get(a.id) ?? 'easy';
    const n = t === 'trail' && a.durationSec >= 5400 ? 'long' : NATURE_OF[t];
    const min = a.durationSec / 60;
    if (min < 10) continue;
    sum[n].min += min;
    // La durabilité suit la durée de la séance prévue (au-delà de 1 h 15), jamais une moyenne par minute
    for (const q of QUALITIES) if (q !== 'durability') sum[n].d[q] += doses[q];
  }
  const out = {} as TypicalRates;
  for (const n of ['easy', 'quality', 'long', 'race'] as Nature[]) {
    const { d, min } = sum[n];
    const r = zero();
    if (min >= 30) for (const q of QUALITIES) r[q] = d[q] / min;
    else r.base = 1;
    out[n] = r;
  }
  if (sum.long.min < 30) out.long = { ...out.easy };
  return out;
}

/** Une étape, durée et intensité : vitesse (m/s) si l'allure est donnée, sinon zone ou FC */
interface Piece { sec: number; dist: number; speed: number | null; zone: number | null; hr: number | null }

function pieces(parts: ReturnType<typeof parseSteps>, easySpeed: number, thr: number | null): Piece[] {
  const out: Piece[] = [];
  const one = (st: Step) => {
    const it = st.intensity;
    const speed = it?.type === 'pace' ? 2000 / (it.from + it.to) : null;
    const zone = it?.type === 'zone' ? it.zone : null;
    const hr = it?.type === 'hr' ? (it.from + it.to) / 2 : null;
    // Vitesse supposée d'une étape en distance sans allure : zone face au seuil, sinon allure facile
    const guess = speed ?? (zone && zone >= 3 && thr ? thr * [0.88, 0.98, 1.08][Math.min(zone, 5) - 3] : easySpeed);
    const sec = st.target.type === 'time' ? st.target.sec : st.target.m / guess;
    out.push({ sec, dist: st.target.type === 'distance' ? st.target.m : sec * guess, speed, zone, hr });
  };
  for (const part of parts ?? []) {
    if ('step' in part) one(part.step);
    else for (let i = 0; i < part.repeat; i++) part.steps.forEach(one);
  }
  return out;
}

/**
 * Doses d'une séance prévue. Avec des étapes lisibles : chaque étape classée comme un bloc de sortie (allure face au seuil :
 * VO₂max au-delà de 106 % jusqu'à 8 min, × 1,5 ; seuil de 92 à 106 % ; tempo pour moitié ; sinon zone 3, 4, 5 ou FC face à
 * LT1 et LT2), lignes droites sous 30 s, côtes d'après le nom, spécifique au noyau de ± 6 % de l'allure visée ; base = les
 * étapes faciles et tempo, les autres pour moitié ; montée et descente par minute d'après tes séances de même nature.
 * Sans étapes : dose type de la nature × durée. Durabilité : minutes au-delà de 1 h 15 dans les deux cas. Renfo et pliométrie :
 * économie (`STRENGTH_DOSE`), la mobilité seule rien. Économie des étapes : mêmes parts que pour une sortie (`ECON`).
 */
export function plannedQualities(
  s: Pick<PlannedSession, 'name' | 'durationSec' | 'distanceKm' | 'steps' | 'kind'>,
  ctx: QualityContext,
  rates: TypicalRates,
  easyPaceSec: number,
): Doses {
  const out = zero();
  const kind = s.kind ?? inferKind(s.name);
  if (kind === 'strength') {
    // Renfo du bas du corps et pliométrie : l'effet le plus net sur l'économie (haut du corps, mobilité : rien)
    out.economy = strengthDose(s.name);
    return out;
  }
  const nature = natureOfKind(kind);
  if (!nature) return out;
  const easySpeed = 1000 / easyPaceSec;
  const thr = ctx.thresholdSpeed;
  const ps = s.steps ? pieces(parseSteps(s.steps), easySpeed, thr) : [];
  const stepSec = ps.reduce((t, p) => t + p.sec, 0);
  const sec = s.durationSec ?? (stepSec || (s.distanceKm ? s.distanceKm * easyPaceSec * (nature === 'quality' || nature === 'race' ? 0.85 : 1) : 0));
  if (!sec) return out;
  const min = sec / 60;
  const rate = rates[nature];
  if (min > LONG_FROM_MIN) out.durability = min - LONG_FROM_MIN;

  if (!ps.length || stepSec < 0.5 * sec) {
    for (const q of QUALITIES) if (q !== 'durability') out[q] = rate[q] * min;
    return round(out);
  }

  const hillNamed = HILL_NAME.test(s.name);
  const goal = ctx.goal;
  let specific = 0;
  for (const p of ps) {
    if (p.sec < 30 || p.dist < 150) {
      out.economy += ECON.stride;
      continue;
    }
    // Classe de l'étape : facile, tempo (pour moitié), seuil, VO₂max
    let cls: 'easy' | 'tempo' | 'threshold' | 'vo2' = 'easy';
    if (p.speed && thr) {
      const r = p.speed / thr;
      cls = r >= THRESHOLD_HIGH && p.sec <= VO2_MAX_SEC ? 'vo2' : r >= THRESHOLD_LOW ? 'threshold' : r >= TEMPO_LOW ? 'tempo' : 'easy';
    } else if (p.zone) {
      cls = p.zone >= 5 ? (p.sec <= VO2_MAX_SEC ? 'vo2' : 'threshold') : p.zone === 4 ? 'threshold' : p.zone === 3 ? 'tempo' : 'easy';
    } else if (p.hr) {
      cls = p.hr >= ctx.lt2 - 3 ? (p.sec <= VO2_MAX_SEC ? 'vo2' : 'threshold') : p.hr >= ctx.lt1 ? 'tempo' : 'easy';
    }
    const m = p.sec / 60;
    if (hillNamed && cls !== 'easy' && p.sec <= VO2_MAX_SEC) {
      // Côte : la montée est le travail, l'effort (FC) compte en seuil ou en VO₂max sans le bonus de vitesse
      out.climb += m;
      out.economy += ECON.hillRepeats * m;
      if (cls === 'vo2') out.vo2 += m; else if (cls === 'threshold') out.threshold += m; else out.threshold += 0.5 * m;
      out.base += 0.5 * m;
      continue;
    }
    if (cls === 'vo2') { out.vo2 += VO2_FACTOR * m; out.base += 0.5 * m; out.economy += (p.sec < SHORT_REP_SEC ? ECON.shortRep : ECON.longRep) * m; }
    else if (cls === 'threshold') { out.threshold += m; out.base += 0.5 * m; out.economy += ECON.threshold * m; }
    else if (cls === 'tempo') { out.threshold += 0.5 * m; out.base += m; out.economy += ECON.tempo * m; }
    else out.base += m;
    if (goal && p.speed) {
      const pace = 1000 / p.speed;
      specific += Math.max(0, 1 - Math.abs(pace - goal.paceSec) / (SPECIFIC_BAND * goal.paceSec)) * p.sec;
    }
  }
  // Temps hors étapes (échauffement non écrit) : facile
  if (sec > stepSec) out.base += (sec - stepSec) / 60;
  if (specific >= 60) out.specific = specific / 60;
  if (DRILL_NAME.test(s.name)) out.economy += ECON.drills;
  // Terrain : jamais écrit dans les étapes, d'après tes séances de même nature (hors côtes déjà comptées)
  if (!hillNamed) out.climb += rate.climb * min;
  out.descent += rate.descent * min;
  return round(out);
}

const round = (d: Doses): Doses => {
  for (const q of QUALITIES) d[q] = r1(d[q]);
  return d;
};
