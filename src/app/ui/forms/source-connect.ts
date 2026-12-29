import { Component, computed, inject, input, model, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { AccountService } from '../../core/account.service';
import { DeviceSyncService, type DeviceSource } from '../../core/device-sync.service';
import { EntriesService } from '../../core/entries.service';
import { MeService } from '../../core/me.service';
import { ActivitySource, HealthSource } from '../../core/models';
import { LOCAL_MODE } from '../../core/runtime';
import { SyncService } from '../../core/sync.service';
import { GARMIN_KEY_DAYS, GARMIN_KEY_PAGE } from '../../../engine/sync/garmin';
import { errorList } from './form-dialog';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Connexion des sources choisies : COROS et Google (OAuth), Strava (appli, OAuth, archive), clé Garmin. Dans Réglages et
 * dans l'accueil guidé (pages/welcome.ts) ; les erreurs sont affichées par le parent. */
@Component({
  selector: 'app-source-connect',
  imports: [ReactiveFormsModule],
  host: { class: 'fields' },
  template: `
    @if (usesCoros()) {
      <div class="field wide">Connexion COROS
        <span class="hint">{{ corosConnection() }}</span>
        <div class="upload">
          <a class="btn primary" [class.disabled]="lanLocked()" [attr.aria-disabled]="lanLocked() || null" [attr.href]="local ? '#' : connectUrl('coros')" (click)="go($event, 'coros')">{{ sync.status()?.corosConnected ? 'Reconnecter COROS' : 'Connecter COROS' }}</a>
        </div>
        @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
        }
        <span class="hint">COROS te demande d’autoriser RunStat à lire tes activités et ta santé ; tu reviens ensuite ici.
          Une seule connexion à la fois : le jeton COROS change à chaque renouvellement.</span>
      </div>
    }
    @if (health() === 'google') {
      <div class="field wide">Connexion Google Health
        <span class="hint">{{ googleConnection() }}</span>
        @if (sync.status()?.googleClient) {
          <div class="upload">
            <a class="btn primary" [class.disabled]="lanLocked()" [attr.aria-disabled]="lanLocked() || null" [attr.href]="local ? '#' : connectUrl('google')" (click)="go($event, 'google')">{{ sync.status()?.googleConnected ? 'Reconnecter Google' : 'Connecter Google' }}</a>
          </div>
          @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
          }
          <span class="hint">Passe par l’appli Google Cloud du propriétaire : il doit t’y avoir ajouté comme testeur, et y avoir
            déclaré l’adresse de retour <code>{{ local ? device.redirect('google') : stravaOrigin() + '/api/google/callback' }}</code>.
            En mode test, Google redemande l’autorisation chaque semaine.</span>
        }
      </div>
    }
    @if (activities() === 'strava') {
      <div class="field wide">Synchro Strava
        <span class="hint">{{ stravaConnection() }}</span>
        @if (!sync.status()?.stravaClient || editingClient()) {
          <span class="hint">Pour la synchro automatique, il te faut ta propre « appli » Strava (5 minutes, une seule fois).
            Strava la réserve aux comptes abonnés : sans abonnement, importe plutôt ton archive, plus bas.</span>
          <ol class="steps hint">
            <li>Ouvre <a href="https://www.strava.com/settings/api" target="_blank" rel="noopener">strava.com/settings/api</a>
              (connecte-toi à ton compte Strava si besoin).</li>
            <li>Remplis le formulaire : nom <code>RunStat</code>, catégorie au choix (par exemple « Visualizer »),
              site web <code>{{ stravaOrigin() }}</code>, et surtout « Authorization Callback Domain » :
              <code>{{ callbackDomain() }}</code>
              @if (canCopy) {
                <button type="button" class="btn small" (click)="copy(callbackDomain())">{{ copied() ? 'Copié' : 'Copier' }}</button>
              }
            </li>
            <li>Accepte les conditions et valide. Si Strava demande une icône, n’importe quelle image convient.</li>
            <li>Sur la page de ton appli, copie ici le « Client ID » et le « Client Secret » (affiche-le avec « Show »).</li>
          </ol>
          <div class="client" (keydown.enter)="$event.preventDefault(); saveClient()">
            <input type="text" [formControl]="clientId" inputmode="numeric" autocomplete="off" placeholder="Client ID" aria-label="Client ID" />
            <input type="password" [formControl]="clientSecret" autocomplete="off" placeholder="Client Secret" aria-label="Client Secret" />
            <button type="button" class="btn" [disabled]="entries.saving() || lanLocked()" (click)="saveClient()">Enregistrer l’appli</button>
            @if (sync.status()?.stravaClient) {
              <button type="button" class="btn" (click)="editingClient.set(false)">Annuler</button>
            }
          </div>
        @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
        }
          <span class="hint">{{ local ? 'Ils restent sur cet appareil (et dans ta sauvegarde chiffrée)' : 'Ils restent sur le NAS' }} et ne s’affichent plus ensuite.</span>
        } @else {
          <div class="upload">
            <a class="btn primary" [class.disabled]="lanLocked()" [attr.aria-disabled]="lanLocked() || null" [attr.href]="local ? '#' : connectUrl('strava')" (click)="go($event, 'strava')">{{ sync.status()?.stravaConnected ? 'Reconnecter Strava' : 'Connecter Strava' }}</a>
            <button type="button" class="btn" [disabled]="lanLocked()" (click)="editClient()">Changer d’appli</button>
          </div>
        @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
        }
          <span class="hint">Strava te demande d’autoriser RunStat à lire tes sorties : laisse les cases cochées
            (sinon tes sorties privées ne seront pas synchronisées) et valide ; tu reviens ensuite ici.</span>
        }
        @if (!sync.status()?.stravaClient) {
          <div class="upload">
            <span class="btn primary disabled" aria-disabled="true">Connecter Strava</span>
            <span class="hint">Enregistre d’abord ton appli Strava.</span>
          </div>
        }
      </div>
      <div class="field wide">Archive Strava
        <span class="hint">Pour tout l'historique : sur strava.com, Paramètres › Mon compte › Télécharger ou supprimer ton compte ›
          Demander une archive. Le zip arrive par e-mail quelques heures plus tard ; {{ local ? 'choisis-le ici tel quel : il est lu sur l’appareil et n’est jamais envoyé.' : 'envoie-le ici tel quel.' }}</span>
        <div class="upload">
          <label class="btn" [class.disabled]="entries.uploading() !== null || sync.running() || lanLocked()">
            <input type="file" accept=".zip,application/zip" hidden (change)="upload($event)"
              [disabled]="entries.uploading() !== null || sync.running() || lanLocked()" />
            {{ entries.uploading() !== null ? (local ? 'Import…' : 'Envoi…') : 'Importer l’archive' }}
          </label>
          @if (entries.uploading() !== null) {
            <progress [value]="entries.uploading()" max="1" aria-label="Envoi de l’archive"></progress>
            <span class="hint">{{ pct(entries.uploading()!) }} %</span>
          }
        </div>
        @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
        }
        <span class="hint">{{ uploadNotice() ?? stravaStatus() }}</span>
      </div>
    }
    @if (usesGarmin()) {
      <div class="field wide">Synchro Garmin
        <span class="hint">{{ garminConnection() }}</span>
        @if (local && !account.connected()) {
          <!-- sans compte, pas de relais : rien à saisir -->
        } @else if (!sync.status()?.garminConnected || editingGarmin()) {
          <span class="hint">Garmin donne à chacun une clé personnelle, gratuite et sans abonnement (2 minutes, depuis un ordinateur) :</span>
          <ol class="steps hint">
            <li>Ouvre la page <a [href]="garminKeyPage" target="_blank" rel="noopener">« Personal API Key »</a> de Garmin Connect
              (connecte-toi à ton compte Garmin si besoin).</li>
            <li>« Create Key », accepte les conditions, choisis la durée (un an : moins de clés à refaire), puis « Create ».</li>
            <li>Copie la clé tout de suite (Garmin ne l’affiche qu’une fois) et colle-la ici, avec la même durée.</li>
          </ol>
          <div class="client" (keydown.enter)="$event.preventDefault(); saveGarminKey()">
            <input type="password" [formControl]="garminKey" autocomplete="off" placeholder="Clé Garmin" aria-label="Clé Garmin" />
            <select [formControl]="garminDays" aria-label="Durée de la clé">
              @for (d of garminKeyDays; track d) {
                <option [ngValue]="d">{{ d === 365 ? '1 an' : d + ' jours' }}</option>
              }
            </select>
            <button type="button" class="btn" [disabled]="entries.saving() || busy() || lanLocked()" (click)="saveGarminKey()">Enregistrer la clé</button>
            @if (sync.status()?.garminConnected) {
              <button type="button" class="btn" (click)="editingGarmin.set(false)">Annuler</button>
            }
          </div>
          <span class="hint">Garmin vérifie la clé avant qu’elle soit gardée. {{ local
            ? 'Elle reste sur cet appareil (et dans ta sauvegarde chiffrée) ; comme Garmin refuse les appels depuis un navigateur, chaque synchro passe par le NAS qui t’héberge, sans rien y garder.'
            : 'Elle reste sur le NAS' }} et ne s’affiche plus ensuite.</span>
          @if (me.lanLocked()) {
            <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
          }
        } @else {
          <div class="upload">
            <button type="button" class="btn" [disabled]="lanLocked()" (click)="editGarmin()">Changer de clé</button>
            <button type="button" class="btn" [disabled]="entries.saving() || busy() || lanLocked()" (click)="removeGarmin()">Retirer la clé</button>
          </div>
          @if (!local && me.lanLocked()) {
          <span class="hint" role="status">Depuis l’adresse Tailscale seulement (réseau local non protégé).</span>
          }
        }
      </div>
    }
  `,
  styles: `
    .upload { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
    .btn.disabled { opacity: 0.55; pointer-events: none; }
    a.btn { text-decoration: none; }
    .client { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .client input { flex: 1 1 9rem; min-width: 0; }
    .steps { margin: 0.2rem 0; padding-left: 1.3rem; display: grid; gap: 0.35rem; line-height: 1.5; }
    .steps a { color: var(--accent); }
    .steps code { padding: 0.05rem 0.35rem; border-radius: 5px; background: var(--surface-2); color: var(--text-primary);
      font: 600 0.82rem ui-monospace, monospace; user-select: all; overflow-wrap: anywhere; }
    .steps .btn.small { min-height: 26px; padding: 0.1rem 0.55rem; margin-left: 0.3rem; vertical-align: middle; }
    progress { flex: 1; min-width: 120px; accent-color: var(--accent); }
  `,
})
export class SourceConnectComponent {
  readonly activities = input.required<ActivitySource>();
  readonly health = input.required<HealthSource>();
  readonly errors = model<string[]>([]);
  protected readonly entries = inject(EntriesService);
  protected readonly sync = inject(SyncService);
  protected readonly me = inject(MeService);
  protected readonly account = inject(AccountService);
  protected readonly device = inject(DeviceSyncService);
  protected readonly local = LOCAL_MODE;
  protected readonly busy = signal(false);

  /** Saisies en cours oubliées (réouverture de la fenêtre) */
  reset(): void {
    this.uploadNotice.set(null);
    this.editingClient.set(false);
    this.editingGarmin.set(false);
    this.garminKey.reset();
    this.garminDays.reset();
    this.clientId.reset();
    this.clientSecret.reset();
  }

  protected readonly uploadNotice = signal<string | null>(null);
  protected readonly pct = (p: number) => Math.round(p * 100);

  /** Adresse du site pour la connexion Strava (Tailscale Serve sur le NAS), sinon l'adresse courante */
  protected readonly stravaOrigin = computed(() => this.sync.status()?.stravaOrigin ?? location.origin);
  /** Domaine de rappel à déclarer dans l'appli Strava */
  protected readonly callbackDomain = computed(() => new URL(this.stravaOrigin()).hostname);
  /** Toujours par cette adresse (Tailscale), même depuis le réseau local : adresse de retour déclarée chez chaque service */
  protected lanLocked(): boolean {
    return !this.local && this.me.lanLocked();
  }
  protected connectUrl(source: 'strava' | 'coros' | 'google' = 'strava'): string {
    return `${this.stravaOrigin()}/api/${source}/connect`;
  }

  protected usesCoros(): boolean {
    return this.activities() === 'coros' || this.health() === 'coros';
  }
  /** État des jetons COROS et Google du compte (sur le NAS) */
  protected readonly corosConnection = computed(() => {
    const st = this.sync.status();
    if (st?.state.coros?.reauthSince || st?.state.corosHealth?.reauthSince) return 'À ré-autoriser : COROS a refusé les jetons, reconnecte-toi.';
    return st?.corosConnected ? 'Connecté.' : 'Non connecté.';
  });
  protected usesGarmin(): boolean {
    return this.activities() === 'garmin' || this.health() === 'garmin';
  }
  /** État de la clé Garmin (sur le NAS ou l'appareil) : jamais la clé elle-même */
  protected readonly garminConnection = computed(() => {
    const st = this.sync.status();
    if (this.local && !this.account.connected()) return 'Indisponible sans compte : Garmin passe par le NAS qui t’héberge (lien d’invitation).';
    if (st?.state.garmin?.reauthSince || st?.state.garminHealth?.reauthSince) return 'Clé refusée ou expirée : crée-en une nouvelle sur Garmin Connect.';
    if (!st?.garminConnected) return 'Aucune clé enregistrée.';
    const exp = st.garminExpiresOn;
    if (!exp) return 'Clé enregistrée.';
    const soon = Date.parse(`${exp}T12:00:00`) - Date.now() < 14 * 86_400_000;
    return `Clé enregistrée, valable jusque vers le ${new Date(`${exp}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}${soon ? ' : pense à en créer une nouvelle' : ''}.`;
  });
  protected readonly garminKeyPage = GARMIN_KEY_PAGE;
  protected readonly garminKeyDays = GARMIN_KEY_DAYS;
  protected readonly editingGarmin = signal(false);
  protected readonly garminKey = new FormControl('', { nonNullable: true });
  protected readonly garminDays = new FormControl<number>(365, { nonNullable: true });
  protected readonly googleConnection = computed(() => {
    const st = this.sync.status();
    if (this.local && !st?.googleClient) return 'Indisponible sans compte : Google Health passe par le NAS qui t’héberge (lien d’invitation).';
    if (!st?.googleClient) return 'Indisponible : le propriétaire n’a pas déposé d’appli Google Cloud sur le NAS.';
    if (st.state.google?.reauthSince) return 'À ré-autoriser : Google a refusé les jetons (chaque semaine en mode test), reconnecte-toi.';
    return st.googleConnected ? 'Connecté.' : 'Non connecté.';
  });
  /** Presse-papiers : HTTPS ou localhost seulement */
  protected readonly canCopy = Boolean(navigator.clipboard) && isSecureContext;
  protected readonly copied = signal(false);
  protected readonly editingClient = signal(false);
  protected readonly clientId = new FormControl('', { nonNullable: true });
  protected readonly clientSecret = new FormControl('', { nonNullable: true });

  /** État de la connexion à l'API Strava (jetons sur le NAS) */
  protected readonly stravaConnection = computed(() => {
    const st = this.sync.status();
    if (!st?.stravaClient) return 'Non connectée : aucune appli Strava enregistrée.';
    if (!st.stravaConnected) return 'Non connectée.';
    if (st.state.strava?.reauthSince) return 'À ré-autoriser : Strava a refusé les jetons, reconnecte-toi.';
    return `Connectée${st.stravaAthlete ? ` (${st.stravaAthlete})` : ''}.`;
  });

  /** Dernière synchro Strava et dernière archive importée (sync-state.json) */
  protected readonly stravaStatus = computed(() => {
    const st = this.sync.status()?.state;
    const parts: string[] = [];
    if (st?.stravaArchive) parts.push(`Archive importée le ${when(st.stravaArchive.importedAt)} (${st.stravaArchive.runs} sorties)`);
    if (st?.strava?.lastSuccess) parts.push(`synchro Strava ${when(st.strava.lastSuccess)}`);
    else if (st?.strava?.reauthSince) parts.push('synchro Strava à ré-autoriser');
    return parts.length ? parts.join(' · ') : 'Aucune archive importée pour l’instant.';
  });

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {}
  }

  /** Connexion à une source : lien vers le NAS, ou autorisation lancée depuis l'appareil (local-first) */
  protected async go(event: Event, source: DeviceSource): Promise<void> {
    if (this.lanLocked()) return void event.preventDefault();
    if (!this.local) return;
    event.preventDefault();
    if (this.busy()) return;
    this.errors.set([]);
    this.busy.set(true);
    try {
      location.assign(await this.device.connectUrl(source));
    } catch (e) {
      this.errors.set(errorList(e));
      this.busy.set(false);
    }
  }

  protected editClient(): void {
    this.clientId.reset();
    this.clientSecret.reset();
    this.editingClient.set(true);
  }

  protected async saveClient(): Promise<void> {
    const id = this.clientId.value.trim();
    const secret = this.clientSecret.value.trim();
    if (!id || !secret) return this.errors.set(['Colle le Client ID et le Client Secret de ton appli Strava']);
    this.errors.set([]);
    try {
      await this.entries.saveStravaClient(id, secret);
      await this.sync.refresh();
      this.clientSecret.reset();
      this.editingClient.set(false);
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }

  protected editGarmin(): void {
    this.garminKey.reset();
    this.editingGarmin.set(true);
  }

  protected async saveGarminKey(): Promise<void> {
    const key = this.garminKey.value.trim();
    if (!key) return this.errors.set(['Colle la clé affichée par Garmin Connect']);
    this.errors.set([]);
    this.busy.set(true);
    try {
      await this.entries.saveGarminKey(key, this.garminDays.value);
      await this.sync.refresh();
      this.garminKey.reset();
      this.editingGarmin.set(false);
    } catch (e) {
      this.errors.set(errorList(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async removeGarmin(): Promise<void> {
    this.errors.set([]);
    this.busy.set(true);
    try {
      await this.entries.removeGarminKey();
      await this.sync.refresh();
    } catch (e) {
      this.errors.set(errorList(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.errors.set([]);
    this.uploadNotice.set(null);
    try {
      await this.entries.uploadStravaArchive(file);
      this.uploadNotice.set(this.local ? 'Archive importée sur cet appareil.' : 'Archive reçue : import et reconstruction en cours sur le NAS (quelques minutes).');
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
