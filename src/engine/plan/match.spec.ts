import { sessionKey, type PlanLink } from './links.ts';
import { completion, inferKind, matchPlan, rankCandidates, weekOf, type MatchRun, type MatchSession, type RunType } from './match.ts';
import type { PlanKind } from './plan.ts';

// Semaine du lundi 7 au dimanche 13 décembre 2026
const ses = (date: string, kind: PlanKind, min: number | null, name = `${kind} ${date}`): MatchSession =>
  ({ date, name, kind, durationSec: min === null ? null : min * 60, distanceKm: null });
let n = 0;
const run = (date: string, type: RunType, min: number, extra: Partial<MatchRun> = {}): MatchRun =>
  ({ id: `r${++n}`, date, type, durationSec: min * 60, distanceKm: min / 5.5, ...extra });
const at = '2026-12-14T08:00:00Z';
const byKey = (m: ReturnType<typeof matchPlan>, s: MatchSession) => m.sessions.find((x) => x.key === sessionKey(s.date, s.name))!;

describe('matchPlan', () => {
  it('blessure déclarée : séances en pause, ni manquées ni dans l’assiduité, même passées ou sautées à la main', () => {
    const before = ses('2026-12-01', 'quality', 45), miss = ses('2026-12-08', 'quality', 45), skip = ses('2026-12-10', 'easy', 45), now = ses('2026-12-14', 'easy', 45), next = ses('2026-12-16', 'easy', 45);
    const links = [{ session: sessionKey(skip.date, skip.name), skipped: true as const, reason: 'douleur', at: '2026-12-10T08:00:00Z' }];
    const m = matchPlan([before, miss, skip, now, next], [], links, '2026-12-14', undefined, undefined, [{ since: '2026-12-07' }]);
    expect([before, miss, skip, now, next].map((x) => byKey(m, x).state)).toEqual(['missed', 'paused', 'paused', 'paused', 'upcoming']);
    expect(m.adherence.all).toEqual({ done: 0, due: 1, pct: 0 });
  });

  it('semaine faite dans l’ordre : chaque sortie sur sa séance, sans doute', () => {
    const s = [ses('2026-12-08', 'quality', 60), ses('2026-12-09', 'easy', 45), ses('2026-12-13', 'long', 100)];
    const r = [run('2026-12-08', 'interval', 59), run('2026-12-09', 'easy', 46), run('2026-12-13', 'long', 98)];
    const m = matchPlan(s, r, [], '2026-12-14');
    s.forEach((x, i) => {
      const got = byKey(m, x);
      expect(got.runs).toEqual([r[i].id]);
      expect(got.confidence).toBe('sure');
      expect(got.state).toBe('done');
      expect(got.moved).toBe(false);
    });
    expect(m.doubts).toEqual([]);
    expect(m.adherence.all).toEqual({ done: 3, due: 3, pct: 100 });
  });

  it('fractionné et footing inversés : reconnus par la nature', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const e = ses('2026-12-09', 'easy', 45);
    const tue = run('2026-12-08', 'easy', 45);
    const wed = run('2026-12-09', 'interval', 60);
    const m = matchPlan([q, e], [tue, wed], [], '2026-12-14');
    expect(byKey(m, q).runs).toEqual([wed.id]);
    expect(byKey(m, q).moved).toBe(true);
    expect(byKey(m, q).confidence).toBe('sure');
    expect(byKey(m, e).runs).toEqual([tue.id]);
  });

  it('sortie nommée comme une séance de la semaine : rapprochée d’elle même sans détail', () => {
    // Côte et seuil inversés dans la semaine, la côte du samedi pas encore analysée (classée footing)
    const hill = ses('2026-12-08', 'quality', 55, 'Côte 8 × 120 m');
    const easy = ses('2026-12-09', 'easy', 46, 'Footing');
    const tempo = ses('2026-12-12', 'quality', 57, 'Seuil 3 × 8\'');
    const long = ses('2026-12-13', 'long', 46, 'Sortie longue');
    const tue = run('2026-12-08', 'tempo', 56, { name: 'Seuil 3 × 8\'' });
    const wed = run('2026-12-09', 'easy', 46, { name: 'Footing' });
    const sat = run('2026-12-12', 'easy', 48, { name: 'côte 8 × 120 m' });
    const m = matchPlan([hill, easy, tempo, long], [tue, wed, sat], [], '2026-12-12');
    expect(byKey(m, hill).runs).toEqual([sat.id]);
    expect(byKey(m, easy).runs).toEqual([wed.id]);
    expect(byKey(m, tempo).runs).toEqual([tue.id]);
    expect(byKey(m, long).runs).toEqual([]);
  });

  it('nom banal (« Footing ») un autre jour : ne vole pas la sortie longue du dimanche', () => {
    const easy = ses('2026-12-08', 'easy', 45, 'Footing');
    const long = ses('2026-12-13', 'long', 100, 'Sortie longue');
    const sun = run('2026-12-13', 'easy', 75, { name: 'Footing' });
    const m = matchPlan([easy, long], [sun], [], '2026-12-14');
    expect(byKey(m, long).runs).toEqual([sun.id]);
    expect(byKey(m, easy).runs).toEqual([]);
  });

  it('deux footings identiques, une sortie : le plus proche en jours, sans question (interchangeables)', () => {
    const thu = ses('2026-12-10', 'easy', 40);
    const fri = ses('2026-12-11', 'easy', 40);
    const r = run('2026-12-10', 'easy', 41);
    const m = matchPlan([thu, fri], [r], [], '2026-12-12');
    expect(byKey(m, thu).runs).toEqual([r.id]);
    expect(byKey(m, thu).confidence).toBe('sure');
    expect(byKey(m, fri).state).toBe('late');
    expect(m.doubts).toEqual([]);
  });

  it('deux séances de qualité semblables, une sortie : doute posé, l’autre proposée', () => {
    const tue = ses('2026-12-08', 'quality', 60);
    const thu = ses('2026-12-10', 'quality', 60);
    const r = run('2026-12-08', 'interval', 60);
    const m = matchPlan([tue, thu], [r], [], '2026-12-12');
    expect(byKey(m, tue).runs).toEqual([r.id]);
    expect(byKey(m, tue).confidence).toBe('doubt');
    expect(m.doubts).toEqual([{ session: byKey(m, tue).key, runs: [r.id], altSession: byKey(m, thu).key, altRuns: null }]);
  });

  it('la structure tranche : seuil 3 × 8\' fait mardi, côte 8 × 120 m prévue mardi, sans question', () => {
    const cote = { ...ses('2026-11-17', 'quality', 55, 'Côte 8 × 120 m'), distanceKm: 9, steps: "20' Z2 + 8×(120 m Z5 / 2' Z1) + 15' Z2" };
    const seuil = { ...ses('2026-11-21', 'quality', 60, "Seuil 3 × 8'"), distanceKm: 11, steps: "15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2" };
    const blocks = [[0, 2700, 900, 3, 145, 0], [2700, 1830, 480, 3.81, 165, 900], [4800, 1830, 480, 3.81, 168, 1500], [6900, 1830, 480, 3.81, 170, 2100], [9000, 1980, 660, 3, 150, 2700]];
    const r = run('2026-11-17', 'tempo', 56, { distanceKm: 11, blocks });
    const m = matchPlan([cote, seuil], [r], [], '2026-11-18');
    expect(byKey(m, seuil).runs).toEqual([r.id]);
    expect(byKey(m, seuil).confidence).toBe('sure');
    expect(byKey(m, cote).state).toBe('late');
    expect(m.doubts).toEqual([]);
  });

  it('footing + lignes droites : le temps en zones hautes des lignes droites est permis', () => {
    const p = { ...ses('2026-11-14', 'easy', 40, 'Footing + lignes droites'), distanceKm: 7, steps: "34' @ FC 140-152 + 6×(100 m @ 3:45-3:55 / 1' Z1)" };
    const r = run('2026-11-13', 'easy', 41.5, { distanceKm: 7, zones5: [60, 140, 1800, 480, 10] });
    expect(completion(p, [r]).intensity).toBe(100);
    // Sans lignes droites prévues, le même temps en zones hautes est trop pour un footing
    expect(completion({ ...p, steps: "40' @ FC 140-152" }, [r]).intensity).toBeLessThan(100);
  });

  it('pas de doute posé sur une sortie ancienne', () => {
    const tue = ses('2026-11-03', 'quality', 60);
    const thu = ses('2026-11-05', 'quality', 60);
    const m = matchPlan([tue, thu], [run('2026-11-03', 'interval', 60)], [], '2026-12-14');
    expect(byKey(m, tue).confidence).toBe('doubt');
    expect(m.doubts).toEqual([]);
  });

  it('séance clé échangée dans la semaine (seuil du samedi fait le mardi) : reconnue par sa structure', () => {
    const cote = { ...ses('2026-11-17', 'quality', 55, 'Côte 8 × 120 m'), steps: "20' Z2 + 8×(120 m Z5 / 2' Z1) + 15' Z2" };
    const seuil = { ...ses('2026-11-21', 'quality', 60, 'Seuil 3 × 8\''), steps: "15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2" };
    const tue = run('2026-11-17', 'tempo', 57, { blocks: [[2700, 1830, 480, 3.81, 165], [4800, 1830, 480, 3.81, 168], [6900, 1830, 480, 3.81, 170]] });
    const m = matchPlan([cote, seuil], [tue], [], '2026-11-18');
    expect(byKey(m, seuil).runs).toEqual([tue.id]);
    expect(byKey(m, seuil).moved).toBe(true);
    expect(byKey(m, cote).state).toBe('late');
  });

  it('structure qui ne ressemble pas aux étapes : lien posé en doute', () => {
    const cote = { ...ses('2026-11-17', 'quality', 55, 'Côte 8 × 120 m'), steps: "20' Z2 + 8×(120 m Z5 / 2' Z1) + 15' Z2" };
    const tue = run('2026-11-17', 'tempo', 57, { blocks: [[2700, 1830, 480, 3.81, 165], [4800, 1830, 480, 3.81, 168], [6900, 1830, 480, 3.81, 170]] });
    const m = matchPlan([cote], [tue], [], '2026-11-18');
    expect(byKey(m, cote).runs).toEqual([tue.id]);
    expect(byKey(m, cote).confidence).toBe('doubt');
    expect(m.doubts.map((d) => d.session)).toEqual([byKey(m, cote).key]);
  });

  it('ordre libre dans la semaine, 3 jours au plus d’une semaine à l’autre', () => {
    // Lundi 14 face au jeudi 10 de la semaine d'avant : 4 jours, pas candidat
    expect(rankCandidates(ses('2026-12-14', 'easy', 45), [run('2026-12-10', 'easy', 45)])).toEqual([]);
    // Dimanche 13 face au lundi 7 : 6 jours, même semaine, pénalité minime
    const p = rankCandidates(ses('2026-12-13', 'easy', 45), [run('2026-12-07', 'easy', 45)])[0].pair;
    expect(p.shift).toBe(6);
    expect(p.score).toBeCloseTo(1 - 6 * 0.02, 3);
    // Lundi 14 face au dimanche 13 : 1 jour par-delà la semaine
    expect(rankCandidates(ses('2026-12-14', 'easy', 45), [run('2026-12-13', 'easy', 45)])[0].pair.score).toBeCloseTo(0.95, 3);
  });

  it('séance coupée en deux : les deux sorties du même jour additionnées', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const warm = run('2026-12-08', 'easy', 15, { startSec: 1_765_180_800 });
    const main = run('2026-12-08', 'interval', 45, { startSec: 1_765_180_800 + 20 * 60 });
    const m = matchPlan([q], [warm, main], [], '2026-12-14');
    expect(byKey(m, q).runs).toEqual([warm.id, main.id]);
    expect(byKey(m, q).completion?.ratio).toBe(1);
    expect(m.unplanned).toEqual([]);
  });

  it('footing raccourci : adapté, pas manqué', () => {
    const e = ses('2026-12-09', 'easy', 60);
    const m = matchPlan([e], [run('2026-12-09', 'easy', 25)], [], '2026-12-14');
    expect(byKey(m, e).state).toBe('adapted');
    expect(byKey(m, e).completion?.volume).toBe(42);
    expect(byKey(m, e).completion?.color).toBe('orange');
  });

  it('sortie en plus : non prévue ; séance sans sortie : manquée une fois la semaine finie', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const extra = run('2026-12-10', 'recovery', 30);
    const mid = matchPlan([q], [extra], [], '2026-12-11');
    expect(byKey(mid, q).state).toBe('late');
    expect(mid.unplanned).toEqual([extra.id]);
    const after = matchPlan([q], [extra], [], '2026-12-14');
    expect(byKey(after, q).state).toBe('missed');
    expect(after.adherence.key).toEqual({ done: 0, due: 1, pct: 0 });
  });

  it('sortie longue du dimanche faite le lundi : rattrapée par-delà la semaine', () => {
    const l = ses('2026-12-13', 'long', 100);
    const mon = run('2026-12-14', 'long', 102);
    const m = matchPlan([l], [mon], [], '2026-12-15');
    expect(byKey(m, l).runs).toEqual([mon.id]);
    expect(byKey(m, l).moved).toBe(true);
  });

  it('séance faite en avance : faite, pas à venir', () => {
    const fri = ses('2026-12-11', 'easy', 45);
    const m = matchPlan([fri], [run('2026-12-10', 'easy', 45)], [], '2026-12-10');
    expect(byKey(m, fri).state).toBe('done');
  });

  it('séances futures sans sortie : à venir, pas échues', () => {
    const s = ses('2026-12-20', 'easy', 45);
    const m = matchPlan([s], [], [], '2026-12-14');
    expect(byKey(m, s).state).toBe('upcoming');
    expect(m.adherence.all.due).toBe(0);
    expect(m.adherence.all.pct).toBeNull();
  });

  it('lien manuel prioritaire sur la détection', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const e = ses('2026-12-09', 'easy', 45);
    const tue = run('2026-12-08', 'interval', 60);
    const wed = run('2026-12-09', 'easy', 45);
    const links: PlanLink[] = [{ session: sessionKey(e.date, e.name), activities: [tue.id], at }];
    const m = matchPlan([q, e], [tue, wed], links, '2026-12-14');
    expect(byKey(m, e).runs).toEqual([tue.id]);
    expect(byKey(m, e).origin).toBe('manual');
    expect(byKey(m, q).runs).toEqual([]);
    expect(byKey(m, q).state).toBe('missed');
    expect(m.unplanned).toEqual([wed.id]);
  });

  it('séance déclarée manquée, sautée, sortie déclarée non prévue', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const e = ses('2026-12-09', 'easy', 45);
    const r = run('2026-12-08', 'interval', 60);
    const links: PlanLink[] = [
      { session: sessionKey(q.date, q.name), activities: [], missed: true, at },
      { session: sessionKey(e.date, e.name), skipped: true, reason: 'feu rouge', at },
      { activity: r.id, unplanned: true, at },
    ];
    const m = matchPlan([q, e], [r], links, '2026-12-10');
    expect(byKey(m, q).state).toBe('missed');
    expect(byKey(m, e).state).toBe('skipped');
    expect(byKey(m, e).reason).toBe('feu rouge');
    expect(m.unplanned).toEqual([r.id]);
    expect(m.adherence.skipped).toBe(1);
  });

  it('lien orphelin : suit la seule séance du jour, sinon mis à part', () => {
    const renamed = ses('2026-12-08', 'quality', 60, 'Seuil 3 × 10 min');
    const r = run('2026-12-08', 'easy', 45);
    const link: PlanLink = { session: '2026-12-08|fractionné 6 × 1000 m', activities: [r.id], at };
    const m = matchPlan([renamed], [r], [link], '2026-12-14');
    expect(byKey(m, renamed).runs).toEqual([r.id]);
    expect(m.orphans).toEqual([]);
    const two = matchPlan([renamed, ses('2026-12-08', 'easy', 30)], [r], [link], '2026-12-14');
    expect(two.orphans).toEqual([link]);
  });

  it('renfo à part : coché à la main, hors assiduité', () => {
    const st = ses('2026-12-08', 'strength', 30);
    const st2 = ses('2026-12-10', 'strength', 30);
    const e = ses('2026-12-09', 'easy', 45);
    const m = matchPlan([st, st2, e], [run('2026-12-09', 'easy', 45)], [{ session: sessionKey(st.date, st.name), done: true, at }], '2026-12-14');
    expect(byKey(m, st).state).toBe('done');
    expect(byKey(m, st).runs).toEqual([]);
    expect(byKey(m, st2).state).toBe('missed');
    expect(byKey(m, e).state).toBe('done');
    expect(m.adherence.all).toEqual({ done: 1, due: 1, pct: 100 });
    expect(m.adherence.strength).toEqual({ done: 1, due: 2 });
  });

  it('série : semaines complètes d’affilée, la semaine en cours ne casse rien', () => {
    const s = [ses('2026-11-24', 'quality', 60), ses('2026-12-01', 'quality', 60), ses('2026-12-08', 'quality', 60), ses('2026-12-15', 'quality', 60)];
    const r = [run('2026-12-01', 'interval', 60), run('2026-12-08', 'interval', 60)];
    const m = matchPlan(s, r, [], '2026-12-14');
    expect(m.adherence.streak).toBe(2);
  });

  it('synchro en panne : une séance passée depuis n’est ni faite ni manquée, et ne pèse pas sur l’assiduité', () => {
    const mon = ses('2026-12-07', 'easy', 45), tue = ses('2026-12-08', 'quality', 60), thu = ses('2026-12-10', 'easy', 45), sun = ses('2026-12-13', 'long', 100);
    const st = ses('2026-12-10', 'strength', 30);
    const prev = ses('2026-12-02', 'easy', 45);
    const r = [run('2026-12-07', 'easy', 45)];
    // Dernières données du mardi 8, on est vendredi 11
    const m = matchPlan([prev, mon, tue, thu, st, sun], r, [], '2026-12-11', undefined, '2026-12-08');
    expect([prev, mon, tue, thu, st, sun].map((x) => byKey(m, x).state)).toEqual(['missed', 'done', 'unsynced', 'unsynced', 'unsynced', 'upcoming']);
    expect(m.adherence.last4).toEqual({ done: 1, due: 2, pct: 50 });
    // La semaine suivante, toujours en panne : rien ne devient manqué
    const later = matchPlan([mon, tue, thu, sun], r, [], '2026-12-16', undefined, '2026-12-08');
    expect(later.adherence.all).toEqual({ done: 1, due: 1, pct: 100 });
    expect(later.adherence.streak).toBe(0);
    // Synchro revenue : jugement normal
    expect(byKey(matchPlan([mon, tue], r, [], '2026-12-16'), tue).state).toBe('missed');
  });
});

