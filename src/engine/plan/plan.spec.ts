import { InvalidEntry, validateCycles, validateGoals, validatePlan, validatePlanLinks } from '../entries.ts';
import { MemoryStore } from '../storage/memory.ts';
import { corosClient, WRITE_TOOLS, READ_TOOLS } from '../sync/coros.ts';
import { fileTokenStore } from '../sync/http.ts';
import { corosCreateArgs, corosDraft, corosSections, corosUpdateArgs, parsePlanLibrary, phaseType, pushPlanToCoros } from './coros-plan.ts';
import { remapPlanLinks, sessionKey } from './links.ts';
import { addSession, editSession, mergePlan, mergePlanDays, parseDurationText, parsePlanMarkdown, parseSteps, type PlanSession, type TrainingPlan } from './plan.ts';

const AI_ANSWER = `
Voici ton plan. Logique : trois phases…

| Semaine | Jour | Séance |
|---|---|---|
| 1 | mardi | footing |

\`\`\`runstat-plan
date | type | nom | durée | distance | étapes | phase
2026-11-17 | facile | Footing | 45 min | 8 km | 45' Z2 | Foncier
2026-11-18 | repos | Repos | - | - | - | Foncier
2026-11-19 | qualité | Fractionné 6 × 1000 m | 65 min | 11 km | 15' Z1 + 6×(1000 m @ 4:10-4:15/km / 2' Z1) + 10' Z1 | Foncier
2026-11-20 | renfo | Renfo bas du corps | 30 min | - | - | Foncier
2026-11-23 | longue | Sortie longue | 1 h 40 | 18 km | 1h40 @ FC 135-145 | Foncier
| 2026-12-01 | Qualité | **Seuil 3 × 10'** | 1h05 | 12,5 km | 20' Z2 + 3×(10' @ 4:30-4:35 / 2' Z1) + 10' Z1 | Développement |
2026-12-02 | ??? | Mystère | 30 min | - | - | -
une ligne de texte perdue
\`\`\`
`;

const corosSessions_ = (steps: string) => corosSections({ date: '2027-01-03', kind: 'long', name: 'L', steps } as PlanSession);
const session = (date: string, kind: PlanSession['kind'] = 'easy', extra: Partial<PlanSession> = {}): PlanSession => ({ date, kind, name: `S ${date}`, durationMin: 45, ...extra });

