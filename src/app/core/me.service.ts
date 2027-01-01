import { Injectable, computed, signal } from '@angular/core';
import { EntryError } from './entry-error';
import { LOCAL_MODE } from './runtime';

/** Compte de la requête (GET /api/me, scripts/sync/app.mjs) */
export interface Me {
  id: string;
  name: string;
  role: 'owner' | 'member';
  mode: 'hosted' | 'local';
  /** Instance à plusieurs comptes (users.json sur le NAS) */
  multi: boolean;
  /** Gestion des comptes : propriétaire, par l'adresse Tailscale */
  admin: boolean;
  /** Zone d'écoute : « lan » = réseau local sans authentification, « tailnet » = adresse Tailscale */
  zone?: 'lan' | 'tailnet';
  /** Proche hébergé seulement : date de son accord, null tant qu'il ne l'a pas donné */
  consent?: string | null;
}

/** Compte de l'instance (users.json) : gestion par le propriétaire */
export interface Account {
  id: string;
  name: string;
  role: 'owner' | 'member';
  mode: 'hosted' | 'local';
  logins: string[];
}

/**
 * Compte de la personne connectée au NAS et, pour le propriétaire, la liste des comptes (panneau « Proches »).
 * Sans service de synchro (ng serve, appli publique), `me` reste nul.
 */
@Injectable({ providedIn: 'root' })
export class MeService {
  readonly me = signal<Me | null>(null);
  readonly multi = computed(() => this.me()?.multi ?? false);
  readonly admin = computed(() => this.me()?.admin ?? false);
  /** Secrets, connexions, export et import d'archive refusés par le réseau local d'une instance à plusieurs comptes */
  readonly lanLocked = computed(() => !!this.me()?.multi && this.me()?.zone === 'lan');

  /** Proche hébergé qui n'a pas encore accepté que le propriétaire du NAS puisse lire ses données */
  readonly needsConsent = computed(() => this.me()?.consent === null);

  constructor() {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    // Appli publique : pas de NAS derrière la même adresse
    if (LOCAL_MODE) return;
    try {
      const res = await fetch('api/me', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const type = res.headers.get('content-type') ?? '';
      this.me.set(res.ok && type.includes('json') ? await res.json() : null);
    } catch {
      this.me.set(null);
    }
  }

  /** Version de la liste lue (ETag), renvoyée à l'enregistrement : le serveur refuse une liste périmée */
  private accountsTag: string | null = null;

  async accounts(): Promise<Account[]> {
    const res = await fetch('api/admin/users', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new EntryError([json.error ?? `HTTP ${res.status}`]);
    this.accountsTag = res.headers.get('ETag');
    return json;
  }

  /** Lien d'invitation d'un proche local-first (compte créé s'il n'existe pas), valable 7 jours */
  invite(id: string, name?: string): Promise<{ link: string; expiresAt: string }> {
    return this.post('api/admin/invitations', { id, name });
  }

  /** Passkeys, sessions et liens du compte révoqués, puis nouveau lien d'invitation */
  reset(id: string): Promise<{ link: string | null; expiresAt?: string }> {
    return this.post(`api/admin/users/${encodeURIComponent(id)}/reset`, {});
  }

  async accept(): Promise<void> {
    await this.post('api/me/consent', {});
    await this.refresh();
  }

  /** Nom affiché de son propre compte (users.json) */
  async rename(name: string): Promise<void> {
    this.me.set(await this.post<Me>('api/me', { name }, 'PUT'));
  }

  private async post<T>(url: string, body: unknown, method = 'POST'): Promise<T> {
    let res: Response;
    try {
      res = await fetch(url, { method, headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new EntryError(['Service de synchro injoignable']);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new EntryError(json.errors ?? [json.error ?? `HTTP ${res.status}`]);
    return json;
  }

  async saveAccounts(list: Account[]): Promise<Account[]> {
    let res: Response;
    try {
      res = await fetch('api/admin/users', {
        method: 'PUT',
        headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json', ...(this.accountsTag && { 'If-Match': this.accountsTag }) },
        body: JSON.stringify(list),
      });
    } catch {
      throw new EntryError(['Service de synchro injoignable']);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new EntryError(json.errors ?? [json.error ?? `HTTP ${res.status}`]);
    this.accountsTag = res.headers.get('ETag');
    return json;
  }
}
