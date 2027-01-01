import { Activity, Athlete, Goal } from './models';
import {
  chance, consensus, csTime, daySd, freshnessPct, goalContext, normalCdf, raceCategory, trailModels, TRAIL_EXPONENT, trailExponent, trailTime,
  evaluateGoal, ultraModel, targetVerdict, readinessVerdict, oddsWords, projectedTsb, goalCalendar,
  planFollow, PlanFollow, goalResult, confidenceNote, confidencePhrase, confidenceText, evaluateWhatIf, goalAim, planGap, plannedKmPerWeek,
} from './goals';
import { PlannedCalendar, PlannedSession } from './models';
import { classifyAll, kmEffortOf } from './science';
import { courseSegments } from './course';
import { raceDemand } from './quality-load';
import { priorCost, segmentsEffortKm } from './terrain';

const ath: Athlete = { hrMax: 195, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };

function run(date: string, distanceKm: number, durationSec: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: date + distanceKm, sportType: 100, kind: 'road', date, name: '', start: null, durationSec, distanceKm,
    avgHr: null, calories: null, lat: null, lon: null, ...extra,
  };
}

describe('statistiques', () => {
  it('approche la loi normale', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.2816)).toBeCloseTo(0.1, 3);
  });

  it('calcule la moyenne géométrique pondérée et la dispersion', () => {
    const c = consensus([
      { key: 'vdot', label: 'a', seconds: 100, weight: 1, note: '' },
      { key: 'cs', label: 'b', seconds: 400, weight: 1, note: '' },
    ])!;
    expect(c.seconds).toBeCloseTo(200, 6);
    expect(c.spread).toBeCloseTo(Math.log(2), 6);
    expect(consensus([])).toBeNull();
  });

  it('donne 50 % pile sur la médiane, plus quand l’objectif est plus lent', () => {
    expect(chance(5700, 5700, 0.04)).toBeCloseTo(0.5, 6);
    expect(chance(5900, 5700, 0.04)).toBeGreaterThan(0.75);
    expect(chance(5500, 5700, 0.04)).toBeLessThan(0.25);
  });
});

