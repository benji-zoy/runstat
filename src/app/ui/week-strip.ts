import { Component, computed, input } from '@angular/core';
import type { PlanMatch } from '../../engine/plan/match';
import { isRunning } from '../core/plan-view';
import { addDays, isoDay, parseDay, startOfWeek } from '../core/stats';
import { IconComponent } from './icon';

/** Un jour de la semaine : couru, séance à faire, pas encore faite, sans séance, ou pas encore synchronisé (ni fait, ni manqué) */
export type DayState = 'done' | 'todo' | 'late' | 'rest' | 'unknown';
export interface WeekDay {
  date: string;
  state: DayState;
  today: boolean;
}

/** Semaine en cours, jour par jour ; `known` : dernier jour connu quand la synchro est en panne, sinon aujourd'hui */
export function weekDays(match: PlanMatch | null, runDates: ReadonlySet<string>, today: string, known = today): WeekDay[] {
  const monday = startOfWeek(parseDay(today));
  return Array.from({ length: 7 }, (_, i) => {
    const date = isoDay(addDays(monday, i));
    const states = (match?.sessions ?? []).filter((s) => s.date === date && isRunning(s)).map((s) => s.state);
    const state: DayState = runDates.has(date) ? 'done'
      : states.includes('unsynced') || (date > known && date < today) ? 'unknown'
      : states.includes('upcoming') ? 'todo'
      : states.includes('late') ? 'late'
      : 'rest';
    return { date, state, today: date === today };
  });
}

const LABELS: Record<DayState, string> = { done: 'couru', todo: 'séance prévue', late: 'séance pas encore faite', rest: 'rien de prévu', unknown: 'pas encore synchronisé' };
const dayName = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

@Component({
  selector: 'app-week-strip',
  imports: [IconComponent],
  template: `
    <ol>
      @for (d of view(); track d.date) {
        <li [class.today]="d.today" [attr.data-state]="d.state">
          <span class="letter" aria-hidden="true">{{ d.letter }}</span>
          <span class="dot" aria-hidden="true">
            @switch (d.state) {
              @case ('done') { <app-icon name="check" [stroke]="3" /> }
              @case ('unknown') { ? }
              @case ('rest') { – }
              @default { <i></i> }
            }
          </span>
          <span class="sr-only">{{ d.label }}</span>
        </li>
      }
    </ol>
    @if (unknown()) { <p class="key"><i aria-hidden="true"></i>Pas encore synchronisé : ni fait, ni manqué</p> }
  `,
  styles: `
    :host { display: grid; gap: 0.75rem; }
    ol { display: flex; margin: 0; padding: 0; list-style: none; }
    li { position: relative; flex: 1; display: grid; justify-items: center; gap: 0.35rem; color: var(--text-muted); }
    .letter { font-size: var(--fs-xs); font-weight: 500; }
    .today .letter { font-weight: 700; color: var(--text-primary); }
    .dot { display: grid; place-items: center; width: 34px; height: 34px; border: 2px solid transparent; border-radius: 50%; font-size: var(--fs-m); font-weight: 700; }
    .dot i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    [data-state='done'] .dot { color: var(--accent-text); background: var(--accent-soft); border-color: var(--accent); }
    [data-state='todo'] .dot { color: var(--text-primary); background: var(--surface-2); border-color: var(--border); }
    [data-state='late'] .dot { color: var(--amber); background: var(--surface-2); border-color: var(--border); }
    [data-state='unknown'] .dot { color: var(--text-secondary); border: 2px dashed var(--text-muted); }
    .today[data-state='todo'] .dot { background: var(--surface-3); border-color: var(--text-primary); }
    .key { display: flex; align-items: center; gap: 0.6rem; margin: 0; font-size: var(--fs-s); color: var(--text-muted); }
    .key i { width: 14px; height: 14px; border: 2px dashed var(--text-muted); border-radius: 50%; }
  `,
})
export class WeekStripComponent {
  readonly days = input.required<WeekDay[]>();
  protected readonly unknown = computed(() => this.days().some((d) => d.state === 'unknown'));
  protected readonly view = computed(() => this.days().map((d) => {
    const name = dayName.format(parseDay(d.date));
    return { ...d, letter: name[0].toUpperCase(), label: `${name}${d.today ? ', aujourd’hui' : ''} : ${LABELS[d.state]}` };
  }));
}
