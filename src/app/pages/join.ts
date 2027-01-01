import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { nasOrigin } from '../../engine/backup/api';
import { AccountService, accountError } from '../core/account.service';
import { suggestPassphrase, passphraseProblem } from '../core/passphrase';
import { LostAccessComponent } from '../ui/lost-access';
import { serverName } from '../ui/server-name';
import { KNOWN_NAS, LOCAL_MODE } from '../core/runtime';

type Step = 'serveur' | 'lien' | 'accord' | 'passkey' | 'creer' | 'code' | 'deverrouiller' | 'nouvelle' | 'fini' | 'indisponible';

/**
 * Arrivée d'un proche local-first (appli publique) :
 *   /rejoindre#nas=<adresse du NAS>&code=<invitation> : NAS vérifié, accord (données de santé), passkey, phrase de passe ;
 *   /connexion[#nas=…&lien=<code>] : autre appareil, par passkey ou lien de connexion, puis phrase de passe et restauration.
 * Le fragment (#…) n'est jamais envoyé au serveur de l'appli ; il est effacé de l'adresse dès sa lecture.
 */
@Component({
  selector: 'app-join',
  imports: [RouterLink, LostAccessComponent],
  template: `
    <section class="card join">
      @switch (step()) {
        @case ('indisponible') {
          <h1>Lien incomplet</h1>
          <p>Ce lien ne contient pas d'invitation. Demande un nouveau lien à la personne qui héberge ton compte.</p>
          <a class="btn" routerLink="/aujourdhui">Retour</a>
        }
        @case ('serveur') {
          @if (mode === 'connexion' && !fromLink) {
            <h1>Me connecter</h1>
            <p>Sur un nouvel appareil : connecte-toi avec ta passkey (ton empreinte, ton visage ou le code du téléphone ; elle suit ton
              compte Apple, Google ou ton gestionnaire de mots de passe), puis saisis ta phrase de passe pour récupérer tes données.</p>
            <label class="field">Adresse du serveur de la personne qui t’a invité
              <input [value]="nas()" (input)="nas.set($any($event.target).value)" placeholder="https://…" inputmode="url" autocomplete="url" />
            </label>
            <button type="button" class="btn primary" [disabled]="busy() || !validNas()" (click)="loginWithPasskey()">Me connecter avec ma passkey</button>
            <app-lost-access />
          } @else {
            <h1>Serveur inconnu</h1>
            <p>Ce lien {{ mode === 'rejoindre' ? 'ouvre un compte' : 'te connecte' }} sur un serveur que cette appli ne connaît pas :</p>
            <p class="host">{{ host() }}</p>
            <p>Continue seulement si la personne qui te l'a envoyé l'héberge elle-même. Sinon, ferme cette page.</p>
            <div class="actions">
              <button type="button" class="btn primary" (click)="trustServer()">Je connais ce serveur</button>
              <a class="btn" routerLink="/aujourdhui">Annuler</a>
            </div>
          }
        }
        @case ('lien') {
          <h1>Lien de connexion</h1>
          <p>Ce lien connecte cet appareil à un compte RunStat hébergé par <b>{{ host() }}</b>. Utilise-le seulement si tu l'as créé
            toi-même, depuis ton autre appareil (Compte et sauvegarde › « Lien pour un autre appareil »).</p>
          @if (account.connected()) {
            <p class="warn">Cet appareil est déjà connecté au compte <b>{{ account.state()?.user?.name }}</b> : il en serait déconnecté.</p>
          }
          <p class="muted">Une fois la phrase de passe saisie, les données de cet appareil rejoignent la sauvegarde du compte du lien.
            Quelqu'un qui t'envoie un lien vers son propre compte les recevrait.</p>
          <div class="actions">
            <button type="button" class="btn primary" [disabled]="busy()" (click)="redeem()">C'est mon lien, me connecter</button>
            <a class="btn" routerLink="/aujourdhui">Annuler</a>
          </div>
        }
        @case ('accord') {
          <h1>Bienvenue sur RunStat</h1>
          <p>Tes sorties, ta forme et tes données de santé restent <b>sur cet appareil</b> : les calculs s'y font. Le serveur de la
            personne qui t’a invité (<b>{{ host() }}</b>) garde seulement une sauvegarde chiffrée avec ta phrase de passe, qu'il ne peut pas lire. Elle sert aussi à
            retrouver tes données sur un autre appareil.</p>
          <ul class="muted">
            <li>Avec Garmin, ta clé et tes données Garmin passent <b>en clair</b> par ce serveur à chaque synchro.</li>
            <li>Les cartes viennent d’OpenStreetMap, qui voit la zone affichée.</li>
            <li>Si tu partages une carte avec des amis, la personne qui héberge le serveur peut la lire.</li>
          </ul>
          <p class="muted">Seuls les services que tu choisis sont contactés depuis cet appareil (Strava, COROS, Google, et la météo
            Open-Meteo pour tes lieux de sortie, arrondis à 10 km). Aucun traceur, aucune publicité.
            <a routerLink="/confidentialite" target="_blank">Tout le détail</a>.</p>
          <label class="check">
            <input type="checkbox" [checked]="consent()" (change)="consent.set($any($event.target).checked)" />
            J'accepte que mes données d'entraînement et de santé soient traitées ainsi (je peux tout effacer à tout moment).
          </label>
          <button type="button" class="btn primary" [disabled]="!consent() || busy()" (click)="createPasskey()">Créer ma passkey</button>
          <p class="muted">Une passkey remplace le mot de passe : ton téléphone ou ton ordinateur te demande ton empreinte, ton visage ou
            son code.</p>
        }
        @case ('creer') {
          <h1>Ta phrase de passe</h1>
          <p>Elle protège ta sauvegarde, sur cet appareil, avant tout envoi. <b>Personne ne peut la retrouver</b>, ni la personne qui t’a
            invité, ni l’appli : note-la. Elle sera demandée sur chaque nouvel appareil.</p>
          <div class="field">Phrase de passe
            <input type="text" aria-label="Phrase de passe" [value]="pass()" (input)="pass.set($any($event.target).value)" autocomplete="new-password" spellcheck="false" />
            <span class="actions">
              <button type="button" class="btn small" (click)="pass.set(suggest())">Proposer une phrase</button>
              <button type="button" class="btn small" [disabled]="!pass()" (click)="copy(pass())">{{ copied() === pass() && pass() ? 'Copiée' : 'Copier' }}</button>
            </span>
          </div>
          <label class="field">Confirme
            <input type="text" [value]="confirm()" (input)="confirm.set($any($event.target).value)" autocomplete="new-password" spellcheck="false" />
          </label>
          <label class="check">
            <input type="checkbox" [checked]="withRecovery()" (change)="withRecovery.set($any($event.target).checked)" />
            Créer aussi un code de secours (si j'oublie ma phrase de passe)
          </label>
          @if (problem(); as p) {
            <p class="hint">{{ p }}</p>
          }
          <button type="button" class="btn primary" [disabled]="busy() || !!problem()" (click)="create()">Protéger et sauvegarder mes données</button>
        }
        @case ('code') {
          <h1>Ton code de secours</h1>
          <p>Il remplace la phrase de passe si tu l'oublies. Range-le hors de l'appareil (papier, gestionnaire de mots de passe) :
            il ne sera plus affiché.</p>
          <p class="host code">{{ recovery() }}</p>
          <button type="button" class="btn" (click)="copy(recovery()!)">{{ copied() === recovery() ? 'Copié' : 'Copier' }}</button>
          <button type="button" class="btn primary" (click)="step.set('fini')">Je l'ai noté</button>
        }
        @case ('deverrouiller') {
          <h1>Ta sauvegarde</h1>
          <p>Saisis ta phrase de passe pour retrouver tes données sur cet appareil. Majuscules et accents ne comptent pas pour une phrase proposée.</p>
          <label class="field">{{ useRecovery() ? 'Code de secours' : 'Phrase de passe' }}
            <input type="text" [value]="pass()" (input)="pass.set($any($event.target).value)" autocomplete="current-password" spellcheck="false" />
          </label>
          <div class="actions">
            <button type="button" class="btn primary" [disabled]="busy() || !pass().trim()" (click)="unlock()">Récupérer mes données</button>
            <button type="button" class="btn" (click)="useRecovery.set(!useRecovery())">{{ useRecovery() ? 'Utiliser ma phrase de passe' : 'J’ai oublié : code de secours' }}</button>
          </div>
          <app-lost-access [canReset]="true" [busy]="busy()" (reset)="resetBackup()" />
        }
        @case ('nouvelle') {
          <h1>Choisis une nouvelle phrase</h1>
          <p>Tu es entré avec le code de secours. Choisis une phrase de passe : elle remplace l’ancienne, le code reste valable.</p>
          <div class="field">Nouvelle phrase de passe
            <input type="text" aria-label="Nouvelle phrase de passe" [value]="confirm()" (input)="confirm.set($any($event.target).value)" autocomplete="new-password" spellcheck="false" />
            <span class="actions">
              <button type="button" class="btn small" (click)="confirm.set(suggest())">Proposer une phrase</button>
              <button type="button" class="btn small" [disabled]="!confirm()" (click)="copy(confirm())">{{ copied() === confirm() && confirm() ? 'Copiée' : 'Copier' }}</button>
            </span>
          </div>
          @if (confirm() && newProblem(); as p) {
            <p class="hint">{{ p }}</p>
          }
          <div class="actions">
            <button type="button" class="btn primary" [disabled]="busy() || !!newProblem()" (click)="newPhrase()">Enregistrer ma phrase</button>
            <button type="button" class="btn" (click)="skipNewPhrase()">Plus tard</button>
          </div>
        }
        @case ('fini') {
          <h1>C'est prêt</h1>
          <p>Ton compte est ouvert sur cet appareil{{ restored() ? ' et tes données sont récupérées' : '' }}. Ajoute RunStat à ton écran
            d'accueil pour l'avoir sous la main.</p>
          <a class="btn primary" routerLink="/aujourdhui">Commencer</a>
        }
      }
      @if (status(); as s) {
        <p class="muted" role="status">{{ s }}</p>
      }
      @if (errors().length) {
        <ul class="form-errors" role="alert">
          @for (e of errors(); track $index) {
            <li>{{ e }}</li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .join { max-width: 560px; margin: 1.5rem auto; display: grid; gap: 0.8rem; }
    .join h1 { margin: 0; font-family: var(--font-display); font-stretch: var(--display-stretch); font-size: var(--fs-2xl); }
    .join p { margin: 0; }
    .host { font: 600 0.95rem ui-monospace, monospace; overflow-wrap: anywhere; padding: 0.5rem 0.7rem; background: var(--surface-2); border-radius: var(--radius); }
    .code { font-size: var(--fs-l); letter-spacing: 0.04em; user-select: all; }
    .warn { padding: 0.5rem 0.7rem; border-left: 3px solid var(--warning); background: var(--surface-2); border-radius: var(--radius-s); }
    .check { display: flex; gap: 0.5rem; align-items: flex-start; }
    .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .field { display: grid; gap: 0.3rem; }
    .field .btn.small { justify-self: start; }
  `,
})
export class JoinPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly account = inject(AccountService);
  protected readonly mode: 'rejoindre' | 'connexion' = this.route.snapshot.data['mode'] ?? 'rejoindre';
  protected readonly step = signal<Step>('serveur');
  protected readonly nas = signal(KNOWN_NAS[0] ?? '');
  protected readonly consent = signal(false);
  protected readonly pass = signal('');
  protected readonly confirm = signal('');
  protected readonly withRecovery = signal(true);
  protected readonly useRecovery = signal(false);
  protected readonly recovery = signal<string | null>(null);
  protected readonly restored = signal(false);
  protected readonly busy = signal(false);
  protected readonly status = signal<string | null>(null);
  protected readonly errors = signal<string[]>([]);
  protected fromLink = false;
  private code = '';
  protected readonly suggest = suggestPassphrase;
  protected readonly copied = signal('');
  protected readonly newProblem = computed(() => passphraseProblem(this.confirm()));
  protected readonly validNas = computed(() => nasOrigin(this.nas().trim()) != null);
  protected readonly host = computed(() => serverName(this.nas()));
  protected readonly problem = computed(() => passphraseProblem(this.pass()) ?? (this.confirm() && this.confirm() !== this.pass() ? 'les deux saisies diffèrent' : !this.confirm() ? 'confirme la phrase de passe' : null));

  ngOnInit(): void {
    if (!LOCAL_MODE) return void this.router.navigateByUrl('/aujourdhui');
    void this.resume();
    const frag = new URLSearchParams(this.route.snapshot.fragment ?? '');
    // Le code ne reste pas dans l'adresse (historique, capture d'écran, partage)
    if (this.route.snapshot.fragment) history.replaceState(history.state, '', location.pathname);
    const nas = frag.get('nas');
    if (nas) this.nas.set(nas);
    const origin = nas ? nasOrigin(nas) : null;
    if (this.mode === 'rejoindre') {
      this.code = frag.get('code') ?? '';
      if (!origin || !this.code) return this.step.set('indisponible');
      this.step.set(KNOWN_NAS.includes(origin) ? 'accord' : 'serveur');
    } else {
      this.code = frag.get('lien') ?? '';
      this.fromLink = Boolean(origin && this.code);
      // Jamais consommé d'office : un lien reçu d'un tiers connecterait l'appareil à son compte (confirmation, étape « lien »)
      if (this.fromLink) return this.step.set(KNOWN_NAS.includes(origin!) ? 'lien' : 'serveur');
      this.step.set('serveur');
    }
  }

  /** Inscription interrompue après la passkey : le lien rouvert (même serveur) ou la page de connexion reprennent à la phrase */
  private async resume(): Promise<void> {
    const frag = new URLSearchParams(this.route.snapshot.fragment ?? '');
    // Un lien de connexion peut viser un autre compte : à confirmer, jamais repris d'office
    if (frag.get('lien')) return;
    const nas = frag.get('nas');
    await this.account.loaded;
    const s = this.account.state();
    if (s && nas && nasOrigin(nas) !== s.nas) return;
    const setup = await this.account.needsSetup();
    // Compte ouvert mais verrouillé (« J'ai oublié ma phrase ») : la page de connexion va droit à la saisie, sans nouvelle passkey
    if (setup || (this.mode === 'connexion' && s?.token && !s.keys)) {
      this.nas.set(s!.nas);
      this.errors.set([]);
      this.step.set(setup ? 'creer' : 'deverrouiller');
    }
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(() => this.copied.set(text), () => undefined);
  }

  protected resetBackup(): Promise<void> {
    return this.run('Suppression de l’ancienne sauvegarde…', async () => {
      await this.account.resetBackup();
      this.pass.set('');
      this.confirm.set('');
      this.step.set('creer');
    });
  }

  protected newPhrase(): Promise<void> {
    return this.run('Enregistrement…', async () => {
      await this.account.changePassphrase(this.pass(), this.confirm(), 'recovery');
      this.skipNewPhrase();
    });
  }

  protected skipNewPhrase(): void {
    this.pass.set('');
    this.confirm.set('');
    this.step.set('fini');
  }

  protected trustServer(): void {
    this.step.set(this.mode === 'rejoindre' ? 'accord' : 'lien');
  }

  private async run(label: string, fn: () => Promise<void>): Promise<void> {
    this.errors.set([]);
    this.busy.set(true);
    this.status.set(label);
    try {
      await fn();
    } catch (e) {
      this.errors.set(accountError(e).errors);
    } finally {
      this.busy.set(false);
      this.status.set(null);
    }
  }

  /** Après la connexion : restauration si une sauvegarde existe, sinon première phrase de passe */
  private async next(): Promise<void> {
    this.step.set((await this.account.hasBackup()) ? 'deverrouiller' : 'creer');
  }

  protected createPasskey(): Promise<void> {
    return this.run('Création de la passkey…', async () => {
      await this.account.join(this.nas(), this.code);
      await this.next();
    });
  }

  protected loginWithPasskey(): Promise<void> {
    return this.run('Connexion…', async () => {
      await this.account.login(this.nas().trim());
      await this.next();
    });
  }

  protected redeem(): Promise<void> {
    return this.run('Connexion…', async () => {
      await this.account.redeemLink(this.nas(), this.code);
      await this.next();
    });
  }

  protected create(): Promise<void> {
    return this.run('Chiffrement et première sauvegarde…', async () => {
      const code = await this.account.create(this.pass(), this.withRecovery());
      this.pass.set('');
      this.confirm.set('');
      this.recovery.set(code);
      this.step.set(code ? 'code' : 'fini');
    });
  }

  protected unlock(): Promise<void> {
    return this.run('Déchiffrement et récupération…', async () => {
      await this.account.unlock(this.pass(), this.useRecovery() ? 'recovery' : 'passphrase');
      this.restored.set(true);
      // Le code reste dans `pass` le temps de poser une nouvelle phrase
      if (this.useRecovery()) return this.step.set('nouvelle');
      this.pass.set('');
      this.step.set('fini');
    });
  }
}