describe('plan importé', () => {
  it('lit le bloc runstat-plan : types, durées, distances, étapes, phases, lignes ignorées', () => {
    const p = parsePlanMarkdown(AI_ANSWER);
    expect(p.fenced).toBe(true);
    expect(p.rest).toBe(1);
    expect(p.sessions.map((s) => s.kind)).toEqual(['easy', 'quality', 'strength', 'long', 'quality']);
    expect(p.sessions[3]).toEqual({ date: '2026-11-23', kind: 'long', name: 'Sortie longue', durationMin: 100, distanceKm: 18, steps: '1h40 @ FC 135-145', phase: 'Foncier' });
    expect(p.sessions[4]).toMatchObject({ name: 'Seuil 3 × 10\'', durationMin: 65, distanceKm: 12.5, phase: 'Développement' });
    expect(p.sessions[2].distanceKm).toBeUndefined();
    // Une ligne sans colonnes est du texte : ignorée sans bruit
    expect(p.ignored).toEqual(['2026-12-02 | ??? | Mystère | 30 min | - | - | -']);
  });

  it('se rabat sur les tableaux Markdown sans bloc dédié', () => {
    const p = parsePlanMarkdown('| date | type | nom | durée |\n|---|---|---|---|\n| 17/11/2026 | facile | Footing | 40\' |\n| 2026-02-30 | facile | Faux | 40 min |');
    expect(p.fenced).toBe(false);
    expect(p.sessions).toEqual([{ date: '2026-11-17', kind: 'easy', name: 'Footing', durationMin: 40 }]);
  });

  it('lit les durées et les étapes', () => {
    expect(parseDurationText('1 h 40')).toBe(6000);
    expect(parseDurationText('1h05')).toBe(3900);
    expect(parseDurationText("42'30")).toBe(2550);
    expect(parseDurationText('1:10:00')).toBe(4200);
    expect(parseDurationText('90 s')).toBe(90);
    expect(parseSteps("15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1")).toEqual([
      { step: { target: { type: 'time', sec: 900 }, intensity: { type: 'zone', zone: 1 } } },
      {
        repeat: 6,
        steps: [
          { target: { type: 'distance', m: 1000 }, intensity: { type: 'pace', from: 250, to: 255 } },
          { target: { type: 'time', sec: 120 }, intensity: { type: 'zone', zone: 1 } },
        ],
      },
      { step: { target: { type: 'time', sec: 600 }, intensity: { type: 'zone', zone: 1 } } },
    ]);
    expect(parseSteps('3 km @ FC 150-160')).toEqual([{ step: { target: { type: 'distance', m: 3000 }, intensity: { type: 'hr', from: 150, to: 160 } } }]);
    expect(parseSteps('courir tranquille')).toBeNull();
    // 30 répétitions gardées telles quelles (envoyées à la montre et comparées aux blocs faits)
    expect((parseSteps('30×(30" @ 3:20-3:30 / 30" Z1)')?.[0] as { repeat: number }).repeat).toBe(30);
    expect(parseSteps("6×(1000 m @ vite / 2')")).toBeNull();
  });

  it('remplace seulement les jours couverts par le nouveau plan et garde l’état COROS', () => {
    const old: TrainingPlan = {
      goalId: 'g', importedAt: '2026-11-01T10:00:00.000Z', coros: { sentAt: '2026-11-02T10:00:00.000Z', weeks: 4 },
      sessions: [session('2026-11-10'), session('2026-11-20'), session('2026-12-20')],
    };
    const m = mergePlan(old, 'g', [session('2026-11-15', 'quality'), session('2026-11-30')], new Date('2026-11-12T08:00:00Z'));
    expect(m.sessions.map((s) => s.date)).toEqual(['2026-11-10', '2026-11-15', '2026-11-30', '2026-12-20']);
    expect(m.coros?.weeks).toBe(4);
    expect(m.importedAt).toBe('2026-11-12T08:00:00.000Z');
  });

  it('lit un bloc de mise à jour : séances et jours de repos', () => {
    const p = parsePlanMarkdown(`Voici les ajustements.
\`\`\`runstat-plan-update
date | type | nom | durée | distance | étapes | phase
2026-11-19 | facile | Footing léger | 30 min | 5 km | 30' Z1 | Foncier
2026-11-20 | repos | Repos | - | - | - | Foncier
2026-11-21 | repos
\`\`\`
puis le plan complet :
\`\`\`runstat-plan
2026-12-01 | facile | Autre | 30 min | - | - | -
\`\`\``);
    expect(p.update).toBe(true);
    expect(p.fenced).toBe(true);
    expect(p.sessions.map((s) => s.date)).toEqual(['2026-11-19']);
    expect(p.restDays).toEqual(['2026-11-20', '2026-11-21']);
    // Un bloc de plan ordinaire n'est pas une mise à jour
    const full = parsePlanMarkdown(AI_ANSWER);
    expect(full.update).toBe(false);
    expect(full.restDays).toEqual([]);
    expect(full.sessions.length).toBeGreaterThan(3);
  });

  it('mergePlanDays ne remplace que les jours cités, vide les repos, garde COROS et le passé', () => {
    const old: TrainingPlan = {
      goalId: 'g', importedAt: '2026-11-01T10:00:00.000Z', coros: { sentAt: '2026-11-02T10:00:00.000Z', weeks: 4 },
      sessions: [session('2026-11-10'), session('2026-11-20'), session('2026-11-20', 'strength'), session('2026-11-22', 'long'), session('2026-11-25'), session('2026-12-20')],
    };
    const now = new Date('2026-11-12T08:00:00');
    const m = mergePlanDays(old, 'g', [session('2026-11-20', 'quality', { name: 'Neuf' }), session('2026-11-05', 'easy', { name: 'Passé' })], ['2026-11-22', '2026-11-09'], now);
    expect(m.sessions.map((s) => `${s.date} ${s.name}`)).toEqual(['2026-11-10 S 2026-11-10', '2026-11-20 Neuf', '2026-11-25 S 2026-11-25', '2026-12-20 S 2026-12-20']);
    expect(m.coros?.weeks).toBe(4);
    expect(m.importedAt).toBe(now.toISOString());
    // Sans plan : seulement les séances nouvelles
    expect(mergePlanDays(null, 'g', [session('2026-11-20')], ['2026-11-21'], now).sessions).toHaveLength(1);
  });

  it('valide le plan et les objectifs secondaires', () => {
    const plan = validatePlan('g', { importedAt: '2026-11-12T08:00:00.000Z', sessions: [session('2026-11-20'), session('2026-11-15')] });
    expect(plan.sessions.map((s) => s.date)).toEqual(['2026-11-15', '2026-11-20']);
    expect(() => validatePlan('g', { importedAt: '2026-11-12T08:00:00.000Z', sessions: [{ ...session('2026-11-20'), kind: 'sieste' }] })).toThrow(InvalidEntry);
    expect(() => validatePlan('G!', { importedAt: '2026-11-12T08:00:00.000Z', sessions: [] })).toThrow(InvalidEntry);
    expect(() => validatePlan('g', { importedAt: '2026-11-12T08:00:00.000Z', sessions: [], secret: 1 })).toThrow(InvalidEntry);
    const main = { id: 'main', name: 'Marathon', date: '2026-04-12', distanceKm: 42.195, kind: 'road' };
    expect(validateGoals([main, { id: 'semi', name: 'Semi', date: '2026-03-08', distanceKm: 21.1, kind: 'road', parent: 'main' }])[1].parent).toBe('main');
    expect(() => validateGoals([main, { id: 'apres', name: 'Après', date: '2026-05-01', distanceKm: 10, kind: 'road', parent: 'main' }])).toThrow(/avant l’objectif principal/);
    expect(() => validateGoals([{ id: 'x', name: 'X', date: '2026-03-01', distanceKm: 10, kind: 'road', parent: 'nulle-part' }])).toThrow(/introuvable/);
  });

  it('valide les cycles sans course', () => {
    const c = { id: 'cycle-speed-2026-11-16', name: 'Cycle Vitesse', focus: 'speed', start: '2026-11-16', weeks: 8 };
    expect(validateCycles([c])).toEqual([c]);
    expect(() => validateCycles([{ ...c, weeks: 20 }])).toThrow(/entre 4 et 16/);
    expect(() => validateCycles([{ ...c, focus: 'sprint' }])).toThrow(InvalidEntry);
    expect(() => validateCycles([c], ['cycle-speed-2026-11-16'])).toThrow(/double/);
    expect(validateGoals([{ id: 't', name: 'Test 5 km', date: '2027-01-10', distanceKm: 5, kind: 'road', cycle: c.id }])[0].cycle).toBe(c.id);
  });
});

