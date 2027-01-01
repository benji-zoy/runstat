import { describe, expect, it } from 'vitest';
import type { PlanMatch, SessionMatch } from '../../engine/plan/match';
import type { BlockCheck } from '../../engine/plan/structure';
import { Activity, PlannedSession } from './models';
import { Doses } from './qualities';
import { SessionType } from './science';
import { ReviewInput, fadeOf, planReview } from './plan-review';

const zero: Doses = { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: 0 };

function session(date: string, name: string, kind: SessionMatch['kind'], state: SessionMatch['state'], runs: string[] = [], extra: Partial<SessionMatch> = {}): SessionMatch {
  return { key: `${date}|${name}`, date, name, kind, isKey: kind === 'quality' || kind === 'long' || kind === 'race', state, runs, origin: 'auto', confidence: 'sure', score: 0.8, moved: false, completion: null, ...extra };
}

function run(id: string, date: string, extra: Partial<Activity> = {}): Activity {
  return { id, date, name: 'Sortie', distanceKm: 10, durationSec: 3000, kind: 'road', avgHr: 150, trainingLoad: 60, ...extra } as Activity;
}

function input(sessions: SessionMatch[], acts: Activity[], over: Partial<ReviewInput> = {}): ReviewInput {
  const match = { sessions, byRun: new Map(), unplanned: [], doubts: [], orphans: [], adherence: {} } as unknown as PlanMatch;
  const calendar = new Map<string, PlannedSession>(sessions.map((s) => [s.key, { date: s.date, name: s.name, kind: s.kind, durationSec: 3000, distanceKm: 10 } as PlannedSession]));
  // Avant la période, un entraînement régulier : la charge chronique existe
  const history = Array.from({ length: 40 }, (_, k) => run(`h${k}`, iso(-50 + k, '2026-12-07')));
  return {
    from: '2026-12-07', to: '2026-12-13', today: '2026-12-20', match, calendar, acts: [...history, ...acts], types: new Map<string, SessionType>(),
    doneDoses: (a) => (a.id.startsWith('h') ? { ...zero } : { ...zero, threshold: a.name === 'Seuil' ? 20 : 0 }),
    plannedDoses: (p) => ({ ...zero, threshold: p.name === 'Seuil' ? 20 : 0, climb: 5 }),
    strengthDose: (n) => (/bas/.test(n) ? 15 : 0), lt1: 150, easyPace: 330,
    ...over,
  };
}

