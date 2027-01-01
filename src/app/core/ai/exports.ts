/**
 * Exports Markdown à donner à une IA (ChatGPT, Claude, Gemini, Mistral…), un par point d'entrée : une sortie, un objectif
 * à venir, un plan d'entraînement vers un objectif, le bilan d'une course passée, le profil du coureur.
 *
 * Structure commune : titre et présentation, glossaire des notions employées, contenu, consigne (+ question de la personne).
 * Rien qui identifie la personne ou un tiers : ni nom, ni coordonnées GPS, ni lieu ; les noms de sortie sont omis (ils
 * contiennent parfois un prénom ou un lieu), sauf le nom d'épreuve d'une course. La santé est facultative (`opts.health`).
 */
import { Activity, Goal } from '../models';
import { GoalEvaluation, confidencePhrase, goalAim, targetVerdict } from '../goals';
import { RaceDebrief } from '../debrief';
import { ConditionsReport } from '../conditions';
import { RunnerMatrix, withoutHealth } from '../matrix';
import { durability, durabilitySummary } from '../durability';
import { bestEfforts, efficiency, kmEffort, wallAnalysis } from '../science';
import { EFFORT_DISTANCES, WEEKDAYS, daytimeStats, notables, topEfforts, weekdayStats } from '../insights';
import { addDays, isoDay, parseDay } from '../stats';
import { currentWeekly } from '../plan';
import { PlanKind, PlanSession, TrainingPlan } from '../../../engine/plan/plan';
import { MdDoc, clock, dayLabel, hm, inline, n, pace, signedPct } from './md';
import {
  AiInput, AiOptions, KIND_LABEL, RUN_HEAD, athleteSection, distLabel, feelingSection, healthSection, keySessions, levelSection, runRow, similarRuns,
  followSection, qualityLevelsSection, runQualitiesSection, runReviewSection, thresholds, trainingSection, typeLabel, weeks, stopNote,
} from './context';

export type AiExportKind = 'run' | 'goal' | 'plan' | 'adjust' | 'debrief' | 'profile';

export type PlanMode = 'normal' | 'ambitious';
export type StrengthFocus = 'upper' | 'lower' | 'full';
export const STRENGTH_LABELS: Record<StrengthFocus, string> = { upper: 'haut du corps', lower: 'bas du corps', full: 'tout le corps' };

export type HillLength = 'none' | 'short' | 'medium' | 'long';
export type HillSlope = 'gentle' | 'steep';
export type RollingAccess = 'never' | 'weekend' | 'weekdays' | 'anytime';
export type MountainAccess = 'never' | 'rare' | 'some-weekends' | 'regular';

/** Où la personne peut courir : la plus longue côte près de chez elle ; terrain vallonné et montagne (plans de trail) */
export interface PlanTerrain {
  hill: HillLength | null;
  slope?: HillSlope | null;
  /** Mesures saisies à la main (plus précises que la tranche) : longueur de la côte en m, dénivelé positif en m */
  hillLengthM?: number | null;
  hillGainM?: number | null;
  rolling?: RollingAccess | null;
  mountain?: MountainAccess | null;
}

export const HILL_LABELS: Record<HillLength, string> = {
  none: 'aucune, tout est plat',
  short: 'courte (100 à 200 m)',
  medium: 'moyenne (300 à 800 m)',
  long: 'longue (plus de 1 km)',
};
export const SLOPE_LABELS: Record<HillSlope, string> = { gentle: 'pente douce', steep: 'pente raide' };
export const ROLLING_LABELS: Record<RollingAccess, string> = { never: 'jamais', weekend: 'le week-end', weekdays: 'aussi en semaine', anytime: 'quand je veux' };
export const MOUNTAIN_LABELS: Record<MountainAccess, string> = {
  never: 'jamais',
  rare: 'exceptionnellement, si c’est vraiment utile',
  'some-weekends': 'certains week-ends',
  regular: 'régulièrement',
};

/** Côte décrite en clair : tranche, mesures saisies (longueur, dénivelé, pente moyenne) et pente choisie */
export function hillText(t: PlanTerrain): string {
  if (!t.hill || t.hill === 'none') return '';
  const len = t.hillLengthM && t.hillLengthM > 0 ? Math.round(t.hillLengthM) : null;
  const gain = t.hillGainM && t.hillGainM > 0 ? Math.round(t.hillGainM) : null;
  const meas = [len ? `${len} m de long` : null, gain ? `${gain} m de dénivelé positif` : null, len && gain ? `soit environ ${Math.round((gain / len) * 100)} % de pente moyenne` : null].filter(Boolean).join(', ');
  return `${meas ? `${meas} (${HILL_LABELS[t.hill].replace(/ \(.*\)/, '')})` : HILL_LABELS[t.hill]}${t.slope ? `, ${SLOPE_LABELS[t.slope]}` : ''}`;
}

/** Consigne sur le terrain : côtes possibles (une côte sert aussi aux répétitions plus courtes), vallonné, montagne */
export function terrainPrompt(t: PlanTerrain | undefined, trail: boolean): string[] {
  if (!t) return [];
  const out: string[] = [];
  if (t.hill === 'none') out.push('Je n’ai pas de côte près de chez moi : pas de séance en côte (remplace-les par du fractionné sur le plat, des escaliers ou du renforcement).');
  else if (t.hill) {
    const allowed = { short: 'sprints en côte de 100 à 200 m', medium: 'répétitions de 300 à 800 m, et aussi des sprints de 100 à 200 m sur la même côte', long: 'montées longues de plus de 1 km au seuil, des répétitions de 300 à 800 m et des sprints de 100 à 200 m sur la même côte' }[t.hill];
    out.push(`Ma plus longue côte près de chez moi : ${hillText(t)}. Une côte sert aussi aux répétitions plus courtes : tu peux prévoir des ${allowed}, mais rien de plus long qu'elle${t.hillLengthM ? ` (${Math.round(t.hillLengthM)} m) : dimensionne les répétitions et les récupérations d'après ces mesures` : ''}.`);
  }
  if (trail && t.rolling) {
    out.push(
      t.rolling === 'never'
        ? 'Je n’ai pas accès à un terrain vallonné : fais le dénivelé en côte, à répétition.'
        : `Terrain vallonné (type coteaux) : ${ROLLING_LABELS[t.rolling]} ; place-y les sorties longues et le dénivelé${t.rolling === 'weekend' ? ' du week-end' : ''}.`,
    );
  }
  if (trail && t.mountain) {
    out.push(
      {
        never: 'Pas de montagne possible : prépare les longues montées et descentes en côte et sur le vallonné.',
        rare: 'Montagne : seulement exceptionnellement ; au plus une ou deux sorties sur tout le plan, aux moments clés, et seulement si c’est vraiment utile. Le reste du dénivelé se fait en côte et sur le vallonné.',
        'some-weekends': 'Montagne : certains week-ends ; prévois-y quelques sorties longues spécifiques (longues montées et descentes), espacées.',
        regular: 'Montagne : régulièrement ; utilise-la pour les sorties longues et le travail spécifique de montée et de descente.',
      }[t.mountain],
    );
  }
  return out;
}

/** Choix de l'assistant « Préparer mon plan » (ui/forms/plan-wizard.ts) */
export interface PlanRequest {
  /** Volume visé au plus fort du plan (km/semaine) ; max null = « et plus » */
  volume: { min: number; max: number | null } | null;
  /** Séances de course par semaine : un nombre, ou deux qui se suivent */
  sessions: { min: number; max: number } | null;
  /** Jours où courir (0 = lundi … 6 = dimanche) ; vide = indifférent */
  days: number[];
  /** Jours possibles pour la sortie longue */
  longDays: number[];
  mode: PlanMode;
  /** Renforcement : un jour et une zone du corps par séance ; null = pas de renfo */
  strength: { day: number; focus: StrengthFocus }[] | null;
  /** Vision du plan, contraintes d'agenda */
  vision?: string;
  /** Gênes, blessures actuelles ou récentes */
  injuries?: string;
  /** Où courir : côtes, vallonné, montagne */
  terrain?: PlanTerrain;
  /** Objectifs secondaires inclus dans le plan */
  secondaries: GoalEvaluation[];
  /** Alertes de RunStat sur ces objectifs (core/plan-checks.ts) */
  checks: { level: 'warning' | 'info'; text: string }[];
}

/** Bloc à rendre par l'IA, relu par l'import (src/engine/plan/plan.ts) : à garder en phase avec parsePlanMarkdown */
export const PLAN_FORMAT = [
  '```runstat-plan',
  'date | type | nom | durée | distance | étapes | phase',
  '2026-11-17 | facile | Footing | 45 min | 8 km | 45\' Z2 | Foncier',
  '2026-11-19 | qualité | Fractionné 6 × 1000 m | 65 min | 11 km | 15\' Z1 + 6×(1000 m @ 4:10-4:15 / 2\' Z1) + 10\' Z1 | Foncier',
  '2026-11-20 | renfo | Renfo bas du corps | 30 min | - | - | Foncier',
  '2026-11-23 | longue | Sortie longue | 1 h 40 | 18 km | 1h40 @ FC 135-145 | Foncier',
  '```',
].join('\n');

/**
 * Bloc à rendre par l'IA pour une mise à jour du plan (export « Ajuster mon plan »), relu par l'import
 * (parsePlanMarkdown → `update`, `restDays`) : à garder en phase avec le parseur.
 */
export const PLAN_UPDATE_FORMAT = [
  '```runstat-plan-update',
  'date | type | nom | durée | distance | étapes | phase',
  '2026-11-19 | facile | Footing de reprise | 30 min | 5 km | 30\' Z1 | Foncier',
  '2026-11-20 | repos',
  '2026-11-21 | qualité | Fractionné allégé 4 × 1000 m | 55 min | 9 km | 15\' Z1 + 4×(1000 m @ 4:10-4:15 / 2\' Z1) + 10\' Z1 | Foncier',
  '```',
].join('\n');

/** Motifs proposés pour ajuster le plan */
export const ADJUST_REASONS = ['Malade', 'Blessure', 'Fatigue', 'Voyage', 'Semaine chargée', 'Autre'] as const;

export interface AiDoc {
  title: string;
  /** Nom de fichier proposé (sans caractère spécial) */
  filename: string;
  markdown: string;
  /** Estimation grossière du nombre de jetons (≈ 3,5 caractères par jeton en français) */
  tokens: number;
}

const DAY_MS = 86_400_000;
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);
const isoToday = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const INTRO =
  'Ce document est un export de RunStat, le tableau de bord d\'un coureur amateur qui te le confie pour en discuter. ' +
  'Les chiffres sont calculés à partir des données de sa montre ; les définitions sont dans le glossaire. ' +
  'Réponds en français, en le tutoyant, de façon concrète et chiffrée. Signale les données qui te paraissent douteuses ' +
  '(capteur cardio, GPS) au lieu de les interpréter, et pose des questions si une information importante manque.';