describe('plan vers COROS', () => {
  const plan: TrainingPlan = {
    goalId: 'g',
    importedAt: '2026-11-11T08:00:00.000Z',
    sessions: [
      session('2026-11-10'),
      session('2026-11-13', 'easy', { phase: 'Foncier', steps: "45' Z2" }),
      session('2026-11-14', 'strength'),
      session('2026-11-19', 'quality', { phase: 'Foncier', steps: "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1" }),
      session('2026-11-26', 'quality', { phase: 'Développement' }),
      session('2026-12-03', 'long', { phase: 'Développement', durationMin: undefined, distanceKm: 18 }),
      session('2026-12-08', 'race', { phase: 'Affûtage', name: 'Semi', durationMin: undefined, distanceKm: 21.1 }),
    ],
  };

  it('classe les phases', () => {
    expect([phaseType('Foncier'), phaseType('Développement'), phaseType('Spécifique'), phaseType('Affûtage'), phaseType('Récupération'), phaseType('Reprise')]).toEqual([2, 3, 4, 5, 6, 1]);
  });

  it('construit des séances structurées', () => {
    expect(corosSections(plan.sessions[3])).toEqual([
      { sectionType: 1, targetType: 2, targetValue: 900, intensityType: 1, sectionIntensity: 1 },
      {
        intervalGroup: true,
        repeats: 6,
        sets: [
          { sectionType: 2, targetType: 1, targetValue: 1000, intensityType: 2, intensityValueStart: 250, intensityValueEnd: 255 },
          { sectionType: 3, targetType: 2, targetValue: 120, intensityType: 1, sectionIntensity: 1 },
        ],
      },
      { sectionType: 4, targetType: 2, targetValue: 600, intensityType: 1, sectionIntensity: 1 },
    ]);
    // Sans étapes lisibles : une section sur la durée ou la distance, zone selon la nature
    expect(corosSections(plan.sessions[4])).toEqual([{ sectionType: 2, targetType: 2, targetValue: 2700, intensityType: 1, sectionIntensity: 3 }]);
    expect(corosSections(plan.sessions[5])).toEqual([{ sectionType: 2, targetType: 1, targetValue: 18000, intensityType: 1, sectionIntensity: 2 }]);
  });

  it('crée un plan en semaines naturelles, sans renfo ni séance passée', () => {
    const draft = corosDraft(plan, '2026-11-11');
    // Du mercredi 11 novembre au dimanche de la semaine de la course du 8 décembre
    expect(draft).toMatchObject({ start: '2026-11-11', weeks: 5, end: '2026-12-13', later: 0 });
    expect(draft.sessions.map((s) => s.date)).toEqual(['2026-11-13', '2026-11-19', '2026-11-26', '2026-12-03', '2026-12-08']);
    const args = corosCreateArgs(plan, 'Marathon test', draft);
    expect(args.planInfo).toMatchObject({ planName: 'RunStat · Marathon test', planStartDate: 20261111, totalWeeks: 5 });
    expect(args.courseList.map((c: any) => c.dayNo)).toEqual([2, 8, 15, 22, 27]);
    expect(args.phaseInfo.periodization).toEqual([
      { phaseType: 2, startDate: 20261111, endDate: 20261122, durationWeeks: 2 },
      { phaseType: 3, startDate: 20261123, endDate: 20261206, durationWeeks: 2 },
      { phaseType: 5, startDate: 20261207, endDate: 20261213, durationWeeks: 1 },
    ]);
  });

  it('refuse un plan qui commence trop tard ou trop court', () => {
    expect(() => corosDraft(plan, '2026-10-20')).toThrow(/14 jours/);
    expect(() => corosDraft({ ...plan, sessions: [session('2026-11-13')] }, '2026-11-11')).toThrow(/4 semaines/);
    expect(() => corosDraft({ ...plan, sessions: [session('2026-11-13', 'strength')] }, '2026-11-11')).toThrow(/aucune séance/);
  });

  it('coupe à 16 semaines', () => {
    const long = { ...plan, sessions: Array.from({ length: 20 }, (_, w) => session(new Date(Date.UTC(2026, 10, 12 + 7 * w)).toISOString().slice(0, 10))) };
    const d = corosDraft(long, '2026-11-11');
    expect(d.weeks).toBe(16);
    expect(d.later).toBe(4);
  });

  it('réécrit le plan en cours jour par jour, repos compris', () => {
    const draft = corosDraft(plan, '2026-11-12', '2026-11-09');
    const args = corosUpdateArgs(plan, '42', '2026-11-09', draft, '2026-11-12');
    expect(args.planInfo).toEqual({ planId: '42', totalWeeks: 5 });
    const days = args.courseList as any[];
    expect(days[0]).toMatchObject({ dayNo: 3, sportType: 4, sections: [] });
    expect(days.find((c) => c.dayNo === 4)).toMatchObject({ sportType: 1, courseName: 'S 2026-11-13' });
    expect(days.find((c) => c.dayNo === 29)).toMatchObject({ sportType: 1, courseName: 'Semi' });
    expect(days.at(-1).dayNo).toBe(34);
  });

  it('lit la bibliothèque des plans COROS', () => {
    const rows = parsePlanLibrary(`Training Plan Library
========================
Plans on this page: 2

1. RunStat · Marathon test [In progress] [mcp]
   Plan ID: 4683
   Record role: execution
   Editable via MCP: yes
   Dates: 2026-11-09 to 2026-12-06
   Weeks: 4

2. 10k Intermediate [Not started] [custom]
   Plan ID: 4658
   Record role: library
   Editable via MCP: no
   Weeks: 10
`);
    expect(rows).toEqual([
      { name: 'RunStat · Marathon test', status: 'in progress', planId: '4683', role: 'execution', editable: true, start: '2026-11-09' },
      { name: '10k Intermediate', status: 'not started', planId: '4658', role: 'library', editable: false },
    ]);
  });

  it('crée, puis met à jour le plan RunStat en cours', async () => {
    const calls: [string, any][] = [];
    let library = 'Plans on this page: 0';
    const client = {
      toolText: (r: any) => r.text,
      callTool: async (name: string, args: any) => (calls.push([name, args]), { text: library }),
      callWriteTool: async (name: string, args: any) => (
        calls.push([name, args]), name === 'createTrainingPlan' && (library = '1. RunStat · Marathon test [In progress] [mcp]\n   Plan ID: 77\n   Record role: execution\n   Editable via MCP: yes\n   Dates: 2026-11-11 to 2026-12-06\n'), { text: 'Training plan saved and running.\nPlan ID: 77' }
      ),
    };
    const first = await pushPlanToCoros(client, plan, 'Marathon test', '2026-11-11', new Date('2026-11-11T09:00:00Z'));
    expect(first).toEqual({ sentAt: '2026-11-11T09:00:00.000Z', start: '2026-11-11', weeks: 5, sessions: 5 });
    expect(calls.map((c) => c[0])).toEqual(['queryTrainingPlanLibrary', 'createTrainingPlan']);
    library = '1. RunStat · Marathon test [In progress] [mcp]\n   Plan ID: 77\n   Record role: execution\n   Editable via MCP: yes\n   Dates: 2026-11-11 to 2026-12-06\n';
    calls.length = 0;
    await pushPlanToCoros(client, plan, 'Marathon test', '2026-11-12');
    expect(calls[1][0]).toBe('updateTrainingPlan');
    expect(calls[1][1].planInfo.planId).toBe('77');
    // Refus de COROS : message remonté
    const refused = { ...client, callWriteTool: async () => ({ isError: true, text: 'planStartDate out of range' }) };
    library = 'Plans on this page: 0';
    await expect(pushPlanToCoros(refused, plan, 'Marathon test', '2026-11-11')).rejects.toThrow(/out of range/);
    // Erreur de validation renvoyée en texte simple, sans isError
    const invalid = { ...client, callWriteTool: async () => ({ text: 'COROS API error: 1 validation error(s): bad' }) };
    await expect(pushPlanToCoros(invalid, plan, 'Marathon test', '2026-11-11')).rejects.toThrow(/validation error/);
    // Réponse sans erreur mais plan absent de la bibliothèque : échec signalé avec la réponse de COROS
    const silent = { ...client, callWriteTool: async () => ({ text: 'queued' }) };
    await expect(pushPlanToCoros(silent, plan, 'Marathon test', '2026-11-11')).rejects.toThrow(/sans créer.*queued/);
  });

  it('ne crée jamais un second plan à côté de celui de COROS', async () => {
    const row = (id: number, status: string, editable: string, role = 'execution') =>
      `${id}. RunStat · Marathon test [${status}] [mcp]\n   Plan ID: ${id}\n   Record role: ${role}\n   Editable via MCP: ${editable}\n${role === 'execution' ? '   Dates: 2026-11-11 to 2026-12-06\n' : ''}`;
    const writes: string[] = [];
    const push = (library: string, p = plan) =>
      pushPlanToCoros(
        { toolText: (r: any) => r.text, callTool: async () => ({ text: library }), callWriteTool: async (name) => (writes.push(name), { text: 'Plan ID: 9' }) },
        p, 'Marathon test', '2026-11-12', new Date('2026-11-12T09:00:00Z'),
      );
    await expect(push(row(1, 'In progress', 'no'))).rejects.toThrow(/ne peut plus être mis à jour/);
    await expect(push(row(1, 'Not started', 'no'))).rejects.toThrow(/ne peut plus être mis à jour/);
    await expect(push(row(1, 'In progress', 'yes') + row(2, 'In progress', 'no'))).rejects.toThrow(/2 plans/);
    // Envoyé il y a deux minutes, pas encore dans la bibliothèque
    await expect(push('', { ...plan, coros: { sentAt: '2026-11-12T08:58:00Z' } })).rejects.toThrow(/vient d’être envoyé/);
    expect(writes).toEqual([]);
    // Plan supprimé dans COROS : il ne reste que l'original de la bibliothèque, un nouveau plan est créé
    await push(row(1, 'Not started', 'no', 'library'), { ...plan, coros: { sentAt: '2026-11-11T09:00:00Z' } });
    expect(writes).toEqual(['createTrainingPlan']);
  });

  it('ne renvoie pas la séance du jour déjà courue', async () => {
    const today = plan.sessions.find((s) => s.kind !== 'strength' && s.kind !== 'other')!.date;
    const run = `Sport Records\n\n1. Outdoor Run — ${today}\n   Time Window: startTimestamp=1773046800 | endTimestamp=1773050400\n   Duration: 1:00:00 | Distance: 12.00 km\n   LabelId: 200001 | SportType: 100`;
    const send = async (records: string, library = '') => {
      let sent: any;
      await pushPlanToCoros(
        {
          toolText: (r: any) => r.text,
          callTool: async (name) => ({ text: name === 'querySportRecords' ? records : library }),
          callWriteTool: async (_name, args) => ((sent = args), { text: 'Plan ID: 9' }),
        },
        plan, 'Marathon test', today,
      );
      return sent.courseList.filter((c: any) => c.dayNo === 0).map((c: any) => c.sportType);
    };
    expect(await send('Sport Records')).toEqual([1]);
    expect(await send(run)).toEqual([]);
    // Mise à jour : jour remis en repos (COROS laisse tel quel un jour déjà fait)
    const running = `1. RunStat · Marathon test [In progress] [mcp]\n   Plan ID: 1\n   Record role: execution\n   Editable via MCP: yes\n   Dates: ${today} to 2026-12-06\n`;
    expect(await send(run, running)).toEqual([4]);
  });

  it('une première étape de plus d\'une heure n\'est pas un échauffement', () => {
    const s = corosSessions_("1h20 @ FC 140-152 + 10' @ 4:40-4:45") as any[];
    expect(s.map((x) => x.sectionType)).toEqual([2, 4]);
  });

  it('n’écrit chez COROS que les outils de plan, et jamais par callTool', async () => {
    expect([...WRITE_TOOLS]).toEqual(['createTrainingPlan', 'updateTrainingPlan']);
    for (const name of READ_TOOLS) expect(name).toMatch(/^(query|get)/);
    let called = 0;
    const fetch = (async () => (called++, new Response('{}'))) as any;
    const c = corosClient({ tokens: fileTokenStore(new MemoryStore()), fetch });
    await expect(c.callTool('createTrainingPlan', {})).rejects.toThrow(/non autorisé/);
    await expect(c.callWriteTool('createScheduledWorkout', {})).rejects.toThrow(/non autorisé/);
    expect(called).toBe(0);
  });
});