describe('completion', () => {
  it('footing couru trop vite : intensité pénalisée', () => {
    const e = ses('2026-12-09', 'easy', 45);
    const calm = completion(e, [run('2026-12-09', 'easy', 45, { zones5: [600, 1800, 300, 0, 0] })]);
    expect(calm.intensity).toBe(100);
    expect(calm.global).toBe(100);
    const fast = completion(e, [run('2026-12-09', 'easy', 45, { zones5: [0, 600, 1200, 900, 0] })]);
    expect(fast.intensity).toBe(30);
    expect(fast.global).toBeLessThan(80);
  });

  it('sans zones de FC : volume seul, note estimée', () => {
    const c = completion(ses('2026-12-08', 'quality', 60), [run('2026-12-08', 'interval', 54)]);
    expect(c).toEqual({ ratio: 0.9, volume: 90, intensity: null, global: 90, estimated: true, color: 'green', structure: null });
  });
});

describe('outils', () => {
  it('inferKind lit les noms du calendrier COROS', () => {
    expect(inferKind('10KM-S3-4-Sortie Longue')).toBe('long');
    expect(inferKind('Seuil 3x10\'')).toBe('quality');
    expect(inferKind('VMA courte')).toBe('quality');
    expect(inferKind('Renfo bas du corps')).toBe('strength');
    expect(inferKind('Footing')).toBe('easy');
  });

  it('rankCandidates trie les sorties d’une séance, raisons comprises', () => {
    const q = ses('2026-12-08', 'quality', 60);
    const a = run('2026-12-09', 'interval', 60);
    const b = run('2026-12-08', 'easy', 45);
    const ranked = rankCandidates(q, [a, b, run('2026-12-20', 'interval', 60)]);
    expect(ranked.map((x) => x.runs)).toEqual([[a.id], [b.id]]);
    expect(ranked[0].pair.shift).toBe(1);
  });

  it('weekOf donne le lundi', () => {
    expect(weekOf('2026-12-13')).toBe('2026-12-07');
    expect(weekOf('2026-12-14')).toBe('2026-12-14');
  });
});