describe('modèles', () => {
  it('raccorde la vitesse critique entre 10 km et marathon', () => {
    const cs = { cs: 4, dPrime: 200, r2: 1, points: [] };
    expect(csTime(cs, 42195)).toBeCloseTo(42195 / (0.85 * 4), 3);
    expect(csTime(cs, 21097.5)).toBeCloseTo(21097.5 / (0.92 * 4), 3);
  });

  it('pénalise une fraîcheur trop basse ou trop haute', () => {
    expect(freshnessPct(15)).toBe(0);
    expect(freshnessPct(-15)).toBeCloseTo(2, 6);
    expect(freshnessPct(45)).toBeCloseTo(1, 6);
  });

  it('compte le D− à 300 m par km-effort, égal au D+ s\'il est absent', () => {
    expect(kmEffortOf(10, 500, 300)).toBeCloseTo(10 + 5 + 1, 9);
    expect(kmEffortOf(10, 600, null)).toBeCloseTo(10 + 6 + 2, 9);
    expect(kmEffortOf(10)).toBe(10);
  });

  it('extrapole un trail à la distance équivalent plat', () => {
    const acts = [run('2026-09-01', 30, 4 * 3600, { kind: 'trail', elevGain: 1000, elevLoss: 900, name: 'Trail des Pics' })];
    const goal: Goal = { id: 'g', name: 'Trail', date: '2026-11-21', distanceKm: 50, elevGain: 1500, elevLoss: 1500, kind: 'trail' };
    const today = new Date(2026, 9, 7);
    const ctx = goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null);
    const [m] = trailModels(goal, ctx);
    // Sans FIT, la courbe de pente est la courbe commune et les profils sont synthétiques
    const eq = (km: number, up: number, down: number) => segmentsEffortKm(courseSegments({ distanceKm: km, elevGain: up, elevLoss: down, kind: 'trail' }), priorCost);
    expect(m.seconds).toBeCloseTo(trailTime(4 * 3600, eq(30, 1000, 900), eq(50, 1500, 1500)), 3);
  });

  it('fait grandir l’exposant de Riegel avec la durée de l’effort', () => {
    expect(trailExponent(3 * 3600)).toBe(TRAIL_EXPONENT);
    expect(trailExponent(11 * 3600)).toBeGreaterThan(1.14);
    expect(trailExponent(30 * 3600)).toBe(1.2);
    // Sous 6 h de bout en bout : Riegel à 1,10
    expect(trailTime(2 * 3600, 20, 40)).toBeCloseTo(2 * 3600 * Math.pow(2, TRAIL_EXPONENT), 0);
    // Un 160 km de 26 h ramené à la moitié : plus rapide qu'avec 1,10 partout, et l'aller-retour revient au départ
    const half = trailTime(26 * 3600, 230, 115);
    expect(half).toBeLessThan(26 * 3600 * Math.pow(0.5, TRAIL_EXPONENT));
    expect(half).toBeGreaterThan(26 * 3600 * Math.pow(0.5, 1.2));
    expect(trailTime(half, 115, 230)).toBeCloseTo(26 * 3600, -2);
  });

  it('compte moins un parcours roulant que le km-effort, plus un parcours raide', () => {
    const eq = (km: number, up: number) => segmentsEffortKm(courseSegments({ distanceKm: km, elevGain: up, elevLoss: up, kind: 'trail' }), priorCost);
    // Ultra roulant (27 m/km) : ≈ 90 km équivalent plat pour 109 km-effort
    expect(eq(80, 2200)).toBeLessThan(0.9 * kmEffortOf(80, 2200, 2200));
    expect(eq(80, 2200)).toBeGreaterThan(80);
    // Plus raide à D+ égal : plus coûteux
    expect(eq(40, 2200)).toBeGreaterThan(eq(80, 2200) - 40);
  });

  it('simule un ultra à FC d\'ultra à partir des sorties longues', () => {
    // 5 sorties de 2 h, tours de 1 km à 6:00/km (gap 360) et FC 157 (LT1 = 80 % de 195)
    const km = Array.from({ length: 20 }, () => [1000, 360, 157, 20, 20, 360, 0, 170]);
    const acts: Activity[] = [];
    for (let i = 0; i < 5; i++) {
      const d = new Date(2026, 8, 1 + i * 5);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      acts.push(run(iso, 20, 7200, { km: km as Activity['km'], avgHr: 157 }));
    }
    const goal: Goal = { id: 'g', name: 'Ultra', date: '2026-11-21', distanceKm: 80, elevGain: 2200, kind: 'trail' };
    const today = new Date(2026, 9, 7);
    const ctx = goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null);
    const ultra = ultraModel(goal, ctx)!;
    // ≈ 90 km équivalent plat à 10 km/h, moins vite sur les sentiers, usure et 5 % d'arrêts : bien plus que 9 h
    const eq = segmentsEffortKm(courseSegments(goal), priorCost);
    expect(eq).toBeGreaterThan(85);
    expect(ultra.seconds).toBeGreaterThan((eq / 10) * 3600 * 1.05);
    expect(ultra.seconds).toBeLessThan(16 * 3600);
    expect(ultraModel({ ...goal, distanceKm: 20, elevGain: 0 }, ctx)).toBeNull();
  });

  it('classe les courses et élargit l\'incertitude avec la distance', () => {
    expect(raceCategory({ id: 'a', name: '', date: '2026-01-01', distanceKm: 42.195, kind: 'road' })).toBe('road');
    expect(raceCategory({ id: 'b', name: '', date: '2026-01-01', distanceKm: 30, elevGain: 1500, kind: 'trail' })).toBe('trail');
    expect(raceCategory({ id: 'c', name: '', date: '2026-01-01', distanceKm: 80, elevGain: 2200, kind: 'trail' })).toBe('ultra');
    expect(raceCategory({ id: 'd', name: '', date: '2026-01-01', distanceKm: 100, kind: 'road' })).toBe('ultra');
    expect(daySd('road', 5)).toBeCloseTo(0.02, 6);
    expect(daySd('road', 42.195)).toBeCloseTo(0.04, 6);
    expect(daySd('ultra', 80)).toBeGreaterThan(daySd('trail', 30));
  });

  it('situe l\'objectif face au niveau : le chrono médian est « à ton niveau »', () => {
    expect(targetVerdict(chance(100, 100, 0.04)).label).toBe('À ton niveau');
    expect(targetVerdict(0.04).label).toBe('Hors de portée');
    expect(targetVerdict(0.15).label).toBe('Au-delà de ton niveau');
    expect(targetVerdict(0.3).label).toBe('À ton niveau');
    expect(targetVerdict(0.69).label).toBe('À ton niveau');
    expect(targetVerdict(0.8).label).toBe('Avec de la marge');
    // Seuils jugés sur le pourcentage affiché : 9,6 % s'écrit « 10 % »
    expect(targetVerdict(0.096).label).toBe('Au-delà de ton niveau');
    expect(targetVerdict(0.094).label).toBe('Hors de portée');
    expect(targetVerdict(0.296).label).toBe('À ton niveau');
    expect(targetVerdict(0.696).label).toBe('Avec de la marge');
    expect(readinessVerdict(85).label).toBe('Prêt');
    expect(readinessVerdict(30).label).toBe('Insuffisant');
  });

  it('dit les chances en mots', () => {
    expect(oddsWords(0.5)).toBe('1 chance sur 2');
    expect(oddsWords(0.48)).toBe('1 chance sur 2');
    expect(oddsWords(0.76)).toBe('3 chances sur 4');
    expect(oddsWords(0.6)).toBe('60 % de chances');
    expect(oddsWords(0.995)).toBe('quasi certain');
  });
});

