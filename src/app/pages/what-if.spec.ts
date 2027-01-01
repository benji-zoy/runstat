import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { ScienceService } from '../core/science.service';
import { WhatIfPage, rangeAround } from './what-if';

describe('rangeAround', () => {
  it('garde la valeur actuelle sur un cran du curseur', () => {
    const r = rangeAround(2699, 2480, 2930, 5);
    expect((r.value - r.min) % r.step).toBe(0);
    expect(r.min).toBeLessThanOrEqual(2480);
    expect(r.max).toBeGreaterThanOrEqual(2930);
  });
});

describe('boutons de « Et si… ? »', () => {
  const evaluation = {
    goal: { id: 'lac', name: '10 km du Lac', date: '2027-03-07', distanceKm: 10, kind: 'road', targetSec: 2700 },
    daysLeft: 60, result: null, predicted: 2750, index: 40, probability: 0.4, verdict: { tone: 'neutral', label: 'À ton niveau' },
    plannedPrep: {}, projection: { scenario: 'plan', aheadKmPerWeek: 40, follow: 1 },
  };

  function render(pauseText: string | null = null) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'lac' })) } },
        { provide: DataService, useValue: { data: signal(null) } },
        { provide: EntriesService, useValue: { available: signal(true), saving: signal(false) } },
        // Sans entrées de calcul, l'évaluation reste celle de départ : seuls les boutons sont testés
        { provide: ScienceService, useValue: { asOf: () => new Date(2027, 0, 6), evaluation: () => signal(evaluation), goalInputs: () => null, pause: () => pauseText, pauseText: () => pauseText } },
      ],
    });
    const f = TestBed.createComponent(WhatIfPage);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    const move = (label: string, by: number) => {
      const input = [...el.querySelectorAll('label')].find((l) => l.textContent!.includes(label))!.querySelector('input')!;
      input.value = String(Number(input.value) + by);
      input.dispatchEvent(new Event('input'));
      f.detectChanges();
    };
    const actions = () => [...el.querySelectorAll('.actions .btn')].map((b) => b.textContent!.trim());
    return { el, move, actions };
  }

  it('pendant une blessure : ni chances ni réglage, la pause à la place', () => {
    const { el } = render('En pause depuis le 2 janvier');
    expect(el.textContent).toContain('En pause depuis le 2 janvier');
    expect(el.textContent).not.toContain('%');
    expect(el.querySelector('input')).toBeNull();
  });

  it('le chrono bougé se garde, le volume bougé mène au plan, l’assiduité ne propose rien', () => {
    const { el, move, actions } = render();
    expect(actions()).toEqual(['Revenir au plan']);
    move('Séances tenues', -10);
    expect(actions()).toEqual(['Revenir au plan']);
    move('Volume', 5);
    expect(actions()).toEqual(['Revenir au plan', 'Ajuster mon plan']);
    expect(el.querySelector('.actions a')!.getAttribute('href')).toBe('/courses/lac?partie=preparation#plan');
    move('Chrono', 15);
    expect(actions()).toEqual(['Revenir au plan', 'Garder ce chrono', 'Ajuster mon plan']);
  });
});