describe('blocs corrigés à la main', () => {
  const s = { date: '2026-12-15', name: "Seuil 3 × 8'", kind: 'quality' as const, durationSec: 3600, distanceKm: null, steps: "15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2" };
  const b = (start: number, sec: number, hr: number) => [start * 3, sec * 3.8, sec, 3.8, hr, start, 0, 0, hr + 5, null];
  const run = { id: '1', date: '2026-12-15', durationSec: 3420, distanceKm: 11, type: 'interval' as const, blocks: [b(900, 480, 170), b(1500, 300, 172), b(1800, 180, 176), b(2100, 480, 177), b(2700, 20, 150)] };
  const of = (blocks?: Record<string, [number, number][]>) =>
    matchPlan([s], [run], [{ session: sessionKey(s.date, s.name), activities: ['1'], at: '2026-12-15T20:00:00Z', ...(blocks ? { blocks } : {}) }], '2026-12-22').sessions[0].completion!;

  it('durées additionnées, bloc ignoré, volume inchangé', () => {
    const auto = of(), c = of({ '1': [[900, 1], [1500, 2], [1800, 2], [2100, 3], [2700, 0]] });
    expect(auto.extra).toBe(2);
    expect(c.extra).toBe(0);
    expect(c.checks!.map((x) => [x.done?.sec, x.status])).toEqual([[480, 'ok'], [480, 'ok'], [480, 'ok']]);
    expect(c.checks![1].done).toMatchObject({ startSec: 1500, hr: 174, hrPeak: 181 });
    expect(c.volume).toBe(auto.volume);
  });

  it('répétition laissée vide : manquante ; répétition disparue du plan : bloc en trop', () => {
    const c = of({ '1': [[900, 2], [2100, 9], [1500, 0], [1800, 0], [2700, 0]] });
    expect(c.checks!.map((x) => x.status)).toEqual(['missing', 'ok', 'missing']);
    expect(c.extra).toBe(1);
  });
});
