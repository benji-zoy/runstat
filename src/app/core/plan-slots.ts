import { BlockCheck } from '../../engine/plan/structure';
import { clock } from './format';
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
  /** Durée de chaque morceau posé ici (s) : plusieurs = tours de la montre regroupés */
  pieces: number[];
  /** Bloc hors de sa cible */
  off: boolean;
}

/** Une case remplie à cette part ne prend plus un bloc intense en trop : il a sa propre case */
const FULL = 0.75;

const slotOf = (planned: StepBlock | null): Slot => ({ planned, parts: [], sec: 0, m: 0, pieces: [], off: false });
/** Taille d'un morceau dans l'unité d'une étape : ses secondes, ou ses mètres ramenés à la durée prévue */
const sizeIn = (p: StepBlock | null, d: StepBlock) => (p?.m && d.m ? (d.m / p.m) * p.sec : d.sec);
const filled = (s: Slot) => s.parts.reduce((t, p) => t + p.size, 0);

/** Pose un bloc fait dans une case, coupé là où le prévu s'arrête */
function put(slot: Slot, d: StepBlock, onTarget = false): void {
  const p = slot.planned;
  const size = sizeIn(p, d);
  // Facile face à facile (Z1 ou Z2), ou bloc dans sa cible : à la hauteur prévue
  const level = p && (onTarget || (d.level <= 2 && p.level <= 2)) ? p.level : d.level;
  const rest = p ? p.rest && d.level <= 2 : d.rest;
  const inside = p ? Math.min(size, Math.max(0, p.sec - filled(slot))) : 0;
  const add = (s: number, over: boolean) => {
    const last = slot.parts.at(-1);
    if (s <= 0) return;
    if (last && last.over === over && last.level === level && last.rest === rest) last.size += s;
    else slot.parts.push({ size: s, over, level, rest });
  };
  add(inside, false);
  add(size - inside, true);
  slot.pieces.push(d.sec);
  slot.sec += d.sec;
  slot.m += d.m ?? 0;
}

/** [étape prévue, bloc fait, contrôle] : le n-ième bloc de travail prévu est le n-ième de `checks` */
function pairsOf(planned: StepBlock[], done: StepBlock[], checks: BlockCheck[]): [number, number, BlockCheck][] {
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
  return pairs;
}

/**
 * Cases du graphique prévu / réalisé : une par étape prévue, dans l'ordre, chaque bloc fait posé dans la sienne. Les répétitions
 * sont calées par l'appariement de `compareStructure` (`checks`) ; entre deux, le reste de la sortie se verse dans les étapes
 * faciles l'une après l'autre (la dernière prend ce qui dépasse) : un échauffement trop long ou relancé ne décale rien.
 * `done` null, ou sortie sans blocs lus face à plusieurs étapes : le prévu seul.
 */
