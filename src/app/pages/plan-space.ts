import { Component, computed, inject } from '@angular/core';
import { ScienceService } from '../core/science.service';
import { SubTab, SubTabsComponent } from '../ui/subtabs';
import { GoalsPage } from './goals';
import { PlanPage } from './plan';
import { PlanCalendarComponent } from './plan-calendar';

/** Plan : qu'est-ce qui vient ? La semaine prévue, le calendrier, les courses à venir et les cycles sans course. */
@Component({
  selector: 'app-plan-space',
  imports: [SubTabsComponent, PlanPage, PlanCalendarComponent, GoalsPage],
  template: `
    <header class="page-head">
      <h1>Plan</h1>
    </header>
    <app-subtabs #st [tabs]="subtabs()" />
    @switch (st.current()) {
      @case ('semaine') { <app-plan /> }
      @case ('calendrier') { <app-plan-calendar /> }
      @case ('courses') { <app-goals part="upcoming" /> }
      @case ('cycles') { <app-goals part="cycles" /> }
    }
  `,
})
export class PlanSpacePage {
  private readonly sci = inject(ScienceService);
  protected readonly subtabs = computed<SubTab[]>(() => [
    { id: 'semaine', label: 'Semaine', ...(this.sci.planMatch()?.doubts.length ? { badge: String(this.sci.planMatch()!.doubts.length) } : {}) },
    { id: 'calendrier', label: 'Calendrier' },
    { id: 'courses', label: 'Courses' },
    { id: 'cycles', label: 'Cycles' },
  ]);
}
