import { TestBed } from '@angular/core/testing';
import { DisplayService } from './display.service';

describe('affichage Simple / Expert', () => {
  beforeEach(() => localStorage.removeItem('runstat-affichage'));

  it('Expert par défaut, choix gardé sur l\'appareil', () => {
    const d = TestBed.inject(DisplayService);
    expect(d.expert()).toBe(true);
    d.set('simple');
    expect(d.expert()).toBe(false);
    TestBed.resetTestingModule();
    expect(TestBed.inject(DisplayService).expert()).toBe(false);
  });

  it('ignore une valeur inconnue', () => {
    localStorage.setItem('runstat-affichage', 'autre');
    expect(TestBed.inject(DisplayService).expert()).toBe(true);
  });
});
