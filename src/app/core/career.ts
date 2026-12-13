import type { CardCareerYear } from '../../engine/social/card';
import { FFA_DISTANCE_LABELS } from './ffa';
import { clock, num } from './format';

/** Une ligne de la comparaison à ancienneté égale ; `lead` : -1 moi devant, 1 l'ami, 0 égalité ou donnée manquante */
export interface CareerRow {
  label: string;
  mine: string;
  theirs: string;
  lead: -1 | 0 | 1;
}
export interface CareerBlock {
  title: string;
  rows: CareerRow[];
}

const EFFORT_LABELS: Record<number, string> = { 1000: '1 km', 5000: '5 km', 10000: '10 km', 21097: 'Semi-marathon', 42195: 'Marathon' };

/** Années de pratique que les deux ont vécues en entier (la dernière, en cours, est proposée seulement si les deux l'ont) */
export function commonYears(mine: CardCareerYear[] | undefined, theirs: CardCareerYear[] | undefined): number[] {
  if (!mine?.length || !theirs?.length) return [];
  const have = new Set(theirs.map((y) => y.n));
  return mine.filter((y) => have.has(y.n)).map((y) => y.n);
}

const leadOf = (a: number | undefined, b: number | undefined, lowerIsBetter: boolean): -1 | 0 | 1 => {
  if (a == null || b == null || a === b) return 0;
  return (a < b) === lowerIsBetter ? -1 : 1;
};

/** Année n de chacun, côte à côte : volume (plus = devant) puis chronos (moins = devant), sur les distances que les deux ont */
export function compareYear(mine: CardCareerYear[] | undefined, theirs: CardCareerYear[] | undefined, n: number): CareerBlock[] {
  const a = mine?.find((y) => y.n === n), b = theirs?.find((y) => y.n === n);
  if (!a || !b) return [];
  const amount = (label: string, x: number, y: number, fmt: (v: number) => string): CareerRow => ({ label, mine: fmt(x), theirs: fmt(y), lead: leadOf(x, y, false) });
  const blocks: CareerBlock[] = [
    {
      title: 'Volume',
      rows: [
        amount('Kilomètres', a.km, b.km, (v) => `${num(v, 0)} km`),
        amount('Sorties', a.runs, b.runs, (v) => num(v, 0)),
        amount('Temps de course', a.min, b.min, (v) => `${num(v / 60, 0)} h`),
        amount('Dénivelé +', a.dplus, b.dplus, (v) => `${num(v, 0)} m`),
        amount('Km par sortie', a.runs ? a.km / a.runs : 0, b.runs ? b.km / b.runs : 0, (v) => `${num(v, 1)} km`),
      ],
    },
  ];
  const times = (title: string, xs: { distM: number; sec: number }[], ys: { distM: number; sec: number }[], label: (d: number) => string) => {
    const dists = [...new Set([...xs, ...ys].map((t) => t.distM))].sort((p, q) => p - q);
    const rows = dists.map((d): CareerRow => {
      const x = xs.find((t) => t.distM === d)?.sec, y = ys.find((t) => t.distM === d)?.sec;
      return { label: label(d), mine: x == null ? '–' : clock(x), theirs: y == null ? '–' : clock(y), lead: leadOf(x, y, true) };
    });
    if (rows.length) blocks.push({ title, rows });
  };
  times('Meilleurs efforts de l’année', a.efforts, b.efforts, (d) => EFFORT_LABELS[d] ?? `${num(d / 1000, 1)} km`);
  times('Meilleures courses de l’année', a.races, b.races, (d) => FFA_DISTANCE_LABELS[d] ?? `${num(d / 1000, 1)} km`);
  return blocks;
}
