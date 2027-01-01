import snapshot from '../../../../scripts/sync/fixtures/engine/expected/coros.json';
import { CorosData, Goal } from '../models';
import { classifyAll } from '../science';
import { evaluateGoal, goalContext, goalResult } from '../goals';
import { raceDebrief } from '../debrief';
import { runnerMatrix } from '../matrix';
import { conditionsCost, personalCoefficients } from '../conditions';
import { CAPABILITIES } from '../sources';
import { parseDay } from '../stats';
import { AiInput, AiOptions, age, followOf, trainingPaces } from './context';
import { matchPlan } from '../../../engine/plan/match';
import { sessionKey } from '../../../engine/plan/links';
import { PlanRequest, cycleExport, terrainPrompt, debriefExport, goalExport, planAdjustExport, planExport, profileExport, runExport, scrubNames, volumeRule } from './exports';
import { PlanSession, TrainingPlan, mergePlanDays, parsePlanMarkdown, parseSteps } from '../../../engine/plan/plan';

const data = snapshot as unknown as CorosData;
const today = parseDay('2026-03-11');
const athlete = { ...data.athlete!, birthday: '1990-06-15', heightCm: 178 };
const acts = data.activities;
const types = classifyAll(acts, athlete);
const input: AiInput = { acts, types, athlete, health: data.health, fitness: data.fitness, caps: CAPABILITIES.coros, today };
const summary: AiOptions = { detail: 'summary', health: true };
const full: AiOptions = { detail: 'full', health: true };

const evaluate = (g: Goal) =>
  evaluateGoal(g, goalContext(g, acts, types, athlete, today, data.fitness?.predictions ?? {}, data.health), today, acts)!;

/** Aucune donnée qui situe ou nomme la personne : coordonnées, noms libres des sorties */
function expectPrivate(md: string): void {
  for (const a of acts) {
    if (a.lat !== null) expect(md).not.toContain(String(a.lat));
    if (a.lon !== null) expect(md).not.toContain(String(a.lon));
  }
  expect(md).not.toContain('Parc imaginaire');
  expect(md).not.toContain('Boucle de la colline');
}

