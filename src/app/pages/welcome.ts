import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountService } from '../core/account.service';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { MeService } from '../core/me.service';
import { ActivitySource, HealthSource } from '../core/models';
import { LOCAL_MODE } from '../core/runtime';
import { ShellService } from '../core/shell.service';
import { CAPABILITIES } from '../core/sources';
import { SyncService } from '../core/sync.service';
import { IconComponent } from '../ui/icon';
import { errorList } from '../ui/forms/form-dialog';
import { SourceConnectComponent } from '../ui/forms/source-connect';
import { SourceGuideComponent } from '../ui/forms/source-guide';

interface Choice {
  activities: ActivitySource;
  health: HealthSource;
}
const WATCHES: { id: string; label: string; hint: string; choice: Choice | null }[] = [
  { id: 'coros', label: 'COROS', hint: 'Sorties, sommeil et plan', choice: { activities: 'coros', health: 'coros' } },
  { id: 'garmin', label: 'Garmin', hint: 'Sorties, sommeil et poids', choice: { activities: 'garmin', health: 'garmin' } },
  { id: 'strava', label: 'Autre montre, via Strava', hint: 'Sorties seulement', choice: { activities: 'strava', health: 'none' } },
  { id: 'unknown', label: 'Je ne sais pas', hint: 'Trois questions pour trouver', choice: null },
];

/** Accueil d'un compte sans données (hébergé ou local-first), affiché par app.html : montre, connexion, premiers résultats.
 * La connexion est celle de Réglages (source-connect.ts). */
@Component({
  selector: 'app-welcome',
  imports: [RouterLink, IconComponent, SourceConnectComponent, SourceGuideComponent],
  template: `
    <ol class="steps" aria-label="Étapes">
      @for (s of steps; track s) {
        <li [class.on]="$index + 1 <= step()" [attr.aria-current]="$index + 1 === step() ? 'step' : null">{{ $index + 1 }}. {{ s }}</li>
      }
    </ol>

    @switch (step()) {
      @case (1) {
        <div>
          <h1>Tu cours avec quoi ?</h1>
          <p class="lede">On ira chercher tes sorties là où elles sont déjà.</p>
        </div>
        <div class="options">
          @for (w of watches; track w.id) {
            <button type="button" class="option" [class.on]="watch() === w.id" [attr.aria-pressed]="watch() === w.id" (click)="watch.set(w.id)">
              <span><b>{{ w.label }}</b><small>{{ w.hint }}</small></span>
              @if (watch() === w.id) { <app-icon name="check" /> }
            </button>
          }
        </div>
        @if (watch() === 'unknown') {
          <app-source-guide [open]="true" (apply)="next($event)" />
        }
        @if (local && watch() === 'garmin' && !account.connected()) {
          <p class="note">Dans l’appli publique, Garmin demande un compte sur le NAS d’un proche : ouvre d’abord son lien d’invitation. Sans compte, passe par Strava.</p>
        }
        @if (blocked(); as b) {
          <p class="note" role="status">{{ b }}</p>
        }
      }
      @case (2) {
        <div>
          <h1>Connecte {{ label() }}</h1>
          <p class="lede">{{ local ? 'Tes données restent sur cet appareil.' : 'Tes données restent dans ton dossier, sur le NAS.' }} RunStat ne fait que les lire.</p>
        </div>
        <app-source-connect class="card" [activities]="choice().activities" [health]="choice().health" [(errors)]="errors" />
      }
      @default {
        <div>
          <h1>{{ sync.running() ? 'Tes sorties arrivent' : 'Presque prêt' }}</h1>
          <p class="lede" role="status">
            @if (sync.running()) {
              {{ sync.status()?.queued ? 'Un autre compte synchronise, le tien suit.' : 'Première synchro en cours : compte quelques minutes.' }} Cette page s’ouvrira toute seule sur tes résultats.
            } @else {
              Aucune sortie pour l’instant.
            }
          </p>
        </div>
        @if (!sync.running()) {
          @for (p of sync.problems(); track p) { <p class="note bad">{{ p }}</p> }
        }
        <div class="card block">
          @if (store.data()?.athlete) {
            <p><b>Ton profil est rempli.</b> Tes zones de fréquence cardiaque en dépendent.</p>
          } @else {
            <p><b>En attendant, remplis ton profil.</b> Fréquence cardiaque maximale et de repos, naissance, poids : sans eux, pas de zones ni d’analyse détaillée de tes sorties.</p>
          }
          <button type="button" class="btn" [disabled]="!entries.available()" (click)="shell.open('athlete')">Ouvrir mon profil</button>
        </div>
        <p class="note">La liste de tes sorties vient d’abord ; les tracés détaillés se complètent au fil des synchros, sur quelques jours si ton historique est long.</p>
      }
    }

    @if (errors().length) {
      <ul class="form-errors" role="alert">
        @for (e of errors(); track e) { <li>{{ e }}</li> }
      </ul>
    }
    @if (demoError(); as e) { <p class="note bad" role="alert">{{ e }}</p> }

    <div class="actions">
      @switch (step()) {
        @case (1) {
          @if (watch() !== 'unknown') {
            <button type="button" class="btn primary" [disabled]="!watch() || !!blocked() || entries.saving()" (click)="next()">Continuer</button>
          }
        }
        @case (2) {
          <button type="button" class="btn primary" [disabled]="!connected()" (click)="results()">Voir mes résultats</button>
          <button type="button" class="btn plain" (click)="go(1)">Changer de montre</button>
        }
        @default {
          @if (!sync.running()) {
            <button type="button" class="btn primary" [disabled]="!sync.writable()" (click)="sync.trigger()">Relancer la synchro</button>
          }
          <button type="button" class="btn plain" (click)="go(1)">Revenir au choix de la montre</button>
        }
      }
      <button type="button" class="btn plain" [disabled]="loadingDemo()" (click)="demo()">{{ loadingDemo() ? 'Calcul de l’exemple…' : 'Essayer avec des données d’exemple' }}</button>
      @if (local && step() === 1) {
        <button type="button" class="btn plain" (click)="shell.open('account')">J’ai déjà un compte ou un export RunStat</button>
      }
    </div>
    <p class="note center"><a routerLink="/confidentialite">Ce que RunStat fait de tes données</a></p>
  `,
  styles: `
    :host { display: grid; gap: 1.5rem; max-width: 36rem; margin: 1.75rem auto 0; }
    .steps { display: flex; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
    .steps li { flex: 1; padding-top: 0.7rem; font-size: var(--fs-s); font-weight: 600; color: var(--text-muted); background: linear-gradient(var(--surface-3), var(--surface-3)) top / 100% 5px no-repeat; }
    .steps li.on { background-image: linear-gradient(var(--accent-fill), var(--accent-fill)); }
    .steps li[aria-current] { color: var(--text-primary); }
    h1 { margin: 0; }
    .lede { margin: 0.5rem 0 0; color: var(--text-secondary); }
    .options { display: grid; gap: 0.6rem; }
    .option {
      display: flex; align-items: center; gap: 0.75rem; min-height: 4.1rem; padding: 0.75rem 1rem; text-align: left; cursor: pointer;
      font: inherit; color: var(--text-primary); background: var(--surface-1); border: 2px solid var(--border); border-radius: var(--radius); --icon: 1.25rem;
    }
    .option.on { background: var(--accent-soft); border-color: var(--accent); }
    .option:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .option span { flex: 1; display: grid; gap: 0.1rem; }
    .option small { font-size: var(--fs-s); color: var(--text-secondary); }
    .option app-icon { color: var(--accent-text); }
    .block { display: grid; gap: 0.75rem; justify-items: start; }
    .block p { margin: 0; }
    .note { margin: 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .note.bad { color: var(--critical-text); }
    .center { text-align: center; }
    .actions { display: grid; gap: 0.6rem; }
    .actions .btn { justify-content: center; min-height: 3.2rem; font-size: var(--fs-base); }
    .btn.plain { background: transparent; }
  `,
})
export class WelcomeComponent {
  protected readonly store = inject(DataService);
  protected readonly entries = inject(EntriesService);
  protected readonly sync = inject(SyncService);
  protected readonly account = inject(AccountService);
  protected readonly shell = inject(ShellService);
  private readonly me = inject(MeService);
  protected readonly local = LOCAL_MODE;
  protected readonly steps = ['Ta montre', 'Connexion', 'Résultats'];
  protected readonly watches = WATCHES;
  /** Rien de choisi d'avance : aucune montre n'est mise en avant */
  protected readonly watch = signal('');
  protected readonly choice = signal<Choice>(WATCHES[0].choice!);
  protected readonly label = computed(() => CAPABILITIES[this.choice().activities].label);
  protected readonly errors = signal<string[]>([]);
  protected readonly loadingDemo = signal(false);
  protected readonly demoError = signal<string | null>(null);

