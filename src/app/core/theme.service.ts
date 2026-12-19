import { Injectable, signal } from '@angular/core';

export type Theme = 'dark' | 'light';
/** Choix de l'utilisateur ; « system » suit le réglage de l'appareil (défaut) */
export type ThemePref = Theme | 'system';
const KEY = 'runstat-theme';

/**
 * Thème sombre ou clair, choisi dans Moi › Apparence ou, par défaut, celui de l'appareil (suivi en direct).
 * Les graphiques lisent `theme()` (thème appliqué) pour se redessiner. Le script de `src/index.html` applique la même règle
 * avant le premier rendu : à garder en phase (son empreinte est dans la CSP, `deploy/nginx/security.inc`).
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly pref = signal<ThemePref>(read());
  readonly theme = signal<Theme>(resolve(this.pref()));

  constructor() {
    apply(this.theme());
    window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => {
      if (this.pref() === 'system') this.update();
    });
  }

  set(pref: ThemePref): void {
    this.pref.set(pref);
    this.update();
    try {
      if (pref === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, pref);
    } catch {
      // stockage indisponible (navigation privée) : le choix vaut pour la session
    }
  }

  private update(): void {
    this.theme.set(resolve(this.pref()));
    apply(this.theme());
  }
}

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function resolve(p: ThemePref): Theme {
  if (p !== 'system') return p;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function apply(t: Theme): void {
  document.documentElement.dataset['theme'] = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#0b0c0e' : '#f4f5f3');
}
