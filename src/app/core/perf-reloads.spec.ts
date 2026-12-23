import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Activity, CorosData, Goal } from './models';
import { DataService, fingerprintOf } from './data.service';
import { ScienceService } from './science.service';

function run(id: string, date: string): Activity {
  return {
    id, sportType: 100, kind: 'road', date, name: 'Sortie', start: null, durationSec: 3000, distanceKm: 10,
    avgHr: 150, calories: null, lat: null, lon: null,
  };
}

/** Une sortie tous les 3 jours sur 9 mois, dont des courses, de quoi donner un consensus de modèles */
function history(): Activity[] {
  const out: Activity[] = [];
  const now = Date.now();
  for (let i = 270; i >= 3; i -= 3) {
    const date = new Date(now - i * 86400000).toISOString().slice(0, 10);
    const race = i % 90 === 0;
    out.push({ ...run(`h${i}`, date), distanceKm: race ? 10 : 8 + (i % 7), durationSec: race ? 2700 : (8 + (i % 7)) * 330, ...(race ? { name: `10 km de Test ${date.slice(0, 4)}` } : {}) });
  }
  return out;
}

function snapshot(generatedAt: string, goals: Goal[] = []): CorosData {
  return {
    generatedAt,
    athlete: { hrMax: 190, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' },
    health: null, activities: history(), fitness: null, load: [], goals,
  };
}

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe('évaluation des objectifs à la demande', () => {
  const goals: Goal[] = [
    { id: 'old', name: 'Passée', date: inDays(-30), distanceKm: 10, kind: 'road' },
    { id: 'far', name: 'Lointaine', date: inDays(120), distanceKm: 21.1, kind: 'road' },
    { id: 'near', name: 'Proche', date: inDays(90), distanceKm: 10, kind: 'road' },
    { id: 'test', name: 'Test de cycle', date: inDays(60), distanceKm: 5, kind: 'road', cycle: 'c1' },
  ];

  function setup() {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('hors ligne')));
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    TestBed.inject(DataService).data.set(snapshot('2026-12-19T00:00:00Z', goals));
    return TestBed.inject(ScienceService);
  }

  afterEach(() => vi.unstubAllGlobals());

  it("évalue un objectif seul, comme l'entrée de goals()", () => {
    const sci = setup();
    const single = sci.evaluation('near')();
    expect(single).not.toBeNull();
    expect(sci.evaluation('near')).toBe(sci.evaluation('near'));
    expect(sci.goals().find((e) => e.goal.id === 'near')).toEqual(single);
    expect(sci.evaluation('inconnu')()).toBeNull();
  });

  it('trouve la prochaine course comme upcomingGoals().find(…)', () => {
    const sci = setup();
    expect(sci.firstUpcoming()?.goal.id).toBe('test');
    expect(sci.firstUpcoming((g) => !g.cycle)?.goal.id).toBe('near');
    expect(sci.firstUpcoming((g) => !g.cycle)?.goal.id).toBe(sci.upcomingGoals().find((e) => !e.goal.cycle)?.goal.id);
    expect(sci.firstUpcoming((g) => g.id === 'old')).toBeNull();
  });
});

describe('qualités sans course à préparer', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(goals: Goal[]) {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('hors ligne')));
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const store = TestBed.inject(DataService);
    // Courses déclarées : de quoi prédire un 10 km sans fichier FIT
    const snap = snapshot('2026-12-19T00:00:00Z', goals);
    store.data.set({ ...snap, activities: snap.activities.map((x) => (x.durationSec === 2700 ? { ...x, race: true } : x)) });
    const sci = TestBed.inject(ScienceService);
    // Sortie du mois au rythme d'un 10 km (45 min, comme les courses de l'historique)
    const a: Activity = { ...run('tempo', inDays(-4)), durationSec: 2700, fit: { zones3: [600, 1500, 600] } as unknown as Activity['fit'], km: Array.from({ length: 10 }, () => [1000, 270, 165, 0, 0, 270, 0, 170]) };
    return { sci, a };
  }
  const specific = (sci: ScienceService, a: Activity) => sci.qualities(a).doses.find((d) => d.quality === 'specific');

  it('dit à quoi sert la séance sans la comparer à une course ; Comprendre garde ses repères d\'un 10 km', () => {
    const { sci, a } = setup([]);
    expect(sci.contribution(a)).toBeNull();
    expect(specific(sci, a)?.dose).toBe(0);
    expect(sci.purpose(a).label).toBeTruthy();
    expect(sci.qualityLoad()?.goal).toBeNull();
  });
});

describe('rechargement du snapshot', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ignore la date de génération dans l'empreinte", () => {
    expect(fingerprintOf('{"generatedAt":"2026-01-01T00:00:00Z","a":1}')).toBe(fingerprintOf('{"generatedAt":"2026-02-02T00:00:00Z","a":1}'));
    expect(fingerprintOf('{"generatedAt":"x","a":1}')).not.toBe(fingerprintOf('{"generatedAt":"x","a":2}'));
  });

  it("ne remplace pas le snapshot si seul generatedAt change", async () => {
    let n = 0;
    const body = () => JSON.stringify(snapshot(`2026-12-19T00:00:0${n++}Z`, []));
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(body(), { headers: { 'content-type': 'application/json' } })));
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const store = TestBed.inject(DataService);
    await store.load();
    const first = store.data();
    expect(first).not.toBeNull();
    await store.reload();
    expect(store.data()).toBe(first);
    expect(store.generatedAt()).not.toBe(first!.generatedAt);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({ ...snapshot('2026-12-20T00:00:00Z'), activities: [] }), { headers: { 'content-type': 'application/json' } })));
    await store.reload();
    expect(store.data()).not.toBe(first);
  });
});
