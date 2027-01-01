import { matchPlan } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { Activity, PlannedSession } from './models';
import { doneSteps, planWeek, plannedBlocks, planWeekNumber, planWeekStarts, sessionAt, sessionLight, sessionLink, sessionTarget, stepBlocks, withLink, withoutLinks } from './plan-view';

const at = '2026-12-14T08:00:00Z';

describe('stepBlocks', () => {
  it('déplie les répétitions, estime les durées et l’intensité', () => {
    const b = stepBlocks("15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1", 330, 190)!;
    expect(b.length).toBe(1 + 12 + 1);
    expect(b[0]).toEqual({ sec: 900, level: 1, rest: false, label: '15 min Z1' });
    expect(b[1].level).toBe(4);
    expect(Math.round(b[1].sec)).toBe(253);
    expect(b[1].label).toBe('1 km @ 4:10-4:15');
    expect(b[2].rest).toBe(true);
    expect(b.at(-1)!.sec).toBe(600);
  });

  it('FC visée et étapes illisibles', () => {
    expect(stepBlocks('1h40 @ FC 135-145', 330, 190)![0].level).toBe(2);
    expect(stepBlocks('n’importe quoi', 330, 190)).toBeNull();
    expect(stepBlocks(undefined, 330, 190)).toBeNull();
  });
});

describe('sessionTarget', () => {
  it('blocs d’une séance dure, étape la plus longue sinon', () => {
    expect(sessionTarget({ kind: 'quality', steps: "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1" })).toBe('blocs à 4:10-4:15');
    expect(sessionTarget({ kind: 'quality', steps: "20' Z1 + 5×(3' Z5 / 2' Z1) + 10' Z1" })).toBe('blocs en Z5');
    expect(sessionTarget({ kind: 'easy', steps: "40' @ 5:35-5:55 + 5×(20\" Z5 / 1' Z1)" })).toBe('5:35-5:55 /km');
    expect(sessionTarget({ kind: 'long', steps: "1h20 @ FC 130-140 + 10' @ 4:40-4:45" })).toBe('FC 130-140');
    expect(sessionTarget({ kind: 'easy', steps: undefined })).toBeNull();
  });
});

describe('liens saisis à la main', () => {
  it('un nouveau lien remplace ceux de la même séance ou des mêmes sorties', () => {
    let f = withLink(null, { session: 'a', activities: ['1'], at });
    f = withLink(f, { session: 'b', activities: ['2'], at });
    f = withLink(f, { session: 'c', activities: ['1'], at });
    expect(f.links.map((l) => l.session)).toEqual(['b', 'c']);
    f = withLink(f, { activity: '2', unplanned: true, at });
    expect(f.links).toEqual([{ session: 'c', activities: ['1'], at }, { activity: '2', unplanned: true, at }]);
    expect(withoutLinks(f, { session: 'c' }).links.length).toBe(1);
    expect(withoutLinks(f, { activity: '2' }).links.length).toBe(1);
  });
});

describe('semaine du plan', () => {
  const planned = (date: string, name: string, kind: PlannedSession['kind'], min: number, km: number): PlannedSession =>
    ({ date, name, kind, durationSec: min * 60, distanceKm: km, load: null, imported: true });
  const act = (id: string, date: string, min: number, km: number): Activity =>
    ({ id, date, durationSec: min * 60, distanceKm: km, name: id, sportType: 100, kind: 'road', start: null, avgHr: null, calories: null, lat: null, lon: null }) as Activity;

  it('anneaux, sorties non prévues, adresse des séances', () => {
    const cal = [planned('2026-12-08', 'Seuil', 'quality', 60, 12), planned('2026-12-09', 'Footing', 'easy', 45, 8), planned('2026-12-09', 'Renfo', 'strength', 30, 0)];
    const acts = [act('q', '2026-12-08', 58, 11.5), act('x', '2026-12-10', 30, 5)];
    const m = matchPlan(
      cal.map((p) => ({ date: p.date, name: p.name, kind: p.kind, durationSec: p.durationSec, distanceKm: p.distanceKm })),
      [{ id: 'q', date: '2026-12-08', durationSec: 3480, distanceKm: 11.5, type: 'interval' }, { id: 'x', date: '2026-12-10', durationSec: 1800, distanceKm: 5, type: 'interval' }],
      [],
      '2026-12-14',
    );
    expect(planWeekStarts(m)).toEqual(['2026-12-07']);
    // Un plan du printemps puis le plan en cours, séparés par des semaines sans séance : numérotés chacun depuis 1
    const starts = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-11-30', '2026-12-07', '2026-12-14'];
    expect(planWeekNumber(starts, 4)).toEqual({ n: 2, of: 3 });
    expect(planWeekNumber(starts, 2)).toEqual({ n: 3, of: 3 });
    const w = planWeek(m, '2026-12-07', new Map(cal.map((p) => [sessionKey(p.date, p.name), p])), acts, 330);
    expect(w.rings.sessions).toEqual({ value: 1, max: 2 });
    expect(w.rings.km).toEqual({ value: 17, max: 20 });
    expect(w.rings.quality).toEqual({ value: 58, max: 60 });
    expect(w.unplanned.map((a) => a.id)).toEqual(['x']);
    expect(sessionLink(m, sessionKey('2026-12-09', 'Renfo'))).toEqual(['/seance', '2026-12-09', '1']);
    // Séance courue : une seule fiche, celle de la sortie
    const ran = m.sessions.find((s) => s.runs.length)!;
    expect(sessionLink(m, ran.key)).toEqual(['/sortie', ran.runs[0]]);
    expect(sessionAt(m, '2026-12-09', 0)?.name).toBe('Footing');
  });
});

