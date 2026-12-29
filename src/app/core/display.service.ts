import { Injectable, computed, signal } from '@angular/core';

export type Display = 'simple' | 'expert';
const KEY = 'runstat-affichage';

/**
 * Affichage choisi dans Moi. Simple : Comprendre s'arrête à la réponse et ses chiffres (l'analyse au bouton) et cache TRIMP, découplage, monotonie, exposant de fatigue et R²
 * (`expert` dans `ANALYSES`, core/topics.ts), toujours accessibles par « Toutes les analyses ». Expert par défaut.
 */
@Injectable({ providedIn: 'root' })
export class DisplayService {
  readonly mode = signal<Display>(read());
  readonly expert = computed(() => this.mode() === 'expert');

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
    return localStorage.getItem(KEY) === 'simple' ? 'simple' : 'expert';
  } catch {
    return 'expert';
  }
}
