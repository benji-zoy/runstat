import { Injectable, computed, signal } from '@angular/core';

export type Display = 'simple' | 'expert';
const KEY = 'runstat-affichage';
const PLEASURE_KEY = 'runstat-plaisir';

/**
 * Affichage choisi dans Moi. Simple : Comprendre s'arrête à la réponse et ses chiffres (l'analyse au bouton) et cache TRIMP, découplage, monotonie, exposant de fatigue et R²
 * (`expert` dans `ANALYSES`, core/topics.ts), toujours accessibles par « Toutes les analyses ». Simple par défaut.
 */
@Injectable({ providedIn: 'root' })
export class DisplayService {
  readonly mode = signal<Display>(read());
  readonly expert = computed(() => this.mode() === 'expert');

  /** Mode « Pour le plaisir » : ni invitation à préparer, ni jugement sur l'entraînement. null : jamais choisi (proposé une fois) */
  readonly pleasureChoice = signal<boolean | null>(readPleasure());
  readonly pleasure = computed(() => this.pleasureChoice() === true);

  setPleasure(on: boolean): void {
    this.pleasureChoice.set(on);
    try {
      localStorage.setItem(PLEASURE_KEY, on ? 'oui' : 'non');
    } catch {
      // idem : vaut pour la session
    }
  }

  set(mode: Display): void {
    this.mode.set(mode);
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // stockage indisponible (navigation privée) : le choix vaut pour la session
    }
  }
}

function read(): Display {
  try {
    return localStorage.getItem(KEY) === 'expert' ? 'expert' : 'simple';
  } catch {
    return 'simple';
  }
}

function readPleasure(): boolean | null {
  try {
    const v = localStorage.getItem(PLEASURE_KEY);
    return v === 'oui' ? true : v === 'non' ? false : null;
  } catch {
    return null;
  }
}
