import { Injectable, computed, inject } from '@angular/core';
import { AccountService } from './account.service';
import { DataService } from './data.service';
import { EntriesService } from './entries.service';
import { EntryError } from './entry-error';
import { MeService } from './me.service';
import { LOCAL_MODE } from './runtime';
import { SyncService } from './sync.service';

/**
 * Nom affiché de la personne (en-tête, Moi, et plus tard ses amis) au lieu de « Moi » :
 * nom du compte (users.json du NAS, hébergé ou local-first), sinon prénom saisi sans compte (athlete.json),
 * sinon prénom de l'athlète Strava connecté.
 */
@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly me = inject(MeService);
  private readonly account = inject(AccountService);
  private readonly data = inject(DataService);
  private readonly entries = inject(EntriesService);
  private readonly sync = inject(SyncService);

  /** Où le nom est gardé : compte du NAS, réglages de l'athlète, ou nulle part (modification impossible) */
  readonly store = computed<'nas' | 'account' | 'athlete' | null>(() => {
    if (this.data.demo()) return null;
    if (LOCAL_MODE) return this.account.connected() ? 'account' : this.entries.available() ? 'athlete' : null;
    if (this.me.multi()) return 'nas';
    return this.entries.available() ? 'athlete' : null;
  });

  readonly name = computed(() => {
    if (this.data.demo()) return '';
    const fromAccount = LOCAL_MODE ? this.account.state()?.user.name : this.me.multi() ? this.me.me()?.name : undefined;
    return fromAccount?.trim() || this.data.data()?.athlete?.name?.trim() || this.sync.athleteName() || '';
  });
  readonly initial = computed(() => (this.name()[0] ?? 'M').toUpperCase());

  async rename(value: string): Promise<void> {
    const name = value.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60 || /[<>]/.test(name)) throw new EntryError(['Prénom de 1 à 60 caractères, sans < ni >']);
    switch (this.store()) {
      case 'nas':
        return this.me.rename(name);
      case 'account':
        return this.account.rename(name);
      case 'athlete': {
        const athlete = this.data.data()?.athlete;
        if (!athlete) throw new EntryError(['Remplis d’abord tes réglages (FC, poids, naissance) dans Moi › Réglages']);
        return this.entries.saveAthlete({ ...athlete, name });
      }
      default:
        throw new EntryError(['Modification impossible sans service de synchro']);
    }
  }
}
