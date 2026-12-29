import { describe, expect, it } from 'vitest';
import snapshot from '../../../scripts/sync/fixtures/engine/expected/coros.json';
import { CorosData, Goal } from './models';
import { classify } from './science';
import { declaredRace, traceIdOf } from './shared-trace';

const data = snapshot as unknown as CorosData;
const acts = data.activities;
const athlete = data.athlete!;

describe('tracé partagé : seule une course déclarée', () => {
  it('une sortie classée course par son seul nom n’est pas partageable', () => {
    // Nom d'épreuve et effort soutenu : classée « course » par la détection, mais ni classement saisi ni objectif
    const guessed = { ...acts[0], id: 'zz1', name: 'Corrida de Test 2026', avgHr: Math.round(athlete.hrMax * 0.9), result: undefined, race: undefined };
    expect(classify(guessed, 10, athlete)).toBe('race');
    expect(declaredRace(guessed, [], [...acts, guessed])).toBeNull();
    // Marquée « course » dans Strava : pas davantage
    expect(declaredRace({ ...guessed, race: true }, [], [...acts, guessed])).toBeNull();
  });

  it('un classement saisi (même à compléter) déclare la course', () => {
    const withResult = acts.find((a) => a.result)!;
    expect(declaredRace(withResult, [], acts)).toEqual({ event: withResult.result!.event, officialSec: withResult.result!.officialSec ?? null });
    const pending = { ...withResult, result: { ...withResult.result!, pending: true, officialSec: null } };
    expect(declaredRace(pending, [], acts)?.officialSec).toBeNull();
    // Corrigée à la main en séance : plus une course ; le type « course » seul ne la déclare pas
    expect(declaredRace({ ...withResult, journal: { type: 'tempo' } }, [], acts)).toBeNull();
    expect(declaredRace({ ...acts[0], result: undefined, journal: { type: 'race' } }, [], acts)).toBeNull();
  });

  it('la sortie d’un objectif passé est déclarée, avec son temps puce', () => {
    const a = { ...acts[2], id: 'zz2', date: '2026-04-12', distanceKm: 42.2, result: undefined };
    const goal = { id: 'g', name: 'Marathon de Testville', date: '2026-04-12', distanceKm: 42.195, debrief: { chipSec: 12000 } } as unknown as Goal;
    expect(declaredRace(a, [goal], [a])).toEqual({ event: 'Marathon de Testville', officialSec: 12000 });
    // Une autre sortie du même jour, d'une autre distance : non
    const other = { ...a, id: 'zz3', distanceKm: 8 };
    expect(declaredRace(other, [goal], [a, other])).toBeNull();
  });

  it('l’identifiant du tracé est une empreinte, jamais l’identifiant de la sortie', async () => {
    const id = await traceIdOf('strava:123');
    expect(id).toMatch(/^t[0-9a-f]{20}$/);
    expect(id).not.toContain('123');
    expect(await traceIdOf('strava:123')).toBe(id);
    expect(await traceIdOf('strava:124')).not.toBe(id);
  });
});