  /** Une source déjà connectée (retour d'une autorisation, page rouverte) : directement aux résultats */
  protected readonly connected = computed(() => {
    const st = this.sync.status();
    return !!(st?.corosConnected || st?.stravaConnected || st?.garminConnected || st?.state.stravaArchive);
  });
  private readonly chosen = signal<number | null>(null);
  protected readonly step = computed(() => this.chosen() ?? (this.connected() ? 3 : 1));
  protected readonly blocked = computed(() =>
    this.entries.available()
      ? null
      : this.me.lanLocked()
        ? 'Par le réseau local, RunStat est en lecture seule : ouvre-le par son adresse Tailscale pour connecter ta montre.'
        : 'Le service de synchro ne répond pas : réessaie plus tard, ou regarde l’exemple.',
  );

  protected go(step: number): void {
    this.errors.set([]);
    this.chosen.set(step);
  }

  /** Sources enregistrées avant la connexion : le service ne synchronise que celles du compte */
  protected async next(choice = WATCHES.find((w) => w.id === this.watch())!.choice!): Promise<void> {
    if (this.blocked()) return;
    this.errors.set([]);
    try {
      await this.entries.saveSources(choice);
      this.choice.set(choice);
      this.go(2);
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }

  protected results(): void {
    this.go(3);
    // Déjà lancée par la connexion : on ne fait que la suivre
    void (this.sync.running() ? this.sync.followImport() : this.sync.trigger(true));
  }

  protected async demo(): Promise<void> {
    this.loadingDemo.set(true);
    this.demoError.set(null);
    try {
      await this.store.openDemo();
    } catch {
      this.demoError.set('L’exemple n’a pas pu être calculé sur cet appareil.');
    } finally {
      this.loadingDemo.set(false);
    }
  }
}