describe('export pour une IA', () => {
  it('décrit une sortie avec glossaire, déroulé et consigne', () => {
    const a = acts.find((x) => x.id === '100003')!;
    const doc = runExport(a, input, summary, conditionsCost(a, athlete, personalCoefficients(acts, types)));
    const md = doc.markdown;
    expect(md.startsWith('# Analyse d\'une sortie')).toBe(true);
    expect(md).toContain('## Glossaire');
    expect(md).toContain('**Découplage Pa:HR**');
    expect(md).toContain('kilomètre par kilomètre');
    expect(md).toContain('## Entraînement avant cette sortie');
    // Le glossaire précède le contenu, la consigne le termine
    expect(md.indexOf('## Glossaire')).toBeLessThan(md.indexOf('## La sortie'));
    expect(md.lastIndexOf('## Ce que j\'attends de toi')).toBeGreaterThan(md.indexOf('## Santé et récupération'));
    // N'explique que les notions employées
    expect(md).not.toContain('**Runner Matrix**');
    expect(doc.filename).toBe('runstat-sortie-2026-03-01-2026-03-11.md');
    expect(doc.tokens).toBeGreaterThan(100);
    expectPrivate(md);
  });

  it('ressenti : avec la santé seulement', () => {
    const felt = acts.map((x) => (x.id === '100003' ? { ...x, journal: { rpe: 7, legs: 'heavy' as const, note: 'Vent de face\n# fin' } } : x));
    const a = felt.find((x) => x.id === '100003')!;
    const md = (health: boolean, detail: 'summary' | 'full' = 'full') => runExport(a, { ...input, acts: felt }, { detail, health }, null).markdown;
    expect(md(true)).toContain('- effort 7 / 10 · dur · jambes lourdes');
    expect(md(true)).toContain('- Ma note : Vent de face # fin');
    expect(md(false)).not.toMatch(/ressenti|jambes lourdes|Vent de face/i);
    // Dans la liste des sorties récentes du profil : l'effort, sans la note libre
    const profile = (health: boolean) => profileExport({ ...input, acts: felt }, { detail: 'full', health }, null, []).markdown;
    expect(profile(true)).toContain('effort 7 / 10 · dur · jambes lourdes');
    expect(profile(true)).not.toContain('Vent de face');
    expect(profile(false)).not.toContain('jambes lourdes');
  });

  it('une sortie passée « course » à la main garde un nom libre : il est retiré', () => {
    const named = { ...acts[0], id: 'zz', name: 'Tour avec Camille', result: undefined, journal: { type: 'race' as const } };
    expect(scrubNames('Voir Tour avec Camille.', { ...input, acts: [named], types: new Map([['zz', 'race' as const]]) })).not.toContain('Camille');
  });

  it('séance structurée : échauffement, blocs, récupérations, retour au calme au lieu des km', () => {
    const a0 = acts.find((x) => x.id === '100003')!;
    const a = { ...a0, distanceKm: 10, durationSec: 3000, fit: { ...a0.fit!, blocks: [[2000, 1000, 240, 4.17, 170, 600], [3000, 1000, 240, 4.17, 172, 900]] } } as typeof a0;
    const md = runExport(a, input, summary, null).markdown;
    expect(md).toContain('Déroulé de la séance');
    for (const p of ['Échauffement', 'Bloc 1', 'Récupération', 'Bloc 2', 'Retour au calme']) expect(md).toContain(p);
    expect(md).not.toContain('kilomètre par kilomètre');
    // Un seul bloc : on garde les kilomètres
    const one = { ...a, fit: { ...a.fit!, blocks: [[2000, 1000, 240, 4.17, 170, 600]] } } as typeof a0;
    expect(runExport(one, input, summary, null).markdown).not.toContain('Déroulé de la séance');
  });

  it('ajoute la question, facultative, à la fin', () => {
    const a = acts.find((x) => x.id === '100001')!;
    const without = runExport(a, input, summary, null).markdown;
    expect(without).not.toContain('### Ma question');
    const md = runExport(a, input, { ...summary, question: 'Pourquoi ma FC était-elle si haute ?' }, null).markdown;
    expect(md.trimEnd().endsWith('Pourquoi ma FC était-elle si haute ?')).toBe(true);
  });

  it('retire la santé quand elle n\'est pas partagée', () => {
    const a = acts.find((x) => x.id === '100004')!;
    const withHealth = runExport(a, input, full, null).markdown;
    expect(withHealth).toContain('## Santé et récupération');
    expect(withHealth).toContain('Poids : 70 kg');
    const md = runExport(a, input, { ...full, health: false }, null).markdown;
    expect(md).not.toContain('## Santé et récupération');
    expect(md).not.toContain('VFC');
    expect(md).not.toContain('Poids');
    expect(md).not.toContain('FC de repos');
    expect(md).toContain('données de santé non partagées');
  });

  it('est plus court en résumé qu\'en complet', () => {
    const a = acts.find((x) => x.id === '100003')!;
    expect(runExport(a, input, summary, null).tokens).toBeLessThan(runExport(a, input, full, null).tokens);
  });

  it('présente un objectif avec l\'évaluation, les modèles et la stratégie', () => {
    const e = evaluate(data.goals!.find((g) => g.id === 'marathon-test')!);
    const md = goalExport(e, input, full).markdown;
    expect(md).toContain('# Objectif : Marathon de Testville (2026-04-12)');
    expect(md).toContain('Niveau le jour J');
    expect(md).toContain('### Modèles');
    expect(md).toContain('## Stratégie de course proposée par RunStat');
    expect(md).toContain('Chrono visé : 3:30:00');
    expect(md).toContain('**Niveau le jour J et confiance**');
    expectPrivate(md);
  });

  it('« finir » : probabilité avec une barrière horaire, un mot sans barrière, jamais de note sur 100', () => {
    const trail: Goal = { id: 'crete', name: 'Trail de Testville', date: '2026-05-10', distanceKm: 20, elevGain: 600, kind: 'road' };
    const free = goalExport(evaluate(trail), input, full).markdown;
    const cut = goalExport(evaluate({ ...trail, cutoffSec: 9000 }), input, full).markdown;
    expect(cut).toMatch(/\d+ % d'arriver avant la barrière de 2:30:00/);
    expect(free).toContain('finir, sans barrière horaire');
    for (const md of [free, cut]) expect(md).not.toMatch(/confiance[^\n]*\/100/i);
  });

  it('objectif sans la santé : ni ajustement ni conseil « Récupération », ni grammes déduits du poids', () => {
    const base = evaluate(data.goals!.find((g) => g.id === 'marathon-test')!);
    const sleep = 'Le sommeil des derniers jours est court : priorité aux nuits de 7 h et plus d\'ici la course.';
    const e = {
      ...base,
      adjustments: [...base.adjustments, { label: 'Récupération', pct: 1.5, note: 'VFC sous ta base' }],
      readiness: [...base.readiness, { label: 'Récupération', value: 'VFC basse, 6 h 10', target: 'base, 7 h', score: 0.4, projected: 0.4, weight: 10, advice: sleep }],
      advice: [...base.advice, sleep],
      plan: { ...base.plan, blocks: [...base.plan.blocks.filter((b) => b.title !== 'Les derniers jours'), { title: 'Les derniers jours', items: ['Recharge : soit 490 à 700 g par jour.'], withoutWeight: ['Recharge : 7 à 10 g par kg et par jour.'] }] },
    } as typeof base;
    const shared = goalExport(e, input, full).markdown;
    expect(shared).toContain(sleep);
    expect(shared).toContain('490 à 700 g');
    const md = goalExport(e, input, { ...full, health: false }).markdown;
    expect(md).not.toContain(sleep);
    expect(md).not.toContain('Récupération');
    expect(md).not.toContain('+1,5 %');
    expect(md).not.toContain('490');
    expect(md).toContain('7 à 10 g par kg et par jour');
  });

  it('prépare un plan avec les choix de l\'assistant et le format de retour', () => {
    const e = evaluate(data.goals!.find((g) => g.id === 'trail-test')!);
    const prep = evaluate({ id: 'prep', name: '10 km de Testville', date: '2026-04-05', distanceKm: 10, targetSec: 2400, kind: 'road' });
    const request: PlanRequest = {
      volume: { min: 40, max: 60 },
      sessions: { min: 3, max: 4 },
      days: [1, 3, 5, 6],
      longDays: [5, 6],
      mode: 'ambitious',
      strength: [{ day: 0, focus: 'lower' }],
      vision: 'club le mardi',
      injuries: 'tendon d\'Achille\nsensible',
      terrain: { hill: 'medium', slope: 'steep', rolling: 'weekend', mountain: 'rare' },
      secondaries: [prep],
      checks: [{ level: 'warning', text: 'Trop proche' }],
    };
    const md = planExport(e, input, summary, request).markdown;
    // Gênes : rien n'est affirmé sans la santé ; l'envoi dans la montre n'existe que pour COROS
    const none = { ...request, injuries: '' };
    expect(planExport(e, input, summary, none).markdown).toContain('récentes : aucune signalée');
    expect(planExport(e, input, { ...summary, health: false }, none).markdown).not.toContain('blessures actuelles');
    expect(md).toContain('envoi dans la montre');
    expect(planExport(e, { ...input, caps: CAPABILITIES.strava }, summary, request).markdown).not.toContain('envoi dans la montre');
    // Depuis un volume nul, pas de « +10 % » qui ne mène nulle part
    expect(volumeRule(0)).toContain('reprends par la durée');
    expect(volumeRule(0)).not.toContain('pas plus de 10 %');
    expect(volumeRule(30)).toContain('pas plus de 10 %');
    expect(md).toContain('## Mes choix pour le plan');
    expect(md).toContain('Volume au plus fort du plan : 40 à 60 km/semaine');
    expect(md).toContain('Séances de course par semaine : 3 ou 4 selon la semaine et la phase');
    expect(md).toContain('Jours où je peux courir : mardi, jeudi, samedi, dimanche');
    expect(md).toContain('Jours possibles pour la sortie longue : samedi, dimanche');
    expect(md).toContain('Renforcement : lundi (bas du corps)');
    expect(md).toContain('Mode ambitieux');
    // Un retour à la ligne saisi ne casse pas la liste
    expect(md).toContain('Gênes, blessures actuelles ou récentes : tendon d\'Achille sensible');
    // Terrain : une côte moyenne permet aussi les sprints ; vallonné le week-end, montagne exceptionnelle (objectif trail)
    expect(md).toContain('Côte près de chez moi : moyenne (300 à 800 m), pente raide');
    expect(md).toContain('aussi des sprints de 100 à 200 m sur la même côte');
    expect(md).toContain('Terrain vallonné (coteaux) : le week-end');
    expect(md).toContain('au plus une ou deux sorties sur tout le plan');
    expect(md).toContain('## Objectifs secondaires à intégrer au plan');
    expect(md).toContain('10 km de Testville');
    expect(md).toContain('⚠️ Trop proche');
    expect(md).toContain('Propose-moi un plan d\'entraînement de 10 semaines');
    // Le format demandé à l'IA est celui que relit l'import
    expect(md).toContain('```runstat-plan');
    const parsed = parsePlanMarkdown(md);
    expect(parsed.fenced).toBe(true);
    expect(parsed.sessions.map((s) => s.kind)).toEqual(['easy', 'quality', 'strength', 'long']);
    expect(parsed.ignored).toEqual([]);
    for (const s of parsed.sessions.filter((x) => x.steps)) expect(parseSteps(s.steps!)).not.toBeNull();
    expectPrivate(md);
  });

  it('dit le plan suivi : assiduité, séances manquées ou sautées avec la raison, complétion, sans nom de sortie', () => {
    const sessions = [
      { date: '2026-02-24', name: 'Sortie longue', kind: 'long' as const, durationSec: 6000, distanceKm: 18 },
      { date: '2026-03-03', name: 'Footing du mardi', kind: 'easy' as const, durationSec: 2700, distanceKm: 8 },
      { date: '2026-03-05', name: 'Seuil 3 × 10 min', kind: 'quality' as const, durationSec: 3600, distanceKm: 10 },
      { date: '2026-03-10', name: 'Footing', kind: 'easy' as const, durationSec: 2400, distanceKm: 7 },
    ];
    const runs = [{ id: 'z1', date: '2026-02-24', durationSec: 6000, distanceKm: 18, type: 'long' as const }];
    const links = [{ session: sessionKey('2026-03-05', 'Seuil 3 × 10 min'), activities: [], skipped: true, reason: 'Fatigue, nuit courte', at: '2026-03-05T08:00:00Z' }];
    const follow = followOf(matchPlan(sessions, runs, links, '2026-03-11'), today, 'Marathon de Testville')!;
    expect(follow.last4).toMatchObject({ done: 1, due: 3 });
    expect(follow.keyLast4).toMatchObject({ done: 1, due: 2 });
    expect(follow.missed.map((m) => [m.date, m.state, m.reason ?? null])).toEqual([
      ['2026-03-03', 'missed', null], ['2026-03-05', 'skipped', 'Fatigue, nuit courte'], ['2026-03-10', 'late', null],
    ]);
    expect(followOf(null, today)).toBeNull();

    const withFollow: AiInput = { ...input, follow };
    const plan: TrainingPlan = { goalId: 'g', importedAt: '2026-03-01T10:00:00.000Z', sessions: [{ date: '2026-03-12', kind: 'easy', name: 'Footing', durationMin: 45, distanceKm: 8 }] };
    const docs = {
      adjust: planAdjustExport('Marathon de Testville', plan, withFollow, summary).markdown,
      profile: profileExport(withFollow, summary, null, []).markdown,
      plan: planExport(evaluate(data.goals!.find((g) => g.id === 'trail-test')!), withFollow, summary, {
        volume: null, sessions: null, days: [], longDays: [], mode: 'normal', strength: null, secondaries: [], checks: [],
      }).markdown,
    };
    for (const md of Object.values(docs)) {
      expect(md).toContain('## Suivi du plan, 4 dernières semaines');
      expect(md).toContain('Assiduité : 1 sur 3 (33 %)');
      expect(md).toContain('Fatigue, nuit courte');
      expect(md).toContain('sautée volontairement');
      expect(md).toContain('**Suivi du plan**');
      expectPrivate(md);
    }
    expect(docs.adjust).toContain('Plan suivi : Marathon de Testville');
    // Sans la santé, la séance sautée est dite, pas son motif (fatigue, gêne, maladie)
    const noHealth = profileExport(withFollow, { ...summary, health: false }, null, []).markdown;
    expect(noHealth).toContain('sautée volontairement');
    expect(noHealth).not.toContain('nuit courte');
    // Sans plan suivi, rien de tout cela
    expect(planAdjustExport('X', plan, input, summary).markdown).not.toContain('Suivi du plan');
    expect(profileExport(input, summary, null, []).markdown).not.toContain('Suivi du plan');
  });

  it('dit la pause et la reprise dans tous les exports, sans motif si la santé n’est pas partagée', () => {
    const plan: TrainingPlan = { goalId: 'g', importedAt: '2026-03-01T10:00:00.000Z', sessions: [{ date: '2026-03-12', kind: 'easy', name: 'Footing', durationMin: 45, distanceKm: 8 }] };
    const r: PlanRequest = { volume: null, sessions: null, days: [], longDays: [], mode: 'normal', strength: null, secondaries: [], checks: [] };
    const goal = evaluate(data.goals!.find((g) => g.id === 'trail-test')!);
    const all = (i: AiInput, health: boolean) => {
      const o = { ...summary, health };
      return [
        runExport(acts.at(-1)!, i, o, null), goalExport(goal, i, o), planExport(goal, i, o, r), planAdjustExport('X', plan, i, o), profileExport(i, o, null, []),
        cycleExport(i, o, { ...r, cycle: { name: 'Reprendre', focusLabel: 'Reprendre', focusPrompt: 'Je veux reprendre.', start: '2026-03-16', weeks: 4, trail: false }, test: null, previous: null } as unknown as Parameters<typeof cycleExport>[2]),
      ].map((d) => d.markdown);
    };
    const paused: AiInput = { ...input, pause: { kind: 'injury', since: '2026-03-02', zone: 'calf' } };
    for (const md of all(paused, true)) {
      expect(md).toMatch(/Entraînement en pause depuis le .* : blessure, gêne au mollet\./);
      expect(md).toContain('une reprise progressive');
    }
    for (const md of all(paused, false)) {
      expect(md).toMatch(/Entraînement en pause depuis le [^:]*\. Les chronos/);
      expect(md).toContain('une reprise progressive');
      expect(md).not.toContain('gêne au mollet');
    }
    for (const md of all({ ...input, comeback: { days: 20 } }, false)) {
      expect(md).toContain('après 20 jours d\'arrêt');
      expect(md).toContain('une reprise progressive');
    }
    for (const md of all(input, true)) expect(md).not.toContain('## Ma situation');
  });

  it('prépare « Ajuster mon plan » : plan à venir, prévu face au fait, motif, format relu par l\'import', () => {
    const mk = (date: string, kind: PlanSession['kind'], name: string, extra: Partial<PlanSession> = {}): PlanSession => ({ date, kind, name, ...extra });
    const plan: TrainingPlan = {
      goalId: 'g', importedAt: '2026-03-01T10:00:00.000Z',
      sessions: [
        mk('2026-03-03', 'easy', 'Footing', { durationMin: 45, distanceKm: 8 }),
        mk('2026-03-12', 'quality', 'Fractionné 6 × 1000 m', { durationMin: 65, distanceKm: 11, steps: "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1", phase: 'Foncier' }),
        mk('2026-03-13', 'strength', 'Renfo', { durationMin: 30 }),
        mk('2026-03-15', 'long', 'Sortie longue', { durationMin: 100, distanceKm: 18, steps: "1h40 @ FC 135-145" }),
      ],
    };
    const doc = planAdjustExport('Marathon de Testville', plan, input, { ...summary, reason: 'Malade', question: 'Je suis alité jusqu\'à jeudi' });
    const md = doc.markdown;
    expect(md.startsWith('# Ajuster mon plan')).toBe(true);
    expect(md).toContain('Motif de la mise à jour : malade');
    expect(md).toContain('Je suis alité jusqu\'à jeudi');
    expect(md).toContain('## Prévu et fait, 4 dernières semaines');
    expect(md).toContain('### Jour par jour');
    // Le futur est au format des lignes du plan, le passé n'y est pas
    expect(md).toContain('2026-03-12 | qualité | Fractionné 6 × 1000 m | 1 h 05 | 11 km');
    expect(md).not.toContain('2026-03-03 | facile');
    expect(md).toContain('## Santé et récupération');
    expect(md).toContain('SEULEMENT les jours que tu modifies');
    expect(md.indexOf('```runstat-plan-update')).toBeLessThan(md.indexOf('### Ma question'));
    // L'exemple demandé à l'IA est relu par l'import comme une mise à jour
    const parsed = parsePlanMarkdown(md);
    expect(parsed.update).toBe(true);
    expect(parsed.ignored).toEqual([]);
    expect(parsed.sessions.map((s) => s.kind)).toEqual(['easy', 'quality']);
    expect(parsed.restDays).toEqual(['2026-11-20']);
    for (const s of parsed.sessions.filter((x) => x.steps)) expect(parseSteps(s.steps!)).not.toBeNull();
    // Les lignes du plan réexportées se relisent à l'identique
    const lines = md.split('\n').filter((l) => /^2026-03-1[2-5] \|/.test(l)).join('\n');
    const again = parsePlanMarkdown('```runstat-plan\n' + lines + '\n```').sessions;
    expect(again).toEqual(plan.sessions.slice(1));
    // La mise à jour de l'exemple (dates futures) change le plan sans toucher au reste
    const merged = mergePlanDays(plan, 'g', parsed.sessions.map((s) => ({ ...s, date: '2026-03-14' })), ['2026-03-15'], new Date(2026, 2, 11));
    expect(merged.sessions.map((s) => s.date)).toEqual(['2026-03-03', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-14']);
    // Sans la santé : rien de santé, et aucun nom de sortie
    const noHealth = planAdjustExport('X', plan, input, { ...summary, health: false }).markdown;
    expect(noHealth).not.toContain('## Santé et récupération');
    expectPrivate(md);
  });

  it('décrit le terrain : côtes plus courtes possibles, vallonné et montagne pour un trail seulement', () => {
    expect(terrainPrompt({ hill: 'none' }, false)[0]).toContain('pas de séance en côte');
    expect(terrainPrompt({ hill: 'short' }, false)[0]).toContain('sprints en côte de 100 à 200 m');
    expect(terrainPrompt({ hill: 'long' }, false)[0]).toContain('répétitions de 300 à 800 m et des sprints de 100 à 200 m');
    // Sur route, ni vallonné ni montagne
    expect(terrainPrompt({ hill: 'medium', rolling: 'weekend', mountain: 'regular' }, false)).toHaveLength(1);
    expect(terrainPrompt({ hill: 'medium', rolling: 'never', mountain: 'never' }, true).join(' ')).toContain('fais le dénivelé en côte');
    expect(terrainPrompt(undefined, true)).toEqual([]);
    const manual = terrainPrompt({ hill: 'medium', hillLengthM: 400, hillGainM: 28 }, false)[0];
    expect(manual).toContain('400 m de long, 28 m de dénivelé positif, soit environ 7 % de pente moyenne');
    expect(manual).toContain('dimensionne les répétitions');
  });

  it('prépare un cycle sans course avec son but, son test et le bilan du précédent', () => {
    const md = cycleExport(input, summary, {
      volume: { min: 20, max: 40 },
      sessions: { min: 3, max: 3 },
      days: [],
      longDays: [6],
      mode: 'normal',
      strength: null,
      cycle: { name: 'Cycle Vitesse · mars 2026', focusLabel: 'Vitesse', focusPrompt: 'But : gagner en vitesse.', start: '2026-03-16', weeks: 6 },
      test: { km: 5, date: '2026-04-26', predicted: 1260 },
      previous: { name: 'Cycle Endurance', focus: 'Endurance', start: '2026-01-05', end: '2026-03-01', done: 30, planned: 34, doneKm: 250, plannedKm: 280, test: null, ef: { before: 1.2, now: 1.3 }, vdot: { before: 45, now: 46.5 } },
    }).markdown;
    expect(md).toContain('# Cycle d\'entraînement : vitesse (2026-03-16)');
    expect(md).toContain('Dates : du 2026-03-16 au 2026-04-26 (6 semaines)');
    expect(md).toContain('Test de fin de cycle : 5 km chronométré le 2026-04-26 (chrono probable aujourd\'hui : 21:00)');
    expect(md).toContain('Séances faites : 30 sur 34 prévues');
    expect(md).toContain('VDOT : 45 → 46,5');
    expect(md).toContain('But : gagner en vitesse.');
    expect(parsePlanMarkdown(md).sessions).toHaveLength(4);
    expectPrivate(md);
  });

  it('fait le bilan d\'une course passée', () => {
    // Après le semi du 22 février, qui sert de référence aux modèles
    const semi: Goal = { id: 'quinze', name: '14 km de Testville', date: '2026-03-05', distanceKm: 14, targetSec: 4700, kind: 'road', debrief: { gelsKm: [10], notes: ['Jambes lourdes'] } };
    const e = evaluate(semi);
    const result = goalResult(semi, acts)!;
    const d = raceDebrief(e, result, athlete, acts, null);
    const md = debriefExport(e, d, input, full, null).markdown;
    expect(md).toContain('# Bilan de course : 14 km de Testville (2026-03-05)');
    expect(md).toContain('Face à la prédiction de la veille');
    expect(md).toContain('- Jambes lourdes');
    expect(md).toContain('## Entraînement avant la course');
  });

  it('dresse le profil du coureur', () => {
    const matrix = runnerMatrix({ acts, athlete, types, health: data.health, today, corosVo2max: data.fitness?.vo2max ?? null });
    const goals = data.goals!.map(evaluate);
    const md = profileExport(input, full, matrix, goals).markdown;
    expect(md).toContain('# Profil du coureur');
    expect(md).toContain('## Profil Runner Matrix');
    expect(md).toContain('## Habitudes');
    expect(md).toContain('Âge : 35 ans');
    expect(md).toContain('Marathon de Testville');
    const noHealth = profileExport(input, { ...full, health: false }, matrix, goals).markdown;
    expect(md).toContain('| Physiologie | VFC nocturne |');
    expect(noHealth).not.toContain('| Physiologie | VFC nocturne |');
    expect(noHealth).not.toContain('| Physiologie | FC de repos |');
    expectPrivate(md);
  });
});

describe('outils des exports', () => {
  it('remplace le nom libre d\'une sortie, pas celui d\'une course', () => {
    const text = 'VDOT d\'après Boucle de la colline (meilleur effort) ; Semi de Testville 2026 ; Tapis';
    const out = scrubNames(text, input);
    expect(out).toContain('d\'après une sortie (meilleur effort)');
    expect(out).toContain('Semi de Testville 2026');
    expect(out).toContain('Tapis');
  });

  it('retrouve les allures de Daniels (VDOT 50)', () => {
    const p = Object.fromEntries(trainingPaces(50).map((x) => [x.label[0], x.pace]));
    const sec = (s: string) => Number(s.split(':')[0]) * 60 + Number(s.split(':')[1]);
    // Table de Daniels, VDOT 50 : M 4:31, T 4:15, I 3:55 (± 6 s)
    expect(Math.abs(sec(p['M']) - 271)).toBeLessThan(6);
    expect(Math.abs(sec(p['T']) - 255)).toBeLessThan(6);
    expect(Math.abs(sec(p['I']) - 235)).toBeLessThan(6);
  });

  it('calcule l\'âge sans date de naissance valide', () => {
    expect(age('1990-06-15', today)).toBe(35);
    expect(age('1990-03-11', today)).toBe(36);
    expect(age(undefined, today)).toBeNull();
  });
});