function iso(offset: number, from: string): string {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

describe('bilan du plan', () => {
  it('verdict, prévu face au fait par qualité, séances clés', () => {
    const s = [session('2026-12-08', 'Seuil', 'quality', 'done', ['a']), session('2026-12-11', 'Seuil', 'quality', 'done', ['b']), session('2026-12-13', 'Footing', 'easy', 'missed')];
    const r = planReview(input(s, [run('a', '2026-12-08', { name: 'Seuil' }), run('b', '2026-12-11', { name: 'Seuil' })]));
    expect(r.pct).toBe(67);
    expect(r.qualities.find((q) => q.quality === 'threshold')).toMatchObject({ planned: 40, done: 40 });
    // Sur route, la montée des séances sans côte vient des habitudes de terrain : pas prévue par le plan
    expect(r.qualities.find((q) => q.quality === 'climb')).toBeUndefined();
    expect(r.verdict).toBe('Plan suivi à 67 % : seuil au rendez-vous.');
    expect(r.keep.map((f) => f.id)).toEqual(['key', 'quality']);
  });

  it('en trail, la montée prévue compte, et une qualité en retrait se dit avec ses chiffres', () => {
    const s = [session('2026-12-08', 'Seuil', 'quality', 'missed'), session('2026-12-10', 'Seuil', 'quality', 'done', ['a'])];
    const r = planReview(input(s, [run('a', '2026-12-10', { name: 'Seuil' })], { trail: true }));
    expect(r.qualities.find((q) => q.quality === 'climb')).toMatchObject({ planned: 10, done: 0 });
    const low = r.fix.find((f) => f.id === 'quality')!;
    expect(low.text).toBe('Seuil et montée en dessous du prévu');
    expect(low.proof).toBe('seuil : 20 min sur 40 prévues ; montée : 0 min sur 10 prévues');
  });

  it('footings au-dessus de LT1 : à corriger ; vraiment faciles : à garder', () => {
    const easy = (z: number[]) => {
      const s = [1, 2, 3].map((k) => session(iso(k, '2026-12-07'), 'Footing', 'easy', 'done', [`e${k}`]));
      return planReview(input(s, [1, 2, 3].map((k) => run(`e${k}`, iso(k, '2026-12-07'), { fit: { zones3: z } as Activity['fit'] }))));
    };
    expect(easy([1800, 1200, 0]).fix[0]).toMatchObject({ id: 'easy-fast', proof: '3 sur 3, 40 % du temps au-dessus en moyenne' });
    expect(easy([2900, 100, 0]).keep.find((f) => f.id === 'easy-fast')).toBeTruthy();
  });

  it('fractions : hors cible, puis qui s\'effondrent en fin de séance', () => {
    const check = (status: BlockCheck['status'], pace: number) =>
      ({ planned: { sec: 180, m: null, label: '3\'' }, done: { startM: 0, startSec: 0, m: 800, sec: 180, pace, hr: 170 }, status }) as BlockCheck;
    const fast = [check('fast', 225), check('fast', 225), check('fast', 226), check('ok', 230), check('ok', 231)];
    const s = [session('2026-12-09', 'VMA', 'quality', 'done', ['a'], { completion: { checks: fast } as SessionMatch['completion'] })];
    const r = planReview(input(s, [run('a', '2026-12-09')]));
    expect(r.fix.find((f) => f.id === 'reps-fast')?.proof).toBe('3 blocs sur 5 au-delà de la cible');

    const fading = session('2026-12-09', 'VMA', 'quality', 'done', ['a'], { completion: { checks: [check('ok', 230), check('ok', 230), check('ok', 232), check('slow', 245)] } as SessionMatch['completion'] });
    expect(fadeOf(fading)).toBeCloseTo(245 / 230 - 1, 3);
    expect(planReview(input([fading], [run('a', '2026-12-09')])).fix.find((f) => f.id === 'reps-fade')).toBeTruthy();
  });

  it('hausse brutale de charge, sauf la semaine d\'une course', () => {
    const big = [run('x', '2026-12-08', { trainingLoad: 400 }), run('y', '2026-12-09', { trainingLoad: 400 })];
    const s = [session('2026-12-08', 'Footing', 'easy', 'done', ['x'])];
    expect(planReview(input(s, big)).fix.find((f) => f.id === 'load-jump')).toBeTruthy();
    const types = new Map<string, SessionType>([['x', 'race']]);
    expect(planReview(input(s, big, { types })).fix.find((f) => f.id === 'load-jump')).toBeUndefined();
  });

  it('séance manquée pour fatigue, renfo non coché', () => {
    const s = [
      session('2026-12-10', 'Footing', 'easy', 'skipped', [], { reason: 'trop fatigué' }),
      session('2026-12-08', 'Renfo bas du corps', 'strength', 'upcoming'),
      session('2026-12-11', 'Renfo bas du corps', 'strength', 'upcoming'),
    ];
    const r = planReview(input(s, []));
    expect(r.fix.find((f) => f.id === 'missed-after-load')?.proof).toContain('« trop fatigué »');
    expect(r.fix.find((f) => f.id === 'missed-after-load')?.proofNoReason).toMatch(/^Footing du [^«,]+$/);
    // La semaine d'avant n'était pas chargée : le motif seul
    expect(r.fix.find((f) => f.id === 'missed-after-load')?.text).toBe('Séance passée');
    expect(r.fix.find((f) => f.id === 'strength')?.proof).toBe('0 sur 2 séances cochées');
  });

  it('période pas finie : jugée jusqu\'à aujourd\'hui, séance de la semaine en cours pas encore échue', () => {
    const s = [session('2026-12-08', 'Seuil', 'quality', 'done', ['a']), session('2026-12-12', 'Seuil', 'quality', 'late')];
    const r = planReview(input(s, [run('a', '2026-12-08', { name: 'Seuil' })], { today: '2026-12-10' }));
    expect(r).toMatchObject({ partial: true, to: '2026-12-10', due: 1, done: 1 });
    expect(r.qualities.find((q) => q.quality === 'threshold')).toMatchObject({ planned: 20, done: 20 });
  });

  it('séance et renfo du jour : ignorés tant qu\'ils ne sont pas faits, comptés ensuite', () => {
    const past = [session('2026-12-08', 'Seuil', 'quality', 'done', ['a']), session('2026-12-09', 'Renfo bas du corps', 'strength', 'done')];
    const a = run('a', '2026-12-08', { name: 'Seuil' });
    const today = { today: '2026-12-10' };
    const before = planReview(input([...past, session('2026-12-10', 'Seuil', 'quality', 'upcoming'), session('2026-12-10', 'Renfo bas du corps', 'strength', 'upcoming')], [a], today));
    expect(before.qualities.find((q) => q.quality === 'threshold')).toMatchObject({ planned: 20, done: 20 });
    expect(before.km).toEqual({ planned: 10, done: 10 });
    expect(before.fix).toEqual([]);
    const after = planReview(input([...past, session('2026-12-10', 'Seuil', 'quality', 'done', ['b'])], [a, run('b', '2026-12-10', { name: 'Seuil' })], today));
    expect(after.qualities.find((q) => q.quality === 'threshold')).toMatchObject({ planned: 40, done: 40 });
    expect(after.km).toEqual({ planned: 20, done: 20 });
  });
});

describe('bilan du plan dans l\'export IA', () => {
  it('verdict, tableau prévu / fait et constats, glossaire compris', async () => {
    const { MdDoc } = await import('./ai/md');
    const { followSection } = await import('./ai/context');
    const doc = new MdDoc();
    followSection(doc, {
      name: null, last4: { done: 3, due: 4, pct: 75 }, keyLast4: { done: 2, due: 2, pct: 100 }, streak: 1, missed: [],
      completion: { n: 3, adapted: 0, volume: 90, intensity: 85, global: 88 },
      review: {
        verdict: 'Plan suivi à 75 % : seuil au rendez-vous.',
        qualities: [{ label: 'Seuil', unit: 'min', planned: 40, done: 38 }],
        keep: [{ text: 'Séances clés au rendez-vous', proof: '2 sur 2 faites' }],
        fix: [{ text: 'Footings trop rapides', proof: '3 sur 4' }],
      },
    }, true);
    const md = doc.body();
    expect(md).toContain('Plan suivi à 75 % : seuil au rendez-vous.');
    expect(md).toContain('| Seuil | 40 min | 38 min |');
    expect(md).toContain('Footings trop rapides (3 sur 4)');
    expect(doc.glossary()).toContain('Bilan du plan');
  });
});
