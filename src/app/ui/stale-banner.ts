import { Component, computed, inject, signal } from '@angular/core';
import { DataService } from '../core/data.service';
import { DeviceSyncService } from '../core/device-sync.service';
import { daysBetween, staleCause } from '../core/freshness';
import { MeService } from '../core/me.service';
import { PeriodService } from '../core/period.service';
import { LOCAL_MODE } from '../core/runtime';
import { ScienceService } from '../core/science.service';
import { ShellService } from '../core/shell.service';
import { SyncService } from '../core/sync.service';
import { dayRef, untilDay } from '../core/today-view';
import { IconComponent } from './icon';

/** Données en retard : la raison réelle, et le bouton qui répare */
@Component({
  selector: 'app-stale-banner',
  imports: [IconComponent],
  template: `
    <section class="stale" [class.archive]="archive()" role="status">
      <app-icon [name]="archive() ? 'info' : 'cloud'" />
      <div>
        <h2>{{ archive() ? 'Tes sorties sont connues ' + until() : 'Pas de synchro depuis ' + since() }}</h2>
        <p>{{ cause().text }} Tes données sont gardées, et tes calculs attendent ton retour.</p>
      </div>
      <button type="button" class="btn primary" [disabled]="busy() || sync.running()" (click)="repair()">
        <app-icon [name]="cause().repair === 'settings' ? 'settings' : cause().repair === 'tailnet' ? 'arrow' : 'sync'" />{{ sync.running() ? 'Synchro en cours…' : cause().button }}
      </button>
      @if (error(); as e) { <p class="error" role="alert">{{ e }}</p> }
    </section>
  `,
  styles: `
    .stale {
      display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.75rem 0.8rem; padding: 1rem; border: 1px solid var(--amber); border-radius: var(--radius);
      background: color-mix(in srgb, var(--amber) 13%, var(--surface-1));
    }
    .stale > app-icon { --icon: 1.4rem; color: var(--amber); }
    .stale.archive { border-color: var(--border); background: var(--surface-1); }
    .stale.archive > app-icon { color: var(--text-secondary); }
    .stale > div { display: grid; gap: 0.2rem; }
    h2 { font: 700 var(--fs-base) / 1.35 var(--font-body); }
    p { margin: 0; font-size: var(--fs-m); color: var(--text-secondary); overflow-wrap: anywhere; }
    .btn { grid-column: 1 / -1; justify-content: center; min-height: 46px; }
    .error { grid-column: 1 / -1; color: var(--critical-text); }
    @media (min-width: 700px) { .stale { grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; } .btn { grid-column: auto; } }
  `,
})
export class StaleBannerComponent {
  protected readonly sync = inject(SyncService);
  private readonly sci = inject(ScienceService);
  private readonly me = inject(MeService);
  private readonly store = inject(DataService);
  private readonly device = inject(DeviceSyncService);
  private readonly shell = inject(ShellService);
  private readonly today = inject(PeriodService).today;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly since = computed(() => dayRef(this.sci.asOf(), daysBetween(this.sci.asOf(), this.today) <= 6));
  private readonly source = computed(() => this.sci.sources().activities);
  protected readonly until = computed(() => untilDay(this.sci.asOf(), daysBetween(this.sci.asOf(), this.today) <= 6));
  protected readonly archive = computed(() => {
    const s = this.sync.status()?.state;
    return this.source() === 'strava' && !!s?.stravaArchive && !s.strava?.lastSuccess && !s.strava?.reauthSince;
  });
  protected readonly cause = computed(() => {
    const st = this.sync.status();
    const key = this.source();
    const own = st?.state[key];
    return staleCause({
      reachable: st !== null,
      readOnly: !LOCAL_MODE && this.me.lanLocked(),
      source: this.sync.label(key),
      byKey: key === 'garmin',
      archive: this.archive(),
      connected: st?.[`${key}Connected`] !== false,
      reauth: !!own?.reauthSince,
      lastError: own?.lastError,
      buildError: st?.state.lastBuildError,
    });
  });

  protected async repair(): Promise<void> {
    const key = this.source();
    const origin = this.sync.status()?.stravaOrigin ?? location.origin;
    this.error.set(null);
    this.busy.set(true);
    try {
      switch (this.cause().repair) {
        case 'settings': return this.shell.open('athlete');
        case 'tailnet': return location.assign(`${origin}/aujourdhui`);
        case 'connect':
          if (key !== 'garmin') location.assign(LOCAL_MODE ? await this.device.connectUrl(key) : `${origin}/api/${key}/connect`);
          return;
        case 'sync': return await this.sync.trigger();
        case 'retry':
          if (!(await this.sync.refresh())) this.error.set('Toujours pas de réponse : réessaie dans quelques minutes.');
          return await this.store.reload();
      }
    } catch (e) {
      this.error.set(`Impossible (${(e as Error).message})`);
    } finally {
      this.busy.set(false);
    }
  }
}