describe('édition à la main d\'une séance', () => {
  const base = (coros?: TrainingPlan['coros']): TrainingPlan => ({
    goalId: 'semi',
    importedAt: '2026-11-01T00:00:00Z',
    sessions: [session('2026-11-17', 'easy', { name: 'Footing', phase: 'Foncier' }), session('2026-11-19', 'quality', { name: 'Seuil' })],
    ...(coros ? { coros } : {}),
  });
  const now = new Date('2026-11-10T08:00:00Z');
  const key = sessionKey('2026-11-17', 'Footing');

  it('modifie une séance sur place et retire un champ effacé', () => {
    const { plan, moved } = editSession(base(), key, { durationMin: 50, phase: undefined, distanceKm: 9 }, now);
    expect(plan.sessions[0]).toEqual({ date: '2026-11-17', kind: 'easy', name: 'Footing', durationMin: 50, distanceKm: 9 });
    expect(moved).toBeNull();
    expect(validatePlan('semi', plan).sessions).toHaveLength(2);
  });

  it('changer la date déplace la séance, remet le plan en ordre et donne la nouvelle clé', () => {
    const { plan, moved } = editSession(base(), key, { date: '2026-11-21' }, now);
    expect(plan.sessions.map((s) => s.date)).toEqual(['2026-11-19', '2026-11-21']);
    expect(moved).toEqual({ from: key, to: sessionKey('2026-11-21', 'Footing') });
    expect(editSession(base(), key, { name: '  FOOTING ' }, now).moved).toBeNull();
    expect(editSession(base(), key, { name: 'Footing lent' }, now).moved?.to).toBe('2026-11-17|footing lent');
  });

  it('supprime, ou ne change rien si la clé est inconnue', () => {
    const r = editSession(base(), key, null, now);
    expect(r.plan.sessions.map((s) => s.name)).toEqual(['Seuil']);
    expect(r.moved).toEqual({ from: key, to: null });
    const same = base();
    expect(editSession(same, 'x|y', { durationMin: 1 }, now).plan).toBe(same);
  });

  it('ajoute une séance, dans l\'ordre, et refuse au-delà de 400', () => {
    const p = addSession(base(), session('2026-11-18', 'strength', { name: 'Renfo' }), now);
    expect(p.sessions.map((s) => s.date)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19']);
    const full = { ...base(), sessions: Array.from({ length: 400 }, (_, i) => session('2026-11-17', 'easy', { name: `S${i}` })) };
    expect(() => addSession(full, session('2026-11-18'), now)).toThrow(/400/);
  });

  it('pose coros.editedAt seulement si le plan a été envoyé, et validatePlan l\'accepte', () => {
    expect(editSession(base(), key, { durationMin: 50 }, now).plan.coros).toBeUndefined();
    const sent = { sentAt: '2026-11-05T08:00:00Z', weeks: 4, sessions: 10 };
    const edited = editSession(base(sent), key, { durationMin: 50 }, now).plan;
    expect(edited.coros).toEqual({ ...sent, editedAt: now.toISOString() });
    expect(validatePlan('semi', edited).coros?.editedAt).toBe(now.toISOString());
    expect(addSession(base(sent), session('2026-11-20'), now).coros?.editedAt).toBe(now.toISOString());
    // Du renfo ajouté : COROS ne le reçoit pas, le plan envoyé reste à jour
    expect(addSession(base(sent), { ...session('2026-11-20'), kind: 'strength' }, now).coros?.editedAt).toBeUndefined();
  });

  it('les liens manuels suivent la séance ou disparaissent avec elle', () => {
    const file = { v: 1 as const, links: [{ session: key, activities: ['1'], at: '2026-11-18T08:00:00Z' }, { session: '2026-11-19|seuil', missed: true, at: '2026-11-20T08:00:00Z' }] };
    const moved = remapPlanLinks(file, key, '2026-11-21|footing');
    expect(moved.links.map((l) => l.session)).toEqual(['2026-11-21|footing', '2026-11-19|seuil']);
    expect(remapPlanLinks(file, key, null).links.map((l) => l.session)).toEqual(['2026-11-19|seuil']);
    // Clé d'arrivée déjà liée : le lien de la séance déplacée est abandonné
    expect(remapPlanLinks(file, key, '2026-11-19|seuil').links).toHaveLength(1);
    expect(remapPlanLinks(file, 'autre|clé', null)).toBe(file);
    expect(validatePlanLinks(moved)).toBeTruthy();
  });
});

describe('séances homonymes le même jour', () => {
  it('la deuxième prend un numéro, la première garde son nom (liens existants)', async () => {
    const { uniqueNames, sessionKey } = await import('./links.ts');
    const out = uniqueNames([
      { date: '2026-11-10', name: 'Footing' },
      { date: '2026-11-10', name: 'footing ' },
      { date: '2026-11-10', name: 'Footing (2)' },
      { date: '2026-11-11', name: 'Footing' },
    ]);
    expect(out.map((s) => s.name)).toEqual(['Footing', 'footing  (3)', 'Footing (2)', 'Footing']);
    expect(new Set(out.map((s) => sessionKey(s.date, s.name))).size).toBe(4);
  });

  it('calendrier COROS : deux footings le même jour restent deux séances', async () => {
    const { parseSchedule } = await import('../parsers/coros.ts');
    const text = '2026-11-14\nFooting\nDistance: 8 km\n\nFooting\nDistance: 5 km';
    expect(parseSchedule(text).map((s) => [s.name, s.distanceKm])).toEqual([['Footing', 8], ['Footing (2)', 5]]);
  });
});
