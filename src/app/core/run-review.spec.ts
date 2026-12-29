import { describe, expect, it } from 'vitest';
import type { SessionMatch } from '../../engine/plan/match';
import { Activity } from './models';
import { Quality, SessionQualities } from './qualities';
import { BAND, blockFade, blockGauges, halves, raceReview, runReview, sessionPurpose, splitLimit, verdictTitle } from './run-review';

const act = (extra: Partial<Activity> = {}): Activity => ({
  id: 'a', sportType: 100, kind: 'road', date: '2026-12-15', name: 'Sortie', start: null, durationSec: 3600, distanceKm: 10, avgHr: 150,
  calories: null, lat: null, lon: null, ...extra,
});
const fit = (f: Record<string, unknown>) => f as unknown as Activity['fit'];
/** Tours au km : [m, s, FC, D+, D−, allure ajustée] */
const kms = (paces: number[]) => paces.map((p) => [1000, p, 160, 0, 0, p]);

describe('à garder, à corriger : une sortie', () => {
  it('footing au-dessus de LT1 : à corriger ; sous LT1 : à garder', () => {
    const fast = runReview({ activity: act({ fit: fit({ zones3: [1800, 1200, 600] }) }), type: 'easy', lt1: 153, match: null, previousHard: null });
    expect(fast.fix.map((f) => f.id)).toEqual(['easy-fast']);
    expect(fast.fix[0].proof).toContain('50 %');
    const easy = runReview({ activity: act({ fit: fit({ zones3: [3400, 200, 0] }) }), type: 'easy', lt1: 153, match: null, previousHard: null });
    expect(easy.keep.map((f) => f.id)).toEqual(['easy-fast']);
  });

  it('face à la séance prévue et à ses blocs', () => {
    const match = {
      key: 'k', date: '2026-12-15', name: 'Seuil 3 × 8\'', kind: 'quality', isKey: true, state: 'done', runs: ['a'], origin: 'auto', confidence: null,
      score: 0.9, moved: false,
      completion: { ratio: 1, volume: 100, intensity: 95, global: 96, estimated: false, color: 'green', structure: 100,
        checks: [0, 1, 2].map(() => ({ planned: { sec: 480 }, done: { pace: 262 }, status: 'ok' })) },
    } as unknown as SessionMatch;
    const r = runReview({ activity: act(), type: 'interval', lt1: 153, match, previousHard: null });
    expect(r.keep.map((f) => f.id)).toEqual(['plan', 'reps-fast']);
    expect(r.keep[0].proof).toBe('96 % de « Seuil 3 × 8\' »');
  });

  it('dernier bloc qui s\'effondre (sans plan), deuxième séance dure d\'affilée', () => {
    const blocks = [250, 250, 252, 275].map((p, k) => [k * 1500, 1000, p, 1000 / p, 170, k * 400]);
    expect(blockFade(act({ fit: fit({ blocks }) }))).toBeCloseTo(275 / 250 - 1, 6);
    // Échauffement et retour au calme, de longueur voisine mais bien plus lents : pas des répétitions
    const easy = (k: number) => [k * 1500, 1000, 340, 1000 / 340, 150, k * 400];
    expect(blockFade(act({ fit: fit({ blocks: [easy(0), ...blocks.slice(0, 3), easy(5)] }) }))).toBeNull();
    const r = runReview({ activity: act({ fit: fit({ blocks }) }), type: 'interval', lt1: 153, match: null, previousHard: { name: 'sortie longue', planned: false } });
    expect(r.fix.map((f) => f.id)).toEqual(['reps-fade', 'hard-row']);
  });
});

describe('séance devinée', () => {
  const q = (doses: Partial<Record<Quality, number>> = {}, hill: SessionQualities['hill'] = null): SessionQualities => ({
    doses: Object.entries(doses).map(([quality, dose]) => ({ quality: quality as Quality, dose, detail: '' })), hill, estimated: false,
  });
  const easyFit = (zones3: number[], blocks: number[][] = []) => act({ fit: fit({ zones3, blocks }) });

  it('d\'après ce qui a été travaillé', () => {
    expect(sessionPurpose(act(), 'interval', q({ threshold: 24 })).label).toBe('Séance de seuil');
    expect(sessionPurpose(act(), 'interval', q({ threshold: 4, vo2: 20 })).label).toBe('Séance de VO₂max');
    expect(sessionPurpose(act(), 'interval', q({ vo2: 20 }, 'repeats')).label).toBe('Séance de côtes');
    expect(sessionPurpose(act(), 'long', q({ threshold: 15 })).label).toBe('Sortie longue avec du rythme');
    expect(sessionPurpose(act({ name: 'Côtes 6 × 1 min' }), 'easy', q()).label).toBe('Séance de côtes');
    expect(sessionPurpose(act({ kind: 'trail' }), 'trail', q({ climb: 30 })).label).toBe('Sortie trail');
  });

  it('footing, facile, soutenu ou avec accélérations', () => {
    expect(sessionPurpose(easyFit([2800, 100, 0]), 'easy', q()).label).toBe('Footing');
    expect(sessionPurpose(easyFit([600, 2100, 0]), 'easy', q()).label).toBe('Footing soutenu');
    expect(sessionPurpose(easyFit([1900, 1000, 0]), 'easy', q()).label).toBe('Footing');
    const strides = [0, 1, 2, 3].map((k) => [k * 200, 100, 20, 5, 160, k * 80]);
    expect(sessionPurpose(easyFit([2800, 100, 0], strides), 'interval', q({ economy: 2 })).label).toBe('Footing avec accélérations');
    expect(sessionPurpose(act(), 'easy', q()).label).toBe('Footing');
  });

  it('type corrigé à la main : il l\'emporte sur le nom et sur les doses', () => {
    const fixed = (type: 'easy' | 'long' | 'interval') => act({ name: 'Côtes 6 × 1 min', journal: { type } });
    expect(sessionPurpose(fixed('easy'), 'easy', q({ threshold: 24 })).label).toBe('Footing');
    expect(sessionPurpose(fixed('long'), 'long', q()).label).toBe('Sortie longue');
    expect(sessionPurpose(fixed('interval'), 'interval', q({}, 'repeats')).label).toBe('Séance de côtes');
  });
});

