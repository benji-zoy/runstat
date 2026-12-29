import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ScienceService } from '../core/science.service';
import { SubTab, SubTabsComponent } from '../ui/subtabs';
import { GoalsPage } from './goals';
import { PlanPage } from './plan';

/** Plan : qu'est-ce qui vient ? La semaine prévue, les courses à venir et les cycles sans course. */
@Component({
  selector: 'app-plan-space',
  imports: [SubTabsComponent, PlanPage, GoalsPage],
  template: `
    <header class="page-head">
      <h1>Plan</h1>
    </header>
    <app-subtabs #st [tabs]="subtabs()" />
    @switch (st.current()) {
      @case ('semaine') { <app-plan /> }
      @case ('courses') { <app-goals part="upcoming" /> }
      @case ('cycles') { <app-goals part="cycles" /> }
    }
  `,
})
export class PlanSpacePage {
  private readonly sci = inject(ScienceService);
  protected readonly subtabs = computed<SubTab[]>(() => [
    { id: 'semaine', label: 'Semaine', ...(this.sci.planMatch()?.doubts.length ? { badge: String(this.sci.planMatch()!.doubts.length) } : {}) },
    { id: 'courses', label: 'Courses' },
    { id: 'cycles', label: 'Cycles' },
  ]);
}
