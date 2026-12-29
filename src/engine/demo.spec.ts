import { demoFiles } from './demo';
import { validateAthlete, validateGoals, validatePlan, validateShoes } from './entries';
import { rebuild } from './pipeline/rebuild';
import { memoryStorage } from './storage/memory';

const NOW = new Date(2026, 5, 17, 10);

describe("données d'exemple", () => {
  const files = demoFiles(NOW);

  it('déterministes : mêmes fichiers pour un même jour', () => {
    expect(demoFiles(NOW)).toEqual(files);
  });

  it('acceptées par les validations de la saisie', () => {
    validateGoals(JSON.parse(files['goals.json']));
    validatePlan('exemple-marathon', JSON.parse(files['plans/exemple-marathon.json']));
    validateAthlete(JSON.parse(files['athlete.json']));
    validateShoes(JSON.parse(files['shoes.json']));
  });

  it('calculées par le moteur : un an de sorties analysées, jamais dans le futur, un objectif et son plan', async () => {
    const storage = memoryStorage(files);
    await rebuild(storage, { weather: false, now: NOW });
    const snapshot = JSON.parse((await storage.snapshot.readText('coros.json'))!);
    expect(snapshot.activities.length).toBeGreaterThan(150);
    expect(snapshot.activities.every((a: { date: string; fit?: unknown }) => a.date <= '2026-06-17' && a.fit)).toBe(true);
    const goal = snapshot.goals.find((g: { id: string }) => g.id === 'exemple-marathon');
    expect(goal.plan.sessions.length).toBeGreaterThan(20);
    expect(goal.date > '2026-06-17').toBe(true);
  });
});
