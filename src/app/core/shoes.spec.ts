import type { Shoe } from '../../engine/journal';
import type { Activity, PlannedSession } from './models';
import type { SessionType } from './science';
import { newGears, recommendShoe, shoeOf, shoeWear } from './shoes';

const shoe = (id: string, over: Partial<Shoe> = {}): Shoe => ({ id, name: `Paire ${id}`, use: 'daily', limitKm: 700, ...over });
const run = (date: string, km: number, over: Partial<Activity> = {}) => ({ id: date, date, distanceKm: km, ...over }) as Activity;
const plan = (name: string, over: Partial<PlannedSession> = {}): PlannedSession => ({ date: '2026-03-12', name, distanceKm: null, durationSec: null, load: null, ...over });

describe('chaussures : kilomètres', () => {
  const a = shoe('a', { gear: 'Montre A', startKm: 120 });
  const b = shoe('b');
  it('km de départ + sorties rattachées ; le choix à la main l’emporte sur la montre', () => {
    const acts = [run('2026-03-01', 10, { gear: 'Montre A' }), run('2026-03-03', 8, { gear: 'Montre A', journal: { shoe: 'b' } }), run('2026-03-05', 5)];
    const w = shoeWear([a, b], acts);
    expect(w.get('a')).toEqual({ km: 130, runs: 1, runKm: 10, last: '2026-03-01', worn: false });
    expect(w.get('b')).toMatchObject({ km: 8, last: '2026-03-03' });
  });
  it('un choix qui vise une paire supprimée retombe sur celle de la montre', () => {
    expect(shoeOf(run('2026-03-01', 10, { gear: 'Montre A', journal: { shoe: 'partie' } }), [a, b])?.id).toBe('a');
  });
  it('à remplacer 50 km avant la limite', () => {
    const w = shoeWear([shoe('x', { startKm: 649.9 }), shoe('y', { startKm: 650 })], []);
    expect([w.get('x')!.worn, w.get('y')!.worn]).toEqual([false, true]);
  });
  it('sortie sans paire : la seule de cet usage depuis son ajout, jamais entre deux, jamais avant', () => {
    const t = (o: Record<string, SessionType>) => new Map(Object.entries(o));
    const jour = shoe('jour', { since: '2026-03-02' }), vite = shoe('vite', { use: 'speed', since: '2026-03-02' });
    const footing = run('2026-03-03', 8), seuil = run('2026-03-04', 9), avant = run('2026-03-01', 7);
    const types = t({ '2026-03-04': 'tempo' });
    expect([footing, seuil, avant].map((a) => shoeOf(a, [jour, vite], types)?.id)).toEqual(['jour', 'vite', undefined]);
    expect(shoeOf(footing, [jour, shoe('autre', { since: '2026-03-02' })], types)).toBeUndefined();
    expect(shoeOf(footing, [shoe('ancienne')], types)).toBeUndefined();
    expect(shoeOf({ ...footing, kind: 'trail' }, [jour], types)).toBeUndefined();
    expect(shoeOf({ ...footing, journal: { shoe: '-' } }, [jour], types)).toBeUndefined();
    expect(shoeOf(footing, [{ ...jour, retired: true, until: '2026-03-03' }], types)?.id).toBe('jour');
    expect(shoeOf(run('2026-03-05', 8), [{ ...jour, retired: true, until: '2026-03-03' }], types)).toBeUndefined();
  });
  it('paires inconnues reçues de COROS, la plus récente d’abord ; une sortie corrigée à la main n’en compte plus', () => {
    const acts = [run('2026-02-01', 10, { gear: 'Vieille' }), run('2026-03-01', 7, { gear: 'Neuve' }), run('2026-03-02', 8, { gear: 'Neuve' }), run('2026-03-03', 9, { gear: 'Neuve', journal: { shoe: 'b' } }), run('2026-03-04', 9, { gear: 'Montre A' })];
    expect(newGears([a, b], acts)).toEqual([{ gear: 'Neuve', runs: 2, km: 15 }, { gear: 'Vieille', runs: 1, km: 10 }]);
  });
});

