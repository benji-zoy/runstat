// Qualités travaillées par une sortie (spec : docs/spec-qualites.md, lots 1 et 2).
//
// Une sortie ne nourrit pas une charge unique : elle travaille plusieurs qualités, plus ou moins. Chaque dose est en
// « minutes équivalentes » (l'économie en répétitions-équivalent), avec le détail qui la justifie. Calcul pur depuis le
// résumé FIT déjà présent pour chaque sortie (zones de FC, blocs de travail, tours au km, terrain, durabilité) : pas de
// nouvelle analyse. Rien ici ne pèse encore dans la confiance (lots 3 et 4).
//
// Repères : allure au seuil (COROS), sinon vitesse critique ; LT1 et LT2 en FC. Fractionné : la vitesse des blocs prime
// sur la FC (qui n'a pas le temps de monter sur des répétitions courtes), sauf en côte où la vitesse ne dit plus l'effort.
// Séances de côte et de descente reconnues au D+ et au D− de chaque bloc (lot 2, FIT_VERSION 10).

import { minetti } from '../../engine/fit/analyse';
import { Activity } from './models';

export type Quality = 'base' | 'threshold' | 'vo2' | 'durability' | 'specific' | 'climb' | 'descent' | 'economy';
export const QUALITIES: readonly Quality[] = ['base', 'threshold', 'vo2', 'durability', 'specific', 'climb', 'descent', 'economy'];

export const QUALITY_INFO: Record<Quality, { label: string; unit: string; ref: number; text: string }> = {
  base: { label: 'Base aérobie', unit: 'min', ref: 60, text: 'Endurance à allure facile : capillaires, mitochondries.' },
  threshold: { label: 'Seuil', unit: 'min', ref: 25, text: 'Allure tenue 45 à 60 min (10 km, semi).' },
  vo2: { label: 'VO₂max', unit: 'min', ref: 18, text: 'Allures tenues 3 à 10 min, au-delà du seuil.' },
  durability: { label: 'Durabilité', unit: 'min', ref: 30, text: 'Tenir la distance : garder allure et efficacité après des heures.' },
  specific: { label: 'Spécifique', unit: 'min', ref: 20, text: 'Temps à l\'allure de la course préparée.' },
  climb: { label: 'Montée', unit: 'min', ref: 12, text: 'Force et rendement en côte.' },
  descent: { label: 'Descente', unit: 'min', ref: 10, text: 'Technique et résistance des muscles en descente (trail).' },
  economy: { label: 'Économie et foulée', unit: 'rép.', ref: 5, text: 'Lignes droites, sprints et côtes courtes : réactivité, coût de la foulée.' },
};

export interface QualityDose {
  quality: Quality;
  /** Minutes équivalentes (répétitions-équivalent pour l'économie) */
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
/** Durabilité : à partir de 75 min ; bonus d'une fin plus rapide, × 1,3 au plus */
const LONG_FROM_MIN = 75;
const FINISH_MAX = 0.3;
/** Spécifique : noyau triangulaire, poids 1 à l'allure visée, 0 à ± 6 % */
const SPECIFIC_BAND = 0.06;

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

const HILL_NAME = /c[oô]tes?\b|mont[ée]es?\b|hill|endurance de force/i;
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
    if (hr >= ctx.lt1 && hr < ctx.lt2 && min >= 20) add('threshold', 0.3 * min, 'FC moyenne entre tes deux seuils');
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
  const endurance = z3[0] + z3[1];
  add('base', minutes(endurance) + 0.5 * minutes(z3[2]), `${mn(minutes(endurance))} sous ton seuil anaérobie (${ctx.lt2} bpm)${z3[2] >= 60 ? `, ${mn(minutes(z3[2]))} au-delà comptées pour moitié` : ''}`);

  const src = ctx.thresholdSource === 'coros' ? 'ton allure au seuil' : 'ta vitesse critique';
  const ref = ctx.thresholdSpeed ? ` (${src} : ${paceOf(ctx.thresholdSpeed)} /km)` : '';

  // Blocs de travail. Ceux de la séance de côte se jugent à la FC (la vitesse n'y dit plus l'effort), les autres à leur
  // vitesse ramenée au plat face au seuil (sauf en trail, où le terrain et la FC disent l'effort)
  let intense = 0, strides = 0, shortHills = 0;
  let thr = 0, thrN = 0, vo2 = 0, vo2N = 0, tempo = 0, hillVo2 = 0, hillThr = 0;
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
    const r = flatSpeed(b) / ctx.thresholdSpeed;
    if (r >= THRESHOLD_HIGH && b.dur <= VO2_MAX_SEC) { vo2 += b.dur; vo2N++; }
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
        const r = 1000 / gap / ctx.thresholdSpeed;
        if (r >= THRESHOLD_LOW) kThr += sec; else if (r >= TEMPO_LOW) kTempo += sec;
      }
      if (kThr >= 300) add('threshold', minutes(kThr), `${mn(minutes(kThr))} en continu à l'allure du seuil ou plus vite${ref}`);
      if (kTempo >= 600) add('threshold', 0.5 * minutes(kTempo), `${mn(minutes(kTempo))} en continu un peu sous le seuil, comptées pour moitié`);
    } else if (z3[2] >= 300) {
      add('threshold', minutes(z3[2]), `${mn(minutes(z3[2]))} au-delà de ta FC au seuil (${ctx.lt2} bpm)`);
    }
  }

  // Économie et foulée : lignes droites, sprints, côtes courtes, éducatifs
  if (strides) add('economy', 0.5 * strides, `${strides} lignes droites ou accélérations courtes`);
  if (shortHills && hill !== 'descent') add('economy', 0.75 * shortHills, `${shortHills} côtes courtes`);
  if (DRILL_NAME.test(a.name)) add('economy', 3, 'éducatifs d\'après le nom de la séance');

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
    if (sec >= 60) add('specific', minutes(sec), `${mn(minutes(sec))} pondérées près de l'allure visée pour ${ctx.goal.name} (${paceOf(1000 / ctx.goal.paceSec)} /km${ctx.goal.trail ? ' en équivalent plat' : ''})`);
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

/** « 4:22 » → vitesse (m/s) */
export function speedOfPace(p: string | null | undefined): number | null {
  const m = p?.match(/^(\d+):(\d{2})/);
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  return sec > 0 ? 1000 / sec : null;
}