function slug(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'export';
}

/** Noms génériques, laissés tels quels : ce sont aussi des mots du texte (types de séance, titres) */
const GENERIC = new Set(['course', 'seuil', 'sortie', 'sortie longue', 'footing', 'endurance', 'fractionné', 'récupération', 'tempo', 'trail', 'running', 'course à pied', 'tapis', 'piste']);

/**
 * Les textes repris des calculs (notes des modèles, conseils, leçons) citent parfois une sortie par son nom libre, qui
 * peut contenir un prénom ou un lieu : il est remplacé par « une sortie », sauf pour les courses (nom d'épreuve ; pas une
 * sortie passée « course » à la main, dont le nom reste libre).
 */
export function scrubNames(text: string, input: AiInput): string {
  const names = new Set<string>();
  for (const a of input.acts) {
    const name = a.name?.trim();
    if (!name || name.length < 5 || a.result || (input.types.get(a.id) === 'race' && a.journal?.type !== 'race') || GENERIC.has(name.toLowerCase())) continue;
    names.add(name);
  }
  // Les plus longs d'abord : « Boucle du parc 2 » avant « Boucle du parc »
  for (const name of [...names].sort((x, y) => y.length - x.length)) {
    if (text.includes(name)) text = text.split(name).join('une sortie');
  }
  return text;
}

/** Assemble titre, présentation, glossaire, contenu et consigne */
function finish(doc: MdDoc, title: string, file: string, input: AiInput, prompt: string[], opts: AiOptions): AiDoc {
  const q = opts.question?.trim();
  const stop = stopNote(input, opts.health);
  const consigne = ['## Ce que j\'attends de toi', [...(stop ? [stop.ask] : []), ...prompt].map((p) => `- ${p}`).join('\n')];
  if (q) consigne.push('### Ma question', q);
  const markdown = [
    `# ${title}`,
    `> ${INTRO}`,
    `Export du ${isoToday(input.today)}, niveau de détail : ${opts.detail === 'full' ? 'complet' : 'résumé'}${opts.health ? '' : ' ; données de santé non partagées'}.`,
    stop && `## Ma situation\n\n${stop.fact}`,
    doc.glossary(),
    scrubNames(doc.body(), input),
    consigne.join('\n\n'),
  ].filter(Boolean).join('\n\n') + '\n';
  return { title, filename: `runstat-${file}-${isoToday(input.today)}.md`, markdown, tokens: Math.round(markdown.length / 3.5) };
}

// ---------------------------------------------------------------------------
// Une sortie
// ---------------------------------------------------------------------------

/** Nom affichable : l'épreuve pour une course déclarée, sinon le type (les noms libres peuvent contenir un prénom ou un lieu) */
function runTitle(a: Activity, input: AiInput): string {
  return a.result?.event ?? `${typeLabel(input.types.get(a.id))} ${KIND_LABEL[a.kind] === 'route' ? '' : `(${KIND_LABEL[a.kind]}) `}de ${n(a.distanceKm, 1)} km`.replace(/\s+/g, ' ');
}

/** Tours au km [distance m, temps s, FC, D+, D−, allure ajustée, puissance, cadence], regroupés en ~10 blocs en résumé */
function lapRows(a: Activity, full: boolean): { head: string[]; rows: (string | number | null)[][]; grouped: number } | null {
  const laps = a.km?.length ? a.km : a.splits?.map((t) => [1000, t]) ?? null;
  if (!laps?.length) return null;
  const size = full || laps.length <= 12 ? 1 : Math.ceil(laps.length / 10);
  const rows: (string | number | null)[][] = [];
  let km = 0;
  for (let i = 0; i < laps.length; i += size) {
    const g = laps.slice(i, i + size);
    const d = g.reduce((s, l) => s + l[0], 0);
    const t = g.reduce((s, l) => s + l[1], 0);
    const tw = (k: number) => {
      const xs = g.filter((l) => l[k] > 0);
      const T = xs.reduce((s, l) => s + l[1], 0);
      return T ? xs.reduce((s, l) => s + l[k] * l[1], 0) / T : null;
    };
    const dw = (k: number) => {
      const xs = g.filter((l) => l[k] > 0);
      const D = xs.reduce((s, l) => s + l[0], 0);
      return D ? xs.reduce((s, l) => s + l[k] * l[0], 0) / D : null;
    };
    const sum = (k: number) => (g.some((l) => l[k] != null) ? g.reduce((s, l) => s + (l[k] ?? 0), 0) : null);
    const from = km;
    km += d / 1000;
    rows.push([
      size === 1 ? n(km, 2) : `${n(from, 1)} → ${n(km, 1)}`, clock(t), pace(t / (d / 1000)), tw(2) ? n(tw(2)) : null,
      sum(3) !== null ? n(sum(3)) : null, sum(4) !== null ? n(sum(4)) : null, dw(5) ? pace(dw(5)) : null, tw(7) ? n(tw(7)) : null, tw(6) ? n(tw(6)) : null,
    ]);
  }
  const head = ['km', 'Temps', 'Allure', 'FC', 'D+', 'D−', 'Allure ajustée', 'Cadence', 'Puissance (W)'];
  // Colonnes toujours vides retirées (splits sans FC, pas de puissance…)
  const keep = head.map((_, j) => j < 3 || rows.some((r) => r[j] !== null));
  return { head: head.filter((_, j) => keep[j]), rows: rows.map((r) => r.filter((_, j) => keep[j])), grouped: size };
}