describe('déroulé réalisé', () => {
  it('blocs à leur place, reste de la sortie à son allure', () => {
    // 10 km en 50 min, deux blocs de 1 km en 4 min ; le reste (8 km) en 42 min
    const run = { distanceKm: 10, durationSec: 3000, fit: { blocks: [[3000, 1000, 240, 1000 / 240, 170], [5000, 1000, 240, 1000 / 240, 172]] } };
    const d = doneSteps([run], 330)!;
    expect(d.map((b) => Math.round(b.sec))).toEqual([945, 240, 315, 240, 1260]);
    expect(d.map((b) => b.rest)).toEqual([false, false, true, false, false]);
    expect(d[1].level).toBe(4);
    expect(d[3].key).toBe('5000|240');
    expect(Math.round(d.reduce((t, b) => t + b.sec, 0))).toBe(3000);
    // Avec le chrono de départ des blocs (FIT_VERSION 9) : chaque intervalle à sa vraie durée (footing + lignes droites)
    const strides = { distanceKm: 7, durationSec: 2400, fit: { blocks: [[5600, 100, 24, 4.17, 155, 1980], [5850, 100, 23, 4.35, 155, 2064]] } };
    const t = doneSteps([strides], 340)!;
    expect(Math.round(t[0].sec)).toBe(1980);
    expect(Math.round(t[2].sec)).toBe(60);
    expect(t[2].rest).toBe(true);
    expect(Math.round(t.reduce((s, b) => s + b.sec, 0))).toBe(2400);
    // Sans blocs lus : toute la sortie en un bloc estimé, à son allure moyenne
    expect(doneSteps([{ distanceKm: 10, durationSec: 3000, fit: null }], 330)).toEqual([{ sec: 3000, level: 2, rest: false, label: '10000 m', m: 10000, estimated: true }]);
    expect(doneSteps([], 330)).toBeNull();
  });

  it('séance prévue sans étapes : un bloc sur sa durée, à l’intensité de sa nature', () => {
    expect(plannedBlocks({ kind: 'easy', durationSec: 2700, distanceKm: null }, 330, 190)).toEqual([{ sec: 2700, level: 2, rest: false, label: '45 min' }]);
    expect(plannedBlocks({ kind: 'quality', durationSec: null, distanceKm: 10 }, 300, 190)![0]).toMatchObject({ sec: 2550, level: 3 });
    expect(plannedBlocks({ kind: 'strength', durationSec: 1800, distanceKm: null }, 330, 190)).toBeNull();
    expect(plannedBlocks({ kind: 'easy', durationSec: 3000, distanceKm: null, steps: "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1" }, 330, 190)!.length).toBe(14);
  });
});

describe('feu', () => {
  const fresh = { tone: 'neutral' as const, label: 'Neutre' };
  it('vert, orange, rouge', () => {
    expect(sessionLight({ kind: 'quality', fresh, hrv: 'good', rhr: 'good', readiness: 70, sleepAvg: 450 }).color).toBe('green');
    const o = sessionLight({ kind: 'quality', fresh, hrv: 'warning', rhr: 'good', readiness: 70, sleepAvg: 450 });
    expect(o.color).toBe('orange');
    expect(o.reasons).toEqual(['fatigue ou stress (VFC basse)']);
    expect(o.planB).toContain('moitié des répétitions');
    expect(sessionLight({ kind: 'long', fresh, hrv: 'critical' }).color).toBe('red');
    expect(sessionLight({ kind: 'easy', fresh, rhr: 'critical', sleepAvg: 330 }).color).toBe('red');
    expect(sessionLight({ kind: 'easy', fresh, rhr: 'good', sleepAvg: 330 }).reasons).toEqual(['nuits courtes (5 h 30 en moyenne)']);
    // Moyenne non entière : arrondie à la minute avant d'être découpée (jamais « 5 h 60 »)
    expect(sessionLight({ kind: 'easy', fresh, rhr: 'good', sleepAvg: 359.6 }).reasons).toEqual(['nuits courtes (6 h 00 en moyenne)']);
  });
  it('sans santé : la fraîcheur seule', () => {
    const l = sessionLight({ kind: 'quality', fresh: { tone: 'critical', label: 'Surcharge' } });
    expect(l).toMatchObject({ color: 'orange', freshOnly: true });
    expect(sessionLight({ kind: 'quality', fresh }).reasons).toEqual(['fraîcheur : neutre']);
  });
});
