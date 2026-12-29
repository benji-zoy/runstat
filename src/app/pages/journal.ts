import { Component } from '@angular/core';
import { SubTab, SubTabsComponent } from '../ui/subtabs';
import { ActivitiesPage } from './activities';
import { VolumeSection } from '../sections/volume';
import { GoalsPage } from './goals';
import { RecordsPage } from './records';

/**
 * Journal : qu'est-ce que j'ai fait ? Liste des sorties, volume (semaine, mois, année, calendrier, régularité), courses passées
 * et records.
 */
@Component({
  selector: 'app-journal',
  imports: [SubTabsComponent, ActivitiesPage, VolumeSection, GoalsPage, RecordsPage],
  template: `
    <header class="page-head">
      <h1>Journal</h1>
    </header>
    <app-subtabs #st [tabs]="subtabs" />

    @switch (st.current()) {
      @case ('journal') {
        <app-activities />
      }
      @case ('volume') {
        <app-volume />
      }
      @case ('courses') {
        <app-goals part="past" />
      }
      @case ('records') {
        <app-records />
      }
    }
  `,
})
export class JournalPage {
  protected readonly subtabs: SubTab[] = [
    { id: 'journal', label: 'Sorties' },
    { id: 'volume', label: 'Volume' },
    { id: 'courses', label: 'Courses' },
    { id: 'records', label: 'Records' },
  ];
}