describe('verdict', () => {
  const f = (...ids: string[]) => ids.map((id) => ({ id })) as never;

  it('apport, puis tenue de la séance', () => {
    expect(verdictTitle('key', 96, { keep: f('plan'), fix: f() })).toBe('Séance clé, réussie');
    expect(verdictTitle('key', 96, { keep: f(), fix: f('reps-fast') })).toBe('Séance clé, trop rapide');
    expect(verdictTitle('useful', 60, { keep: f(), fix: f() })).toBe('Séance utile, en dessous du prévu');
    expect(verdictTitle('keep', null, { keep: f(), fix: f('hard-row') })).toBe('Sortie d\'entretien, avec un point à corriger');
    expect(verdictTitle('keep', null, { keep: f(), fix: f() })).toBe('Sortie d\'entretien');
    expect(verdictTitle(null, null, { keep: f('easy-fast'), fix: f() })).toBe('Sortie réussie');
    expect(verdictTitle(null, null, null)).toBeNull();
  });

  it('jauges : la cible au centre, un bloc manqué ou sans cible écarté', () => {
    const c = (planned: object, done: object | null, extra: object = {}) => ({ planned, done, status: 'ok', ...extra }) as never;
    const g = blockGauges([
      c({ pace: [250, 260] }, { pace: 250, m: 1000 }), c({ pace: [250, 260] }, { pace: 260, m: 1000 }),
      c({ pace: [250, 260] }, { pace: 200, m: 1000 }, { status: 'fast' }), c({ pace: [250, 260] }, null), c({}, { pace: 300, m: 1000 }),
    ], 190)!;
    expect(g.rows.map((r) => r.n)).toEqual([1, 2, 3]);
    expect(g.rows[0].pos).toBeCloseTo(BAND[0]);
    expect(g.rows[1].pos).toBeCloseTo(BAND[1]);
    expect(g.rows[2]).toMatchObject({ pos: 3, ok: false, value: '3:20' });
    expect(g.target).toBe('4:10 à 4:20 /km');
    // Allure visée en un seul chiffre : au milieu de la zone ; en zone 5, la FC max sert de plafond
    expect(blockGauges([c({ pace: [250, 250] }, { pace: 250, m: 1000 })], 190)!.rows[0].pos).toBeCloseTo(50);
    expect(blockGauges([c({ zone: 5 }, { pace: 220, m: 800 }, { hr: { bpm: 180, by: 'peak' } })], 190)!.target).toMatch(/ à 190 bpm$/);
    expect(blockGauges([c({}, { pace: 300, m: 1000 })], 190)).toBeNull();
    expect(blockGauges(null, 190)).toBeNull();
  });
});

describe('bilan d\'une course', () => {
  const base = { distM: 10000, timeSource: 'officiel' as const, trail: false, conditions: null, level: null, doses: [], recoveryDays: 7 };

  it('record, mieux que la prédiction, deuxième moitié plus rapide', () => {
    const a = act({ km: kms([262, 262, 261, 261, 260, 259, 259, 258, 257, 255]) });
    const r = raceReview({ ...base, activity: a, sec: 2594, previous: [{ date: '2025-04-13', sec: 2800 }], predicted: 2750 });
    expect(r.headline).toBe('10 km en 43:14 · 4:19 /km');
    expect(r.record?.best).toBe(true);
    expect(r.keep.map((f) => f.id)).toEqual(['split']);
    expect(r.predicted?.text).toBe('Prédit la veille : 45:50, soit 2:36 de mieux');
    expect(r.split!).toBeLessThan(0);
  });

  it('plus lent que prédit : excusé quand les conditions l\'expliquent', () => {
    const a = act();
    const slow = raceReview({ ...base, activity: a, sec: 2900, previous: [], predicted: 2760, conditions: { pct: 1, main: null } });
    expect(slow.fix.map((f) => f.id)).toEqual(['prediction']);
    const hot = raceReview({ ...base, activity: a, sec: 2900, previous: [], predicted: 2760, conditions: { pct: 4, main: 'température' } });
    expect(hot.fix).toEqual([]);
    expect(hot.keep[0].text).toContain('les conditions l\'expliquent');
  });

  it('trail : seuil de ralentissement selon la durée, même parcours', () => {
    expect(splitLimit(false, 3600)).toBe(0.03);
    expect(splitLimit(true, 2 * 3600)).toBe(0.08);
    expect(splitLimit(true, 12 * 3600)).toBe(0.2);
    const a = act({ kind: 'trail', durationSec: 12 * 3600, distanceKm: 80, elevGain: 2400, km: kms([...Array(40).fill(500), ...Array(40).fill(550)]) });
    const r = raceReview({ ...base, activity: a, trail: true, distM: 80000, sec: 12 * 3600, previous: [{ date: '2025-11-30', sec: 13 * 3600 }], predicted: null });
    expect(halves(a, true)).toBeCloseTo(0.1, 6);
    expect(r.headline).toBe('80,0 km · 2\u202f400 m D+ en 12:00:00');
    expect(r.keep.map((f) => f.id)).toEqual(['split']);
    expect(r.record?.text).toBe('Même parcours en 2025 : 13:00:00, 1:00:00 de mieux cette fois');
  });
});
