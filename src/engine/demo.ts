// Données d'exemple de l'accueil (« Essayer ») : une coureuse entièrement inventée qui prépare un marathon, au format de la zone
// raw (Strava + santé COROS), donc calculée par le même moteur que de vraies données. Déterministe : mêmes fichiers pour un même
// jour. Rien n'est écrit sur l'appareil (stockage en mémoire, voir core/engine.worker.ts).
import type { RunNote } from './journal.ts';
import type { PlanSession } from './plan/plan.ts';

const WEEKS_BEFORE = 56;
const WEEKS_TO_GOAL = 8;
/** Semaines (0 = en cours) des courses passées, dont deux sur le même parcours (Comparer) */
const RACES: Record<number, { name: string; km: number; rel: number; field: number }> = {
  [-46]: { name: '10 km du Lac', km: 10, rel: 0.99, field: 812 },
  [-26]: { name: 'Semi des Collines', km: 21.1, rel: 0.95, field: 1430 },
  [-5]: { name: '10 km du Lac', km: 10, rel: 0.99, field: 846 },
};
const GOAL = 'exemple-marathon';
const HR = { hrMax: 186, hrRest: 50, lt1Hr: 150, lt2Hr: 168 };

/** Tirage reproductible (mulberry32) */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Portion à allure constante : durée (s) ou distance (m), vitesse relative au seuil, tour de montre */
interface Block {
  sec?: number;
  m?: number;
  rel: number;
}
interface Session {
  /** Jour de la semaine (0 = lundi) */
  day: number;
  plan: Omit<PlanSession, 'date'>;
  blocks: Block[];
  race?: (typeof RACES)[number];
}

/** Gênes notées, par semaine et jour : assez anciennes pour ne pas changer le feu du jour */
const PAINS: Record<string, Pick<RunNote, 'pain'>> = { '-4/1': { pain: 'calf' }, '-4/6': { pain: 'calf' }, '-3/2': { pain: 'shin' }, '-2/1': { pain: 'calf' } };

const EASY = 0.77;
const repeat = (n: number, ...b: Block[]) => Array.from({ length: n }, () => b).flat();

/** Séances de la semaine w : qualité mardi, footings mercredi et vendredi, sortie longue ou course dimanche */
function week(w: number): Session[] {
  const race = RACES[w];
  const phase = w < 6 ? 'Développement' : 'Affûtage';
  const easy = (day: number, min: number): Session => ({
    day,
    plan: { kind: 'easy', name: `Footing ${min} min`, durationMin: min, steps: `${min}' Z2`, phase },
    blocks: [{ sec: min * 60, rel: EASY }],
  });
  const quality: Session =
    w % 2 === 0
      ? {
          day: 1,
          plan: { kind: 'quality', name: '6 × 1000 m', durationMin: 65, steps: "20' Z2 + 6×(1000 m @ 4:15-4:25 / 2' Z1) + 10' Z1", phase },
          blocks: [{ sec: 1200, rel: EASY }, ...repeat(6, { m: 1000, rel: 1.05 }, { sec: 120, rel: 0.55 }), { sec: 600, rel: 0.7 }],
        }
      : {
          day: 1,
          plan: { kind: 'quality', name: '3 × 10 min au seuil', durationMin: 66, steps: "20' Z2 + 3×(10' @ 4:30-4:40 / 2' Z1) + 10' Z1", phase },
          blocks: [{ sec: 1200, rel: EASY }, ...repeat(3, { sec: 600, rel: 0.99 }, { sec: 120, rel: 0.55 }), { sec: 600, rel: 0.7 }],
        };
  if (race) return [easy(1, 45), easy(3, 30), { day: 6, plan: { kind: 'race', name: race.name, distanceKm: race.km }, blocks: [{ m: race.km * 1000, rel: race.rel }], race }];
  if (w === WEEKS_TO_GOAL) return [easy(1, 40), easy(3, 30)];
  // Trois semaines qui montent, une plus légère
  const long = 80 + ((((w + 60) % 4) + 1) % 4) * 12 + (w > -8 && w < 6 ? 15 : 0);
  return [
    quality,
    easy(2, 45),
    easy(4, 50),
    { day: 6, plan: { kind: 'long', name: 'Sortie longue', durationMin: long, steps: `${long}' Z2`, phase }, blocks: [{ sec: long * 60 * 0.75, rel: EASY }, { sec: long * 60 * 0.25, rel: 0.83 }] },
  ];
}

