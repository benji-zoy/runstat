import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatFriendCode, normalizeFriendCode } from '../../engine/social/card';
import { FriendsService } from '../core/friends.service';
import { IconComponent } from '../ui/icon';
import { ClubUnavailableComponent } from './club';

/**
 * Lien du QR code d'un ami : /club/ajouter#ami=<code>. Le fragment n'est jamais envoyé au serveur et il est effacé de
 * l'adresse dès sa lecture ; la demande ne part qu'après un appui sur le bouton.
 */
@Component({
  selector: 'app-club-add',
  imports: [RouterLink, IconComponent, ClubUnavailableComponent],
  template: `
    <header class="page-head"><h1>Ajouter un ami</h1></header>
    @if (!code) {
      <p class="card muted">Lien incomplet : demande à ton ami son code, puis saisis-le dans <a routerLink="/club/amis">Club › Amis</a>.</p>
    } @else if (!friends.available()) {
      <p class="card">Code d’ami : <b class="code">{{ shown }}</b></p>
      <app-club-unavailable />
      <p class="muted small">Ton compte est ailleurs (le site de ton NAS, ou un autre appareil) ? Ouvre RunStat là-bas, puis
        Club › Amis, et saisis ce code.</p>
    } @else {
      <section class="card">
        <p>Envoyer une demande d’ami avec le code <b class="code">{{ shown }}</b> ?</p>
        <p class="muted small">Ton ami verra ta demande dans Club › Amis ; vous verrez ensuite ce que chacun a choisi de partager.</p>
        @if (result(); as r) {
          <p class="ok" role="status"><app-icon name="check" />{{ r }}</p>
          <a class="btn" routerLink="/club/amis">Voir mes amis</a>
        } @else {
          <button type="button" class="btn primary" (click)="send()" [disabled]="friends.loading()">Envoyer la demande</button>
          @if (friends.error(); as e) {
            <p class="error" role="alert">{{ e }}</p>
          }
        }
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .code { font-family: var(--font-mono); letter-spacing: 0.06em; color: var(--accent-text); }
    .ok { display: flex; gap: 0.4rem; align-items: center; color: var(--good-text); }
    .error { color: var(--critical-text); }
  `,
})
export class ClubAddPage {
  protected readonly friends = inject(FriendsService);
  protected readonly result = signal<string | null>(null);
  protected readonly code = normalizeFriendCode(new URLSearchParams(location.hash.slice(1)).get('ami') ?? '');
  protected readonly shown = this.code ? formatFriendCode(this.code) : '';

  constructor() {
    // Fragment retiré de l'adresse (historique, captures d'écran)
    const router = inject(Router);
    if (location.hash) void router.navigate([], { replaceUrl: true, fragment: undefined });
  }

  protected async send(): Promise<void> {
    const r = await this.friends.add(this.code!);
    if (r) this.result.set(r.status === 'friends' ? `${r.friend.name} et toi êtes maintenant amis.` : `Demande envoyée à ${r.friend.name}.`);
  }
}
