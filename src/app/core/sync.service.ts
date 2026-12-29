import { Injectable, computed, inject, signal } from '@angular/core';
import { LocalService } from './local.service';
import { MeService } from './me.service';
import { LOCAL_MODE } from './runtime';
import { DataService } from './data.service';
import { AccountService } from './account.service';
import { DeviceSyncService } from './device-sync.service';
import { sourcesOf } from './sources';

/** État d'une source dans data-raw/sync-state.json (scripts/sync/run.mjs) */
interface SourceState {
  lastSuccess?: string;
  lastSummary?: string;
  lastError?: string;
  lastErrorAt?: string;
  reauthSince?: string;
}

interface SyncStatus {
  /** Run en cours ou en attente (file des runs de tous les comptes du NAS) */
  running: boolean;
  /** En attente : un autre compte synchronise */
  queued?: boolean;
  startedAt: string | null;
  nextAt: string | null;
  state: Partial<Record<SourceKey, SourceState>> & {
    lastBuildError?: string;
    lastFitError?: string;
    lastImportError?: string;
    /** Dernière archive Strava importée (run.mjs --import-strava) */
    stravaArchive?: { importedAt: string; runs: number; added: number; files: number };
  };
  log: string[];
  /** Appli Strava enregistrée (secrets/strava-client.json) et jetons présents : leur contenu n'est jamais exposé */
  stravaClient?: boolean;
  stravaConnected?: boolean;
  /** « Prénom, athlète 123 » */
  stravaAthlete?: string | null;
  /** Jetons COROS et Google du compte, client Google de l'instance (scripts/sync/oauth-connect.mjs) */
  corosConnected?: boolean;
  googleConnected?: boolean;
  googleClient?: boolean;
  /** Clé personnelle Garmin enregistrée (jamais exposée) et expiration approximative (AAAA-MM-JJ) */
  garminConnected?: boolean;
  garminExpiresOn?: string | null;
  /** Adresse du site pour la connexion Strava (SYNC_PUBLIC_ORIGINS, HTTPS d'abord), null sur le poste */
  stravaOrigin?: string | null;
}

/** Retour de la connexion Strava (/aujourdhui?strava=ok|refus&raison=…, scripts/sync/strava-connect.mjs) */
const STRAVA_RETURN: Record<string, string> = {
  ok: 'Strava connecté : synchro de tes sorties',
  public: 'Strava connecté, sans tes sorties privées',
  annule: 'Connexion Strava annulée',
  portee: 'Strava : autorise l’accès à tes activités',
  lien: 'Lien Strava expiré : recommence depuis Réglages',
  echange: 'Strava a refusé : vérifie le Client Secret',
  appli: 'Enregistre d’abord ton appli Strava (Réglages)',
  origine: 'Connexion Strava : passe par l’adresse Tailscale',
  compte: 'Connexion Strava lancée depuis un autre compte : recommence depuis Réglages',
};

/** Retour de la connexion COROS ou Google (/aujourdhui?coros|google=ok|refus&raison=…, scripts/sync/oauth-connect.mjs) */
const OTHER_RETURN: Record<string, (label: string) => string> = {
  ok: (l) => `${l} connecté : synchro lancée`,
  annule: (l) => `Connexion ${l} annulée`,
  lien: (l) => `Lien ${l} expiré : recommence depuis Réglages`,
  echange: (l) => `${l} a refusé l’échange : recommence depuis Réglages`,
  enregistrement: (l) => `${l} a refusé d’enregistrer RunStat : réessaie plus tard`,
  appli: (l) => `${l} : l’appli OAuth du propriétaire manque sur le NAS`,
  origine: (l) => `Connexion ${l} : passe par l’adresse Tailscale`,
  compte: (l) => `Connexion ${l} lancée depuis un autre compte : recommence`,
};
const CONNECT_LABELS = { strava: 'Strava', coros: 'COROS', google: 'Google Health' } as const;
export type ConnectSource = keyof typeof CONNECT_LABELS;
export const CONNECT_SOURCES = Object.keys(CONNECT_LABELS) as ConnectSource[];

