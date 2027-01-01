import { clearLocalKeys } from '../../core/local-keys';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data.service';
import { EntriesService } from '../../core/entries.service';
import { measuredHr, type HrSuggestion } from '../../core/measured-hr';
import { ScienceService } from '../../core/science.service';
import { SyncService } from '../../core/sync.service';
import { MeService } from '../../core/me.service';
import { AccountService } from '../../core/account.service';
import { DeviceSyncService } from '../../core/device-sync.service';
import { LOCAL_MODE } from '../../core/runtime';
import { ActivitySource, Athlete, HealthSource } from '../../core/models';
import { CITY_NAMES, DEFAULT_CITY } from '../../core/equivalences';
import { FormDialogComponent, errorList, opt } from './form-dialog';
import { SourceConnectComponent } from './source-connect';
import { SourceGuideComponent } from './source-guide';

const ACTIVITY_SOURCES: { id: ActivitySource; label: string }[] = [
  { id: 'coros', label: 'COROS' },
  { id: 'strava', label: 'Strava' },
  { id: 'garmin', label: 'Garmin' },
];
const HEALTH_SOURCES: { id: HealthSource; label: string }[] = [
  { id: 'google', label: 'Google Health' },
  { id: 'coros', label: 'COROS' },
  { id: 'garmin', label: 'Garmin' },
  { id: 'none', label: 'Aucune' },
];

/** Réglages (bouton de l'en-tête) : FC, seuils, sexe, poids, taille, naissance, sources des données et leurs connexions
 * (source-connect.ts) */
