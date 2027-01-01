import { Component, computed, inject, input, signal, effect } from '@angular/core';
import type { TraceMask } from '../../engine/social/trace';
import { FriendsService } from '../core/friends.service';
import { DataService } from '../core/data.service';
import type { Activity } from '../core/models';
import { declaredRace, traceIdOf } from '../core/shared-trace';
import { IconComponent } from './icon';

const MASK_KEY = 'runstat-masque-trace';

/**
 * Fiche d'une course déclarée : partager son tracé entier (sans FC) avec les amis, ou ne plus le partager. Affiché seulement
 * avec un service d'amis, pour une course que la personne a déclarée (classement saisi, sortie d'un objectif) et qui a un tracé.
 */
@Component({
  selector: 'app-share-trace',
  imports: [IconComponent],
  template: `
    @if (visible(); as race) {
      <details class="fold-row">
      <summary>Partage avec mes amis<span class="muted">{{ shared() ? 'tracé visible' : 'non partagé' }}</span><app-icon name="plus" /></summary>
      <div class="share">
        <span class="muted">
          @if (shared()) {
            Ton tracé de {{ race.event }} est visible de tes amis (sans fréquence cardiaque), qui peuvent le comparer à leurs passages.
          } @else {
            Partage le tracé entier de cette course avec tes amis (sans fréquence cardiaque) : ils pourront le comparer à leurs passages.
          }
        </span>
        @if (shared()) {
          <button type="button" class="btn small" (click)="toggle()" [disabled]="friends.loading()"><app-icon name="close" />Ne plus partager</button>
        } @else if (!choosing()) {
          <button type="button" class="btn small" (click)="choosing.set(true)"><app-icon name="users" />Partager avec mes amis</button>
        }
      </div>
      @if (!shared() && choosing()) {
        <fieldset class="mask">
          <legend>Cacher le début et la fin</legend>
          <label><input type="radio" name="mask" [checked]="kind() === 'none'" (change)="setKind('none')" /> Non, tracé entier</label>
          <label><input type="radio" name="mask" [checked]="kind() === 'ends'" (change)="setKind('ends')" /> Une distance au départ et à l’arrivée</label>
          <label><input type="radio" name="mask" [checked]="kind() === 'zone'" (change)="setKind('zone')" /> Un rayon autour d’un point</label>
          @if (kind() === 'ends') {
            <div class="row">
              <label>Départ <input type="number" min="0" max="2000" step="50" [value]="startM()" (input)="startM.set(num($event, 0, 2000))" aria-label="Mètres cachés au départ" /> m</label>
              <label>Arrivée <input type="number" min="0" max="2000" step="50" [value]="endM()" (input)="endM.set(num($event, 0, 2000))" aria-label="Mètres cachés à l’arrivée" /> m</label>
            </div>
          }
          @if (kind() === 'zone') {
            <div class="row">
              <button type="button" class="btn small" (click)="useStart()">{{ zone() ? 'Redéfinir le point' : 'Prendre le départ de cette sortie' }}</button>
              <label>Rayon <input type="number" min="50" max="2000" step="50" [value]="radiusM()" (input)="radiusM.set(num($event, 50, 2000))" aria-label="Rayon caché en mètres" /> m</label>
            </div>
            <p class="muted small">
              @if (zone()) { Point mémorisé sur cet appareil (jamais envoyé) : tout ce qui est dans le rayon au début et à la fin est retiré. }
              @else { Choisis ton domicile, par exemple, en partant du départ de cette sortie : le point reste sur cet appareil. }
            </p>
          }
          @if (kind() !== 'none') {
            <p class="muted small">Le tracé partagé est plus court de ce qui est caché : la comparaison avec un ami demande qu’il suive la même partie du parcours.</p>
          }
        </fieldset>
        <div class="confirm">
          <button type="button" class="btn small primary" (click)="toggle()" [disabled]="friends.loading()"><app-icon name="users" />Partager</button>
          <button type="button" class="btn small" (click)="choosing.set(false)">Annuler</button>
        </div>
      }
      @if (friends.error(); as e) {
        <p class="error small" role="alert">{{ e }}</p>
      }
      </details>
    }
  `,
  styles: `
    :host { display: block; }
    .share {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem;
      padding: 0.6rem 0.9rem; border: 1px dashed var(--border); border-radius: var(--radius);
    }
    .error { margin: 0.4rem 0 0; color: var(--bad); }
    .mask { margin: 0.6rem 0 0; padding: 0.5rem 0.9rem 0.7rem; border: 1px solid var(--border); border-radius: var(--radius); display: grid; gap: 0.35rem; }
    .mask legend { padding: 0 0.3rem; font-size: var(--fs-m); color: var(--muted); }
    .mask label { display: flex; align-items: center; gap: 0.4rem; }
    .mask .row { display: flex; flex-wrap: wrap; gap: 0.6rem 1.2rem; align-items: center; padding-left: 1.4rem; }
    .mask input[type='number'] { width: 5.5rem; }
    .mask p { margin: 0; }
    .confirm { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.6rem; }
  `,
})
export class ShareTraceComponent {
  readonly activity = input.required<Activity>();
  protected readonly friends = inject(FriendsService);
  private readonly store = inject(DataService);
  private readonly id = signal<string | null>(null);

