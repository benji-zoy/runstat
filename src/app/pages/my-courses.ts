import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { MIN_PASSES, MyCourse, courseName } from '../core/my-courses';
import { MyCoursesService } from '../core/my-courses.service';
import { num } from '../core/format';
import { parseDay } from '../core/stats';
import { IconComponent } from '../ui/icon';
import { RouteShapeComponent } from '../ui/route-shape';

/** Mes parcours (`/parcours`) : boucles courues au moins trois fois dans le même sens, reconnues d'après les tracés. */
@Component({
  selector: 'app-my-courses',
  imports: [RouterLink, IconComponent, RouteShapeComponent],
  template: `
    <a class="back" routerLink="/journal"><app-icon name="back" />Journal</a>
    <header class="page-head">
      <h1>Mes parcours</h1>
      <p class="lede">Les boucles que tu as courues au moins {{ min }} fois dans le même sens.</p>
    </header>

    @if (courses(); as list) {
      @if (list.length) {
        <ul class="list">
          @for (c of list; track c.id) {
            <li>
              <a class="card" [routerLink]="['/parcours', c.id]">
                <app-route-shape [route]="c.route" />
                <span class="txt">
                  <b class="dist">{{ name(c) ?? num(c.distanceKm, 1) + ' km' }}</b>
                  @if (name(c)) { <span class="muted">{{ num(c.distanceKm, 1) }} km</span> }
                  <span class="muted">{{ c.elevGain === null ? 'D+ inconnu' : num(c.elevGain) + ' m D+' }}</span>
                  <span class="muted">Dernier : {{ day(c.passes.at(-1)!.date) }}</span>
                </span>
                <span class="count"><b>{{ c.passes.length }}</b><span class="muted">passages</span></span>
              </a>
            </li>
          }
        </ul>
      } @else if (tracks()) {
        <p class="card muted empty">Aucun parcours couru {{ min }} fois pour l’instant. Il apparaîtra ici dès ton troisième passage dans le même sens.</p>
      } @else {
        <p class="card muted empty">Aucune de tes sorties n’a de tracé GPS : tes parcours ne peuvent pas être reconnus. Les sorties sur tapis n’en ont jamais.</p>
      }
    } @else {
      <p class="card muted empty" role="status">Recherche de tes parcours…</p>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.9rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 0.9rem; margin: 0; padding: 0; list-style: none; }
    .list a { display: flex; align-items: center; gap: 0.9rem; height: 100%; color: inherit; text-decoration: none; }
    .txt { display: grid; flex: 1; gap: 0.1rem; min-width: 0; font-size: var(--fs-s); }
    .dist { font-size: var(--fs-l); overflow-wrap: anywhere; }
    .count { display: grid; justify-items: end; font-size: var(--fs-s); }
    .count b { font-family: var(--font-mono); font-size: var(--fs-xl); }
    .empty { margin: 0; }
  `,
})
export class MyCoursesPage {
  private readonly store = inject(DataService);
  protected readonly courses = inject(MyCoursesService).courses;
  protected readonly tracks = computed(() => Object.keys(this.store.routes() ?? {}).length > 0);
  protected readonly min = MIN_PASSES;
  protected readonly num = num;
  protected name = (c: MyCourse) => courseName(c, this.store.data()?.courseNames);
  protected day = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}