@Component({
  selector: 'app-athlete-form',
  imports: [ReactiveFormsModule, RouterLink, FormDialogComponent, SourceConnectComponent, SourceGuideComponent],
  template: `
    <app-form-dialog heading="Réglages" [errors]="errors()" [busy]="entries.saving()" (save)="save()">
      <div class="fields" [formGroup]="form">
        @if (me.me(); as m) {
          @if (m.multi) {
            <p class="hint field wide">Compte : <b>{{ m.name }}</b> ({{ m.id }}){{ m.role === 'owner' ? ', propriétaire' : '' }}.
              Ces réglages et tes sources ne concernent que ton compte.</p>
          }
        }
        <label class="field">FC max (bpm) <input type="number" formControlName="hrMax" min="120" max="230" inputmode="numeric" required /></label>
        <label class="field">FC de repos (bpm) <input type="number" formControlName="hrRest" min="25" max="110" inputmode="numeric" required /></label>
        <label class="field">Seuil 1 (bpm)
          <input type="number" formControlName="lt1Hr" min="80" max="230" inputmode="numeric" [placeholder]="auto(0.8)" />
          <span class="hint">Facultatif : 80 % de la FC max</span>
        </label>
        <label class="field">Seuil 2 (bpm)
          <input type="number" formControlName="lt2Hr" min="80" max="230" inputmode="numeric" [placeholder]="auto(0.89)" />
          <span class="hint">Facultatif : 89 % de la FC max</span>
        </label>
        @if (generic()) {
          <p class="hint field wide">Saisis ta FC max et ta FC de repos : tes zones en dépendent.</p>
        }
        @if (suggestions(); as list) {
          @if (list.length) {
            <div class="field wide">D'après tes données
              @for (s of list; track s.field) {
                <div class="upload">
                  <span class="hint">{{ s.label }} : <b>{{ s.value }} bpm</b>, {{ s.why }}</span>
                  <button type="button" class="btn small" [attr.aria-label]="'Utiliser ' + s.value + ' bpm pour ' + s.label" (click)="form.controls[s.field].setValue(s.value)">Utiliser {{ s.value }}</button>
                </div>
              }
            </div>
          }
        }
        <div class="field">Sexe
          <div class="seg">
            <button type="button" [class.active]="form.controls.sex.value === 'M'" (click)="form.controls.sex.setValue('M')">Homme</button>
            <button type="button" [class.active]="form.controls.sex.value === 'F'" (click)="form.controls.sex.setValue('F')">Femme</button>
          </div>
        </div>
        <label class="field">Date de naissance <input type="date" formControlName="birthday" required /></label>
        <label class="field">Poids (kg) <input type="number" formControlName="weightKg" min="25" max="250" step="0.1" inputmode="decimal" required /></label>
        <label class="field">Taille (cm) <input type="number" formControlName="heightCm" min="100" max="250" inputmode="numeric" required /></label>
        <label class="field">Ville de départ
          <select formControlName="homeCity">
            @for (c of cities; track c) {
              <option [value]="c">{{ c }}</option>
            }
          </select>
          <span class="hint">Point de départ des trajets des équivalences (Album)</span>
        </label>
        <p class="hint field wide">Changer la FC max, la FC de repos ou les seuils recalcule les zones de toutes tes sorties {{ local ? 'sur cet appareil' : 'sur le NAS' }}
          (quelques minutes) ; le reste s'applique tout de suite.</p>

        <h3 class="field wide group">Sources des données</h3>
        <app-source-guide class="wide" [current]="sci.sources().activities" (apply)="applySources($event)" />
        <div class="field">Activités
          <div class="seg">
            @for (s of activitySources; track s.id) {
              <button type="button" [class.active]="form.controls.activities.value === s.id" (click)="form.controls.activities.setValue(s.id)">{{ s.label }}</button>
            }
          </div>
        </div>
        <div class="field wide">Santé et sommeil
          <div class="seg">
            @for (s of healthSources; track s.id) {
              <button type="button" [class.active]="form.controls.health.value === s.id" (click)="form.controls.health.setValue(s.id)">{{ s.label }}</button>
            }
          </div>
        </div>
        @if (local && account.connected() && sync.available()) {
          <div class="field wide">Appareil de synchro
            <span class="hint">{{ device.isPrimary() ? 'Cet appareil synchronise tes sources et renouvelle les jetons ; tes autres appareils reçoivent les données par ta sauvegarde.'
              : 'Synchro faite par ' + device.primary()?.name + ' : ici, les données arrivent par ta sauvegarde. Si cet appareil-là n’a rien synchronisé depuis une heure, celui-ci prend le relais tout seul.' }}</span>
            @if (!device.isPrimary()) {
              <div class="upload">
                <button type="button" class="btn" [disabled]="busy()" (click)="takeOver()">Devenir l’appareil principal</button>
              </div>
            }
          </div>
        }
        <app-source-connect #connect class="wide" [activities]="form.controls.activities.value" [health]="form.controls.health.value" [(errors)]="errors" />
        <p class="hint field wide">Changer de source reconstruit toutes les données {{ local ? 'sur cet appareil' : 'sur le NAS' }} (quelques minutes).</p>
        @if (sync.writable()) {
          <div class="field wide">
            <div class="upload">
              <button type="button" class="btn" [disabled]="sync.running() || sync.refitting() || busy()" (click)="sync.refitRecent()">
                {{ sync.refitting() ? 'FIT en cours…' : 'Relancer les FIT récents' }}
              </button>
            </div>
            <span class="hint">Retélécharge les fichiers des 14 derniers jours (COROS, Strava ou Garmin, selon ta source), écrase les
              anciens et recalcule l'analyse : utile si le dénivelé ou le tracé d'une sortie est faux.@if (form.controls.activities.value === 'coros') { COROS limite à 50 FIT par jour.}</span>
            @if (sync.refitNotice(); as n) {
              <span class="hint" role="status">{{ n }}</span>
            }
          </div>
        }
        @if (!local && sync.available()) {
          <h3 class="field wide group">Mes données</h3>
          <div class="field wide">
            <div class="upload">
              <a class="btn" [class.disabled]="me.lanLocked()" [attr.aria-disabled]="me.lanLocked() || null" [attr.href]="me.lanLocked() ? null : 'api/export'" download>Exporter mes données (zip)</a>
              @if (canDelete()) {
                <button type="button" class="btn danger" (click)="deleting.set(!deleting())">Supprimer mon compte…</button>
              }
            </div>
            @if (me.lanLocked()) {
              <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
            }
            <span class="hint">Tes sorties, ta santé, tes objectifs et réglages, sans les jetons de connexion.
              <a routerLink="/confidentialite" (click)="dialogClose()">Confidentialité</a></span>
            @if (deleting()) {
              <span class="hint">Efface définitivement ton dossier sur le serveur (données, jetons) et ton compte. Exporte d'abord si tu veux
                garder tes données. Pense ensuite à retirer l’accès de RunStat chez COROS, Garmin, Strava ou Google. Recopie ton identifiant (<b>{{ me.me()?.id }}</b>) pour confirmer.</span>
              <div class="client">
                <input type="text" [formControl]="deleteConfirm" autocomplete="off" aria-label="Identifiant du compte" />
                <button type="button" class="btn danger" [disabled]="busy() || deleteConfirm.value.trim() !== me.me()?.id" (click)="deleteAccount()">Supprimer définitivement</button>
              </div>
            }
          </div>
        }
      </div>
    </app-form-dialog>
  `,
  styles: `
    p.hint { margin: 0; font-weight: 400; }
    h3.group { margin: 0.6rem 0 0; padding-top: 0.8rem; border-top: 1px solid var(--border); font-size: var(--fs-m); color: var(--text-primary); }
    .upload { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
    .btn.disabled { opacity: 0.55; pointer-events: none; }
    a.btn { text-decoration: none; }
    .client { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .client input { flex: 1 1 9rem; min-width: 0; }
  `,
})
export class AthleteFormComponent {
  protected readonly entries = inject(EntriesService);
  protected readonly sci = inject(ScienceService);
  private readonly store = inject(DataService);
  protected readonly sync = inject(SyncService);
  protected readonly me = inject(MeService);
  protected readonly account = inject(AccountService);
  protected readonly device = inject(DeviceSyncService);
  /** Appli publique : données et synchro sur l'appareil, connexions OAuth depuis le navigateur */
  protected readonly local = LOCAL_MODE;
  protected readonly busy = signal(false);
  protected readonly activitySources = ACTIVITY_SOURCES;
  protected readonly healthSources = HEALTH_SOURCES;
  protected readonly cities = CITY_NAMES;
  private readonly dialog = viewChild.required(FormDialogComponent);
  private readonly connect = viewChild.required(SourceConnectComponent);
  protected readonly errors = signal<string[]>([]);
  /** Choix de l'assistant : remplit les sélecteurs, enregistré avec le reste du formulaire */
  protected applySources(s: { activities: ActivitySource; health: HealthSource }): void {
    this.form.patchValue({ activities: s.activities, health: s.health });
  }
  protected readonly deleting = signal(false);
  protected readonly deleteConfirm = new FormControl('', { nonNullable: true });
  /** Proche hébergé (pas le propriétaire) : peut supprimer son compte depuis le site */
  protected readonly canDelete = computed(() => Boolean(this.me.me()?.multi) && this.me.me()?.role !== 'owner');

  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly n = () => this.fb.control<number | null>(null);
  protected readonly form = this.fb.group({
    hrMax: this.n(),
    hrRest: this.n(),
    lt1Hr: this.n(),
    lt2Hr: this.n(),
    sex: '' as 'M' | 'F' | '',
    birthday: '',
    weightKg: this.n(),
    heightCm: this.n(),
    homeCity: DEFAULT_CITY,
    activities: 'coros' as ActivitySource,
    health: 'google' as HealthSource,
  });

