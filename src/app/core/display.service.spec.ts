import { TestBed } from '@angular/core/testing';
import { DisplayService } from './display.service';

describe('affichage Simple / Expert', () => {
  beforeEach(() => localStorage.removeItem('runstat-affichage'));

  it('Simple par défaut, choix gardé sur l\'appareil', () => {
    const d = TestBed.inject(DisplayService);
    expect(d.expert()).toBe(false);
    d.set('expert');
    expect(d.expert()).toBe(true);
    TestBed.resetTestingModule();
    expect(TestBed.inject(DisplayService).expert()).toBe(true);
  });

  it('ignore une valeur inconnue', () => {
    localStorage.setItem('runstat-affichage', 'autre');
    expect(TestBed.inject(DisplayService).expert()).toBe(false);
  });
});