function runFacts(doc: MdDoc, a: Activity, input: AiInput): void {
  const dPlus = a.elevGain != null ? `${n(a.elevGain)} m D+${a.elevLoss != null ? ` / ${n(a.elevLoss)} m D−` : ''}` : null;
  const start = a.start ? new Date(a.start * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null;
  const ef = efficiency(a);
  doc.use('allure', 'types');
  doc.facts([
    ['Date', dayLabel(a.date) + (start ? `, départ ${start}` : '')],
    ['Type de séance', typeLabel(input.types.get(a.id))],
    ['Terrain', KIND_LABEL[a.kind]],
    ['Distance (montre)', `${n(a.distanceKm, 2)} km`],
    ['Durée', clock(a.durationSec)],
    ['Allure moyenne', `${pace(a.durationSec / a.distanceKm)} /km`],
    ['Dénivelé', dPlus],
    ['Km-effort', a.elevGain ? n(kmEffort(a), 1) : null],
    ['FC moyenne', a.avgHr ? `${a.avgHr} bpm (${n((a.avgHr / input.athlete.hrMax) * 100)} % de la FC max)` : null],
    ['FC max de la sortie', a.fit?.maxHr ? `${a.fit.maxHr} bpm` : null],
    ['Efficacité (EF)', ef ? n(ef, 2) : null],
    ['Cadence', a.cadence ? `${a.cadence} pas/min` : null],
    ['Longueur de foulée', a.stride ? `${n(a.stride, 2)} m` : null],
    ['Puissance', a.power ? `${a.power} W` : null],
    [input.caps.loadLabel, a.trainingLoad ? n(a.trainingLoad) : null],
    ['Effet d\'entraînement', input.caps.trainingEffect && a.aerobicTE != null ? `aérobie ${n(a.aerobicTE, 1)}, anaérobie ${n(a.anaerobicTE, 1)}${a.focus ? `, focus ${a.focus}` : ''}` : null],
    ['Météo', a.weather ? `${n(a.weather.temp)} °C, point de rosée ${n(a.weather.dew)} °C, humidité ${n(a.weather.rh)} %, vent ${n(a.weather.wind)} km/h` : null],
    ['Fichier seconde par seconde', a.fit ? 'oui' : 'non (moins de détails : pas de zones, de découplage ni de meilleurs efforts)'],
  ]);
  if (ef) doc.use('ef');
  if (a.trainingLoad) doc.use('charge');
  if (input.caps.trainingEffect && a.aerobicTE != null) doc.use('te');
  if (a.elevGain) doc.use('kmEffort');
}

function officialResult(doc: MdDoc, a: Activity): void {
  const r = a.result;
  if (!r) return;
  doc.h(3, 'Course officielle').use('gps');
  doc.facts([
    ['Épreuve', inline(r.event) + (r.course ? ` (${inline(r.course)})` : '')],
    ['Distance officielle', r.distanceKm ? `${n(r.distanceKm, 3)} km` : null],
    ['Temps officiel', r.officialSec ? clock(r.officialSec) : null],
    ['Classement', r.rank ? `${r.rank}${r.finishers ? ` / ${r.finishers}` : ''}` : null],
    ['Classement par sexe', r.sexRank ? `${r.sexRank}${r.sexCount ? ` / ${r.sexCount}` : ''}` : null],
    ['Catégorie', r.catRank ? `${r.category ?? ''} ${r.catRank}${r.catCount ? ` / ${r.catCount}` : ''}`.trim() : null],
  ]);
}

/** Séance structurée (au moins deux blocs de travail avec chrono de départ) : échauffement, blocs, récupérations, retour au calme */
function blockRows(a: Activity): (string | number | null)[][] | null {
  const bs = a.fit?.blocks;
  if (!bs || bs.length < 2 || bs.some((b) => b[5] == null)) return null;
  const totalM = a.distanceKm * 1000;
  const dist = (m: number) => (m < 1000 ? `${n(Math.round(m / 10) * 10)} m` : `${n(m / 1000, 2)} km`);
  const row = (label: string, m: number, s: number, hr: number | null | undefined) =>
    [label, dist(m), clock(s), m > 0 && s > 0 ? pace(s / (m / 1000)) : null, hr ? n(hr) : null];
  const rows: (string | number | null)[][] = [];
  const first = bs[0];
  if ((first[0] as number) > 0 || (first[5] as number) > 0) rows.push(row('Échauffement', first[0] as number, first[5] as number, null));
  bs.forEach((b, i) => {
    rows.push(row(`Bloc ${i + 1}`, b[1] as number, b[2] as number, b[4]));
    const next = bs[i + 1];
    if (next) {
      const m = (next[0] as number) - (b[0] as number) - (b[1] as number);
      const s = (next[5] as number) - (b[5] as number) - (b[2] as number);
      if (m > 0 || s > 0) rows.push(row('Récupération', Math.max(0, m), Math.max(0, s), null));
    }
  });
  const last = bs[bs.length - 1];
  const endM = (last[0] as number) + (last[1] as number);
  const endS = (last[5] as number) + (last[2] as number);
  if (totalM - endM > 30 || a.durationSec - endS > 15) rows.push(row('Retour au calme', Math.max(0, totalM - endM), Math.max(0, a.durationSec - endS), null));
  return rows;
}

function lapsSection(doc: MdDoc, a: Activity, opts: AiOptions): void {
  const blocks = blockRows(a);
  if (blocks) {
    doc.h(3, 'Déroulé de la séance (échauffement, blocs de travail, retour au calme)');
    doc.table(['Phase', 'Distance', 'Durée', 'Allure', 'FC'], blocks);
    return;
  }
  const laps = lapRows(a, opts.detail === 'full');
  if (!laps) return;
  doc.h(3, laps.grouped > 1 ? `Déroulé (par blocs de ${laps.grouped} km)` : 'Déroulé kilomètre par kilomètre');
  if (laps.head.includes('Allure ajustée')) doc.use('gap');
  doc.table(laps.head, laps.rows);
}

function intensitySection(doc: MdDoc, a: Activity, input: AiInput): void {
  const f = a.fit;
  if (!f) return;
  const total = f.zones3.reduce((s, x) => s + x, 0) || 1;
  const z5 = f.zones5.reduce((s, x) => s + x, 0) || 1;
  const [lt1, lt2] = thresholds(input.athlete);
  doc.h(3, 'Intensité').use('zones', 'decouplage');
  doc.facts([
    ['Temps par zone', `sous LT1 (< ${lt1} bpm) ${n((100 * f.zones3[0]) / total)} %, entre LT1 et LT2 ${n((100 * f.zones3[1]) / total)} %, au-dessus de LT2 (> ${lt2} bpm) ${n((100 * f.zones3[2]) / total)} %`],
    ['Zones en % de FC max', f.zones5.map((s, i) => `Z${i + 1} ${n((100 * s) / z5)} %`).join(', ')],
    ['TRIMP', n(f.trimp)],
    ['Découplage Pa:HR', f.decoupling != null ? `${n(f.decoupling, 1)} %` : null],
    ['Variabilité des tours', f.lapCv != null ? `${n(f.lapCv * 100)} % (au-delà de 12 % : séance fractionnée)` : null],
    ['Distance équivalent plat (GAP)', f.gapDistance ? `${n(f.gapDistance / 1000, 2)} km` : null],
  ]);
}

function durabilitySection(doc: MdDoc, a: Activity): void {
  const d = durability(a);
  if (!d) return;
  doc.h(3, 'Durabilité').use('durabilite');
  doc.facts([
    ['Perte d\'efficacité (dernier tiers / premier)', signedPct(d.efLoss)],
    ['Ralentissement de l\'allure ajustée', signedPct(d.paceFade)],
    ['Dérive de FC à allure égale', d.hrDrift != null ? `${n(d.hrDrift, 1)} bpm/h` : null],
    ['Début de la dégradation', d.onset != null ? `après ${hm(d.onset)}` : 'l\'efficacité a tenu'],
    ['Montée (m/h), 1re puis 2e moitié', d.climb ? `${n(d.climb[0])} → ${n(d.climb[1])}` : null],
    ['Descente (km/h), 1re puis 2e moitié', d.descent ? `${n(d.descent[0], 1)} → ${n(d.descent[1], 1)}` : null],
    ['Cadence, premier puis dernier tiers', d.cadence ? `${n(d.cadence[0])} → ${n(d.cadence[1])} pas/min` : null],
    ['Allure régulière', d.steady ? 'oui' : 'non (fin nettement plus rapide : comparaison faussée)'],
  ]);
  const w = wallAnalysis(a);
  if (w?.wall) {
    doc.p(`Mur détecté vers le km ${w.wallKm} : allure des 20 premiers km ${pace(w.basePace)} /km, pire tronçon de 5 km ${n((w.fade - 1) * 100)} % plus lent${w.potential ? ` ; sans le mur, environ ${clock(w.potential)}` : ''}.`);
  }
}

function effortsSection(doc: MdDoc, a: Activity, input: AiInput): void {
  if (!a.fit) return;
  const year = bestEfforts(input.acts.filter((x) => x.date <= a.date), parseDay(a.date), 365, false);
  const rows = Object.entries(a.fit.efforts)
    .filter(([, t]) => t)
    .map(([d, t]) => {
      const best = year.get(Number(d));
      return [distLabel(Number(d)), clock(t!), pace(t! / (Number(d) / 1000)), best?.activity.id === a.id ? 'oui' : best ? `non (${clock(best.time)})` : null];
    });
  if (!rows.length) return;
  doc.h(3, 'Meilleurs efforts dans cette sortie').use('efforts');
  doc.table(['Distance', 'Temps', 'Allure', 'Meilleur sur 12 mois ?'], rows);
}

function conditionsSection(doc: MdDoc, report: ConditionsReport | null): void {
  if (!report) return;
  doc.h(3, 'Coût des conditions').use('conditions');
  doc.table(['Facteur', 'Effet', 'Raison', 'Détail'], report.factors.map((f) => [f.label, signedPct(f.pct), f.cause, f.detail + (f.estimated ? ' (estimé)' : '')]));
  doc.p(`Effet total ${signedPct(report.totalPct)} ; en conditions standard : ${clock(report.standardSec)} soit ${pace(report.standardPace)} /km${report.estimated ? ' (estimation sans tracé)' : ''}.`);
}

function similarSection(doc: MdDoc, a: Activity, input: AiInput, opts: AiOptions): void {
  const xs = similarRuns(a, input, opts.detail === 'full' ? 8 : 4);
  if (!xs.length) return;
  doc.h(3, 'Sorties semblables des 6 mois précédents').use('ef');
  doc.p('Même type et même terrain, distance à ±25 %.');
  doc.table([...RUN_HEAD, 'EF'], [...xs, a].map((x) => {
    const row = runRow(x, input.types);
    if (x.id === a.id) row[0] = `**${row[0]} (cette sortie)**`;
    return [...row, efficiency(x) ? n(efficiency(x)!, 2) : null];
  }));
}

export function runExport(a: Activity, input: AiInput, opts: AiOptions, conditions: ConditionsReport | null): AiDoc {
  const doc = new MdDoc();
  const ref = parseDay(a.date);
  doc.h(2, 'La sortie');
  runFacts(doc, a, input);
  officialResult(doc, a);
  feelingSection(doc, a, opts);
  lapsSection(doc, a, opts);
  intensitySection(doc, a, input);
  durabilitySection(doc, a);
  runReviewSection(doc, a, input);
  runQualitiesSection(doc, a, input);
  effortsSection(doc, a, input);
  conditionsSection(doc, conditions);
  similarSection(doc, a, input, opts);
  const notes = notables(a, input.acts);
  if (notes.length) doc.h(3, 'À noter').list(notes);
  athleteSection(doc, input, opts);
  trainingSection(doc, input, opts, ref, 'Entraînement avant cette sortie');
  healthSection(doc, input, opts, ref);
  return finish(doc, `Analyse d'une sortie : ${runTitle(a, input)}, ${a.date}`, `sortie-${a.date}`, input, [
    'Analyse cette sortie : ce qui s\'est bien passé, ce qui pose question (gestion de l\'allure, cardio, dérive, conditions) et pourquoi.',
    'Situe-la dans mon entraînement des semaines précédentes et face aux sorties semblables.',
    'Termine par deux ou trois enseignements concrets pour mes prochaines séances.',
  ], opts);
}

// ---------------------------------------------------------------------------
// Un objectif
// ---------------------------------------------------------------------------

function goalFacts(doc: MdDoc, g: Goal, e: GoalEvaluation): void {
  doc.use('kmEffort');
  doc.facts([
    ['Course', inline(g.name)],
    ['Date', dayLabel(g.date) + (g.startTime ? `, départ ${g.startTime}` : '')],
    ['Dans', e.daysLeft > 0 ? `${e.daysLeft} jours` : e.daysLeft === 0 ? 'aujourd\'hui' : `passée depuis ${-e.daysLeft} jours`],
    ['Type', g.kind === 'trail' ? 'trail' : 'route'],
    ['Catégorie de calcul', e.category === 'ultra' ? 'ultra' : e.category === 'trail' ? 'trail' : 'route'],
    ['Distance', `${n(g.distanceKm, 2)} km`],
    ['Dénivelé', g.elevGain ? `${n(g.elevGain)} m D+ / ${n(g.elevLoss ?? g.elevGain)} m D−` : null],
    ['Km-effort', n(e.ke, 1)],
    ['Distance équivalent plat pour ce coureur', g.kind === 'trail' || g.elevGain ? `${n(e.effortKm, 1)} km` : null],
    ['Chrono visé', g.targetSec ? clock(g.targetSec) + (g.stretchSec ? ` (fourchette ambitieuse : ${clock(g.stretchSec)})` : '') : goalAim(g)],
    ['Profil du parcours', g.course ? `tracé GPX importé${g.course.waypoints?.length ? `, points de passage : ${g.course.waypoints.map((w) => `${inline(w.name)} km ${n(w.km, 1)}`).join(', ')}` : ''}` : 'pas de tracé : profil synthétique'],
    ['Prévision météo', g.forecast ? `${n(g.forecast.temp)} °C, point de rosée ${n(g.forecast.dew)} °C, vent ${n(g.forecast.wind)} km/h` : null],
  ]);
  if (g.kind === 'trail' || g.elevGain) doc.use('equivPlat');
}

function evaluationSection(doc: MdDoc, e: GoalEvaluation, opts: AiOptions, withModels: boolean): void {
  const g = e.goal;
  doc.h(2, 'Évaluation de RunStat').use('prediction');
  doc.facts([
    ['Niveau aujourd\'hui (consensus des modèles)', clock(e.base)],
    ['Entraînement d\'ici l\'affûtage', `${e.projection.factor < 1 ? '−' : '+'}${n(Math.abs(e.projection.factor - 1) * 100, 1)} % : ${e.projection.note}`],
    ['Niveau le jour J (chrono médian : une chance sur deux de faire mieux)', clock(e.predicted)],
    ['Intervalle à 80 %', `${clock(e.low)} – ${clock(e.high)}`],
    ['Confiance', e.probability !== null
      ? `${n(e.probability * 100)} % ${g.targetSec ? 'de passer sous l\'objectif' : `d'arriver avant la barrière de ${clock(g.cutoffSec!)}, abandons non comptés`} (${e.verdict.label.toLowerCase()})${e.withoutPlan?.probability != null ? `, ${n(e.withoutPlan.probability * 100)} % sans le plan` : ''}`
      : `pas de probabilité (finir, sans barrière horaire) ; préparation projetée : ${e.verdict.label.toLowerCase()}`],
    ['Probabilité du chrono ambitieux', e.stretchProbability !== null ? `${n(e.stretchProbability * 100)} % (${targetVerdict(e.stretchProbability).label.toLowerCase()})` : null],
    ['Préparation (critères pondérés)', `${n(e.readinessScore * 100)} % aujourd'hui, ${n(e.readinessProjected * 100)} % au début de l'affûtage${e.plannedPrep ? ' avec le plan' : ''}`],
    ['Incertitude (écart-type relatif)', `${n(e.sigma * 100, 1)} % (modèles ${n(e.uncertainty.models * 100, 1)} %, jour de course ${n(e.uncertainty.day * 100, 1)} %${e.uncertainty.extrapolation ? `, extrapolation ${n(e.uncertainty.extrapolation * 100, 1)} %` : ''}${e.uncertainty.projection ? `, projection ${n(e.uncertainty.projection * 100, 1)} %` : ''})`],
  ]);
  if (e.levers.length) doc.p(`Leviers (${e.probability !== null ? 'gain de confiance simulé' : 'du plus au moins utile, simulés'}) : ${e.levers.map((l) => inline(l.label) + (e.probability !== null ? ` (+${l.gain} pts)` : '')).join(' ; ')}.`);
  doc.use('preparation');
  doc.p(`Méthode : ${e.method}`);
  if (withModels && e.models.length) {
    doc.h(3, 'Modèles');
    doc.table(['Modèle', 'Temps', 'Poids', 'Note'], e.models.map((m) => [m.label, clock(m.seconds), n(m.weight, 2), m.note]));
    doc.p(`Consensus brut : ${clock(e.base)}.`);
  }
  // Sans la santé, ni l'ajustement « Récupération » (son signe et sa taille disent l'état de la VFC et de la FC de repos),
  // ni le critère, ni son conseil (sommeil)
  const adjustments = e.adjustments.filter((a) => opts.health || a.label !== 'Récupération');
  if (adjustments.length) {
    doc.h(3, 'Ajustements du jour J');
    doc.table(['Ajustement', 'Effet sur le temps', 'Détail'], adjustments.map((a) => [a.label, signedPct(a.pct), a.note]));
    doc.p(adjustments.length < e.adjustments.length ? 'Effet positif = plus lent. Un ajustement tiré des données de santé n\'est pas partagé.' : 'Effet positif = plus lent.');
  }
  const items = e.readiness.filter((r) => opts.health || r.label !== 'Récupération');
  const hidden = new Set(e.readiness.filter((r) => !items.includes(r)).map((r) => r.advice));
  if (items.length) {
    doc.h(3, 'Préparation, critère par critère');
    doc.table(['Critère', 'Aujourd\'hui', 'Repère', 'Score', 'Projeté', 'Poids'], items.map((r) => [r.label, r.value, r.target, n(r.score * 100), n(r.projected * 100), n(r.weight, 1)]));
  }
  const advice = [...e.advice, ...items.map((r) => r.advice)].filter((x, i, xs): x is string => !!x && !hidden.has(x) && xs.indexOf(x) === i);
  if (advice.length) doc.h(3, 'Conseils de RunStat').list(advice);
}

function referencesSection(doc: MdDoc, e: GoalEvaluation, opts: AiOptions): void {
  if (e.raceRefs.length) {
    doc.h(3, 'Courses de référence').use('gps');
    doc.table(['Date', 'Épreuve', 'Distance', 'Temps', 'Allure', '% FC max', 'Écart 2e − 1re moitié', 'Écart GPS', 'Chaleur'], e.raceRefs.map((r) => [
      r.activity.date, r.activity.result?.event ? inline(r.activity.result.event) : 'course', `${n(r.dist / 1000, 2)} km${r.effortKm ? ` (${n(r.effortKm, 1)} km éq. plat)` : ''}`,
      clock(r.activity.result?.officialSec ?? r.activity.durationSec), `${pace(r.pace)} /km${r.effortKm ? ' éq. plat' : ''}`, r.hrPct ? `${n(r.hrPct * 100)} %` : null,
      r.splitDiff !== null ? `${r.splitDiff > 0 ? '+' : '−'}${n(Math.abs(r.splitDiff))} s/km` : null, signedPct(r.gpsDrift * 100), r.heatPct ? signedPct(r.heatPct) : null,
    ]));
  }
  const p = e.progression;
  if (p && opts.detail === 'full') {
    doc.h(3, `Progression depuis la course du ${p.reference.date}`);
    doc.table(['Critère', 'Avant cette course', 'Aujourd\'hui', 'Effet', 'Note'], p.rows.map((r) => [r.label, r.before, r.now, r.factor !== null ? signedPct((r.factor - 1) * 100) : null, r.note]));
    doc.p(`Temps projeté : ${clock(p.projected)} (référence sans la chaleur ${clock(p.neutral)}, effet retenu ${signedPct((p.factor - 1) * 100)}).`);
  }
}

function strategySection(doc: MdDoc, e: GoalEvaluation, opts: AiOptions): void {
  const plan = e.plan;
  doc.h(2, 'Stratégie de course proposée par RunStat');
  if (plan.watch) {
    doc.use('gps').p(`Allure à lire sur la montre : ${pace(plan.watch.shown)} /km pour une allure réelle de ${pace(plan.watch.actual)} /km (écart GPS mesuré de ${signedPct(plan.watch.drift * 100)}, ${plan.watch.from}).`);
  }
  if (plan.segments.length) {
    const trail = plan.segments.some((s) => s.realisticSec);
    doc.table(
      trail ? ['Tronçon', 'km', 'D+ / D−', 'Durée (objectif)', 'Durée (probable)', 'Conseil'] : ['Tronçon', 'km', 'Allure (objectif)', 'Allure (probable)', 'Conseil'],
      plan.segments.map((s) => trail
        ? [s.label, `${n(s.from, 1)} → ${n(s.to, 1)}`, s.gain != null ? `${n(s.gain)} / ${n(s.loss)} m` : null, s.targetSec ? hm(s.targetSec) : null, hm(s.realisticSec), s.tip]
        : [s.label, `${n(s.from, 1)} → ${n(s.to, 1)}`, s.target ? pace(s.target) : null, pace(s.realistic), s.tip]),
    );
  }
  if (opts.detail === 'full' && plan.checkpoints.length) {
    doc.h(3, 'Temps de passage');
    doc.table(['km', 'Point', 'Objectif', 'Probable'], plan.checkpoints.map((c) => [n(c.km, 1), c.name ? inline(c.name) : null, c.target ? clock(c.target) : null, clock(c.realistic)]));
  }
  for (const b of plan.blocks) {
    if (opts.detail === 'summary' && !/allure|cardio|ravit|nutri/i.test(b.title)) continue;
    doc.h(3, b.title).list(opts.health ? b.items : (b.withoutWeight ?? b.items));
  }
}

export function goalExport(e: GoalEvaluation, input: AiInput, opts: AiOptions): AiDoc {
  const doc = new MdDoc();
  doc.h(2, 'L\'objectif');
  goalFacts(doc, e.goal, e);
  evaluationSection(doc, e, opts, true);
  referencesSection(doc, e, opts);
  strategySection(doc, e, opts);
  athleteSection(doc, input, opts);
  levelSection(doc, input, opts, input.today);
  trainingSection(doc, input, opts, input.today);
  healthSection(doc, input, opts, input.today);
  return finish(doc, `Objectif : ${inline(e.goal.name)} (${e.goal.date})`, `objectif-${slug(e.goal.name)}`, input, [
    'Donne-moi ton avis sur cet objectif : l\'évaluation de RunStat te paraît-elle réaliste, trop prudente ou trop optimiste, et pourquoi ?',
    'Dis-moi ce qui compte le plus d\'ici la course, compte tenu de mon entraînement actuel et du temps restant.',
    'Commente la stratégie de course proposée et ce que tu changerais.',
  ], opts);
}

// ---------------------------------------------------------------------------
// Plan d'entraînement vers un objectif
// ---------------------------------------------------------------------------

const days = (ds: number[]) => [...ds].sort().map((d) => WEEKDAYS[d].toLowerCase()).join(', ');

function requestSection(doc: MdDoc, main: GoalEvaluation, r: PlanRequest, health: boolean): void {
  if (r.secondaries.length) {
    doc.h(2, 'Objectifs secondaires à intégrer au plan');
    doc.table(
      ['Date', 'Épreuve', 'Distance', 'Dénivelé', 'Chrono visé', 'Niveau (médian)', 'Probabilité', 'Avant l\'objectif principal'],
      r.secondaries.map((s) => [
        s.goal.date, inline(s.goal.name), `${n(s.goal.distanceKm, 1)} km`, s.goal.elevGain ? `${n(s.goal.elevGain)} m D+` : null,
        goalAim(s.goal), clock(s.predicted), s.probability !== null ? `${n(s.probability * 100)} %` : null,
        `${n((parseDay(main.goal.date).getTime() - parseDay(s.goal.date).getTime()) / 604_800_000, 1)} semaines`,
      ]),
    );
  }
  if (r.checks.length) {
    doc.h(3, 'Alertes de RunStat sur ces objectifs');
    doc.list(r.checks.map((c) => `${c.level === 'warning' ? '⚠️ ' : ''}${c.text}`));
  }
  choicesSection(doc, r, health);
}

/** L'envoi dans la montre n'existe que pour COROS */
const sendNote = (input: AiInput) => (input.caps.corosFitness ? ', envoi dans la montre' : '');

function choicesSection(doc: MdDoc, r: Omit<PlanRequest, 'secondaries' | 'checks'>, health: boolean): void {
  doc.h(2, 'Mes choix pour le plan');
  const sessions = r.sessions ? (r.sessions.min === r.sessions.max ? String(r.sessions.min) : `${r.sessions.min} ou ${r.sessions.max} selon la semaine et la phase`) : null;
  doc.facts([
    ['Volume au plus fort du plan', r.volume ? (r.volume.max ? `${r.volume.min} à ${r.volume.max} km/semaine` : `${r.volume.min} km/semaine et plus`) : null],
    ['Séances de course par semaine', sessions],
    ['Jours où je peux courir', r.days.length ? days(r.days) : 'indifférent'],
    ['Jours possibles pour la sortie longue', r.longDays.length ? days(r.longDays) : null],
    ['Mode', r.mode === 'ambitious' ? 'ambitieux (plus de séances de qualité et des blocs un peu plus durs, tout en restant raisonnable)' : 'normal'],
    ['Renforcement', r.strength?.length ? r.strength.map((x) => `${WEEKDAYS[x.day].toLowerCase()} (${STRENGTH_LABELS[x.focus]})`).join(', ') : 'non'],
    ['Côte près de chez moi', r.terrain?.hill ? hillText(r.terrain) || HILL_LABELS[r.terrain.hill] : null],
    ['Terrain vallonné (coteaux)', r.terrain?.rolling ? ROLLING_LABELS[r.terrain.rolling] : null],
    ['Montagne', r.terrain?.mountain ? MOUNTAIN_LABELS[r.terrain.mountain] : null],
    ['Ma vision du plan, mes contraintes', r.vision?.trim() ? inline(r.vision) : null],
    ['Gênes, blessures actuelles ou récentes', r.injuries?.trim() ? inline(r.injuries) : health ? 'aucune signalée' : null],
  ]);
}

function habitsLine(input: AiInput, ref: Date): string | null {
  const recent = input.acts.filter((a) => {
    const age = daysBetween(parseDay(a.date), ref);
    return age >= 0 && age < 84;
  });
  if (!recent.length) return null;
  const days = weekdayStats(recent).filter((d) => d.count).sort((a, b) => b.count - a.count).map((d) => `${d.day.toLowerCase()} ${d.count}`);
  return `Jours de sortie sur les 12 dernières semaines : ${days.join(', ')}.`;
}

/**
 * Consigne de progression du volume : +10 % par semaine n'a pas de sens depuis un volume nul ou presque
 * (10 % de 0 = 0) : reprise par la durée des sorties d'abord.
 */
export function volumeRule(weekly: number): string {
  if (weekly < 5) {
    return `je pars de presque rien (${n(weekly, 1)} km/semaine en moyenne sur les 6 dernières semaines), donc la règle des +10 % par semaine ne s'applique pas encore : reprends par la durée (3 sorties de 20 à 30 min, en alternant marche et course si besoin), allonge de 5 à 10 min par semaine, et seulement une fois à 15-20 km/semaine augmente le volume d'environ 10 % par semaine ; prévois une semaine plus légère toutes les 3 ou 4 semaines.`;
  }
  return 'augmente le volume prudemment (pas plus de 10 % par semaine en général) et prévois une semaine plus légère toutes les 3 ou 4 semaines.';
}

export function planExport(e: GoalEvaluation, input: AiInput, opts: AiOptions, r: PlanRequest): AiDoc {
  const doc = new MdDoc();
  const g = e.goal;
  doc.h(2, 'L\'objectif');
  goalFacts(doc, g, e);
  evaluationSection(doc, e, opts, opts.detail === 'full');
  requestSection(doc, e, r, opts.health);
  athleteSection(doc, input, opts);
  levelSection(doc, input, opts, input.today, true);
  trainingSection(doc, input, { ...opts, detail: 'full' }, input.today);
  doc.p(habitsLine(input, input.today));
  followSection(doc, input.follow, opts.health);
  keySessions(doc, input, input.today, opts.detail === 'full' ? 12 : 6);
  const year = weeks(input.acts, input.types, input.today, 52);
  const peak = year.reduce((m, w) => (w.km > m.km ? w : m), year[0]);
  if (peak?.km) doc.p(`Plus grosse semaine des 12 derniers mois : ${n(peak.km, 1)} km (semaine du ${isoDay(peak.start)}).`);
  healthSection(doc, input, opts, input.today);
  const weeksLeft = Math.max(1, Math.ceil(e.daysLeft / 7));
  const start = isoDay(new Date(input.today.getFullYear(), input.today.getMonth(), input.today.getDate() + 1));
  const prompt = [
    `Propose-moi un plan d'entraînement de ${weeksLeft} semaine${weeksLeft > 1 ? 's' : ''}, du ${start} jusqu'à la course (${g.date}), qui part de mon volume actuel et respecte mes choix.`,
    'Explique d\'abord en quelques lignes la logique du plan (phases, progression du volume, séances clés, affûtage), puis donne un tableau par semaine : jour, séance, durée ou distance, allure ou FC cible, but de la séance.',
    `Utilise mes allures d'entraînement et mes seuils de FC ; ${volumeRule(currentWeekly(input.acts, input.today))}`,
    r.mode === 'ambitious'
      ? 'Mode ambitieux : jusqu\'à deux séances de qualité par semaine en période de développement, des blocs spécifiques un peu plus longs ; garde au moins un jour facile entre deux séances dures et ne dépasse pas mes choix de volume.'
      : 'Mode normal : une séance de qualité par semaine, deux au plus en période de développement.',
  ];
  prompt.push(...terrainPrompt(r.terrain, g.kind === 'trail'));
  if (r.secondaries.length) prompt.push('Intègre les objectifs secondaires (allègement avant, récupération après) et dis-moi franchement s\'ils te semblent trop durs, trop rapprochés ou incohérents avec la préparation, en t\'appuyant sur les alertes de RunStat ; propose comment les courir (à fond, en séance, ou à éviter).');
  if (r.strength?.length) prompt.push('Place le renforcement aux jours indiqués, avec 4 à 6 exercices adaptés au coureur pour chaque zone du corps, et loin des séances de qualité les plus dures quand c\'est possible.');
  prompt.push(
    'Indique les séances qui me diront si l\'objectif reste réaliste, et ce qu\'il faudrait ajuster si je rate une semaine.',
    'Termine OBLIGATOIREMENT par le plan complet dans un bloc de code `runstat-plan`, une ligne par séance (pas de ligne pour les jours de repos), colonnes séparées par « | » dans cet ordre : date (AAAA-MM-JJ) | type (facile, qualité, longue, course, renfo, autre) | nom court | durée (« 45 min », « 1 h 40 ») | distance (« 11 km » ou « - ») | étapes | phase. Étapes : morceaux reliés par « + », chacun une durée (« 15\' ») ou une distance (« 1000 m », « 3 km ») suivie de l\'intensité : zone Z1 à Z5 de la montre, allure « @ 4:10-4:15 » (min/km) ou FC « @ FC 140-150 » ; les répétitions s\'écrivent « 6×(1000 m @ 4:10-4:15 / 2\' Z1) ». Mets les objectifs secondaires et la course en type « course ». Ce bloc sera relu par RunStat (indice de confiance, séance du jour' + sendNote(input) + ') : respecte exactement ce format, par exemple :',
  );
  const out = finish(doc, `Plan d'entraînement : ${inline(g.name)} (${g.date})`, `plan-${slug(g.name)}`, input, prompt, opts);
  const markdown = out.markdown.replace('### Ma question', `${PLAN_FORMAT}\n\n### Ma question`);
  const withFormat = markdown.includes(PLAN_FORMAT) ? markdown : markdown.trimEnd() + '\n\n' + PLAN_FORMAT + '\n';
  return { ...out, markdown: withFormat, tokens: Math.round(withFormat.length / 3.5) };
}

// ---------------------------------------------------------------------------
// Ajuster le plan en cours
// ---------------------------------------------------------------------------

const KIND_WORD: Record<PlanKind, string> = { easy: 'facile', quality: 'qualité', long: 'longue', race: 'course', strength: 'renfo', other: 'autre' };
const KIND_FR: Record<PlanKind, string> = { easy: 'facile', quality: 'qualité', long: 'sortie longue', race: 'course', strength: 'renfo', other: 'autre' };

/** Une séance au format des lignes du plan (`PLAN_FORMAT`), relisible par l'import */
export function planLine(s: PlanSession): string {
  const cell = (x: string) => inline(x).replace(/\|/g, '/');
  const min = s.durationMin;
  const dur = min ? (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`) : '-';
  return [s.date, KIND_WORD[s.kind], cell(s.name), dur, s.distanceKm ? `${n(s.distanceKm, 1)} km` : '-', s.steps ? cell(s.steps) : '-', s.phase ? cell(s.phase) : '-'].join(' | ');
}

/** Contenu d'une journée prévue : « qualité 65 min 11 km » */
function plannedText(ss: PlanSession[]): string {
  return ss.map((s) => `${KIND_FR[s.kind]}${s.durationMin ? ` ${hm(s.durationMin * 60)}` : ''}${s.distanceKm ? ` ${n(s.distanceKm, 1)} km` : ''}`).join(' + ');
}

/**
 * Export « Ajuster mon plan » : le plan d'aujourd'hui à la fin au format des lignes du plan, les quatre dernières semaines
 * (prévu face au fait, semaine par semaine puis jour par jour), la santé si cochée, le motif et le texte libre. L'IA ne rend
 * que les jours modifiés (bloc `runstat-plan-update`). Sans nom de sortie : le type et les chiffres seulement.
 */
export function planAdjustExport(name: string, plan: TrainingPlan, input: AiInput, opts: AiOptions): AiDoc {
  const doc = new MdDoc();
  const todayIso = isoDay(input.today);
  const upcoming = plan.sessions.filter((s) => s.date >= todayIso);
  const past = plan.sessions.filter((s) => s.date < todayIso);
  const last = plan.sessions.at(-1)?.date;
  doc.h(2, 'Mon plan');
  doc.facts([
    ['Plan', inline(name)],
    ['Jusqu\'au', last],
    ['Séances à venir', `${upcoming.length} (dont ${upcoming.filter((s) => s.kind === 'strength').length} de renfo)`],
    ['Motif de la mise à jour', opts.reason ? opts.reason.toLowerCase() : null],
  ]);
  doc.h(3, `Séances à venir, du ${todayIso} à la fin (format du plan)`);
  doc.p(upcoming.length ? ['```', 'date | type | nom | durée | distance | étapes | phase', ...upcoming.map(planLine), '```'].join('\n') : 'Plus aucune séance prévue à partir d\'aujourd\'hui.');

  // Quatre dernières semaines : séances prévues et sorties faites
  const weekRows = weeks(input.acts, input.types, input.today, 4);
  const from = isoDay(weekRows[0].start);
  doc.h(2, 'Prévu et fait, 4 dernières semaines').use('types');
  const sum = (ss: PlanSession[]) => ({ n: ss.filter((s) => s.kind !== 'strength').length, km: ss.reduce((t, s) => t + (s.kind === 'strength' ? 0 : s.distanceKm ?? 0), 0), sec: ss.reduce((t, s) => t + (s.kind === 'strength' ? 0 : (s.durationMin ?? 0) * 60), 0) });
  doc.table(
    ['Semaine du', 'Séances prévues', 'km prévus', 'Durée prévue', 'Sorties faites', 'km faits', 'Durée faite'],
    weekRows.map((w) => {
      const a = isoDay(w.start);
      const b = isoDay(addDays(w.start, 6));
      const p = sum(past.concat(upcoming).filter((s) => s.date >= a && s.date <= b && s.date <= todayIso));
      return [a, p.n || null, p.km ? n(p.km, 1) : null, p.sec ? hm(p.sec) : null, w.count || null, w.km ? n(w.km, 1) : null, w.sec ? hm(w.sec) : null];
    }),
  );
  doc.p('Les km et durées prévus ne comptent que les séances qui les indiquent ; le renfo n\'est pas compté. La semaine en cours s\'arrête à aujourd\'hui.');
  const byDay = new Map<string, { planned: PlanSession[]; done: Activity[] }>();
  const slot = (d: string) => byDay.get(d) ?? byDay.set(d, { planned: [], done: [] }).get(d)!;
  for (const s of plan.sessions) if (s.date >= from && s.date <= todayIso) slot(s.date).planned.push(s);
  for (const a of input.acts) if (a.date >= from && a.date <= todayIso) slot(a.date).done.push(a);
  const rows = [...byDay.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([d, v]) => [
    dayLabel(d),
    plannedText(v.planned) || null,
    v.done.map((a) => `${typeLabel(input.types.get(a.id))} ${n(a.distanceKm, 1)} km ${hm(a.durationSec)}`).join(' + ') || null,
  ]);
  doc.h(3, 'Jour par jour');
  doc.table(['Jour', 'Prévu', 'Fait'], rows);
  if (!rows.length) doc.p('Aucune séance prévue ni sortie sur ces quatre semaines.');
  doc.p(input.follow
    ? 'Ce tableau compare les jours ; le suivi ci-dessous associe chaque séance à la sortie qui la réalise, même faite un autre jour de la semaine.'
    : 'Le rapprochement est fait par jour seulement : une séance faite un autre jour apparaît comme manquée puis comme sortie en plus.');
  followSection(doc, input.follow, opts.health);

  athleteSection(doc, input, opts);
  healthSection(doc, input, opts, input.today);

  const prompt = [
    `Ajuste mon plan à partir d'aujourd'hui (${todayIso})${opts.reason ? ` : motif « ${opts.reason.toLowerCase()} »` : ''}. Tiens compte de ce que j'ai vraiment fait ces quatre dernières semaines, pas seulement de ce qui était prévu, et de ma question s'il y en a une.`,
    'Explique en quelques lignes ce que tu changes et pourquoi, jour par jour. Garde la logique du plan (phases, séances clés, affûtage) et ne change que ce qui est utile ; ne touche pas aux jours passés.',
    'Si je suis malade ou blessé, ne programme pas de qualité tant que je ne suis pas rétabli et reprends progressivement ; si je dois alléger ou décaler une semaine, rends le volume ensuite sans rattraper d\'un coup.',
    'Termine OBLIGATOIREMENT par un bloc de code `runstat-plan-update` qui contient SEULEMENT les jours que tu modifies : pour chaque jour modifié, une ligne par séance (mêmes colonnes que le plan : date AAAA-MM-JJ | type (facile, qualité, longue, course, renfo, autre) | nom court | durée (« 45 min », « 1 h 40 ») | distance (« 11 km » ou « - ») | étapes | phase), ou une ligne « date | repos » pour vider un jour. Les jours que tu ne cites pas restent comme dans mon plan. Ne renvoie pas le plan entier. Ce bloc sera relu par RunStat : respecte exactement ce format, par exemple :',
  ];
  const out = finish(doc, `Ajuster mon plan : ${inline(name)}`, `ajuster-${slug(name)}`, input, prompt, opts);
  const markdown = out.markdown.includes('### Ma question')
    ? out.markdown.replace('### Ma question', `${PLAN_UPDATE_FORMAT}\n\n### Ma question`)
    : out.markdown.trimEnd() + '\n\n' + PLAN_UPDATE_FORMAT + '\n';
  return { ...out, markdown, tokens: Math.round(markdown.length / 3.5) };
}

// ---------------------------------------------------------------------------
// Cycle d'entraînement sans course
// ---------------------------------------------------------------------------

/** Bilan d'un cycle terminé, donné à l'IA pour préparer le suivant */
export interface CycleBilan {
  name: string;
  focus: string;
  start: string;
  end: string;
  done: number;
  planned: number;
  doneKm: number;
  plannedKm: number;
  test: { label: string; time: number | null; predicted: number | null } | null;
  ef: { before: number | null; now: number | null };
  vdot: { before: number | null; now: number | null };
}

export interface CycleRequest extends Omit<PlanRequest, 'secondaries' | 'checks'> {
  cycle: { name: string; focusLabel: string; focusPrompt: string; start: string; weeks: number; trail?: boolean };
  /** Test chronométré la dernière semaine */
  test: { km: number; date: string; predicted: number | null } | null;
  previous: CycleBilan | null;
}

export function cycleExport(input: AiInput, opts: AiOptions, r: CycleRequest): AiDoc {
  const doc = new MdDoc();
  const c = r.cycle;
  const end = isoDay(new Date(parseDay(c.start).getFullYear(), parseDay(c.start).getMonth(), parseDay(c.start).getDate() + c.weeks * 7 - 1));
  doc.h(2, 'Le cycle');
  doc.facts([
    ['But', c.focusLabel],
    ['Dates', `du ${c.start} au ${end} (${c.weeks} semaines)`],
    ['Test de fin de cycle', r.test ? `${n(r.test.km, 0)} km chronométré le ${r.test.date}${r.test.predicted ? ` (chrono probable aujourd'hui : ${clock(r.test.predicted)})` : ''}` : 'aucun'],
  ]);
  if (r.previous) {
    const b = r.previous;
    doc.h(2, 'Bilan du cycle précédent');
    doc.facts([
      ['Cycle', `${inline(b.name)} (${b.focus}), du ${b.start} au ${b.end}`],
      ['Séances faites', `${b.done} sur ${b.planned} prévues`],
      ['Volume', `${n(b.doneKm)} km faits pour ${n(b.plannedKm)} km prévus`],
      ['Test', b.test ? `${b.test.label} : ${b.test.time ? clock(b.test.time) : 'pas de sortie trouvée'}${b.test.predicted ? ` (prédit ${clock(b.test.predicted)})` : ''}` : null],
      ['Efficacité (EF) des sorties faciles', b.ef.before && b.ef.now ? `${n(b.ef.before, 2)} → ${n(b.ef.now, 2)}` : null],
      ['VDOT', b.vdot.before && b.vdot.now ? `${n(b.vdot.before, 1)} → ${n(b.vdot.now, 1)}` : null],
    ]);
  }
  choicesSection(doc, r, opts.health);
  athleteSection(doc, input, opts);
  levelSection(doc, input, opts, input.today, true);
  trainingSection(doc, input, { ...opts, detail: 'full' }, input.today);
  doc.p(habitsLine(input, input.today));
  keySessions(doc, input, input.today, opts.detail === 'full' ? 12 : 6);
  healthSection(doc, input, opts, input.today);
  const prompt = [
    `Propose-moi un cycle d'entraînement de ${c.weeks} semaines, du ${c.start} au ${end}, sans course à préparer, qui part de mon volume actuel et respecte mes choix.`,
    c.focusPrompt,
    'Explique d\'abord en quelques lignes la logique du cycle (progression, séances clés, semaines allégées), puis donne un tableau par semaine : jour, séance, durée ou distance, allure ou FC cible, but de la séance.',
    `Utilise mes allures d'entraînement et mes seuils de FC ; ${volumeRule(currentWeekly(input.acts, input.today))}`,
    r.mode === 'ambitious'
      ? 'Mode ambitieux : un peu plus de qualité et des blocs un peu plus durs, en gardant au moins un jour facile entre deux séances dures et sans dépasser mes choix de volume.'
      : 'Mode normal : une séance de qualité par semaine au plus, deux seulement si le but le demande.',
  ];
  prompt.push(...terrainPrompt(r.terrain, !!c.trail));
  if (r.test) prompt.push(`Termine par le test de ${n(r.test.km, 0)} km chronométré le ${r.test.date} (type « course ») : allège les jours d'avant et indique comment le courir.`);
  if (r.previous) prompt.push('Appuie-toi sur le bilan du cycle précédent : dis ce qui a marché, ce qui n\'a pas été tenu, et adapte la charge en conséquence.');
  if (r.strength?.length) prompt.push('Place le renforcement aux jours indiqués, avec 4 à 6 exercices adaptés au coureur pour chaque zone du corps, et loin des séances de qualité les plus dures quand c\'est possible.');
  prompt.push(
    'Termine OBLIGATOIREMENT par le plan complet dans un bloc de code `runstat-plan`, une ligne par séance (pas de ligne pour les jours de repos), colonnes séparées par « | » dans cet ordre : date (AAAA-MM-JJ) | type (facile, qualité, longue, course, renfo, autre) | nom court | durée (« 45 min », « 1 h 40 ») | distance (« 11 km » ou « - ») | étapes | phase. Étapes : morceaux reliés par « + », chacun une durée (« 15\' ») ou une distance (« 1000 m », « 3 km ») suivie de l\'intensité : zone Z1 à Z5 de la montre, allure « @ 4:10-4:15 » (min/km) ou FC « @ FC 140-150 » ; les répétitions s\'écrivent « 6×(1000 m @ 4:10-4:15 / 2\' Z1) ». Ce bloc sera relu par RunStat (suivi, séance du jour' + sendNote(input) + ') : respecte exactement ce format, par exemple :',
  );
  const out = finish(doc, `Cycle d'entraînement : ${c.focusLabel.toLowerCase()} (${c.start})`, `cycle-${slug(c.focusLabel)}`, input, prompt, opts);
  const markdown = out.markdown.includes('### Ma question')
    ? out.markdown.replace('### Ma question', `${PLAN_FORMAT}\n\n### Ma question`)
    : out.markdown.trimEnd() + '\n\n' + PLAN_FORMAT + '\n';
  return { ...out, markdown, tokens: Math.round(markdown.length / 3.5) };
}

// ---------------------------------------------------------------------------
// Bilan d'une course passée
// ---------------------------------------------------------------------------

export function debriefExport(e: GoalEvaluation, d: RaceDebrief, input: AiInput, opts: AiOptions, conditions: ConditionsReport | null): AiDoc {
  const doc = new MdDoc();
  const g = e.goal;
  const a = d.activity;
  doc.h(2, 'La course').use('gps', 'allure');
  goalFacts(doc, g, e);
  doc.h(2, 'Résultat');
  doc.facts([
    ['Temps', `${clock(d.official)}${d.fromChip ? ' (officiel)' : ' (montre)'}, ${pace(d.pace)} /km`],
    ['Face à l\'objectif', d.targetGap !== null ? `${d.targetGap > 0 ? '+' : '−'}${clock(Math.abs(d.targetGap))}` : null],
    ['Face à la prédiction de la veille', `${d.predictedGap > 0 ? '+' : '−'}${clock(Math.abs(d.predictedGap))} (prédiction ${clock(e.predicted)})`],
    ['Probabilité de l\'objectif la veille', d.probability !== null ? `${n(d.probability * 100)} %` : null],
    ['Part des scénarios de la veille plus lents que le résultat', `${n(d.beatShare * 100)} %`],
    ['Écart GPS', signedPct(d.gpsDrift * 100)],
    ['Moitiés', d.halves ? `${clock(d.halves[0])} puis ${clock(d.halves[1])}` : null],
    ['Tiers', d.thirds ? d.thirds.map(clock).join(', ') : null],
    ['Précédente édition', d.previous ? `${clock(d.previous.seconds)} (${d.previous.date})` : null],
    ['VDOT de la course', n(d.vdot, 1)],
    ['Équivalences (Daniels)', d.equivalents.map((x) => `${x.label} ${clock(x.seconds)}`).join(', ')],
    ['Gels pris (km)', g.debrief?.gelsKm?.length ? g.debrief.gelsKm.map((k) => n(k, 1)).join(', ') : null],
  ]);
  doc.use('prediction', 'vdot');
  officialResult(doc, a);
  if (g.debrief?.notes?.length) doc.h(3, 'Mes notes sur la course').list(g.debrief.notes.map(inline));
  feelingSection(doc, a, opts);

  if (opts.detail === 'full' && d.kms.length) {
    doc.h(3, 'Kilomètre par kilomètre face au plan de la veille');
    doc.table(['km', 'Allure montre', 'Allure réelle', 'FC', 'Cadence', 'Plan objectif', 'Plan probable', 'Écart cumulé (objectif)', 'Écart cumulé (probable)', 'Gel'], d.kms.map((k) => [
      k.km, pace(k.watchPace), pace(k.realPace), k.hr ? `${k.hr}${k.hrDoubtful ? ' (douteuse)' : ''}` : null, k.cadence ? n(k.cadence) : null,
      k.targetPace ? pace(k.targetPace) : null, pace(k.predictedPace), k.vsTarget !== null ? `${k.vsTarget > 0 ? '+' : '−'}${n(Math.abs(k.vsTarget))} s` : null,
      `${k.vsPredicted > 0 ? '+' : '−'}${n(Math.abs(k.vsPredicted))} s`, k.gel ? 'oui' : null,
    ]));
    doc.p('Écart cumulé positif = en retard sur le plan.');
  }
  if (d.segments.length) {
    doc.h(3, 'Par tronçon');
    doc.table(['Tronçon', 'km', 'Allure visée', 'Allure probable', 'Allure réelle'], d.segments.map((s) => [s.label, `${n(s.from, 1)} → ${n(s.to, 1)}`, s.target ? pace(s.target) : null, pace(s.predicted), pace(s.actual)]));
  }
  if (d.models.length) {
    doc.h(3, 'Les modèles de la veille face au résultat');
    doc.table(['Modèle', 'Prédiction', 'Écart', 'Note'], d.models.map((m) => [m.label, clock(m.seconds), signedPct(m.error * 100), m.note]));
    doc.p('Écart positif = le modèle était trop lent.');
  }
  intensitySection(doc, a, input);
  durabilitySection(doc, a);
  conditionsSection(doc, conditions);
  for (const b of d.blocks) doc.h(3, b.title).list(b.items);
  if (d.lessons.length) doc.h(3, 'Leçons tirées par RunStat').list(d.lessons);
  athleteSection(doc, input, opts);
  trainingSection(doc, input, opts, parseDay(a.date), 'Entraînement avant la course');
  healthSection(doc, input, opts, parseDay(a.date));
  return finish(doc, `Bilan de course : ${inline(g.name)} (${g.date})`, `bilan-${slug(g.name)}`, input, [
    'Fais le bilan de cette course : gestion de l\'allure, cardio, ravitaillement, conditions, et où j\'ai gagné ou perdu du temps.',
    'Dis-moi si ma préparation (les semaines d\'avant) expliquait ce résultat.',
    'Donne-moi les trois leçons les plus utiles pour ma prochaine course, et ce que je devrais travailler en priorité.',
  ], opts);
}

// ---------------------------------------------------------------------------
// Profil du coureur
// ---------------------------------------------------------------------------

export function profileExport(input: AiInput, opts: AiOptions, matrix: RunnerMatrix | null, goals: GoalEvaluation[]): AiDoc {
  const doc = new MdDoc();
  const { acts, today } = input;
  athleteSection(doc, input, opts);
  levelSection(doc, input, opts, today, true);

  // Records : meilleur effort de tous les temps et des 12 derniers mois
  const recent = acts.filter((a) => daysBetween(parseDay(a.date), today) <= 365);
  const rows = EFFORT_DISTANCES.filter((e) => e.m >= 1000).map((e) => {
    const all = topEfforts(acts, e, 1)[0];
    const year = topEfforts(recent, e, 1)[0];
    return all ? [e.label, clock(all.time), all.activity.date, year ? clock(year.time) : null, year ? year.activity.date : null] : null;
  }).filter((r): r is (string | null)[] => r !== null);
  if (rows.length) {
    doc.h(2, 'Records').use('efforts');
    doc.table(['Distance', 'Record', 'Date', 'Meilleur sur 12 mois', 'Date'], rows);
  }

  if (matrix) {
    if (!opts.health) matrix = withoutHealth(matrix);
    doc.h(2, 'Profil Runner Matrix').use('matrix');
    doc.table(['Branche', 'Score aujourd\'hui', 'Il y a 6 mois', '% mondial', 'Fiabilité', 'Ce qu\'elle mesure'], matrix.branches.map((b) => [
      b.label, b.score !== null ? n(b.score) : null, b.scoreThen !== null ? n(b.scoreThen) : null, b.abs !== null ? `${n(b.abs)} %` : null, b.confidence, b.text,
    ]));
    if (opts.detail === 'full') {
      const metrics = matrix.branches.flatMap((b) => b.metrics.map((m) => [b.label, m.def.label, m.score !== null ? n(m.score) : null, m.scoreThen !== null ? n(m.scoreThen) : null, m.n]));
      doc.h(3, 'Détail des métriques');
      doc.table(['Branche', 'Métrique', 'Score', 'Il y a 6 mois', 'Échantillons'], metrics);
    }
  }

  qualityLevelsSection(doc, input);

  const dur = durabilitySummary(acts, today, 365, (a) => ['interval', 'tempo', 'race'].includes(input.types.get(a.id) ?? ''));
  if (dur.road || dur.trail) {
    doc.h(2, 'Durabilité sur 12 mois').use('durabilite');
    doc.facts([
      ['Route', dur.road ? `perte d'efficacité médiane ${signedPct(dur.road.median)} (${dur.road.n} sorties), ${signedPct(dur.road.perHour)} par heure de plus` : null],
      ['Trail', dur.trail ? `perte d'efficacité médiane ${signedPct(dur.trail.median)} (${dur.trail.n} sorties), ${signedPct(dur.trail.perHour)} par heure de plus` : null],
      ['Dérive de FC médiane', dur.hrDrift !== null ? `${n(dur.hrDrift, 1)} bpm/h` : null],
      ['Tendance sur les sorties de plus de 1 h 30', dur.trend !== null ? `${dur.trend > 0 ? '+' : '−'}${n(Math.abs(dur.trend), 1)} point par mois (${dur.trend > 0 ? 'se dégrade' : 's\'améliore'})` : null],
    ]);
  }

  followSection(doc, input.follow, opts.health);

  // Habitudes et volume par année
  doc.h(2, 'Habitudes');
  const byYear = new Map<number, { km: number; count: number; elev: number }>();
  for (const a of acts) {
    const y = Number(a.date.slice(0, 4));
    const v = byYear.get(y) ?? { km: 0, count: 0, elev: 0 };
    v.km += a.distanceKm; v.count++; v.elev += a.elevGain ?? 0;
    byYear.set(y, v);
  }
  doc.table(['Année', 'Sorties', 'km', 'D+ (m)'], [...byYear.entries()].sort((x, y) => x[0] - y[0]).map(([y, v]) => [y, v.count, n(v.km), n(v.elev)]));
  const terrain = new Map<string, number>();
  for (const a of recent) terrain.set(KIND_LABEL[a.kind], (terrain.get(KIND_LABEL[a.kind]) ?? 0) + 1);
  doc.list([
    recent.length ? `Terrain sur 12 mois : ${[...terrain.entries()].sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k} ${c}`).join(', ')}.` : null,
    recent.length ? `Moments de la journée sur 12 mois : ${daytimeStats(recent).filter((d) => d.count).map((d) => `${d.label.toLowerCase()} ${d.count}`).join(', ')}.` : null,
    habitsLine(input, today),
  ]);

  const upcoming = goals.filter((x) => x.daysLeft >= 0 && !x.result);
  const past = goals.filter((x) => x.daysLeft < 0 || x.result).slice(0, opts.detail === 'full' ? 10 : 4);
  if (upcoming.length || past.length) {
    doc.h(2, 'Objectifs').use('prediction');
    doc.table(['Course', 'Date', 'Distance', 'Objectif', 'Prédiction / résultat'], [...upcoming, ...past].map((x) => [
      inline(x.goal.name), x.goal.date, `${n(x.goal.distanceKm, 1)} km${x.goal.elevGain ? `, ${n(x.goal.elevGain)} m D+` : ''}`,
      goalAim(x.goal),
      x.result ? `résultat ${clock(x.goal.debrief?.chipSec ?? x.result.result?.officialSec ?? x.result.durationSec)}` : `niveau ${clock(x.predicted)} le jour J, ${confidencePhrase(x)}`,
    ]));
  }
  trainingSection(doc, input, opts, today);
  healthSection(doc, input, opts, today);
  return finish(doc, 'Profil du coureur', 'profil', input, [
    'Dresse mon profil de coureur : mes points forts, mes points faibles et le type d\'épreuves qui me correspond.',
    'Dis-moi ce qui limite le plus ma progression aujourd\'hui, et les deux ou trois priorités d\'entraînement des prochains mois.',
    'Appuie-toi sur les chiffres, et dis-moi si certains te paraissent incohérents.',
  ], opts);
}