  open(): void {
    const a = this.sci.athlete();
    const src = this.sci.sources();
    this.errors.set([]);
    this.connect().reset();
    this.deleting.set(false);
    this.deleteConfirm.reset();
    // Rien de saisi : champs vides, pas le profil inventé qui sert aux calculs en attendant
    const saved = this.store.data()?.athlete;
    this.form.reset({
      hrMax: saved?.hrMax ?? null,
      hrRest: saved?.hrRest ?? null,
      lt1Hr: a.lt1Hr ?? null,
      lt2Hr: a.lt2Hr ?? null,
      sex: saved?.sex ?? '',
      birthday: saved?.birthday ?? '',
      weightKg: saved?.weightKg ?? null,
      heightCm: saved?.heightCm ?? null,
      homeCity: a.homeCity && CITY_NAMES.includes(a.homeCity) ? a.homeCity : DEFAULT_CITY,
      activities: src.activities,
      health: src.health,
    });
    this.dialog().open();
  }

  /** Aucun réglage enregistré : le formulaire montre les valeurs par défaut */
  protected readonly generic = computed(() => this.store.data() != null && !this.store.data()!.athlete);

  /** Valeurs mesurées qui s'écartent du formulaire (pas des signaux) : relues à chaque rendu */
  protected suggestions(): HrSuggestion[] {
    const data = this.store.data();
    return data ? measuredHr(data, this.form.getRawValue(), new Date()) : [];
  }

  protected auto(share: number): string {
    const max = this.form.controls.hrMax.value;
    return max ? String(Math.round(share * max)) : '';
  }

  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    const missing = (['hrMax', 'hrRest', 'weightKg', 'heightCm'] as const).filter((k) => opt(v[k]) === undefined);
    if (missing.length || !v.birthday || !v.sex) return this.errors.set(['Renseigne FC max, FC de repos, sexe, naissance, poids et taille']);
    const athlete: Athlete = {
      ...this.sci.athlete(),
      hrMax: v.hrMax!,
      hrRest: v.hrRest!,
      lt1Hr: opt(v.lt1Hr),
      lt2Hr: opt(v.lt2Hr),
      sex: v.sex,
      birthday: v.birthday,
      weightKg: v.weightKg!,
      heightCm: v.heightCm!,
      homeCity: v.homeCity,
    };
    const sources = { activities: v.activities, health: v.health };
    const old = this.sci.sources();
    try {
      await this.entries.saveAthlete(athlete);
      if (sources.activities !== old.activities || sources.health !== old.health) await this.entries.saveSources(sources);
      this.dialog().close();
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }

  protected dialogClose(): void {
    this.dialog().close();
  }

  /** Proche hébergé : suppression de son compte sur le NAS (DELETE /api/account), puis rechargement */
  protected async deleteAccount(): Promise<void> {
    this.errors.set([]);
    this.busy.set(true);
    try {
      const res = await fetch('api/account', {
        method: 'DELETE',
        headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: this.deleteConfirm.value.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      clearLocalKeys();
      // Le service worker garde une copie de tes données (data/) : à vider aussi
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
      location.reload();
    } catch (e) {
      this.errors.set([`Suppression impossible (${(e as Error).message})`]);
      this.busy.set(false);
    }
  }

  /** Cet appareil reprend la synchro des sources (le précédent arrête de renouveler les jetons) */
  protected async takeOver(): Promise<void> {
    if (!this.account.unlocked()) return this.errors.set(['Déverrouille d’abord ta sauvegarde (Compte et sauvegarde)']);
    this.errors.set([]);
    this.busy.set(true);
    try {
      await this.device.claim();
    } catch (e) {
      this.errors.set(errorList(e));
    } finally {
      this.busy.set(false);
    }
  }
}