  /** La course déclarée, si cette sortie peut se partager (tracé, hors tapis, amis disponibles) */
  protected readonly visible = computed(() => {
    const a = this.activity();
    if (!this.friends.available() || !a.fit || a.sportType === 101) return null;
    return declaredRace(a, this.store.data()?.goals ?? [], this.store.activities());
  });
  /** Le masque se choisit au moment de partager */
  protected readonly choosing = signal(false);
  protected readonly shared = computed(() => {
    const id = this.id();
    return !!id && !!this.friends.traces()?.some((t) => t.id === id);
  });

  /** Choix de masquage, gardés pour les prochains partages ; le point de la zone ne quitte jamais l'appareil */
  protected readonly kind = signal<TraceMask['kind']>('none');
  protected readonly startM = signal(200);
  protected readonly endM = signal(200);
  protected readonly radiusM = signal(300);
  protected readonly zone = signal<{ lat: number; lon: number } | null>(null);

  constructor() {
    this.restore();
    effect(() => {
      const a = this.activity();
      this.id.set(null);
      this.choosing.set(false);
      void traceIdOf(a.id).then((id) => this.activity().id === a.id && this.id.set(id));
    });
    effect(() => {
      if (this.visible() && this.friends.traces() === null) void this.friends.loadTraces();
    });
  }

  protected num(e: Event, min: number, max: number): number {
    const v = Number((e.target as HTMLInputElement).value);
    return Number.isFinite(v) ? Math.min(Math.max(Math.round(v), min), max) : min;
  }

  protected setKind(k: TraceMask['kind']): void {
    this.kind.set(k);
    this.save();
  }

  protected async useStart(): Promise<void> {
    const p = await this.friends.startPoint(this.activity());
    if (!p) {
      this.friends.error.set('Cette sortie n’a pas de position de départ.');
      return;
    }
    this.zone.set(p);
    this.save();
  }

  private mask(): TraceMask {
    const k = this.kind();
    const z = this.zone();
    if (k === 'ends') return { kind: 'ends', startM: this.startM(), endM: this.endM() };
    if (k === 'zone' && z) return { kind: 'zone', lat: z.lat, lon: z.lon, radiusM: this.radiusM() };
    return { kind: 'none' };
  }

  private save(): void {
    try {
      localStorage.setItem(MASK_KEY, JSON.stringify({ kind: this.kind(), startM: this.startM(), endM: this.endM(), radiusM: this.radiusM(), zone: this.zone() }));
    } catch { /* stockage indisponible */ }
  }

  private restore(): void {
    try {
      const o = JSON.parse(localStorage.getItem(MASK_KEY) ?? 'null');
      if (!o || typeof o !== 'object') return;
      if (['none', 'ends', 'zone'].includes(o.kind)) this.kind.set(o.kind);
      for (const [key, sig] of [['startM', this.startM], ['endM', this.endM], ['radiusM', this.radiusM]] as const) {
        if (Number.isFinite(o[key])) sig.set(Math.min(Math.max(o[key], 0), 2000));
      }
      if (o.zone && Number.isFinite(o.zone.lat) && Number.isFinite(o.zone.lon)) this.zone.set({ lat: o.zone.lat, lon: o.zone.lon });
    } catch { /* réglage illisible : valeurs par défaut */ }
  }

  protected async toggle(): Promise<void> {
    const race = this.visible();
    const id = this.id();
    if (!race || !id) return;
    this.friends.error.set(null);
    if (this.shared()) await this.friends.unshareTrace(id);
    else if (this.kind() === 'zone' && !this.zone()) this.friends.error.set('Définis d’abord le point à cacher, ou choisis une autre option.');
    else if (await this.friends.shareTrace(this.activity(), race, this.mask())) this.choosing.set(false);
  }
}
