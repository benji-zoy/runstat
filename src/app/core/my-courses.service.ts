import { Injectable, effect, inject, signal } from '@angular/core';
import { DataService } from './data.service';
import { MyCourse, groupCourses } from './my-courses';

/** Temps de calcul d'affilée avant de rendre la main au navigateur (ms) */
const SLICE_MS = 25;

/**
 * Parcours habituels, calculés par petits morceaux sans figer l'écran (≈ 0,2 s pour 600 tracés, 1 à 3 s pour 2 500) et gardés
 * tant que les sorties et les tracés ne changent pas. Rien n'est calculé avant la première page qui en a besoin.
 */
@Injectable({ providedIn: 'root' })
export class MyCoursesService {
  private readonly store = inject(DataService);
  /** null : calcul en cours */
  readonly courses = signal<MyCourse[] | null>(null);

  constructor() {
    this.store.loadRoutes();
    effect((onCleanup) => {
      const acts = this.store.activities();
      const routes = this.store.routes();
      this.courses.set(null);
      if (!routes) return;
      const job = groupCourses(acts, routes);
      const run = () => {
        const t = performance.now();
        let step = job.next();
        while (!step.done && performance.now() - t < SLICE_MS) step = job.next();
        if (step.done) this.courses.set(step.value);
        else timer = setTimeout(run);
      };
      let timer = setTimeout(run);
      onCleanup(() => clearTimeout(timer));
    });
  }
}
