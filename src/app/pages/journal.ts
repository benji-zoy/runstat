import { Component, computed, inject } from '@angular/core';
import { SubTab, SubTabsComponent } from '../ui/subtabs';
import { ActivitiesPage } from './activities';
import { VolumeSection } from '../sections/volume';
import { PlanPage } from './plan';
import { ScienceService } from '../core/science.service';

/**
 * Journal : qu'est-ce que j'ai fait ? Liste des sorties, volume (semaine, mois, année, calendrier, régularité) et, quand un
 * plan est suivi, le plan semaine par semaine face aux sorties faites.
 */
@Component({
  selector: 'app-journal',
  imports: [SubTabsComponent, ActivitiesPage, VolumeSection, PlanPage],
  template: `
    <header class="page-head">
      <h1>Journal</h1>
    </header>
    <app-subtabs #st [tabs]="subtabs()" />

    @switch (st.current()) {
      @case ('journal') {
        <app-activities />
      }
      @case ('volume') {
        <app-volume />
      }
      @case ('plan') {
        <app-plan />
      }
    }
  `,
})
export class JournalPage {
  private readonly sci = inject(ScienceService);
  protected readonly subtabs = computed<SubTab[]>(() => [
    { id: 'journal', label: 'Sorties' },
    // Toujours proposé : sans plan, l'onglet invite à en préparer un
    { id: 'plan', label: 'Plan', ...(this.sci.planMatch()?.doubts.length ? { badge: String(this.sci.planMatch()!.doubts.length) } : {}) },
    { id: 'volume', label: 'Volume' },
  ]);
}