/** Flux d'une sortie (un point toutes les 5 s), au format des streams Strava */
function run(s: Session, w: number, start: number, rnd: () => number) {
  // Allure au seuil : 4:58 il y a un an, 4:32 aujourd'hui
  const threshold = 1000 / (272 - w * 0.46);
  const form = 1 + (rnd() - 0.5) * 0.03;
  const [lat0, lon0, loop, hills] = s.race ? [45.08, 3.06, s.race.km * 500, 0.4] : [45, 3, 6000, 1];
  const time: number[] = [], distance: number[] = [], latlng: number[][] = [], altitude: number[] = [], heartrate: number[] = [], cadence: number[] = [];
  const laps: { start_index: number; end_index: number }[] = [];
  let t = 0, d = 0, hr = 95, gain = 0;
  const push = () => {
    const a = (2 * Math.PI * d) / loop;
    const r = (loop / (2 * Math.PI)) * (1 + 0.2 * Math.sin(2 * a));
    const alt = 400 + hills * (8 * Math.sin((2 * Math.PI * d) / 2000) + 2 * Math.sin((2 * Math.PI * d) / 700));
    gain += Math.max(0, alt - (altitude.at(-1) ?? alt));
    time.push(t);
    distance.push(Math.round(d * 10) / 10);
    latlng.push([Math.round((lat0 + (r * Math.sin(a)) / 111_320) * 1e6) / 1e6, Math.round((lon0 + (r * (Math.cos(a) - 1)) / 78_710) * 1e6) / 1e6]);
    altitude.push(Math.round(alt * 10) / 10);
    heartrate.push(Math.round(hr));
    cadence.push(Math.round(80 + (d && t ? 4 : 0) + rnd() * 3));
  };
  push();
  for (const b of s.blocks) {
    const from = time.length - 1;
    const t0 = t, d0 = d;
    while (b.m != null ? d - d0 < b.m : t - t0 < b.sec!) {
      // Effort régulier : un peu moins vite en montée
      const grade = hills * 2 * Math.PI * ((8 / 2000) * Math.cos((2 * Math.PI * d) / 2000) + (2 / 700) * Math.cos((2 * Math.PI * d) / 700));
      const v = threshold * b.rel * form * (1 - 3.5 * grade) * (1 + (rnd() - 0.5) * 0.03);
      const target = 168 + (b.rel - 1) * 120 + (t / 60) * 0.06 + (rnd() - 0.5) * 3;
      hr += (Math.min(HR.hrMax - 2, target) - hr) * 0.12;
      t += 5;
      d += v * 5;
      push();
    }
    laps.push({ start_index: from, end_index: time.length - 1 });
  }
  const data = (x: unknown[]) => ({ data: x });
  return {
    streams: { start, laps, time: data(time), distance: data(distance), latlng: data(latlng), altitude: data(altitude), heartrate: data(heartrate), cadence: data(cadence) },
    summary: {
      start,
      durationSec: t,
      elapsedSec: t,
      distanceKm: Math.round(d) / 1000,
      avgHr: Math.round(heartrate.reduce((a, b) => a + b, 0) / heartrate.length),
      maxHr: Math.max(...heartrate),
      calories: Math.round((d / 1000) * 60),
      elevGain: Math.round(gain),
      elevLoss: Math.round(gain),
      cadence: 169,
      lat: latlng[0][0],
      lon: latlng[0][1],
      laps: true,
      file: 'streams',
    },
  };
}

