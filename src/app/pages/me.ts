import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { PeriodService } from '../core/period.service';
import { MeService } from '../core/me.service';
import { EntriesService } from '../core/entries.service';
import { AccountService } from '../core/account.service';
import { ThemeService } from '../core/theme.service';
import { SyncService } from '../core/sync.service';
import { ShellService } from '../core/shell.service';
import { FriendsService } from '../core/friends.service';
import { ProfileService } from '../core/profile.service';
import { EntryError } from '../core/entry-error';
import { LOCAL_MODE } from '../core/runtime';
import { CAPABILITIES, sourcesOf } from '../core/sources';
import { levelFor } from '../core/badges';
import { day, km, num } from '../core/format';
import { IconComponent } from '../ui/icon';
import { AiExportDialogComponent } from '../ui/forms/ai-export-dialog';

/** Moi : profil (niveau, distance), amis, souvenirs et tous les réglages, rangés derrière l'avatar de l'en-tête. */
@Component({
  selector: 'app-me',
  imports: [RouterLink, IconComponent, AiExportDialogComponent],
  template: `
    <header class="profile">
      <span class="avatar" aria-hidden="true">{{ initial() }}</span>
      <div class="who">
        @if (editing()) {
          <form class="rename" (submit)="$event.preventDefault(); saveName(input.value)">
            <input #input id="profile-name" aria-label="Ton prénom" class="name-input" [value]="profile.name()" maxlength="60" autocomplete="given-name"
              placeholder="Ton prénom" (keydown.escape)="cancel()" [disabled]="saving()" />
            <button type="submit" class="btn small primary" [disabled]="saving()">Enregistrer</button>
            <button type="button" class="btn small" (click)="cancel()" [disabled]="saving()">Annuler</button>
          </form>
          <p class="lede">{{ renameHint() }}</p>
          @if (nameError(); as e) { <p class="lede error" role="alert">{{ e }}</p> }
        } @else {
          <h1>
            {{ name() }}
            @if (profile.store()) {
              <button type="button" class="edit" (click)="edit()" [attr.aria-label]="profile.name() ? 'Changer de prénom' : 'Indiquer ton prénom'"
                [title]="profile.name() ? 'Changer de prénom' : 'Indiquer ton prénom'"><app-icon name="edit" /></button>
            }
          </h1>
          <p class="lede">{{ lede() }}</p>
        }
      </div>
    </header>

    @if (total(); as t) {
      <div class="stats">
        <a class="card stat" routerLink="/souvenirs" [queryParams]="{ section: 'badges' }">
          <span class="v level"><i [style.background]="level().level.color"></i>{{ level().level.name }}</span>
          <span class="muted">niveau{{ level().next ? ' · ' + km(level().next!.min - t) + ' avant ' + level().next!.name : '' }}</span>
        </a>
        <div class="card stat"><span class="v">{{ num(yearKm()) }}</span><span class="muted">km en {{ year }}</span></div>
        <div class="card stat"><span class="v">{{ num(t) }}</span><span class="muted">km depuis le début</span></div>
      </div>
    }

    @if (total()) {
      <section class="section">
        <h2>Avec une IA</h2>
        <button type="button" class="card row-link" (click)="aiDialog.open({ profile: true })">
          <app-icon name="chat" />
          <span><b>Discuter de mon profil avec une IA</b><small class="muted">Points forts, priorités d'entraînement : un texte à donner à l'assistant de ton choix</small></span>
          <app-icon name="arrow" />
        </button>
      </section>
      <app-ai-export-dialog #aiDialog />
    }

    <section class="section">
      <h2>Souvenirs</h2>
      <a class="card row-link" routerLink="/souvenirs">
        <app-icon name="star" />
        <span><b>Récap, badges, jalons, équivalences</b><small class="muted">Ton année en images et tes distances en voyages</small></span>
        <app-icon name="arrow" />
      </a>
    </section>

    <section class="section">
      <h2>Réglages</h2>
      <div class="card list">
        @if (entries.available()) {
          <button type="button" class="row" (click)="shell.open('athlete')">
            <app-icon name="settings" />
            <span><b>Athlète et sources</b><small class="muted">FC, seuils, morphologie · {{ sourceLabel() }}</small></span>
            <app-icon name="arrow" />
          </button>
        }
        @if (local) {
          <button type="button" class="row" [class.warn]="!!account.lastError()" (click)="shell.open('account')">
            <app-icon name="cloud" />
            <span>
              <b>Compte et sauvegarde</b>
              <small class="muted">{{ account.lastError() ?? (account.connected() ? 'Sauvegarde chiffrée active' : 'Aucune sauvegarde : tes données ne sont que sur cet appareil') }}</small>
            </span>
            <app-icon name="arrow" />
          </button>
        }
        @if (me.admin()) {
          <button type="button" class="row" (click)="shell.open('users')">
            <app-icon name="users" />
            <span><b>Proches</b><small class="muted">Comptes hébergés sur ce serveur et invitations</small></span>
            <app-icon name="arrow" />
          </button>
        }
        @if (friends.available()) {
          <a class="row" routerLink="/moi/partage">
            <app-icon name="users" />
            <span><b>Partage avec mes amis</b><small class="muted">Ce que ta carte montre, tes courses partagées, le masquage de tes tracés</small></span>
            <app-icon name="arrow" />
          </a>
        }
        <button type="button" class="row" (click)="theme.toggle()" [attr.aria-pressed]="theme.theme() === 'light'">
          <app-icon [name]="theme.theme() === 'dark' ? 'moon' : 'sun'" />
          <span><b>Apparence</b><small class="muted">Thème {{ theme.theme() === 'dark' ? 'sombre' : 'clair' }} · touche pour passer au {{ theme.theme() === 'dark' ? 'clair' : 'sombre' }}</small></span>
          <span class="switch" [class.on]="theme.theme() === 'light'" aria-hidden="true"><i></i></span>
        </button>
        <a class="row" routerLink="/confidentialite">
          <app-icon name="shield" />
          <span><b>Confidentialité et mes données</b><small class="muted">Ce qui va où, export, suppression</small></span>
          <app-icon name="arrow" />
        </a>
      </div>
      @if (updatedAt()) {
        <p class="muted small">Données {{ sourceLabel() }} du {{ updatedAt() }}@if (sync.available()) { · {{ sync.title() }}}</p>
      }
    </section>
    <a class="soon-note muted" routerLink="/club/amis">
      <app-icon name="users" />
      <span><b>Amis : dans le Club</b> (menu du logo RunStat). Compare-toi à tes amis sur ce que chacun choisit de partager ; ta santé, tes lieux d'entraînement et tes horaires ne le sont jamais.</span>
      <app-icon name="arrow" />
    </a>
  `,
  styles: `
    :host { display: block; }
    .profile { display: flex; align-items: center; gap: 1rem; margin-top: 1.75rem; }
    .profile .avatar {
      flex: none; display: grid; place-items: center; width: 4rem; height: 4rem; border-radius: 50%;
      background: var(--accent-fill); color: var(--on-accent);
      font: 800 1.9rem var(--font-display); font-stretch: var(--display-stretch);
    }
    .profile h1 { text-transform: none; display: flex; align-items: center; gap: 0.4rem; }
    .who { min-width: 0; flex: 1; }
    .edit {
      display: grid; place-items: center; width: 2rem; height: 2rem; padding: 0; border: none; border-radius: 50%;
      background: none; color: var(--text-muted); cursor: pointer; --icon: 1rem;
    }
    .edit:focus-visible { outline: 2px solid var(--accent); }
    .edit:hover { color: var(--accent-text); }
    .rename { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .name-input {
      flex: 1 1 12rem; min-width: 0; padding: 0.35rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-s);
      background: var(--surface-2); color: var(--text-primary);
      font: 800 1.5rem var(--font-display); font-stretch: var(--display-stretch);
    }
    .name-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .lede.error { color: var(--critical-text); }
    .lede { margin: 0.3rem 0 0; color: var(--text-muted); font-size: 0.9rem; }
    .stats { display: grid; gap: 0.75rem; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 1.5rem; }
    .stat { display: grid; gap: 0.15rem; color: inherit; text-decoration: none; }
    a.stat:hover { border-color: var(--accent); }
    .stat .v { font: 600 1.45rem var(--font-mono); }
    .stat .level { display: flex; align-items: center; gap: 0.5rem; font: 800 1.6rem var(--font-display); font-stretch: var(--display-stretch); }
    .stat .level i { width: 0.8rem; height: 0.8rem; border-radius: 50%; box-shadow: 0 0 0 2px var(--border); }
    .stat .muted { font-size: 0.8rem; }
    .soon-note { display: flex; gap: 0.6rem; align-items: flex-start; margin: 2rem 0 0; font-size: 0.82rem; line-height: 1.45; text-decoration: none; --icon: 1.1rem; }
    .soon-note:hover b { color: var(--accent-text); }
    .soon-note app-icon { margin-top: 0.1rem; }
    .soon-note b { font-weight: 600; color: var(--text-secondary); }
    .row-link, .row {
      display: flex; align-items: center; gap: 0.9rem; width: 100%; min-height: 3.5rem; color: var(--text-primary);
      text-decoration: none; text-align: left; font: inherit; --icon: 1.2rem;
    }
    button.row-link { cursor: pointer; }
    .row-link > span, .row > span:not(.switch) { flex: 1; display: grid; gap: 0.1rem; min-width: 0; }
    .row-link small, .row small { font-size: 0.8rem; }
    .row-link:hover { border-color: var(--accent); }
    .list { display: grid; padding: 0.25rem 1.25rem; }
    .row { padding: 0.5rem 0; border: none; border-bottom: 1px solid var(--border); background: none; cursor: pointer; }
    .row:last-child { border-bottom: none; }
    .row > app-icon:first-child { color: var(--text-muted); }
    .row:hover b { color: var(--accent-text); }
    .row.warn small { color: var(--critical-text); }
    .switch { flex: none; width: 2.6rem; height: 1.5rem; border-radius: 1rem; background: var(--surface-3); position: relative; transition: background 0.15s; }
    .switch i { position: absolute; top: 0.2rem; left: 0.2rem; width: 1.1rem; height: 1.1rem; border-radius: 50%; background: var(--text-primary); transition: transform 0.15s; }
    .switch.on { background: var(--accent-fill); }
    .switch.on i { transform: translateX(1.1rem); background: var(--on-accent); }
    .small { font-size: 0.8rem; margin: 0.6rem 0 0; }
    @media (max-width: 600px) {
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .stats .stat:first-child { grid-column: 1 / -1; }
      .list { padding: 0.25rem 1rem; }
    }
  `,
})
export class MePage {
  private readonly store = inject(DataService);
  private readonly today = inject(PeriodService).today;
  protected readonly me = inject(MeService);
  protected readonly friends = inject(FriendsService);
  protected readonly entries = inject(EntriesService);
  protected readonly account = inject(AccountService);
  protected readonly theme = inject(ThemeService);
  protected readonly sync = inject(SyncService);
  protected readonly shell = inject(ShellService);
  protected readonly local = LOCAL_MODE;
  protected readonly num = num;
  protected readonly km = km;
  protected readonly year = this.today.getFullYear();

