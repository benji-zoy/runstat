import { clearLocalKeys } from '../../core/local-keys';
import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountService, accountError } from '../../core/account.service';
import { DataService } from '../../core/data.service';
import { FriendsService } from '../../core/friends.service';
import { LocalService } from '../../core/local.service';
import { passphraseProblem, suggestPassphrase } from '../../core/passphrase';
import { IconComponent } from '../icon';
import { LostAccessComponent } from '../lost-access';
import { serverName } from '../server-name';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'jamais');

/**
 * Compte et sauvegarde (appli publique, bouton de l'en-tête) : état de la sauvegarde chiffrée, sauvegarde immédiate, lien pour un
 * autre appareil, phrase de passe et code de secours, déconnexion. La phrase de passe ne sert que sur l'appareil.
 */
@Component({
  selector: 'app-account-form',
  imports: [RouterLink, IconComponent, NgTemplateOutlet, LostAccessComponent],
  template: `
    <!-- Erreurs sous le bouton qui les a causées -->
    <ng-template #err let-where>
      @if (errorAt() === where && errors().length) {
        <ul class="form-errors" role="alert">
          @for (e of errors(); track $index) {
            <li>{{ e }}</li>
          }
        </ul>
      }
    </ng-template>
    <dialog #dlg class="sheet" aria-label="Compte et sauvegarde" (close)="onClose()">
      <form novalidate (submit)="$event.preventDefault()">
        <header>
          <h2>Compte et sauvegarde</h2>
          <button type="button" class="icon-btn" (click)="close()" aria-label="Fermer"><app-icon name="close" /></button>
        </header>
        <div class="body">
          @if (erased()) {
            <p role="status"><b>C’est effacé.</b> Pense aussi à retirer l’accès de RunStat chez COROS, Garmin, Strava ou Google, dans les
              réglages du compte que tu avais connecté.</p>
            <button type="button" class="btn primary" (click)="leave()">Terminer</button>
          } @else {
          @if (account.state(); as s) {
            <p>Compte <b>{{ s.user.name }}</b> sur <b>{{ host() }}</b>, cet appareil : {{ s.device.name }}.</p>
            @if (!s.token) {
              <p class="hint">Session expirée : reconnecte-toi avec ta passkey (ton empreinte, ton visage ou le code du téléphone).</p>
              <a class="btn primary" routerLink="/connexion" (click)="close()">Me reconnecter</a>
            } @else if (!account.unlocked() && setup()) {
              <p class="hint">Ton inscription n’est pas terminée : il reste à choisir ta phrase de passe.</p>
              <a class="btn primary" routerLink="/connexion" (click)="close()">Terminer mon inscription</a>
            } @else if (!account.unlocked()) {
              <label class="field">Phrase de passe
                <input type="text" [value]="pass()" (input)="pass.set($any($event.target).value)" autocomplete="current-password" spellcheck="false" />
              </label>
              <button type="button" class="btn primary" [disabled]="busy() || !pass().trim()" (click)="unlock()">Ouvrir ma sauvegarde</button>
              <ng-container *ngTemplateOutlet="err; context: { $implicit: 'unlock' }" />
              <a class="hint" routerLink="/connexion" (click)="close()">J’ai oublié ma phrase de passe</a>
              <app-lost-access />
            } @else {
              <p class="hint">Dernière sauvegarde : {{ last() }}{{ account.syncing() ? ' · en cours…' : '' }}.
                Chiffrée sur cet appareil avant l'envoi : le serveur ne peut pas la lire. Automatique après chaque changement.</p>
              <div class="actions">
                <button type="button" class="btn primary" [disabled]="busy() || account.syncing()" (click)="syncNow()">Sauvegarder maintenant</button>
                <button type="button" class="btn" [disabled]="busy()" (click)="makeLink()">Lien pour un autre appareil</button>
              </div>
              <ng-container *ngTemplateOutlet="err; context: { $implicit: 'sync' }" />
              @if (link(); as l) {
                <p class="hint">Valable 15 minutes, une seule fois, pour un appareil sans ta passkey (sinon, connecte-toi simplement avec elle) :</p>
                <code class="link">{{ l }}</code>
                <div class="actions">
                  <button type="button" class="btn small" (click)="copy(l)">{{ copied() === l ? 'Copié' : 'Copier' }}</button>
                  @if (canShare) {
                    <button type="button" class="btn small" (click)="shareLink(l)">Partager</button>
                  }
                </div>
              }

              <h3 class="group">Phrase de passe</h3>
              @if (mode() === null) {
                <div class="actions">
                  <button type="button" class="btn" (click)="mode.set('phrase')">Changer la phrase de passe</button>
                  <button type="button" class="btn" (click)="mode.set('secours')">Nouveau code de secours</button>
                </div>
              } @else {
                <label class="field">{{ withCode() ? 'Code de secours' : 'Phrase de passe actuelle' }}
                  <input type="text" [value]="pass()" (input)="pass.set($any($event.target).value)" autocomplete="current-password" spellcheck="false" />
                </label>
                <button type="button" class="btn small" (click)="withCode.set(!withCode())">{{ withCode() ? 'Utiliser ma phrase de passe' : 'J’ai oublié : code de secours' }}</button>
                @if (mode() === 'phrase') {
                  <div class="field">Nouvelle phrase de passe
                    <input type="text" aria-label="Nouvelle phrase de passe" [value]="next()" (input)="next.set($any($event.target).value)" autocomplete="new-password" spellcheck="false" />
                    <span class="actions">
                      <button type="button" class="btn small" (click)="next.set(suggest())">Proposer une phrase</button>
                      <button type="button" class="btn small" [disabled]="!next()" (click)="copy(next())">{{ copied() === next() && next() ? 'Copiée' : 'Copier' }}</button>
                    </span>
                    @if (next() && problem(); as p) {
                      <span class="hint">{{ p }}</span>
                    }
                  </div>
                }
                <div class="actions">
                  <button type="button" class="btn primary" [disabled]="busy() || !pass().trim() || (mode() === 'phrase' && !!problem())" (click)="apply()">
                    {{ mode() === 'phrase' ? 'Changer' : 'Créer le code' }}</button>
                  <button type="button" class="btn" (click)="mode.set(null)">Annuler</button>
                </div>
              }
              <ng-container *ngTemplateOutlet="err; context: { $implicit: 'phrase' }" />
              @if (recovery(); as code) {
                <p class="hint">Nouveau code de secours (l'ancien ne vaut plus rien) ; note-le hors de l'appareil :</p>
                <code class="link">{{ code }}</code>
                <button type="button" class="btn small" (click)="copy(code)">{{ copied() === code ? 'Copié' : 'Copier' }}</button>
              }
            }
            @if (!leaving()) {
              <button type="button" class="btn" (click)="leaving.set(true)">Se déconnecter de cet appareil</button>
            } @else {
              <p class="hint">Tes données restent sur cet appareil et la sauvegarde reste sur le serveur. Sur un appareil qui n’est pas à
                toi, efface tout.</p>
              <div class="actions">
                <button type="button" class="btn primary" [disabled]="busy()" (click)="logout()">Me déconnecter</button>
                <button type="button" class="btn danger" (click)="leaving.set(false); erasing.set(true)">Tout effacer…</button>
                <button type="button" class="btn" (click)="leaving.set(false)">Annuler</button>
              </div>
            }
            <ng-container *ngTemplateOutlet="err; context: { $implicit: 'logout' }" />
          } @else {
            <p>Tes données sont sur cet appareil seulement. Pour les sauvegarder (chiffrées) et les retrouver ailleurs, il te faut une
              invitation de quelqu'un qui héberge RunStat.</p>
            <a class="btn primary" routerLink="/connexion" (click)="close()">J'ai déjà un compte : me connecter</a>
            <app-lost-access />
          }

          <h3 class="group">Mes données</h3>
          <div class="actions">
            <button type="button" class="btn" [disabled]="busy()" (click)="exportData()">Exporter mes données (zip)</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="importFile.click()">Importer un export…</button>
            <input #importFile type="file" accept=".zip,application/zip" hidden (change)="importData($any($event.target))" />
            @if (!erasing()) {
              <button type="button" class="btn danger" (click)="erasing.set(true)">Tout effacer…</button>
            }
          </div>
          <ng-container *ngTemplateOutlet="err; context: { $implicit: 'data' }" />
          @if (importing() !== null) {
            <progress [value]="importing()" max="1" aria-label="Import de l’export"></progress>
          }
          <p class="hint">Importer un export RunStat (celui du NAS ou d'un autre appareil) : il est lu sur l'appareil ; les fichiers
            qu'il contient remplacent ceux de même nom, le reste est gardé. Les connexions aux sources ne sont jamais exportées :
            reconnecte-les ensuite dans Réglages.@if (account.state()) { La sauvegarde chiffrée suit toute seule.}</p>
          @if (erasing()) {
            <p class="hint">
              @if (account.state()) {
                Efface ton compte sur <b>{{ host() }}</b> (sauvegarde, passkeys et sessions ; ta passkey est redemandée), puis toutes
                les données de cet appareil. La sauvegarde (chiffrée) reste 30 jours sur le serveur avant d’être purgée, et ton nom reste
                dans la liste de la personne qui t’héberge. Supprime ensuite la passkey « RunStat » de ton gestionnaire de mots de passe.
              } @else {
                Efface toutes les données de cet appareil.
              }
              Irréversible : exporte-les d'abord si tu veux les garder. Écris <b>EFFACER</b> pour confirmer.
            </p>
            <label class="field">Confirmation
              <input type="text" [value]="confirmText()" (input)="confirmText.set($any($event.target).value)" autocomplete="off" spellcheck="false" />
            </label>
            <div class="actions">
              <button type="button" class="btn danger" [disabled]="busy() || confirmText().trim() !== 'EFFACER'" (click)="erase()">Effacer définitivement</button>
              <button type="button" class="btn" (click)="erasing.set(false)">Annuler</button>
            </div>
            <ng-container *ngTemplateOutlet="err; context: { $implicit: 'erase' }" />
          }
          <p class="hint"><a routerLink="/confidentialite" (click)="close()">Confidentialité : ce qui va où, tes droits</a></p>
          @if (message(); as m) {
            <p class="hint" role="status">{{ m }}</p>
          }
          }
        </div>
      </form>
    </dialog>
  `,
  styles: `
    .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .field { display: grid; gap: 0.3rem; }
    .field .btn.small { justify-self: start; }
    p { margin: 0; }
    h3.group { margin: 0.4rem 0 0; padding-top: 0.8rem; border-top: 1px solid var(--border); font-size: var(--fs-m); }
    code.link { display: block; overflow-wrap: anywhere; user-select: all; font: 600 0.8rem ui-monospace, monospace; padding: 0.5rem; background: var(--surface-2); border-radius: var(--radius); }
  `,
})
export class AccountFormComponent {
  protected readonly account = inject(AccountService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected readonly pass = signal('');
  protected readonly next = signal('');
  protected readonly mode = signal<'phrase' | 'secours' | null>(null);
  protected readonly link = signal<string | null>(null);
  protected readonly recovery = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  protected readonly errors = signal<string[]>([]);
  protected readonly errorAt = signal('');
  protected readonly setup = signal(false);
  protected readonly leaving = signal(false);
  protected readonly erased = signal(false);
  protected readonly withCode = signal(false);
  protected readonly copied = signal('');
  protected readonly canShare = typeof navigator !== 'undefined' && !!navigator.share;
  protected readonly busy = signal(false);
  protected readonly erasing = signal(false);
  /** Progression de l'import d'un export (null : aucun) */
  protected readonly importing = signal<number | null>(null);
  protected readonly confirmText = signal('');
  private readonly local = inject(LocalService);
  private readonly friends = inject(FriendsService);
  private readonly data = inject(DataService);
  protected readonly suggest = suggestPassphrase;
  protected readonly problem = computed(() => passphraseProblem(this.next()));
  protected readonly host = computed(() => {
    const nas = this.account.state()?.nas;
    return nas ? serverName(nas) : '';
  });
  protected readonly last = computed(() => when(this.account.state()?.lastSync));

  open(): void {
    this.reset();
    void this.account.needsSetup().then((v) => this.setup.set(v));
    const d = this.dlg().nativeElement;
    if (!d.open) d.showModal();
  }

  close(): void {
    this.reset();
    this.dlg().nativeElement.close();
  }

  private reset(): void {
    this.pass.set('');
    this.next.set('');
    this.mode.set(null);
    this.link.set(null);
    this.recovery.set(null);
    this.message.set(null);
    this.errors.set([]);
    this.erasing.set(false);
    this.leaving.set(false);
    this.withCode.set(false);
    this.setup.set(false);
    this.confirmText.set('');
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(() => this.copied.set(text), () => undefined);
  }

  protected shareLink(url: string): void {
    void navigator.share({ title: 'Connexion RunStat', url }).catch(() => undefined);
  }

  /** Après « Tout effacer » : recharger, quel que soit le moyen de fermer la fenêtre */
  protected leave(): void {
    location.assign(new URL('aujourdhui', document.baseURI).href);
  }

  protected onClose(): void {
    if (this.erased()) this.leave();
  }

  private async run(where: string, fn: () => Promise<string | void>): Promise<void> {
    this.errorAt.set(where);
    this.errors.set([]);
    this.message.set(null);
    this.busy.set(true);
    try {
      const m = await fn();
      if (m) this.message.set(m);
    } catch (e) {
      this.errors.set(accountError(e).errors);
    } finally {
      this.busy.set(false);
    }
  }

  protected unlock(): Promise<void> {
    return this.run('unlock', async () => {
      const r = await this.account.unlock(this.pass());
      this.pass.set('');
      return `Sauvegarde déverrouillée (${r.downloaded} fichier${r.downloaded > 1 ? 's' : ''} récupéré${r.downloaded > 1 ? 's' : ''}).`;
    });
  }

  protected syncNow(): Promise<void> {
    return this.run('sync', async () => {
      const r = await this.account.sync();
      return `Version ${r.version} : ${r.uploaded} envoyé${r.uploaded > 1 ? 's' : ''}, ${r.downloaded} reçu${r.downloaded > 1 ? 's' : ''}.`;
    });
  }

  protected makeLink(): Promise<void> {
    return this.run('sync', async () => {
      this.link.set(await this.account.deviceLink(new URL('.', document.baseURI).href));
    });
  }

  protected apply(): Promise<void> {
    return this.run('phrase', async () => {
      if (this.mode() === 'phrase') {
        await this.account.changePassphrase(this.pass(), this.next(), this.withCode() ? 'recovery' : 'passphrase');
        this.mode.set(null);
        this.pass.set('');
        this.next.set('');
        return 'Phrase de passe changée. Elle sera demandée sur tes autres appareils à leur prochaine connexion.';
      }
      this.recovery.set(await this.account.newRecoveryCode(this.pass(), this.withCode() ? 'recovery' : 'passphrase'));
      this.mode.set(null);
      this.pass.set('');
      return undefined;
    });
  }

  /** Export (RGPD, portabilité) : tout ce qui est sur l'appareil, sans les jetons */
  protected exportData(): Promise<void> {
    return this.run('data', async () => {
      // Données du Club (amis, défis, encouragements, tracés partagés) gardées sur le serveur de l'invitation : ajoutées au zip
      const club = this.friends.available() ? await this.friends.exportClub() : null;
      const blob = await this.local.exportZip(club ? [{ path: 'club/club.json', data: new TextEncoder().encode(JSON.stringify(club, null, 2)) }] : []);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `runstat-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      return `Export prêt (${Math.max(1, Math.round(blob.size / 1024))} Ko).`;
    });
  }

  /** Import d'un export RunStat (zip du NAS ou d'un autre appareil), lu sur l'appareil */
  protected importData(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return Promise.resolve();
    return this.run('data', async () => {
      this.importing.set(0);
      try {
        const { imported } = await this.local.importExport(file, (p) => this.importing.set(p));
        await this.data.reload();
        const mo = Math.max(1, Math.round(imported.bytes / 2 ** 20));
        return `Import terminé : ${imported.files} fichiers (${mo} Mo). Reconnecte tes sources dans Réglages pour la suite.`;
      } finally {
        this.importing.set(null);
      }
    });
  }

  /** Effacement : compte sur le NAS (s'il y en a un), puis données de l'appareil, puis rechargement */
  protected erase(): Promise<void> {
    return this.run('erase', async () => {
      if (this.account.state()?.token) await this.account.deleteAccount();
      else if (this.account.state()) await this.account.logout();
      await this.local.wipe();
      sessionStorage.clear();
      clearLocalKeys();
      this.erasing.set(false);
      this.erased.set(true);
    });
  }

  protected logout(): Promise<void> {
    return this.run('logout', async () => {
      await this.account.logout();
      this.leaving.set(false);
      return 'Déconnecté de cet appareil.';
    });
  }
}
