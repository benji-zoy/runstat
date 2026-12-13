import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { SPACES, SPACE_KEY, Space, SpaceId, lastSpace, spaceOfUrl } from '../app.routes';

const SEEN = 'runstat-club-vu';

/**
 * Espace courant (Entraînement ou Club) : déduit de l'adresse, `/moi` et les pages communes gardent le dernier.
 * Pose `data-space` sur `<html>` : seul l'accent change (styles.scss), le reste de la charte est commun.
 */
@Injectable({ providedIn: 'root' })
export class SpaceService {
  readonly current = signal<SpaceId>(lastSpace());
  readonly space = computed<Space>(() => SPACES.find((s) => s.id === this.current())!);
  /** Pastille « Nouveau » sur le sélecteur tant que Club n'a jamais été ouvert sur cet appareil */
  readonly clubNew = signal(!stored(SEEN));

  constructor() {
    apply(this.current());
    const router = inject(Router);
    router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((e) => {
        const id = spaceOfUrl((e as NavigationEnd).urlAfterRedirects);
        if (id) this.set(id);
      });
  }

  private set(id: SpaceId): void {
    if (id === 'club' && this.clubNew()) {
      this.clubNew.set(false);
      store(SEEN, '1');
    }
    if (id === this.current()) return;
    this.current.set(id);
    apply(id);
    store(SPACE_KEY, id);
  }
}

function apply(id: SpaceId): void {
  document.documentElement.dataset['space'] = id;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // navigation privée : le choix vaut pour la session
  }
}