  protected readonly profile = inject(ProfileService);
  protected readonly name = computed(() => this.profile.name() || 'Moi');
  protected readonly initial = this.profile.initial;
  protected readonly editing = signal(false);
  protected readonly saving = signal(false);
  protected readonly nameError = signal<string | null>(null);
  protected readonly renameHint = computed(() =>
    this.profile.store() === 'nas' || this.profile.store() === 'account'
      ? 'Affiché à la place de « Moi », et visible du propriétaire du NAS (et de tes amis, bientôt).'
      : 'Affiché à la place de « Moi », sur cet appareil.',
  );

  protected edit(): void {
    this.nameError.set(null);
    this.editing.set(true);
    setTimeout(() => {
      const input = document.getElementById('profile-name') as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }
  protected cancel(): void {
    this.editing.set(false);
    this.nameError.set(null);
  }
  protected async saveName(value: string): Promise<void> {
    this.saving.set(true);
    this.nameError.set(null);
    try {
      await this.profile.rename(value);
      this.editing.set(false);
    } catch (e) {
      this.nameError.set(e instanceof EntryError ? e.errors.join(' ; ') : 'Enregistrement impossible');
    } finally {
      this.saving.set(false);
    }
  }
  protected readonly total = computed(() => this.store.activities().reduce((s, a) => s + a.distanceKm, 0));
  protected readonly yearKm = computed(() =>
    this.store.activities().filter((a) => a.date.startsWith(String(this.year))).reduce((s, a) => s + a.distanceKm, 0),
  );
  protected readonly level = computed(() => levelFor(this.total()));
  protected readonly lede = computed(() => {
    const n = this.store.activities().length;
    return n ? `${num(n)} sortie${n > 1 ? 's' : ''} depuis le ${day(new Date(this.store.activities()[0].date + 'T00:00:00'))}` : 'Profil, amis, souvenirs et réglages';
  });
  protected readonly sourceLabel = computed(() => CAPABILITIES[sourcesOf(this.store.data()).activities].label);
  protected readonly updatedAt = computed(() => {
    const d = this.store.data();
    return d ? day(new Date(d.generatedAt)) : '';
  });
}