describe('évaluation', () => {
  it('donne la confiance : chances du chrono visé, préparation projetée pour finir', () => {
    const acts: Activity[] = [];
    for (let i = 0; i < 60; i++) {
      const d = new Date(2026, 7, 1 + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      acts.push(run(iso, i % 7 === 6 ? 20 : 9, i % 7 === 6 ? 7200 : 2900, { trainingLoad: 80 }));
    }
    acts.push(run('2026-09-20', 10, 2600, { name: '10 km de la ville', avgHr: 180, trainingLoad: 150 }));
    const today = new Date(2026, 9, 14);
    const types = classifyAll(acts, ath);
    const semi: Goal = { id: 's', name: 'Semi', date: '2026-10-18', distanceKm: 21.0975, targetSec: 5640, kind: 'road' };
    const e = evaluateGoal(semi, goalContext(semi, acts, types, ath, today, { Semi: '1:38:30' }, null), today, acts)!;
    expect(e.daysLeft).toBe(4);
    expect(e.models.map((m) => m.label)).toContain('VDOT de Daniels');
    expect(e.probability).toBeGreaterThan(0);
    expect(e.probability).toBeLessThan(1);
    // La confiance est la probabilité du chrono visé avec le niveau projeté au jour J
    expect(e.index).toBe(Math.round(e.probability! * 100));
    expect(e.verdict).toEqual(targetVerdict(e.probability!));
    expect(e.targetVerdict).toEqual(targetVerdict(e.probability!));
    // À 4 jours, en plein affûtage : plus d'entraînement projeté, ni d'incertitude de projection
    expect(e.projection.scenario).toBe('taper');
    expect(e.projection.factor).toBe(1);
    expect(e.uncertainty.projection).toBe(0);
    expect(e.safe).toBeGreaterThan(e.predicted);
    expect(e.bold).toBeLessThan(e.predicted);
    expect(e.low).toBeLessThan(e.predicted);
    expect(e.high).toBeGreaterThan(e.predicted);

    const finish: Goal = { id: 'f', name: 'Finir', date: '2026-12-01', distanceKm: 30, kind: 'road' };
    const f = evaluateGoal(finish, goalContext(finish, acts, types, ath, today, {}, null), today, acts)!;
    expect(f.probability).toBeNull();
    expect(f.targetVerdict).toBeNull();
    expect(f.index).toBe(Math.round(f.readinessProjected * 100));
    expect(f.verdict).toEqual(readinessVerdict(f.index));
    // Sans plan : « si tu continues comme maintenant », critères tels qu'aujourd'hui
    expect(f.projection.scenario).toBe('trend');
    expect(f.readinessProjected).toBeCloseTo(f.readinessScore, 9);
    // Sans barrière : un mot, jamais une note
    expect(confidenceText(f)).toBe(f.verdict.label);
    expect(confidenceNote(f)).toBe('Pour finir');
    expect(confidencePhrase(f)).not.toMatch(/\d/);
    expect(goalAim(finish)).toBe('finir');

    // Barrière horaire : la même loi que le chrono, jugée sur le même niveau
    const at = (cutoffSec: number) => {
      const g = { ...finish, cutoffSec };
      return evaluateGoal(g, goalContext(g, acts, types, ath, today, {}, null), today, acts)!;
    };
    const c = at(4 * 3600);
    expect(c.predicted).toBeCloseTo(f.predicted, 6);
    expect(c.probability).toBeCloseTo(chance(4 * 3600, f.predicted, f.sigma), 9);
    expect(c.index).toBe(Math.round(c.probability! * 100));
    expect(c.verdict.label).toBe('Finir à temps');
    expect(c.targetVerdict).toBeNull();
    expect(confidenceText(c)).toBe(`${c.index} %`);
    expect(goalAim(c.goal)).toBe('finir avant 4:00:00');
    expect(at(2 * 3600).index).toBeLessThan(c.index);
    expect(at(2 * 3600).verdict.tone).toBe('serious');
  });
});

describe('calendrier des séances prévues', () => {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // 10 semaines régulières : 5 sorties par semaine, une longue de 2 h le dimanche
  const acts: Activity[] = [];
  for (let i = 0; i < 70; i++) {
    if (i % 7 === 2 || i % 7 === 4) continue;
    const d = new Date(2026, 6, 27 + i);
    acts.push(run(iso(d), i % 7 === 6 ? 20 : 9, i % 7 === 6 ? 7200 : 2900, { trainingLoad: i % 7 === 6 ? 160 : 70, kind: 'trail', sportType: 102, elevGain: 200 }));
  }
  const today = new Date(2026, 9, 5);
  const goal: Goal = { id: 't', name: 'Trail', date: '2026-11-29', distanceKm: 50, elevGain: 1500, kind: 'trail', targetSec: 7 * 3600 };
  const session = (date: string, km: number, sec: number, load: number, name = 'Footing'): PlannedSession =>
    ({ date, name, distanceKm: km, durationSec: sec, load });
  const sessions: PlannedSession[] = [];
  for (let d = new Date(2026, 9, 6); d < new Date(2026, 10, 29); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 2)) {
    sessions.push(session(iso(d), 8, 2700, 65));
  }
  sessions.push(session('2026-11-08', 22, 9000, 200, 'Sortie longue nocturne'));
  const cal: PlannedCalendar = { source: 'coros', fetchedAt: today.toISOString(), from: iso(today), to: '2027-02-02', sessions };

  it('ne garde que les séances à faire avant la course, ignore un calendrier périmé ou une course passée', () => {
    const c = goalCalendar(goal, cal, acts, today, false)!;
    expect(c.sessions.every((x) => x.date > iso(today) && x.date < goal.date)).toBe(true);
    expect(c.last).toBe('2026-11-27');
    expect(goalCalendar(goal, { ...cal, fetchedAt: '2026-09-01T00:00:00Z' }, acts, today, false)).toBeNull();
    expect(goalCalendar(goal, cal, acts, today, true)).toBeNull();
  });

  it('projette la fraîcheur sur la charge prévue plutôt que sur un affûtage supposé', () => {
    const race = new Date(2026, 10, 29);
    const c = goalCalendar(goal, cal, acts, today, false);
    const base = projectedTsb(acts, today, race)!;
    const planned = projectedTsb(acts, today, race, 0.5, c)!;
    expect(base.planned).toBe(false);
    expect(planned.planned).toBe(true);
    expect(planned.now).toBeCloseTo(base.now, 9);
    expect(planned.race).not.toBeCloseTo(base.race, 1);
    // Rien de prévu après aujourd'hui : repos complet jusqu'à la course, plus frais qu'avec l'affûtage supposé
    const rest = projectedTsb(acts, today, race, 0.5, { fetchedAt: cal.fetchedAt, sessions: [session(iso(today), 0, 0, 0)], last: '2026-11-27' })!;
    expect(rest.race).toBeGreaterThan(base.race);
  });

  it('projette la préparation sur les séances prévues et le dit', () => {
    const ctxOf = (g: Goal, planned: PlannedCalendar | null) => goalContext(g, acts, classifyAll(acts, ath), ath, today, {}, null, planned);
    // Objectif à ton niveau d'aujourd'hui (les cibles de préparation ne sont ni allégées ni renforcées)
    const level = { ...goal, targetSec: Math.round(evaluateGoal(goal, ctxOf(goal, null), today, acts)!.base) };
    const without = evaluateGoal(level, ctxOf(level, null), today, acts)!;
    const withPlan = evaluateGoal(level, ctxOf(level, cal), today, acts)!;
    expect(withPlan.demand.factor).toBeCloseTo(1, 1);
    expect(without.plannedPrep).toBe(false);
    expect(withPlan.plannedPrep).toBe(true);
    const longest = (e: typeof withPlan) => e.readiness.find((r) => r.quality === 'durability')!;
    // Sans calendrier : comptée telle qu'aujourd'hui, le repère tenu chaque semaine n'est qu'atteignable (levier) ; avec :
    // une seule sortie longue prévue (2 h 30), moins que le repère de l'ultra
    expect(longest(without).projected).toBe(longest(without).score);
    expect(longest(without).reachable).toBeGreaterThan(longest(without).score);
    expect(longest(without).leverLabel).toBe('Allonger ta sortie longue, jusqu\'à 3 h 15 au plus');
    expect(longest(withPlan).projected).toBeLessThan(1);
    expect(longest(withPlan).planned).toMatch(/min\/sem au 15 nov\. \(75 min prévues\)$/);
    expect(longest(withPlan).advice).toMatch(/^Ton calendrier mène à ≈ \d+ min par semaine, pour \d+ min à viser/);
    // Course de jour (pas d'heure de départ, ≈ 7 h) : pas de critère « Sorties de nuit »
    expect(withPlan.readiness.find((r) => r.label === 'Sorties de nuit')).toBeUndefined();
    // Ultra : pas de VO₂max ni de spécifique, montée et descente, la base reste dans le volume
    expect(withPlan.readiness.filter((r) => r.quality).map((r) => r.quality)).toEqual(['threshold', 'durability', 'climb', 'descent', 'economy']);

    // Départ à 18 h fin novembre : arrivée de nuit, le critère revient avec la séance nocturne prévue
    const evening: Goal = { ...level, startTime: '18:00' };
    const atNight = evaluateGoal(evening, goalContext(evening, acts, classifyAll(acts, ath), ath, today, {}, null, cal), today, acts)!;
    expect(atNight.readiness.find((r) => r.label === 'Sorties de nuit')!.planned).toBe('1 séance de nuit');
    expect(withPlan.calendar!.sessions.length).toBeGreaterThan(20);
    // Hors fenêtre de fraîcheur (> 21 jours) : seul l'ajustement « Préparation » dépend du calendrier
    expect(withPlan.adjustments.find((a) => a.label === 'Fraîcheur')).toBeUndefined();
    // Le plan sert à la projection ; sans lui, « si tu continues comme maintenant », gardé pour comparaison
    expect(withPlan.projection.scenario).toBe('plan');
    expect(without.projection.scenario).toBe('trend');
    expect(without.withoutPlan).toBeNull();
    expect(withPlan.withoutPlan!.index).toBe(without.index);
  });

  it('tempère la projection par l’assiduité du plan suivi', () => {
    const ctxOf = (follow: PlanFollow | null) => goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null, cal, follow);
    const item = (e: ReturnType<typeof evaluateGoal>) => e!.readiness.find((r) => r.quality === 'durability')!;
    const full = evaluateGoal(goal, ctxOf(null), today, acts)!;
    const half = evaluateGoal(goal, ctxOf({ done: 1, due: 4, factor: 0.6 }), today, acts)!;
    expect(item(half).projected).toBeLessThanOrEqual(item(full).projected);
    expect(item(half).explain).toMatch(/Plan suivi : .* multiplié par 0,6 \(1 séance clé faite sur 4/);
    expect(item(full).explain).not.toMatch(/Plan suivi/);
    expect(half.readinessProjected).toBeLessThan(full.readinessProjected);
  });

  it('planFollow : 3 semaines de recul, assiduité bornée à [0,6 ; 1]', () => {
    const match = (first: string, done: number, due: number) =>
      ({ sessions: [{ date: first }], adherence: { keyLast4: { done, due, pct: due ? Math.round((done / due) * 100) : null } } });
    const day = (n: number) => iso(new Date(today.getTime() - n * 86_400_000));
    expect(planFollow(null, today)).toBeNull();
    expect(planFollow(match(day(10), 3, 3), today)).toBeNull();
    expect(planFollow(match(day(30), 0, 0), today)).toBeNull();
    // Une absence isolée ne pèse presque pas, deux pèsent ; passer une séance exprès compte moitié moins
    expect(planFollow(match(day(30), 3, 4), today)).toEqual({ done: 3, due: 4, factor: 0.99 });
    expect(planFollow(match(day(30), 2, 4), today)!.factor).toBeCloseTo(0.74, 6);
    const skips = match(day(30), 2, 4);
    skips.sessions.push(...[day(3), day(9)].map((date) => ({ date, isKey: true, state: 'skipped' })));
    expect(planFollow(skips, today)!.factor).toBe(0.99);
    expect(planFollow(match(day(30), 1, 5), today)!.factor).toBe(0.6);
    expect(planFollow(match(day(30), 4, 4), today)!.factor).toBe(1);
  });

  it('lit dans les étapes d’un plan importé le travail que le calendrier COROS ne dit pas', () => {
    // Trail de 30 km (pas un ultra) : la qualité spécifique y pèse
    const g: Goal = { ...goal, distanceKm: 30, targetSec: 3.5 * 3600 };
    const ctxOf = (planned: PlannedCalendar | null) => goalContext(g, acts, classifyAll(acts, ath), ath, today, {}, null, planned);
    const item = (e: ReturnType<typeof evaluateGoal>) => e!.readiness.find((r) => r.quality === 'specific')!;
    const coros = evaluateGoal(g, ctxOf(cal), today, acts)!;
    expect(coros.plannedPrep).toBe(true);
    // Footings sans étapes : doses types de tes footings, rien à l'allure visée
    expect(item(coros).projected).toBeLessThanOrEqual(item(coros).score + 1e-9);
    // Plan importé avec un bloc à l'allure du chrono visé (équivalent plat) : projeté
    const p = Math.round(g.targetSec! / kmEffortOf(g.distanceKm, g.elevGain, g.elevLoss));
    const clk = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
    const tempo = `20' Z1 + 3×(15' @ ${clk(p - 5)}-${clk(p + 5)} / 3' Z1) + 10' Z1`;
    const steps = [...cal.sessions, ...['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10'].map((d) => ({ ...session(d, 18, 5400, 150, 'Tempo'), imported: true, steps: tempo }))];
    const imported = evaluateGoal(g, ctxOf({ ...cal, sessions: steps }), today, acts)!;
    expect(item(imported).projected).toBeGreaterThan(item(coros).projected + 0.2);
    expect(item(imported).planned).toMatch(/\(180 min prévues\)$/);
  });

  it('proportionne les cibles de préparation à l’objectif face au niveau', () => {
    const ctx = goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null, null);
    const level = evaluateGoal(goal, ctx, today, acts)!.base;
    const vol = (targetSec?: number) => {
      const g = { ...goal, targetSec };
      const e = evaluateGoal(g, goalContext(g, acts, classifyAll(acts, ath), ath, today, {}, null, null), today, acts)!;
      return { target: parseFloat(e.readiness.find((r) => r.label === 'Volume')!.target), label: e.demand.label };
    };
    const easy = vol(level * 1.08), even = vol(level), hard = vol(level * 0.95), finish = vol(undefined);
    expect(hard.target).toBeGreaterThan(even.target);
    expect(even.target).toBeGreaterThan(finish.target);
    expect(finish.target).toBeGreaterThan(easy.target);
    expect(hard.label).toMatch(/plus rapide que ton niveau/);
    expect(easy.label).toMatch(/sous ton niveau/);
  });

  it('compte le renfo coché dans l’économie de course', () => {
    const econ = (strength: { date: string; dose: number }[]) => evaluateGoal(goal, goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null, null, null, null, strength), today, acts)!
      .readiness.find((r) => r.quality === 'economy')!;
    const renfo = ['2026-09-22', '2026-09-25', '2026-09-29', '2026-10-02', '2026-10-06'].map((date) => ({ date, dose: 15 }));
    expect(econ(renfo).score).toBeGreaterThan(econ([]).score + 0.3);
    // Une séance cochée après le jour d'évaluation ne compte pas
    expect(econ([{ date: '2026-10-20', dose: 15 }]).score).toBe(econ([]).score);
    expect(econ([]).leverLabel).toBe('Renfo et pliométrie 2 fois par semaine');
  });

  it('proportionne les repères des qualités à l’objectif face au niveau', () => {
    const ctx = goalContext(goal, acts, classifyAll(acts, ath), ath, today, {}, null, null);
    const level = evaluateGoal(goal, ctx, today, acts)!.base;
    const items = (targetSec?: number) => {
      const g = { ...goal, targetSec };
      return evaluateGoal(g, goalContext(g, acts, classifyAll(acts, ath), ath, today, {}, null, null), today, acts)!.readiness.filter((r) => r.quality);
    };
    const hard = items(level * 0.92), even = items(level);
    const seuil = (xs: typeof hard) => parseFloat(xs.find((r) => r.quality === 'threshold')!.target);
    expect(seuil(hard)).toBeGreaterThan(seuil(even));
    // Poids : ceux de la course hors base, laissée au volume (ultra au dénivelé modeste : montée et descente allégées)
    const base = raceDemand(goal, 'ultra').weights.base;
    expect(Math.abs(even.reduce((t, r) => t + r.weight, 0) - 100 * (1 - base))).toBeLessThanOrEqual(2);
  });
});


