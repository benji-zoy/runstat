import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SPACES } from '../app.routes';
import { FriendsService } from '../core/friends.service';
import { SpaceService } from '../core/space.service';
import { IconComponent } from './icon';

/**
 * Logo RunStat = sélecteur d'espace (Entraînement, Club), dans la barre latérale, la barre du haut et sur téléphone.
 * Menu : ouvert au clic ou par flèche bas, flèches haut / bas entre les entrées, Échap le referme et rend le focus au logo.
 */
@Component({
  selector: 'app-space-switch',
  imports: [RouterLink, IconComponent],
  host: {
    '(keydown)': 'onKey($event)',
    '(focusout)': 'onBlur($event)',
    '(document:pointerdown)': 'outside($event)',
  },
  template: `
<button #trigger type="button" class="logo" aria-haspopup="menu" aria-controls="space-menu" [attr.aria-expanded]="menuOpen()"
  [attr.aria-label]="'RunStat, espace ' + space.space().label + ' : changer d’espace' + (space.clubNew() ? ' (nouveau : Club)' : friends.unseen() ? ' (nouveaux encouragements dans le Club)' : '')"
  (click)="toggleMenu()">
  <span class="wordmark">RUN<b>STAT</b></span>
  <span class="space-name">{{ space.space().label }}<app-icon name="back" class="caret" /></span>
  @if (space.clubNew() || (friends.unseen() > 0 && space.current() !== 'club')) {
    <span class="new-dot" aria-hidden="true"></span>
  }
</button>
@if (menuOpen()) {
  <div id="space-menu" class="space-menu" role="menu" aria-label="Espaces" animate.enter="pop-in" animate.leave="pop-out">
    @for (s of spaces; track s.id) {
      <a role="menuitemradio" [attr.aria-checked]="s.id === space.current()" [routerLink]="'/' + s.home" (click)="menuOpen.set(false)"
        [class.current]="s.id === space.current()">
        <span class="swatch" [attr.data-for]="s.id"></span>
        <span class="txt"><b>{{ s.label }}@if (s.id === 'club' && space.clubNew()) {<em>Nouveau</em>} @else if (s.id === 'club' && friends.unseen() > 0) {<em>{{ friends.unseen() }} encouragement{{ friends.unseen() > 1 ? 's' : '' }}</em>}</b><small>{{ s.hint }}</small></span>
        @if (s.id === space.current()) {
          <app-icon name="check" />
        }
      </a>
    }
  </div>
}
  `,
  styleUrl: './space-switch.scss',
})
export class SpaceSwitchComponent {
  protected readonly space = inject(SpaceService);
  protected readonly friends = inject(FriendsService);
  protected readonly spaces = SPACES;
  protected readonly menuOpen = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  protected toggleMenu(): void {
    const open = !this.menuOpen();
    this.menuOpen.set(open);
    if (open) setTimeout(() => this.items()[this.spaces.findIndex((s) => s.id === this.space.current())]?.focus());
  }

  private items(): HTMLElement[] {
    return [...this.host.querySelectorAll<HTMLElement>('[role=menuitemradio]')];
  }

  protected onKey(e: KeyboardEvent): void {
    if (!this.menuOpen()) {
      if (e.key === 'ArrowDown' && e.target === this.trigger().nativeElement) {
        e.preventDefault();
        this.toggleMenu();
      }
      return;
    }
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      this.menuOpen.set(false);
      this.trigger().nativeElement.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === 'Tab') {
      this.menuOpen.set(false);
    }
  }

  /** Focus parti ailleurs au clavier (Safari ne donne pas le focus à un lien cliqué : relatedTarget nul, on laisse le clic agir) */
  protected onBlur(e: FocusEvent): void {
    const next = e.relatedTarget as Node | null;
    if (next && !this.host.contains(next)) this.menuOpen.set(false);
  }

  /** Clic ou toucher hors du sélecteur : menu refermé */
  protected outside(e: PointerEvent): void {
    if (this.menuOpen() && !this.host.contains(e.target as Node)) this.menuOpen.set(false);
  }
}
