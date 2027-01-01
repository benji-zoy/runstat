import { Component, computed, inject } from '@angular/core';
import { garminKeyWarning } from '../core/freshness';
import { PeriodService } from '../core/period.service';
import { ShellService } from '../core/shell.service';
import { SyncService } from '../core/sync.service';
import { IconComponent } from './icon';

/** Synchro en échec ou clé Garmin bientôt expirée : la cause et le geste, sans attendre que les données soient en retard */
@Component({
  selector: 'app-sync-alert',
  imports: [IconComponent],
  template: `
    @if (text(); as t) {
      <section class="card alert" role="status">
        <app-icon name="warning" /><p>{{ t }}</p>
        <button type="button" class="btn small" (click)="shell.open('athlete')">Ouvrir Réglages › Sources</button>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    :host:empty { display: none; }
    .alert { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; border-color: var(--amber); }
    app-icon { color: var(--amber); }
    p { flex: 1 1 14rem; margin: 0; font-size: var(--fs-m); overflow-wrap: anywhere; }
    .btn { min-height: 44px; }
  `,
})
export class SyncAlertComponent {
  private readonly sync = inject(SyncService);
  protected readonly shell = inject(ShellService);
  private readonly today = inject(PeriodService).today;

  protected readonly text = computed(() => {
    if (!this.sync.writable()) return null;
    const garmin = this.sync.active().some((k) => k.startsWith('garmin'));
    return this.sync.problems()[0] ?? (garmin ? garminKeyWarning(this.sync.status()?.garminExpiresOn, this.today) : null);
  });
}
