import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DataService } from '../../core/data.service';
import { EntriesService } from '../../core/entries.service';
import { Activity, CorosData, Goal, TrainingPlan } from '../../core/models';
import { ScienceService } from '../../core/science.service';
import { addDays, isoDay } from '../../core/stats';
import { PlanWizardComponent } from './plan-wizard';

const inDays = (n: number) => isoDay(addDays(new Date(), n));
const run = (n: number): Activity => ({
  id: `r${n}`, sportType: 100, kind: 'road', date: inDays(-n), name: 'Sortie', start: null, durationSec: 1200, distanceKm: 2.5, avgHr: null, calories: null, lat: null, lon: null,
});
const goal: Goal = {
  id: 'lac', name: '10 km du Lac', date: inDays(70), distanceKm: 10, kind: 'road',
  plan: { goalId: 'lac', importedAt: '2026-11-08T10:00:00.000Z', sessions: [{ date: inDays(1), kind: 'easy', name: 'Avant' }, { date: inDays(30), kind: 'quality', name: 'Ancienne' }, { date: inDays(90), kind: 'easy', name: 'Après' }] },
};

describe('assistant de plan : plan simple', () => {
  const saved: TrainingPlan[] = [];
  async function setup(goals: Goal[]) {
    saved.length = 0;
    vi.stubGlobal('fetch', () => Promise.reject(new Error('hors ligne')));
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    Element.prototype.scrollTo ??= () => undefined;
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    TestBed.inject(DataService).data.set({
      generatedAt: new Date().toISOString(), athlete: { hrMax: 190, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' },
      health: null, activities: [20, 13, 6].map(run), fitness: null, load: [], goals,
    } as CorosData);
    const entries = TestBed.inject(EntriesService);
    Object.defineProperty(entries, 'available', { value: () => true });
    entries.savePlan = async (p) => void saved.push(p);
    const f = TestBed.createComponent(PlanWizardComponent);
    f.detectChanges();
    const text = () => (f.detectChanges(), (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' '));
    const submit = async () => {
      f.detectChanges();
      (f.nativeElement as HTMLElement).querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await f.whenStable();
    };
    return { f, text, submit };
  }
  afterEach(() => vi.unstubAllGlobals());

  it('débutant sans chrono probable : jours, aperçu, puis un plan ordinaire qui remplace la suite de l’ancien', async () => {
    const { f, text, submit } = await setup([goal]);
    expect(TestBed.inject(ScienceService).unratedGoals().map((g) => g.id)).toEqual(['lac']);
    f.componentInstance.open(goal);
    expect(text()).toContain('Plan simple, fait ici');
    expect(text()).not.toContain('Avec une IA');
    await submit();
    expect(text()).toContain('Quels jours peux-tu courir ?');
    await submit();
    expect(text()).toContain('Course et marche');
    expect(text()).toMatch(/tu remplaces les? /);
    expect(text()).not.toMatch(/NaN|undefined|null/);
    await submit();
    const names = saved[0].sessions.map((s) => s.name);
    expect(names).not.toContain('Ancienne');
    expect(names).not.toContain('Après');
    expect(saved[0].sessions.at(-1)).toMatchObject({ date: goal.date, kind: 'race' });
  });

  it('semi : pas de plan simple, la raison en une phrase', async () => {
    const semi = { ...goal, distanceKm: 21.1, plan: undefined };
    const { f, text } = await setup([semi]);
    f.componentInstance.open(semi);
    expect(text()).toContain('une IA ou un coach fera mieux');
    expect(text()).not.toContain('Plan simple, fait ici');
  });
});