describe('confiance projetée au jour J', () => {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = (s: string, n: number) => { const d = new Date(s); d.setDate(d.getDate() + n); return d; };
  // 14 semaines régulières jusqu'au 1er février : 6 sorties de 9 km par semaine, un 10 km couru en novembre
  const base: Activity[] = [];
  for (let i = 0; i < 98; i++) {
    if (i % 7 === 3) continue;
    base.push(run(iso(day('2026-10-26T12:00:00', i)), 9, 9 * 300, { trainingLoad: 70 }));
  }
  base.push(run('2026-11-22', 10, 2580, { name: '10 km de la ville', avgHr: 182, trainingLoad: 150 }));
  const race = '2027-02-14';
  const semi: Goal = { id: 'semi', name: 'Semi', date: race, distanceKm: 21.0975, targetSec: 5700, kind: 'road' };

  it('ne baisse pas pendant l’affûtage : l’entraînement est mesuré à son début', () => {
    // Affûtage de 10 jours (semi) : du 4 au 13 février, volume divisé par trois
    const taperStart = new Date(2027, 1, 4);
    const before = [...base];
    for (let i = 0; i < 3; i++) before.push(run(iso(day('2027-02-01T12:00:00', i)), 9, 2700, { trainingLoad: 70 }));
    const during = [...before, run('2027-02-06', 6, 1800, { trainingLoad: 40 }), run('2027-02-09', 6, 1700, { trainingLoad: 45 })];
    const evalAt = (acts: Activity[], at: Date) => evaluateGoal(semi, goalContext(semi, acts, classifyAll(acts, ath), ath, at, {}, null), at, acts)!;
    const atStart = evalAt(before, taperStart);
    const late = evalAt(during, new Date(2027, 1, 11));
    expect(atStart.projection.scenario).toBe('taper');
    expect(late.projection.scenario).toBe('taper');
    expect(late.readinessScore).toBeCloseTo(atStart.readinessScore, 9);
    // Le volume réduit ne ralentit pas le niveau ; la fraîcheur qui revient peut l'améliorer
    expect(late.predicted).toBeLessThanOrEqual(atStart.predicted * 1.0001);
    expect(late.index).toBeGreaterThanOrEqual(atStart.index);
  });

  it('projette le niveau avec le plan, et garde « sans le plan » pour comparer', () => {
    const today = new Date(2026, 11, 20);
    const acts = base.filter((a) => a.date <= iso(today));
    // Plan : 8 sorties de 10 km par semaine jusqu'à la course (≈ 80 km/sem, pour ≈ 54 aujourd'hui)
    const sessions: PlannedSession[] = [];
    for (let i = 1; i < 56; i++) {
      if (i % 7 === 3) continue;
      sessions.push({ date: iso(day('2026-12-20T12:00:00', i)), name: 'Footing', distanceKm: 13, durationSec: 3900, load: 80 });
    }
    const cal: PlannedCalendar = { source: 'import', fetchedAt: today.toISOString(), from: iso(today), to: race, sessions };
    const ctxOf = (planned: PlannedCalendar | null) => goalContext(semi, acts, classifyAll(acts, ath), ath, today, {}, null, planned);
    const trend = evaluateGoal(semi, ctxOf(null), today, acts)!;
    const plan = evaluateGoal(semi, ctxOf(cal), today, acts)!;
    expect(trend.projection.scenario).toBe('trend');
    expect(plan.projection.scenario).toBe('plan');
    expect(plan.projection.factor).toBeLessThan(trend.projection.factor);
    expect(plan.projection.factor).toBeGreaterThanOrEqual(0.95);
    expect(plan.predicted).toBeLessThan(trend.predicted);
    expect(plan.index).toBeGreaterThan(trend.index);
    expect(plan.withoutPlan!.index).toBe(trend.index);
    // Plus l'affûtage est loin, plus la projection est incertaine
    expect(plan.uncertainty.projection).toBeGreaterThan(0);
    // Volume déjà au-dessus de la cible (≈ 36 km/sem pour un semi) : pas de levier de volume ; les autres font gagner un point au moins
    expect(trend.levers.some((l) => l.label.startsWith('Monter vers'))).toBe(false);
    expect(trend.levers.every((l) => l.gain >= 1)).toBe(true);
  });

  it('« Et si… ? » : les mêmes réglages redonnent l’évaluation, plus de volume et d’assiduité la font monter', () => {
    const today = new Date(2026, 11, 20);
    const acts = base.filter((a) => a.date <= iso(today));
    const sessions: PlannedSession[] = [];
    for (let i = 1; i < 56; i++) {
      if (i % 7 !== 3) sessions.push({ date: iso(day('2026-12-20T12:00:00', i)), name: 'Footing', distanceKm: 9, durationSec: 2700, load: 70 });
    }
    const cal: PlannedCalendar = { source: 'import', fetchedAt: today.toISOString(), from: iso(today), to: race, sessions };
    for (const planned of [null, cal]) {
      const ctx = goalContext(semi, acts, classifyAll(acts, ath), ath, today, {}, null, planned, planned && { done: 4, due: 5, factor: 0.8 });
      const e = evaluateGoal(semi, ctx, today, acts)!;
      const km = plannedKmPerWeek(e)!;
      const sim = (w: Parameters<typeof evaluateWhatIf>[4], g = semi) => evaluateWhatIf(g, ctx, today, e, w)!;
      expect(sim({ kmPerWeek: km, ...(planned ? { follow: 0.8 } : {}) }).predicted).toBeCloseTo(e.predicted, 6);
      expect(sim({ kmPerWeek: km * 1.3 }).predicted).toBeLessThan(e.predicted);
      expect(sim({ kmPerWeek: km * 0.6 }).predicted).toBeGreaterThan(e.predicted);
      expect(sim({}, { ...semi, targetSec: 6000 }).index).toBeGreaterThan(e.index);
      if (planned) {
        expect(sim({ follow: 1 }).predicted).toBeLessThan(e.predicted);
        expect(sim({ follow: 0.6 }).predicted).toBeGreaterThan(e.predicted);
      }
    }
  });

  it('une seule séance clé manquée coûte 2 points au plus ; « Monter vers » et « Et si… ? » disent le même gain', () => {
    const today = new Date(2026, 11, 20);
    const acts = base.filter((a) => a.date <= iso(today));
    const sessions: PlannedSession[] = [];
    for (let i = 1; i < 56; i++) {
      if (i % 7 !== 3) sessions.push({ date: iso(day('2026-12-20T12:00:00', i)), name: i % 7 === 5 ? 'Seuil 3 × 10 min' : 'Footing', distanceKm: 11, durationSec: 3300, load: 70 });
    }
    const cal: PlannedCalendar = { source: 'import', fetchedAt: today.toISOString(), from: iso(today), to: race, sessions };
    const types = classifyAll(acts, ath);
    const at = (factor: number) => evaluateGoal(semi, goalContext(semi, acts, types, ath, today, {}, null, cal, { done: 7, due: 8, factor }), today, acts)!;
    expect(at(1).index - at(0.99).index).toBeLessThanOrEqual(2);
    expect(at(1).index - at(0.6).index).toBeGreaterThan(at(1).index - at(0.99).index);

    const marathon: Goal = { ...semi, distanceKm: 42.195, targetSec: 12600 };
    const few = acts.filter((_, i) => i % 2 === 0 || acts[i].name);
    const ctx = goalContext(marathon, few, classifyAll(few, ath), ath, today, {}, null);
    const e = evaluateGoal(marathon, ctx, today, few)!;
    const up = e.levers.find((l) => l.label.startsWith('Monter vers'))!;
    const mean = Number(up.detail.match(/≈ (\d+) km\/sem en moyenne/)![1]);
    expect(evaluateWhatIf(marathon, ctx, today, e, { kmPerWeek: mean })!.index - e.index).toBe(up.gain);
  });

  it('petit volume : ni VMA, ni sauts, ni sortie longue hors d’atteinte ; plan B à l’allure de son chrono', () => {
    const today = new Date(2026, 11, 20);
    // Deux footings de 30 min par semaine, et une gêne
    const few: Activity[] = [];
    for (let n = 90; n > 0; n -= 3) few.push(run(iso(day('2026-12-20T12:00:00', -n)), 4, 1800, { avgHr: 150 }));
    few.push(run('2026-12-13', 5, 1750, { name: '5 km du Lac', avgHr: 180, journal: { pain: 'knee' } }));
    const ten: Goal = { id: 't', name: '10 km du Lac', date: '2027-02-14', distanceKm: 10, kind: 'road', targetSec: 3000 };
    const e = evaluateGoal(ten, goalContext(ten, few, classifyAll(few, ath), ath, today, {}, null), today, few)!;
    const said = [...e.levers.flatMap((l) => [l.label, l.detail]), ...e.advice].join(' ');
    expect(said).not.toMatch(/VMA|pliom|1 h 15/);
    expect(said).toContain('sans sauts');
    expect(said).not.toMatch(/ 0 km\/sem/);
    const [, time, pace] = e.advice.find((a) => a.startsWith('Plan B'))!.match(/: ([\d:]+) \(([\d:]+) \/km/)!;
    const sec = (t: string) => t.split(':').reduce((m, x) => m * 60 + Number(x), 0);
    expect(Math.abs(sec(time) / 10 - sec(pace))).toBeLessThan(1);
  });

  it('finir un 5 km : jugé sur la durée courue d’affilée, ni seuil ni VO₂max ; la marche ne compte pas', () => {
    const today = new Date(2026, 2, 2);
    const day = (n: number) => new Date(Date.UTC(2026, 2, 2 + n)).toISOString().slice(0, 10);
    const past = (min: number) => Array.from({ length: 24 }, (_, i) => run(day(-1 - Math.floor(i * 3.5)), min / 7.5, min * 60, { trainingLoad: 25 }));
    const finish: Goal = { id: '5-km-du-lac', name: '5 km du Lac', date: day(42), distanceKm: 5, kind: 'road' };
    const plan = (min: number, steps: string): PlannedCalendar => ({ source: 'coros', fetchedAt: day(0) + 'T08:00:00Z', from: day(0), to: finish.date,
      sessions: [3, 10, 17, 24, 31, 36].map((n) => ({ date: day(n), name: 'Footing', kind: 'easy', distanceKm: min / 7.5, durationSec: min * 60, load: null, steps })) });
    const at = (min: number, calendar: PlannedCalendar | null = null) => {
      const acts = [run(day(-95), 5, 2250, { name: '5 km de la Forêt 2025', avgHr: 175 }), ...past(min).reverse()];
      return evaluateGoal(finish, goalContext(finish, acts, classifyAll(acts, ath), ath, today, {}, null, calendar), today, acts)!;
    };
    const fit = at(30);
    expect(fit.readiness.map((i) => i.label)).toEqual(['Courir assez longtemps', 'Régularité']);
    expect(fit.verdict.label).toBe('Prêt');
    expect(at(12).index).toBeLessThan(60);
    expect(at(12, plan(30, "30' Z2")).index).toBeGreaterThan(at(12).index + 15);
    expect(at(12, plan(30, "10×(2' Z2 / 1' Z1)")).index).toBe(at(12).index);
  });

  it('dit quand le plan n’apporte rien, et ce qui lui manque', () => {
    const item = (label: string, weight: number, projected: number, reachable: number) => ({ label, weight, projected, reachable }) as never;
    const e = { index: 42, probability: 0.42, withoutPlan: { index: 43, probability: 0.43, predicted: 1 }, readiness: [item('Volume', 25, 0.5, 0.9), item('Seuil', 20, 0.4, 0.8), item('Régularité', 15, 1, 1)] };
    expect(planGap(e)).toBe('Ce plan ne change presque rien à ta confiance (42 %, et 43 % sans lui). Ce qui lui manque surtout : volume et seuil.');
    expect(planGap({ ...e, index: 50 })).toBeNull();
    expect(planGap({ ...e, withoutPlan: null })).toBeNull();
    expect(planGap({ ...e, index: 95, probability: null, withoutPlan: { index: 95, probability: null, predicted: 1 } })).toBeNull();
  });

  describe('allure à venir par composition des séances', () => {
    const today = new Date(2026, 11, 20);
    // 8 semaines : cinq footings de 9 km à 5:00 et un fractionné de 10 km à 4:50 (récupérations comprises) par semaine
    const acts: Activity[] = [];
    for (let i = 0; i < 56; i++) {
      const d = iso(day('2026-10-25T12:00:00', i));
      if (i % 7 === 3) continue;
      acts.push(i % 7 === 5 ? run(d, 10, 2900, { name: 'Fractionné 6 × 1000 m', trainingLoad: 110 }) : run(d, 9, 2700, { name: 'Footing', trainingLoad: 70 }));
    }
    acts.push(run('2026-11-22', 10, 2580, { name: '10 km de la ville', avgHr: 182, trainingLoad: 150 }));
    const plan = (quality: boolean): PlannedCalendar => {
      const sessions: PlannedSession[] = [];
      for (let i = 1; i < 56; i++) {
        if (i % 7 === 3) continue;
        const q = quality && i % 7 >= 5;
        sessions.push({ date: iso(day('2026-12-20T12:00:00', i)), name: q ? 'Seuil 3 × 8\'' : 'Footing', distanceKm: 9, durationSec: null, load: 80 });
      }
      return { source: 'import', fetchedAt: today.toISOString(), from: iso(today), to: race, sessions };
    };
    const projection = (xs: Activity[], cal: PlannedCalendar) =>
      evaluateGoal(semi, goalContext(semi, xs, classifyAll(xs, ath), ath, today, {}, null, cal), today, xs)!.projection;

    it('une séance de côtes, lente en moyenne avec ses récupérations, ne ralentit pas l’allure projetée', () => {
      const before = projection(acts, plan(false));
      // 7 km à 6:47 de moyenne : compté comme une séance de qualité, à ton allure habituelle de qualité
      const after = projection([...acts, run(iso(today), 7, 2850, { name: 'Côte 8 × 120 m' })], plan(false));
      // L'allure projetée suit ton allure réelle (Tanda), mais l'écart entre les deux, qui fait l'effet, ne bouge pas
      const gap = (p: typeof before) => p.future!.paceSec - p.now!.paceSec;
      expect(Math.abs(gap(after) - gap(before))).toBeLessThan(0.3);
      expect(Math.abs(after.factor - before.factor)).toBeLessThan(0.002);
    });

    it('plus de qualité dans le plan que ces dernières semaines : allure projetée plus vive', () => {
      const easy = projection(acts, plan(false));
      const hard = projection(acts, plan(true));
      expect(hard.mix!.future.quality).toBeGreaterThan(hard.mix!.now.quality);
      expect(hard.future!.paceSec).toBeLessThan(easy.future!.paceSec);
      expect(hard.factor).toBeLessThan(easy.factor);
      expect(hard.note).toMatch(/composition des séances/);
    });
  });
});

describe('goalResult', () => {
  const goal: Goal = { id: 'g', name: '5 km', date: '2026-06-14', distanceKm: 5, kind: 'road' };
  it('jamais le déblocage de la veille', () => {
    expect(goalResult(goal, [run('2026-06-13', 5.2, 1800)])).toBeNull();
  });
  it('le jour même avant le lendemain, puis la distance la plus proche', () => {
    const veille = run('2026-06-13', 5, 1800), jour = run('2026-06-14', 5.3, 1100), echauffement = run('2026-06-14', 4.4, 1500);
    expect(goalResult(goal, [veille, echauffement, jour])).toBe(jour);
    expect(goalResult(goal, [run('2026-06-15', 5, 1100)])?.date).toBe('2026-06-15');
  });
});