/** Fichiers de la zone raw d'une instance fictive, à la date `now` */
export function demoFiles(now = new Date()): Record<string, string> {
  const files: Record<string, string> = {};
  const json = (path: string, value: unknown) => (files[path] = JSON.stringify(value));
  const today = iso(now);
  const at = (w: number, day: number, hour = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + w * 7 + day, hour);

  const activities: Record<string, unknown>[] = [];
  const plan: PlanSession[] = [];
  const gear: Record<string, string> = {};
  const goals: Record<string, unknown>[] = [];
  for (let w = -WEEKS_BEFORE; w <= WEEKS_TO_GOAL; w++) {
    for (const s of week(w)) {
      const date = iso(at(w, s.day));
      if (w >= -4) plan.push({ date, ...s.plan });
      // Une séance manquée de temps en temps, comme dans la vie
      if (date >= today || (s.day === 4 && w % 5 === -2)) continue;
      const n = 9_000_000_000 + (w + WEEKS_BEFORE) * 10 + s.day;
      const id = `strava:${n}`;
      const { streams, summary } = run(s, w, at(w, s.day, s.race ? 10 : 8).getTime() / 1000, random(n));
      activities.push({ id, sportType: 100, name: s.plan.name, date, ...summary, ...(s.race && { race: true }) });
      gear[id] = s.plan.kind === 'easy' || s.plan.kind === 'long' ? 'Paire quotidienne' : 'Paire rapide';
      json(`tracks/strava-${n}.json`, streams);
      if (w >= -4) json(`run-notes/strava-${n}.json`, { rpe: { easy: 3, long: 5, quality: 7 }[s.plan.kind as string] ?? 9, legs: 'normal', ...PAINS[`${w}/${s.day}`] });
      if (s.race) {
        const { name, km, field } = s.race;
        const rank = Math.round(field * (0.4 - w * 0.002));
        json(`results/strava-${n}.json`, { activityId: id, event: name, course: `${km} km`, distanceKm: km, officialSec: summary.durationSec, rank, finishers: field, sex: 'F', sexRank: Math.round(rank * 0.2), sexCount: Math.round(field * 0.38), category: 'SEF', catRank: Math.round(rank * 0.12), catCount: Math.round(field * 0.17), fetchedAt: date });
        goals.push({ id: `exemple-${w + WEEKS_BEFORE}`, name, date, startTime: '10:00', distanceKm: km, kind: 'road', targetSec: Math.round(summary.durationSec / 60 + 1) * 60, lat: 45, lon: 3 });
      }
    }
  }
  const raceDay = iso(at(WEEKS_TO_GOAL, 6));
  plan.push({ date: raceDay, kind: 'race', name: 'Marathon de la Plaine', distanceKm: 42.2 });
  goals.push({ id: GOAL, name: 'Marathon de la Plaine', date: raceDay, startTime: '09:00', distanceKm: 42.195, kind: 'road', elevGain: 120, targetSec: 13_200, lat: 45, lon: 3 });

  const rnd = random(7);
  const days: Record<string, unknown> = {};
  for (let k = 7 * WEEKS_BEFORE; k >= 0; k--) {
    const sleep = Math.round(430 + (rnd() - 0.5) * 110);
    days[iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - k))] = {
      sleepMin: sleep, sleepMain: sleep, sleepScore: Math.round(60 + sleep / 20), awakeMin: Math.round(10 + rnd() * 25), deepMin: Math.round(sleep * 0.17),
      remPct: 22, hrv: Math.round(58 + 6 * Math.sin(k / 9) + rnd() * 8 - k * 0.01), rhr: Math.round(49 + k * 0.009 + rnd() * 3),
    };
  }

  json('sources.json', { activities: 'strava', health: 'coros' });
  json('athlete.json', { ...HR, sex: 'F', birthday: `${now.getFullYear() - 34}-05-12`, weightKg: 60, heightCm: 168 });
  json('strava/activities.json', activities);
  json('health-coros.json', { updatedAt: now.toISOString(), days, weight: [] });
  json('goals.json', goals);
  json(`plans/${GOAL}.json`, { goalId: GOAL, importedAt: at(-4, 0).toISOString(), sessions: plan });
  json('gear.json', gear);
  json('shoes.json', {
    v: 1,
    shoes: [
      { id: 'quotidienne', name: 'Paire quotidienne', uses: ['daily', 'long'], limitKm: 2500, gear: 'Paire quotidienne' },
      { id: 'rapide', name: 'Paire rapide', uses: ['speed'], limitKm: 900, gear: 'Paire rapide' },
    ],
  });
  return files;
}
