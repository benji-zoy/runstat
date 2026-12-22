import { BlockCheck } from '../../engine/plan/structure';
import { StepBlock, blockKey } from './plan-view';

/** Morceau réalisé dans une case */
export interface SlotPart {
  /** Taille dans l'unité de la case (s ; pour une étape en distance, mètres faits ramenés à la durée prévue) */
  size: number;
  /** Au-delà de la durée ou de la distance prévue */
  over: boolean;
  level: number;
  rest: boolean;
}

/** Une étape prévue et ce qui a été fait à sa place ; `planned` null : bloc fait en plus */
export interface Slot {
  planned: StepBlock | null;
  parts: SlotPart[];
  /** Fait (s, m), toutes parts confondues */
  sec: number;
  m: number;
  /** Bloc hors de sa cible */
  off: boolean;
}

/** Une case remplie à cette part ne prend plus un bloc intense en trop : il a sa propre case */
const FULL = 0.75;

const slotOf = (planned: StepBlock | null): Slot => ({ planned, parts: [], sec: 0, m: 0, off: false });
const filled = (s: Slot) => s.parts.reduce((t, p) => t + p.size, 0);

/** Pose un bloc fait dans une case, coupé là où le prévu s'arrête */
function put(slot: Slot, d: StepBlock, onTarget = false): void {
  const p = slot.planned;
  const size = p?.m && d.m ? (d.m / p.m) * p.sec : d.sec;
  // Facile face à facile (Z1 ou Z2), ou bloc dans sa cible : à la hauteur prévue
  const level = p && (onTarget || (d.level <= 2 && p.level <= 2)) ? p.level : d.level;
  const rest = p ? p.rest && d.level <= 2 : d.rest;
  const inside = p ? Math.min(size, Math.max(0, p.sec - filled(slot))) : 0;
  if (inside > 0) slot.parts.push({ size: inside, over: false, level, rest });
  if (size - inside > 0) slot.parts.push({ size: size - inside, over: true, level, rest });
  slot.sec += d.sec;
  slot.m += d.m ?? 0;
}

/**
 * Cases du graphique prévu / réalisé : une par étape prévue, dans l'ordre, chaque bloc fait posé dans la sienne. Les répétitions
 * sont calées par l'appariement de `compareStructure` (`checks`) ; entre deux, le reste de la sortie se verse dans les étapes
 * faciles l'une après l'autre (la dernière prend ce qui dépasse) : un échauffement trop long ou relancé ne décale rien.
 * `done` null, ou sortie sans blocs lus face à plusieurs étapes : le prévu seul.
 */
export function alignSteps(planned: StepBlock[], done: StepBlock[] | null, checks: BlockCheck[]): Slot[] {
  if (!done || (planned.length > 1 && done.some((d) => d.estimated))) return planned.map(slotOf);
  // Bloc prévu i → bloc fait : le n-ième bloc de travail prévu est le n-ième de `checks`
  const pairs: [number, number, BlockCheck][] = [];
  let from = 0;
  planned.flatMap((p, i) => (p.work ? [i] : [])).forEach((i, n) => {
    const c = checks[n];
    if (!c?.done) return;
    const j = done.findIndex((d, k) => k >= from && d.key === blockKey(c.done!));
    if (j < 0) return;
    pairs.push([i, j, c]);
    from = j + 1;
  });
  const out: Slot[] = [];
  let i0 = 0, j0 = 0;
  for (const [i, j, c] of pairs) {
    out.push(...pour(planned.slice(i0, i), done.slice(j0, j), true));
    const slot = slotOf(planned[i]);
    put(slot, done[j], c.status === 'ok');
    slot.off = c.status === 'fast' || c.status === 'slow';
    out.push(slot);
    i0 = i + 1;
    j0 = j + 1;
  }
  return [...out, ...pour(planned.slice(i0), done.slice(j0), pairs.length > 0)];
}

/** Entre deux répétitions appariées : le fait se verse dans les étapes faciles, dans l'ordre */
function pour(planned: StepBlock[], done: StepBlock[], structured: boolean): Slot[] {
  const out = planned.map(slotOf);
  // Ni une répétition manquée, ni la récupération qui la suivait ; une séance d'un seul bloc prend tout
  const open = planned.length === 1 && !structured ? [...out] : out.filter((s, i) => !s.planned!.work && !(s.planned!.rest && planned[i - 1]?.work));
  let at = 0;
  const extra = (d: StepBlock) => {
    const slot = slotOf(null);
    put(slot, d);
    out.splice(at < open.length ? out.indexOf(open[at]) : out.length, 0, slot);
  };
  for (const d of done) {
    const cur = open[at];
    if (structured && d.key && d.level >= 3 && (!cur || filled(cur) >= FULL * cur.planned!.sec)) {
      if (cur) at++;
      extra(d);
      continue;
    }
    let left = d;
    while (at < open.length - 1) {
      const p = open[at].planned!;
      const room = p.sec - filled(open[at]);
      const size = p.m && left.m ? (left.m / p.m) * p.sec : left.sec;
      if (size <= room) break;
      const f = Math.max(0, room) / size;
      if (f > 0) put(open[at], { ...left, sec: left.sec * f, ...(left.m ? { m: left.m * f } : {}) });
      left = { ...left, sec: left.sec * (1 - f), ...(left.m ? { m: left.m * (1 - f) } : {}) };
      at++;
    }
    if (at < open.length) put(open[at], left);
    else extra(left);
  }
  return out;
}
