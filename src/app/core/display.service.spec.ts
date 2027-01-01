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

  it('« Pour le plaisir » : éteint tant qu’on n’a rien choisi, puis gardé', () => {
    localStorage.removeItem('runstat-plaisir');
    TestBed.resetTestingModule();
    const d = TestBed.inject(DisplayService);
    expect([d.pleasure(), d.pleasureChoice()]).toEqual([false, null]);
    d.setPleasure(true);
    TestBed.resetTestingModule();
    expect(TestBed.inject(DisplayService).pleasure()).toBe(true);
  });

  it('ignore une valeur inconnue', () => {
    localStorage.setItem('runstat-affichage', 'autre');
    expect(TestBed.inject(DisplayService).expert()).toBe(false);
  });
});
