import { Component, ElementRef, afterRenderEffect, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';

export interface SubTab {
  id: string;
  label: string;
  /** Pastille discrète après le libellé (J-47, nombre d'archives…) */
  badge?: string;
}

/**
 * Sous-onglets d'une page. Le sous-onglet actif est dans l'URL (?section=…, ou `param` pour un second niveau) : retour arrière et liens fonctionnent,
 * et la période choisie est conservée. La page lit `current()` via une variable de gabarit :
 * `<app-subtabs #st [tabs]="…" /> @switch (st.current()) { … }`
 *
 * Deux apparences : `tabs` (onglets soulignés, sections d'une page) et `segment` (bascule de vue à l'intérieur d'une section).
 */
@Component({
  selector: 'app-subtabs',
  host: { '[class]': 'variant()' },
  template: `
    <nav class="bar" role="tablist" [attr.aria-label]="variant() === 'tabs' ? 'Sections' : 'Vue'">
      @for (t of tabs(); track t.id; let first = $first) {
        <a
          role="tab"
          [href]="href(t.id, first)"
          (click)="open($event, t.id, first)"
          [class.active]="current() === t.id"
          [attr.aria-selected]="current() === t.id"
        >
          {{ t.label }}
          @if (t.badge) {
            <span class="badge">{{ t.badge }}</span>
          }
        </a>
      }
    </nav>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    :host([hidden]) { display: none; }
    .bar { display: flex; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
    .bar::-webkit-scrollbar { display: none; }
    a { flex: none; display: inline-flex; align-items: center; gap: 0.4rem; text-decoration: none; font-weight: 600; white-space: nowrap; }
    .badge { font-size: var(--fs-xs); font-weight: 700; color: var(--text-muted); background: var(--surface-2); border-radius: 999px; padding: 0.05rem 0.45rem; }

    :host(.tabs) { margin-top: 0.9rem; border-bottom: 1px solid var(--border); }
    :host(.tabs) .bar { gap: 1.4rem; }
    :host(.tabs) a {
      color: var(--text-muted); font-size: var(--fs-base); padding: 0.55rem 0 0.7rem; min-height: 44px;
      box-shadow: inset 0 -2px 0 transparent; transition: color 0.15s, box-shadow 0.15s;
    }
    :host(.tabs) a:hover { color: var(--text-primary); }
    :host(.tabs) a.active { color: var(--text-primary); box-shadow: inset 0 -2px 0 var(--accent); }
    :host(.tabs) a.active .badge { color: var(--accent); background: var(--accent-soft); }

    :host(.segment) { margin-top: 1.25rem; }
    :host(.segment) .bar {
      display: inline-flex; max-width: 100%; padding: 3px; gap: 2px; background: var(--surface-1);
      border: 1px solid var(--border); border-radius: 10px;
    }
    :host(.segment) a { color: var(--text-secondary); font-size: var(--fs-m); padding: 0.45rem 0.9rem; border-radius: 7px; min-height: 36px; }
    @media (pointer: coarse) {
      :host(.segment) a { position: relative; min-height: 38px; }
      :host(.segment) a::after { content: ''; position: absolute; inset: -3px 0; }
    }
    :host(.segment) a:hover { color: var(--text-primary); }
    :host(.segment) a.active { background: var(--surface-3); color: var(--text-primary); }
  `,
})
export class SubTabsComponent {
  readonly tabs = input.required<SubTab[]>();
  /** Paramètre d'URL du sous-onglet actif (second niveau : un autre nom, retiré lui aussi par la navigation principale) */
  readonly param = input('section');
  readonly variant = input<'tabs' | 'segment'>('tabs');
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly params = toSignal(this.route.queryParamMap);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private extras = (id: string, first: boolean) => ({ relativeTo: this.route, queryParams: { [this.param()]: first ? null : id }, queryParamsHandling: 'merge' as const });

  protected href(id: string, first: boolean): string {
    this.params();
    return this.location.prepareExternalUrl(this.router.serializeUrl(this.router.createUrlTree([], this.extras(id, first))));
  }

  /** Pas un `routerLink` : il remonterait en haut de la page, loin des onglets quand ils sont plus bas */
  protected open(e: MouseEvent, id: string, first: boolean): void {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void this.router.navigate([], { ...this.extras(id, first), scroll: 'manual' });
  }

  readonly current = computed(() => {
    const id = this.params()?.get(this.param());
    const tabs = this.tabs();
    return tabs.find((t) => t.id === id)?.id ?? tabs[0]?.id ?? '';
  });

  constructor() {
    // Sur téléphone, l'onglet actif reste visible quand la barre défile
    // Lectures de mise en page (scrollWidth, getBoundingClientRect) hors du rendu, au prochain cadre : pas de
    // layout forcé en plein rendu, et un seul passage même si l'onglet change plusieurs fois de suite
    afterRenderEffect((onCleanup) => {
      this.current();
      const raf = requestAnimationFrame(() => {
        const active = this.host.nativeElement.querySelector<HTMLElement>('a.active');
        const bar = active?.parentElement;
        if (!active || !bar || bar.scrollWidth <= bar.clientWidth) return;
        const left = active.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft;
        bar.scrollTo({ left: left - (bar.clientWidth - active.offsetWidth) / 2 });
      });
      onCleanup(() => cancelAnimationFrame(raf));
    });
  }
}
