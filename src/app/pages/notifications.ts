import { Component, computed, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { LOCAL_MODE } from '../core/runtime';
import { ScienceService } from '../core/science.service';
import { SyncService } from '../core/sync.service';

type Prefs = Record<'run' | 'week' | 'stale', boolean>;
interface PushState {
  key: string;
  prefs: Prefs;
  devices: number;
}

/** Moi › Notifications (`/moi/notifications`) : cet appareil, et ce qui est annoncé ; envoyées par le serveur (scripts/sync/push.mjs) */
@Component({
  selector: 'app-notifications',
  template: `
    <header class="page-head"><h1>Notifications</h1></header>
    @if (reason(); as r) {
      <p class="card">{{ r }}</p>
    } @else if (state(); as s) {
      <section class="card">
        <h2>Sur cet appareil</h2>
        <p class="muted small">{{ on() ? 'Cet appareil reçoit tes notifications.' : 'Rien ne t’est envoyé tant que tu n’actives pas.' }}</p>
        <button type="button" class="btn" [class.primary]="!on()" [disabled]="busy()" (click)="on() ? disable() : enable()">{{ on() ? 'Désactiver ici' : 'Activer ici' }}</button>
      </section>
      <section class="card">
        <h2>Ce que je veux recevoir</h2>
        @for (k of kinds(); track k.id) {
          <label class="kind">
            <input type="checkbox" [checked]="s.prefs[k.id]" [disabled]="busy()" (change)="toggle(k.id, $any($event.target).checked)" />
            <span><b>{{ k.title }}</b><small class="muted">{{ k.text }}</small></span>
          </label>
        }
        <p class="muted small">Valable pour tous tes appareils. Rien entre 22 h et 8 h. Jamais de nom de sortie, de lieu ni de santé dans le texte.</p>
      </section>
    }
    @if (!reason() && error()) { <p class="card error" role="alert">{{ error() }}</p> }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.9rem; max-width: 640px; }
    section { display: grid; gap: 0.75rem; }
    h2 { margin: 0; font: 700 var(--fs-base) / 1.35 var(--font-body); }
    p { margin: 0; }
    .btn { justify-self: start; min-height: 46px; }
    .kind { display: flex; align-items: center; gap: 0.75rem; min-height: 48px; cursor: pointer; }
    .kind input { flex: none; width: 1.25rem; height: 1.25rem; accent-color: var(--accent); }
    .kind span { display: grid; }
    .small, small { font-size: var(--fs-s); }
    .error { color: var(--critical-text); }
  `,
})
export class NotificationsPage {
  private readonly push = inject(SwPush);
  private readonly sync = inject(SyncService);
  private readonly sci = inject(ScienceService);
  protected readonly state = signal<PushState | null>(null);
  protected readonly on = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  /** Pourquoi les notifications sont impossibles ici, et quoi faire */
  protected readonly reason = computed(() => {
    if (LOCAL_MODE) return 'Tes données restent sur cet appareil : aucun serveur ne peut t’envoyer de notification.';
    if (this.sync.status() && !this.sync.writable()) return 'Ouvre RunStat par son adresse Tailscale pour régler tes notifications.';
    if (!this.push.isEnabled || !('PushManager' in window)) {
      return /iPhone|iPad/.test(navigator.userAgent)
        ? 'Sur iPhone et iPad, ajoute d’abord RunStat à l’écran d’accueil (Partager › Sur l’écran d’accueil), puis ouvre-le depuis son icône.'
        : 'Ce navigateur ne peut pas recevoir de notifications de RunStat à cette adresse.';
    }
    return null;
  });
  protected readonly kinds = computed<{ id: keyof Prefs; title: string; text: string }[]>(() => [
    { id: 'run', title: 'Sortie analysée', text: 'Quand une nouvelle sortie est prête à lire' },
    { id: 'week', title: 'Bilan du dimanche', text: 'À 19 h, si tu as couru dans la semaine' },
    { id: 'stale', title: 'Synchro en panne', text: `Après trois jours sans nouvelles de ${this.sci.caps().label}` },
  ]);

  constructor() {
    if (!LOCAL_MODE) void this.run(() => this.load());
  }

  private async load(): Promise<void> {
    this.state.set(await this.call('GET'));
    this.on.set(!!(await this.current()));
  }

  /** Abonnement de cet appareil, lu sans attendre : `SwPush.subscription` ne répond jamais si le service worker ne s'installe pas */
  private async current(): Promise<PushSubscription | null> {
    return (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null;
  }

  protected enable(): Promise<void> {
    return this.run(async () => {
      if (!(await navigator.serviceWorker.getRegistration())?.active) throw new Error('RunStat finit de s’installer sur cet appareil : réessaie dans une minute.');
      // Abonnement d'un autre compte ou d'une ancienne clé : le navigateur refuserait le nouveau
      await (await this.current())?.unsubscribe();
      const sub = await this.push.requestSubscription({ serverPublicKey: this.state()!.key }).catch(() => {
        throw new Error(Notification.permission === 'denied' ? 'Les notifications de RunStat sont bloquées : autorise-les dans les réglages de ton appareil.' : 'L’abonnement a échoué. Réessaie.');
      });
      const { endpoint, keys } = sub.toJSON();
      this.state.set(await this.call('PUT', { device: { endpoint, keys } }));
      this.on.set(true);
    });
  }

  protected disable(): Promise<void> {
    return this.run(async () => {
      const sub = await this.current();
      if (sub) {
        this.state.set(await this.call('DELETE', { endpoint: sub.endpoint }));
        await sub.unsubscribe();
      }
      this.on.set(false);
    });
  }

  protected toggle(id: keyof Prefs, value: boolean): Promise<void> {
    return this.run(async () => this.state.set(await this.call('PUT', { prefs: { ...this.state()!.prefs, [id]: value } })));
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
    } catch (e) {
      this.error.set((e as Error).message);
      // La case cochée revient à ce que le serveur garde
      this.state.update((s) => s && { ...s, prefs: { ...s.prefs } });
    } finally {
      this.busy.set(false);
    }
  }

  private async call(method: string, body?: unknown): Promise<PushState> {
    const res = await fetch('api/push', {
      method, cache: 'no-store', headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    const out = await res?.json().catch(() => null);
    if (!res?.ok || !out) throw new Error(out?.error ?? 'Le serveur RunStat ne répond pas.');
    return out;
  }
}
