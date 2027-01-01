import { Component, input } from '@angular/core';
import { Athlete } from '../core/friends.service';
import { PAIN_AT } from '../core/feeling';
import { day, num } from '../core/format';
import { PLAN_KIND_LABELS } from '../core/plan';
import { STATE_LABELS } from '../core/plan-view';
import { SESSION_TYPES } from '../core/science';
import { parseDay } from '../core/stats';
import type { CoachDay } from '../../engine/social/coach';

const LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SESSION_TYPES).map(([k, v]) => [k, v.label])),
  ...PLAN_KIND_LABELS,
};

/** Fiche d'un ami › Suivi : ce qu'il ou elle m'a ouvert en tant que coach, en lecture seule */
@Component({
  selector: 'app-coach-follow',
  template: `
    <section class="card">
      <h2>Suivi</h2>
      @if (athlete().card; as c) {
        <p class="muted small">Mis à jour le {{ date(c.updatedAt.slice(0, 10)) }}, à sa dernière visite de RunStat.{{ athlete().health ? '' : ' Ressenti et gênes non partagés.' }}</p>
        @if (c.race; as r) {
          <p><b>{{ r.name }}</b> · {{ date(r.date) }}{{ r.confidence !== null ? ' · confiance ' + r.confidence + ' %' : '' }}</p>
        }

        <h3>14 derniers jours</h3>
        <ul>
          @for (d of c.recent; track $index) {
            <li>
              <span class="when">{{ date(d.date) }}</span>
              <span class="what"><b>{{ label(d.type) }}</b><small class="muted">{{ detail(d) }}</small></span>
              <span class="state" [class.bad]="d.state === 'missed' || d.state === 'skipped'">{{ state(d) }}</span>
            </li>
          } @empty {
            <li class="muted small">Aucune sortie ni séance.</li>
          }
        </ul>

        <h3>À venir</h3>
        <ul>
          @for (d of c.upcoming; track $index) {
            <li>
              <span class="when">{{ date(d.date) }}</span>
              <span class="what"><b>{{ label(d.type) }}</b></span>
              <span class="state">{{ d.min ? d.min + ' min' : '' }}</span>
            </li>
          } @empty {
            <li class="muted small">Aucune séance prévue.</li>
          }
        </ul>

        <h3>8 semaines</h3>
        <table>
          <thead><tr><th>Semaine du</th><th>km</th><th>min</th><th>Sorties</th><th>Faites</th><th>Manquées</th></tr></thead>
          <tbody>
            @for (w of c.weeks; track w.w) {
              <tr>
                <th scope="row">{{ shortDate(w.w) }}</th>
                <td>{{ km(w.km) }}</td>
                <td>{{ w.min }}</td>
                <td>{{ w.runs }}</td>
                <td>{{ w.planned ? w.done + '/' + w.planned : '–' }}</td>
                <td>{{ w.planned ? w.missed : '–' }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="muted small">{{ athlete().name }} t’a ouvert l’accès : son suivi arrivera à sa prochaine visite de RunStat.</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    section { margin: 0; }
    h3 { margin: 1rem 0 0.4rem; font-size: var(--fs-m); color: var(--text-secondary); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; gap: 0.75rem; align-items: baseline; padding: 0.4rem 0; border-top: 1px solid var(--border); font-size: var(--fs-m); }
    .when { flex: 0 0 5.5rem; color: var(--text-muted); font-size: var(--fs-s); }
    .what { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .state { text-align: right; font-size: var(--fs-s); }
    .state.bad { font-weight: 700; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-s); }
    th, td { padding: 0.3rem 0.2rem; text-align: right; border-top: 1px solid var(--border); }
    thead th { border-top: 0; color: var(--text-muted); font-weight: 600; font-size: var(--fs-xs); }
    tr > :first-child { text-align: left; }
    td { font-family: var(--font-mono); }
  `,
})
export class CoachFollowComponent {
  readonly athlete = input.required<Athlete>();
  protected readonly km = (v: number) => num(v, v % 1 ? 1 : 0);
  protected date(d: string): string {
    return day(parseDay(d)).replace(/ \d{4}$/, '');
  }
  protected shortDate(d: string): string {
    return `${d.slice(8)}/${d.slice(5, 7)}`;
  }
  protected label(type: string): string {
    return LABELS[type] ?? type;
  }
  protected state(d: CoachDay): string {
    return d.state === 'unplanned' ? 'Non prévue' : STATE_LABELS[d.state];
  }
  protected detail(d: CoachDay): string {
    return [d.min && `${d.min} min`, d.km && `${this.km(d.km)} km`, d.effort && `effort ${d.effort}/10`, d.pain && `gêne ${PAIN_AT[d.pain]}`].filter(Boolean).join(' · ');
  }
}