export function alignSteps(planned: StepBlock[], done: StepBlock[] | null, checks: BlockCheck[]): Slot[] {
  if (!done || (planned.length > 1 && done.some((d) => d.estimated))) return planned.map(slotOf);
  const pairs = pairsOf(planned, done, checks);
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
  // Autant de tours faciles que d'étapes, de durées plausibles : un pour un (récupération écourtée, puis retour au calme)
  if (done.length === open.length && done.every((d, i) => d.level <= 2 && (i === open.length - 1 || sizeIn(open[i].planned, d) <= 1.5 * open[i].planned!.sec))) {
    done.forEach((d, i) => put(open[i], d));
    return out;
  }
  for (const d of done) {
    // Étape presque finie : le tour suivant commence la suivante
    if (d.level <= 2 && at < open.length - 1 && filled(open[at]) >= FULL * open[at].planned!.sec) at++;
    const cur = open[at];
    const full = !!cur && filled(cur) >= FULL * cur.planned!.sec;
    // Un bloc de travail en trop n'est jamais une récupération : sa case passe avant elle
    if (structured && d.key && d.level >= 3 && (!cur || full || cur.planned!.rest)) {
      if (full) at++;
      extra(d);
      continue;
    }
    let left = d;
    while (at < open.length - 1) {
      const p = open[at].planned!;
      const room = p.sec - filled(open[at]);
      const size = sizeIn(p, left);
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

/** Association probable, à confirmer par le coureur */
export interface Suggestion {
  /** missing : le bloc en trop vaut la répétition manquante ; complete : il termine une répétition coupée en deux */
  kind: 'missing' | 'complete';
  /** Répétition prévue (à partir de 1) */
  rep: number;
  /** Clé (`blockKey`) et durée du bloc en trop */
  key: string;
  sec: number;
}

/** Ressemblance (1 à l'identique, 0 à moitié ou au double) au-delà de laquelle un bloc en trop vaut un bloc prévu */
const ALIKE = 0.7;
const alike = (ratio: number) => (ratio > 0 ? 1 - Math.abs(Math.log2(ratio)) : 0);

/** Blocs de travail en trop qui ressemblent à une répétition manquante, ou qui complètent la répétition voisine */
export function suggestLinks(planned: StepBlock[], done: StepBlock[] | null, checks: BlockCheck[]): Suggestion[] {
  if (!done) return [];
  const pairs = pairsOf(planned, done, checks);
  const reps = planned.flatMap((p, i) => (p.work ? [i] : []));
  const taken = new Set(pairs.map(([, j]) => j));
  const missing = reps.filter((i) => !pairs.some(([k]) => k === i));
  const out: Suggestion[] = [];
  done.forEach((d, j) => {
    if (!d.key || taken.has(j)) return;
    const ratio = (i: number, x: StepBlock) => sizeIn(planned[i], x) / planned[i].sec;
    const near = pairs.find(([i, k]) => {
      const r = ratio(i, done[k]), sum = r + ratio(i, d);
      return Math.abs(k - j) === 1 && alike(sum) >= ALIKE && alike(sum) > alike(r) + 0.1;
    });
    const at = missing.findIndex((i) => alike(ratio(i, d)) >= ALIKE);
    const i = near ? near[0] : at >= 0 ? missing.splice(at, 1)[0] : -1;
    if (i >= 0) out.push({ kind: near ? 'complete' : 'missing', rep: reps.indexOf(i) + 1, key: d.key, sec: d.sec });
  });
  return out;
}

/** Ce que l'alignement a fait des tours de la montre, en clair : tours regroupés, tours ignorés */
export function lapNotes(slots: Slot[], strays: number[][]): string[] {
  const easy = slots.filter((s) => s.planned && !s.planned.work && !s.planned.rest);
  const notes = slots.flatMap((s) => {
    if (s.pieces.length < 2 || !easy.includes(s) || easy.length < 2) return [];
    const name = s === easy[0] ? 'Échauffement' : s === easy.at(-1) ? 'Retour au calme' : s.planned!.label;
    return [`${name} : ${s.pieces.length} tours regroupés${s.pieces.length <= 4 ? ` (${s.pieces.map(clock).join(' + ')})` : ''}.`];
  });
  if (strays.length) notes.push(strays.length === 1 ? `Un tour de ${Math.max(1, strays[0][1])} s ignoré.` : `${strays.length} tours de quelques secondes ignorés.`);
  return notes;
}

/**
 * Déroulé fait après une correction à la main : blocs ignorés retirés, blocs associés à une répétition réunis en un seul, posé
 * dans l'ordre du prévu (une répétition faite plus tôt ou plus tard que prévu prend quand même sa case).
 */
export function regroup(done: StepBlock[], checks: BlockCheck[], ignored: ReadonlySet<string>): StepBlock[] {
  const out = done.filter((d) => !d.key || !ignored.has(d.key));
  let from = 0;
  for (const { done: b } of checks) {
    if (!b) continue;
    const keys = (b.pieces ?? [b]).map(blockKey);
    const parts = out.filter((d) => d.key && keys.includes(d.key));
    if (!parts.length) continue;
    const inOrder = out.findIndex((d, k) => k >= from && parts.includes(d));
    const whole: StepBlock = { ...parts[0], sec: b.sec, m: b.m, level: Math.max(...parts.map((d) => d.level)), key: blockKey(b) };
    // Repère : ce qui précède la place du bloc réuni, une fois ses morceaux retirés
    let at = inOrder >= 0 ? inOrder : from < out.length && out[from].rest ? from + 1 : from;
    at -= out.slice(0, at).filter((d) => parts.includes(d)).length;
    for (const d of parts) out.splice(out.indexOf(d), 1);
    out.splice(at, 0, whole);
    from = at + 1;
  }
  return out;
}