/** Clés de sync-state.json : source d'activités, puis source de santé (corosHealth, garminHealth : santé COROS, Garmin) */
const SOURCES = {
  coros: 'COROS',
  strava: 'Strava',
  garmin: 'Garmin',
  google: 'Google Health',
  corosHealth: 'COROS santé',
  garminHealth: 'Garmin santé',
} as const;
type SourceKey = keyof typeof SOURCES;
/** Commande de ré-autorisation : la santé COROS ou Garmin partage les jetons ou la clé de sa source */
const AUTH: Record<SourceKey, string> = {
  coros: 'coros',
  strava: 'strava',
  garmin: 'garmin',
  google: 'google',
  corosHealth: 'coros',
  garminHealth: 'garmin',
};

/**
 * Synchro à la demande par le service runstat-sync du NAS (/api/sync, proxy nginx), ou sur l'appareil en local-first
 * (core/device-sync.service.ts, même état sync-state.json). Sans l'un ni l'autre (ng serve), `available` reste faux et le
 * bouton n'apparaît pas ; en local-first, il apparaît dès qu'une source est connectée.
 */
@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly store = inject(DataService);
  private readonly me = inject(MeService);
  private readonly local = inject(LocalService);
  private readonly account = inject(AccountService);
  private readonly device = inject(DeviceSyncService);
  private readonly remote = signal<SyncStatus | null>(null);
  /** Prénom de l'athlète Strava connecté (« Jo, athlète 777 » sur le NAS, prénom seul sur l'appareil), sinon null */
  readonly athleteName = computed(() => {
    const raw = this.status()?.stravaAthlete?.split(',')[0]?.trim();
    return raw && !/^athlète \d+$/i.test(raw) ? raw : null;
  });

  /** État du NAS, ou de l'appareil (présence des jetons, jamais leur contenu) */
  readonly status = computed<SyncStatus | null>(() => {
    if (!LOCAL_MODE) return this.remote();
    const t = this.device.tokens();
    return {
      running: this.device.running(),
      startedAt: null,
      nextAt: null,
      state: this.device.state(),
      log: this.device.log(),
      stravaClient: t.stravaClient,
      stravaConnected: t.strava,
      stravaAthlete: t.stravaAthlete,
      corosConnected: t.coros,
      googleConnected: t.google,
      googleClient: this.account.connected(),
      garminConnected: t.garmin,
      garminExpiresOn: t.garminExpiresOn,
      stravaOrigin: null,
    };
  });
  readonly available = computed(() => !this.store.demo() && (LOCAL_MODE ? this.device.anyConnected() : this.remote() !== null));
  /** Synchro et saisie possibles : jamais par le réseau local d'une instance à comptes (lecture seule, sans authentification) */
  readonly writable = computed(() => this.available() && (LOCAL_MODE || !this.me.lanLocked()));
  /** Run du NAS, ou synchro et calculs sur l'appareil (mode local-first) */
  readonly running = computed(() => (LOCAL_MODE ? this.local.busy() || this.device.running() : (this.remote()?.running ?? false)));
  /** Message d'une demande refusée (déjà en cours, trop tôt, service injoignable) */
  readonly notice = signal<string | null>(null);
  /** Sortie dont le FIT est en cours de téléchargement (« Affiner avec le tracé ») */
  readonly refining = signal<string | null>(null);
  /** Résultat du dernier « Affiner », par sortie */
  /** Relance des FIT récents en cours (bouton de Réglages › Sources) et son résultat */
  readonly refitting = signal(false);
  readonly refitNotice = signal<string | null>(null);
  readonly refineNotice = signal<{ id: string; text: string } | null>(null);
  private polling = false;

  /** Sources synchronisées par cette instance (data-raw/sources.json) */
  readonly active = computed<SourceKey[]>(() => {
    const s = sourcesOf(this.store.data());
    const health: SourceKey | null =
      s.health === 'google' ? 'google' : s.health === 'coros' ? 'corosHealth' : s.health === 'garmin' ? 'garminHealth' : null;
    return [s.activities, ...(health ? [health] : [])];
  });
  readonly label = (key: SourceKey) => SOURCES[key];

  /** Problèmes à signaler : source en échec ou à ré-autoriser, reconstruction ou import en échec */
  readonly problems = computed(() => {
    const s = this.status()?.state;
    if (!s) return [];
    const out: string[] = [];
    for (const key of this.active()) {
      const src = s[key];
      if (src?.reauthSince && AUTH[key] === 'garmin') out.push(`${SOURCES[key]} : clé refusée ou expirée (Réglages › Garmin : nouvelle clé)`);
      else if (src?.reauthSince)
        out.push(
          `${SOURCES[key]} : ré-autorisation nécessaire (${key === 'strava' || LOCAL_MODE ? `Réglages › Connecter ${SOURCES[AUTH[key] as SourceKey]}` : `npm run auth -- ${AUTH[key]}`})`,
        );
      else if (src?.lastError) out.push(`${SOURCES[key]} : ${src.lastError}`);
    }
    if (s.lastBuildError) out.push(`Reconstruction : ${s.lastBuildError}`);
    if (s.lastImportError) out.push(`Archive Strava : ${s.lastImportError}`);
    return out;
  });

  /** Info-bulle du bouton */
  readonly title = computed(() => {
    const st = this.status();
    if (!st) return '';
    if (st.queued) return 'En file d’attente : un autre compte synchronise';
    if (st.running) return 'Synchronisation en cours…';
    const lines = [`Synchroniser ${this.active().map((k) => SOURCES[k]).join(' et ')}`];
    for (const key of this.active()) {
      const t = st.state[key]?.lastSuccess;
      lines.push(`${SOURCES[key]} : ${t ? `à jour ${ago(t)}` : 'jamais synchronisé'}`);
    }
    if (LOCAL_MODE && !this.device.isPrimary()) lines.push(`Synchro faite par ${this.device.primary()?.name} (Réglages)`);
    lines.push(...this.problems());
    return lines.join('\n');
  });

  constructor() {
    void this.refresh().then(() => {
      if (this.running()) void this.poll();
    });
  }

  /**
   * Relit l'état du service ; faux si la lecture a échoué (réseau coupé, erreur du serveur). Après un état déjà lu, une
   * coupure garde le dernier état connu : sinon le suivi d'un run s'arrêtait en annonçant « Données à jour » et le bouton
   * disparaissait, alors que le run du NAS continuait.
   */
  async refresh(): Promise<boolean> {
    // Appli publique : synchro sur l'appareil, état relu dans IndexedDB
    if (LOCAL_MODE) return this.device.reload().then(() => true);
    try {
      const res = await fetch('api/sync', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const type = res.headers.get('content-type') ?? '';
      if (res.ok && type.includes('json')) return this.remote.set(await res.json()), true;
      // ng serve renvoie index.html pour une adresse inconnue : pas de service de synchro
      if (res.ok || this.remote() === null) this.remote.set(null);
      return false;
    } catch {
      return false;
    }
  }

  private noticeTimer?: ReturnType<typeof setTimeout>;

  /** Message bref sous le bouton, effacé après quelques secondes */
  private say(message: string, ms = 5000): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(message);
    this.noticeTimer = setTimeout(() => this.notice.set(null), ms);
  }

  /** Retour d'une connexion (« Connecter Strava / COROS / Google ») : message, puis suivi de la synchro lancée par le service */
  connectionReturned(source: ConnectSource, result: string, reason: string | null): void {
    const ok = result === 'ok';
    const label = CONNECT_LABELS[source];
    const text =
      source === 'strava'
        ? (STRAVA_RETURN[ok ? (reason ?? 'ok') : (reason ?? '')] ?? (ok ? STRAVA_RETURN['ok'] : 'Connexion Strava refusée'))
        : (OTHER_RETURN[ok ? 'ok' : (reason ?? '')]?.(label) ?? `Connexion ${label} refusée`);
    this.say(text, 8000);
    if (ok) void (LOCAL_MODE ? this.trigger(true) : this.followImport());
  }

  async trigger(quiet = false): Promise<void> {
    if (this.running()) return;
    if (!quiet) this.notice.set(null);
    if (LOCAL_MODE) {
      try {
        const text = await this.device.syncNow();
        this.say(this.problems().length ? 'Synchro terminée avec des erreurs' : text);
      } catch (e) {
        this.say(`Synchro impossible (${(e as Error).message})`, 8000);
      }
      return;
    }
    try {
      const res = await fetch('api/sync', { method: 'POST', headers: { 'X-RunStat': 'sync' } });
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) this.say(`Synchro toute récente : réessaie dans ${body.retryInSec ?? 60} s`);
      else if (!res.ok && res.status !== 409) this.say(`Synchro impossible (${body.error ?? `HTTP ${res.status}`})`);
    } catch {
      this.say('Service de synchro injoignable');
    }
    await this.refresh();
    if (this.running()) await this.poll();
  }

  /** Télécharge le FIT d'une sortie sur le NAS puis recalcule (quota COROS de 50 FIT par jour) */
  async refineFit(id: string): Promise<void> {
    if (this.running()) return;
    this.refineNotice.set(null);
    this.refining.set(id);
    if (LOCAL_MODE) {
      try {
        const r = await this.device.refine(id);
        this.refineNotice.set({ id, text: r.ok ? 'Tracé ajouté : analyse affinée' : `Tracé indisponible (${r.message})` });
      } catch (e) {
        this.refineNotice.set({ id, text: `Impossible (${(e as Error).message})` });
      } finally {
        this.refining.set(null);
      }
      return;
    }
    try {
      const res = await fetch(`api/fit?id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'X-RunStat': 'sync' } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        this.refineNotice.set({ id, text: res.status === 409 ? 'Synchro en cours, réessaie dans un instant' : `Impossible (${body.error ?? `HTTP ${res.status}`})` });
        return;
      }
      await this.refresh();
      await this.poll(true);
      const err = this.status()?.state.lastFitError;
      const fit = this.store.activities().find((a) => a.id === id)?.fit;
      this.refineNotice.set({ id, text: fit ? 'Tracé ajouté : analyse affinée' : `Tracé indisponible${err ? ` (${err.replace(/^(strava:)?\d+ : /, '')})` : ''}` });
    } catch {
      this.refineNotice.set({ id, text: 'Service de synchro injoignable' });
    } finally {
      this.refining.set(null);
    }
  }

  /** Retélécharge les FIT (ou tracés) des derniers jours, pour toutes les sources d'activités, puis recalcule */
  async refitRecent(days = 14): Promise<void> {
    if (this.running() || this.refitting()) return;
    this.refitNotice.set(null);
    this.refitting.set(true);
    try {
      if (LOCAL_MODE) {
        const r = await this.device.refit(days);
        this.refitNotice.set(r.ok ? `Terminé : ${r.message}` : `Impossible (${r.message})`);
        return;
      }
      const res = await fetch(`api/fit?days=${days}`, { method: 'POST', headers: { 'X-RunStat': 'sync' } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        this.refitNotice.set(res.status === 409 ? 'Déjà en cours, réessaie dans un instant' : `Impossible (${body.error ?? `HTTP ${res.status}`})`);
        return;
      }
      await this.refresh();
      await this.poll(true);
      const err = this.status()?.state.lastFitError;
      this.refitNotice.set(err ? `Terminé avec une erreur (${err})` : this.status()?.state.lastBuildError ? 'FIT retéléchargés, reconstruction en échec' : 'FIT retéléchargés, analyse recalculée');
    } catch {
      this.refitNotice.set('Service de synchro injoignable');
    } finally {
      this.refitting.set(false);
    }
  }

  /** Archive Strava envoyée au NAS (import puis reconstruction) : suivie comme une synchro */
  async followImport(): Promise<void> {
    await this.refresh();
    if (this.running()) await this.poll();
  }

  /** Après une saisie : suit la reconstruction lancée par le service, puis recharge les données */
  async follow(): Promise<void> {
    await this.refresh();
    if (this.running()) await this.poll(true);
  }

  /** Suit le run jusqu'au bout, puis recharge les données du site */
  private async poll(quiet = false): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      // Lectures ratées (réseau coupé) : on continue d'attendre, une dizaine de minutes au plus
      let failures = 0;
      do {
        await new Promise((r) => setTimeout(r, 3000 * Math.min(4, 1 + failures)));
        failures = (await this.refresh()) ? 0 : failures + 1;
      } while (this.running() && failures < 50);
      if (failures) {
        if (!quiet) this.say('Suivi de la synchro interrompu (réseau) : recharge la page plus tard');
        return;
      }
      await this.store.reload();
      if (!quiet) this.say(this.problems().length ? 'Synchro terminée avec des erreurs' : 'Données à jour');
    } finally {
      this.polling = false;
    }
  }
}

function ago(iso: string): string {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}
