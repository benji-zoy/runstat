import { Component, afterNextRender, computed, inject, linkedSignal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';
import { AnswersService } from '../core/answers';
import { DataService } from '../core/data.service';
import { DisplayService } from '../core/display.service';
import { ScienceService } from '../core/science.service';
import { questionById, souvenirById } from '../core/topics';
import { AnalysisSection } from '../sections/analysis';
import { RecoveryComponent } from '../sections/recovery';
import { RaceStandingSection } from '../sections/race-standing';
import { PlacesSection } from '../sections/places';
import { QualitiesSection } from '../sections/qualities';
import { HabitsPage } from './habits';
import { RecordsPage } from './records';
import { IconComponent } from '../ui/icon';
import { SparkComponent } from '../ui/spark';
import { SubTabsComponent } from '../ui/subtabs';

/** Sujets faits de modèles sur les fichiers FIT (rappel des sources) */
const MODELS = ['potentiel', 'charge', 'efficacite', 'endurance', 'seances', 'profil'];

/**
 * Une question de Comprendre : sa réponse, les chiffres qui la portent, puis ses analyses complètes, un sous-onglet par sujet.
 * Les souvenirs (records, habitudes, carte) n'ont pas de réponse : directement leurs analyses.
 */
@Component({
  selector: 'app-topic',
  imports: [
    RouterLink, IconComponent, SparkComponent, SubTabsComponent, AnalysisSection, RecoveryComponent, RaceStandingSection, PlacesSection,
    QualitiesSection, HabitsPage, RecordsPage,
  ],
  template: `
    <a class="back" [routerLink]="back.path"><app-icon name="back" />{{ back.label }}</a>

    @if (question(); as q) {
      @let a = answers.answer(q.id);
      <header class="head">
        <h1>{{ q.question }}</h1>
        <p class="answer" [class.warning]="a.warning" [class.unknown]="!a.known">{{ a.title }}</p>
        <p class="reason">{{ a.reason }}</p>
      </header>
      @if (a.facts.length) {
        <ul class="facts">
          @for (f of a.facts; track f.label) {
            <li class="card">
              <div>
                <span class="muted">{{ f.label }}</span>
                <b>{{ f.value }}</b>
                <span class="note">{{ f.note }}</span>
              </div>
              @if (f.spark; as s) { <app-spark [spark]="s" /> }
            </li>
          }
        </ul>
      }
    }

    @if (folded()) {
      <button type="button" class="btn more" (click)="opened.set(true)"><app-icon name="chart" />Voir l'analyse complète</button>
    } @else if (topic(); as t) {
      <header class="page-head full" id="analyses">
        @if (question()) {
          <h2>L'analyse complète</h2>
          @if (topics().length > 1) { <app-subtabs [tabs]="topics()" /> }
        } @else {
          <h1 class="souvenir">{{ t.label }}</h1>
        }
        <p class="lede">{{ t.lede }}</p>
        @if (models()) {
          <p class="lede">Modèles de la littérature scientifique appliqués à {{ sci.fitCount() }} fichiers FIT seconde par seconde.</p>
        }
      </header>

      @switch (t.id) {
        @case ('recuperation') { <app-recovery /> }
        @case ('charge') { <app-analysis view="charge" /> }
        @case ('efficacite') { <app-analysis view="efficacite" /> }
        @case ('endurance') { <app-analysis view="durabilite" /> }
        @case ('profil') { <app-analysis view="matrice" /> }
        @case ('seances') { <app-analysis view="seances" /> }
        @case ('qualites') { <app-qualities /> }
        @case ('potentiel') { <app-analysis view="predictions" /> }
        @case ('classements') { <app-race-standing /> }
        @case ('records') { <app-records /> }
        @case ('habitudes') { <app-habits /> }
        @case ('carte') { <app-places /> }
      }
    }
  `,
  styles: `
    :host { display: block; }
    .back { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    .head { display: grid; gap: 0.35rem; margin-top: 1.75rem; }
    .head h1 { font: 600 var(--fs-base) var(--font-body); font-stretch: normal; text-transform: none; color: var(--text-muted); }
    .head p { margin: 0; }
    .answer {
      font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: var(--fs-4xl);
      line-height: 1.05; color: var(--accent-text); text-wrap: balance;
    }
    .answer.warning { color: var(--warning); }
    .answer.unknown { color: var(--text-secondary); font-size: var(--fs-3xl); }
    .reason { color: var(--text-secondary); }
    .facts { list-style: none; margin: 1.25rem 0 0; padding: 0; display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); }
    .facts li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 1rem; }
    .facts div { display: grid; gap: 0.3rem; font-size: var(--fs-m); }
    .facts b { font: 700 var(--fs-xl) var(--font-mono); overflow-wrap: anywhere; }
    .note { color: var(--text-secondary); }
    app-spark { width: 7rem; }
    .more { margin-top: 1.5rem; min-height: 46px; }
    .full { margin-top: 2.5rem; }
    .full:has(.souvenir) { margin-top: 1.75rem; }
    .full app-subtabs { margin: 0 0 0.5rem; }
    .souvenir { text-transform: none; }
  `,
})
export class TopicPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly store = inject(DataService);
  protected readonly sci = inject(ScienceService);
  protected readonly answers = inject(AnswersService);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);

  protected readonly question = computed(() => questionById(this.params()?.get('sujet')) ?? null);
  /** Sans source de santé, pas de sous-onglet Récupération */
  protected readonly topics = computed(() => (this.question()?.topics ?? []).filter((t) => (!t.health || !!this.store.data()?.health)
    // « Pour le plaisir » : le sous-onglet qui mesure ce qui manque ne s'ouvre que demandé (inventaire)
    && !(t.id === 'qualites' && this.display.pleasure() && this.query()?.get('section') !== t.id)));
  /** Sous-onglet ouvert (même règle que `SubTabsComponent` : le premier par défaut), ou le souvenir */
  protected readonly topic = computed(() =>
    souvenirById(this.params()?.get('sujet')) ?? this.topics().find((t) => t.id === this.query()?.get('section')) ?? this.topics()[0] ?? null,
  );
  protected readonly models = computed(() => MODELS.includes(this.topic()?.id ?? ''));

  /** Affichage Simple : la réponse et ses chiffres, les analyses au bouton (ou si l'adresse en vise une) */
  private readonly display = inject(DisplayService);
  private readonly fragment = toSignal(this.route.fragment);
  protected readonly opened = linkedSignal(() => (this.question(), false));
  protected readonly folded = computed(() => !!this.question() && !this.display.expert() && !this.opened() && !this.fragment() && !this.query()?.get('section'));

  /** Ouvert depuis « Toutes les analyses » : le lien du haut y revient */
  protected readonly back =
    this.router.currentNavigation()?.previousNavigation?.finalUrl?.toString().split(/[?#]/)[0] === '/comprendre/analyses'
      ? { path: '/comprendre/analyses', label: 'Toutes les analyses' }
      : { path: '/comprendre', label: 'Comprendre' };

  constructor() {
    // Ancre d'une analyse : après le retour en haut de page du routeur ; un retour arrière (position connue) garde sa hauteur
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof Scroll && !e.position && e.anchor) setTimeout(() => goTo(e.anchor!));
    });
    // Adresse ouverte directement : la page n'apparaît qu'une fois les données lues, après la navigation
    const anchor = this.route.snapshot.fragment;
    if (anchor && !this.router.currentNavigation()) afterNextRender(() => goTo(anchor));
  }
}

/** Amène une analyse sous la barre du haut, repli ouvert ; absente (données manquantes), le début des analyses */
function goTo(id: string): void {
  const el = document.getElementById(id) ?? document.getElementById('analyses');
  if (!el) return;
  const fold = el.closest('details');
  if (fold) fold.open = true;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 80 });
}