describe('chaussures : paire conseillée', () => {
  const set = [shoe('jour'), shoe('vite', { use: 'speed' }), shoe('course', { use: 'race' }), shoe('trail', { use: 'trail' })];
  const id = (s: PlannedSession, shoes = set, acts: Activity[] = [], goals: { date: string; kind: 'road' | 'trail' }[] = []) => recommendShoe(s, shoes, acts, goals)?.id ?? null;

  it('selon la nature de la séance, d’après `kind` ou son nom', () => {
    expect(id(plan('Footing 45 min'))).toBe('jour');
    expect(id(plan('Récupération', { kind: 'easy' }))).toBe('jour');
    expect(id(plan('Sortie longue'))).toBe('jour');
    expect(id(plan('Seuil 3x10'))).toBe('vite');
    expect(id(plan('10 km du Lac', { kind: 'race' }))).toBe('course');
    expect(id(plan('Sortie longue trail'))).toBe('trail');
    expect(id(plan('Renfo bas du corps'))).toBeNull();
    expect(id(plan('Vélo', { kind: 'other' }))).toBeNull();
  });
  it('plusieurs usages : le plus précis d’abord, sinon le général', () => {
    const one = [shoe('jour', { uses: ['daily', 'recovery'] }), shoe('longue', { uses: ['long', 'hills'] }), shoe('vite', { uses: ['speed'] })];
    expect(['Footing', 'Récupération 30 min', 'Sortie longue', 'Côtes 8 x 200 m', 'Seuil 3x10'].map((n) => id(plan(n), one))).toEqual(['jour', 'jour', 'longue', 'longue', 'vite']);
    expect(id(plan('Récupération'), [shoe('jour'), shoe('recup', { uses: ['recovery'] })])).toBe('recup');
    const cote = { ...run('2026-03-04', 9, { name: 'Côtes 8 x 200 m' }) };
    expect(shoeOf(cote, one.map((s) => ({ ...s, since: '2026-03-01' })), new Map([[cote.id, 'interval']]))?.id).toBe('longue');
  });
  it('course sans paire de course : vitesse ; trail sans paire de trail : rien, même si seul l’objectif le dit', () => {
    const road = set.filter((s) => s.use !== 'race' && s.use !== 'trail');
    expect(id(plan('10 km du Lac', { kind: 'race' }), road)).toBe('vite');
    expect(id(plan('Trail du Lac', { kind: 'race' }), road)).toBeNull();
    expect(id(plan('Tour du Lac', { kind: 'race' }), road, [], [{ date: '2026-03-12', kind: 'trail' }])).toBeNull();
    expect(id(plan('Seuil 3x10'), [shoe('jour')])).toBeNull();
  });
  it('plusieurs paires : la moins portée récemment', () => {
    const two = [shoe('a', { gear: 'A' }), shoe('b', { gear: 'B' })];
    expect(id(plan('Footing'), two, [run('2026-03-01', 10, { gear: 'B' }), run('2026-03-02', 10, { gear: 'A' })])).toBe('b');
    expect(id(plan('Footing'), two, [run('2026-03-01', 10, { gear: 'A' })])).toBe('b');
  });
  it('paire à remplacer : plus conseillée, sauf si c’est la seule ; paire retirée : jamais', () => {
    const old = shoe('vieille', { startKm: 690 });
    expect(id(plan('Footing'), [old, shoe('b', { gear: 'B' })], [run('2026-03-02', 10, { gear: 'B' })])).toBe('b');
    expect(recommendShoe(plan('Footing'), [old], [])).toEqual({ id: 'vieille', name: 'Paire vieille', worn: true });
    expect(id(plan('Footing'), [shoe('c', { retired: true })])).toBeNull();
  });
});
