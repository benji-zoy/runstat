import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ScienceService } from '../core/science.service';
import { GoalEvaluation, confidenceNote, confidenceText } from '../core/goals';
import { DistanceKey, REFERENCE_DISTANCES } from '../core/history';
import { officialDistance } from '../core/science';
import { clock, num } from '../core/format';
import { parseDay } from '../core/stats';
import { EntriesService } from '../core/entries.service';
import { GoalFormComponent } from '../ui/forms/goal-form';
import { ResultFormComponent } from '../ui/forms/result-form';
import { IconComponent } from '../ui/icon';
import { PredictionHistoryComponent } from '../sections/prediction-history';
import { MorphDirective, SignatureDirective } from '../ui/motion';
import { PlanWizardComponent } from '../ui/forms/plan-wizard';

const TONE: Record<string, string> = { good: 'var(--good)', neutral: 'var(--series-1)', warning: 'var(--warning)', serious: 'var(--serious)' };
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const nextFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Courses à venir (avec la courbe des chronos estimés), cycles, ou courses passées, selon `part` : la prochaine en grand, les autres en lignes ; chacune
 * qui ouvre sa fiche (`/courses/:id`). Chronos sur les distances de référence. Les classements (barème FFA) sont dans Comprendre › classements.
 */
@Component({
  selector: 'app-goals',
  imports: [RouterLink, GoalFormComponent, ResultFormComponent, IconComponent, PredictionHistoryComponent, MorphDirective, SignatureDirective, PlanWizardComponent],
  template: `
    @if (entries.available() && part() !== 'upcoming') {
      <div class="add">
        @switch (part()) {
          @case ('past') { <button type="button" class="btn" (click)="resultForm.declare()"><app-icon name="flag" />Course passée</button> }
          @case ('cycles') { <button type="button" class="btn" (click)="wizard.openCycle(null)"><app-icon name="plus" />Préparer un cycle</button> }
        }
      </div>
    }
    <app-goal-form #goalForm />
    <app-result-form #resultForm />
    <app-plan-wizard #wizard />

    @if (part() === 'upcoming') {
    <section class="upcoming" aria-label="Courses à venir">
      @if (upcoming()[0]; as e) {
        <article class="card next" [style.--tone]="tone(e)" [appMorph]="'goal:' + e.goal.id">
          <a class="top" [routerLink]="['/courses', e.goal.id]">
            <span class="days display">{{ countdown(e) }}</span>
            <span class="who"><h2>{{ e.goal.name }}</h2><span class="muted">{{ when(e) }}</span></span>
          </a>
          <div class="figures">
            @if (e.goal.targetSec ?? e.goal.cutoffSec; as t) {
              <div><span class="v">{{ clock(t) }}</span><span class="muted">{{ e.goal.targetSec ? 'ton objectif' : 'barrière horaire' }}</span></div>
            }
            @if (!sci.pause()) {
              <div><span class="v">{{ clock(e.predicted) }}</span><span class="muted">probable le jour J</span></div>
              <div><span class="v tone" [class.word]="e.probability === null">{{ confidenceText(e) }}</span><span class="muted">{{ e.probability === null ? 'pour finir' : e.goal.targetSec ? 'de confiance' : 'finir à temps' }}</span></div>
            }
          </div>
          @if (sci.pauseText(); as t) {
            <p class="muted">{{ t }}</p>
          } @else if (e.probability !== null) {
            <div class="progress" aria-hidden="true"><span [style.width.%]="e.index"></span></div>
          }
          <div class="two">
            <a class="btn primary" [routerLink]="['/courses', e.goal.id]" [queryParams]="{ partie: 'strategie' }">Stratégie</a>
            @if (!sci.pause()) { <a class="btn" [routerLink]="['/courses', e.goal.id, 'et-si']">Et si… ?</a> }
          </div>
        </article>
      } @else if (!unrated().length) {
        <div class="card nocourse">
          <h2>Sans course en vue ?</h2>
          <p>Prépare un cycle : reprendre, gagner en vitesse, tenir plus longtemps.</p>
          @if (entries.available()) {
            <button type="button" class="btn" (click)="wizard.openCycle(null)"><app-icon name="repeat" />Préparer un cycle</button>
          } @else {
            <p>Pour ajouter une course, ouvre RunStat par ton adresse Tailscale.</p>
          }
        </div>
      }
      <div class="others">
        @for (e of upcoming().slice(1); track e.goal.id) {
          <a class="card row" [routerLink]="['/courses', e.goal.id]" [style.--tone]="tone(e)" [appMorph]="'goal:' + e.goal.id">
            <span class="days display">{{ countdown(e) }}</span>
            <span class="who"><b>{{ e.goal.name }}</b><span class="muted">{{ shortDay(e.goal.date) }} · {{ e.goal.targetSec ? clock(e.goal.targetSec) : num(e.goal.distanceKm, e.goal.distanceKm % 1 ? 1 : 0) + ' km' }}{{ mainOf(e.goal.parent) ? ' · prépare ' + mainOf(e.goal.parent) : '' }}</span></span>
            @if (sci.pause()) { <span class="conf muted">En pause</span> } @else { <span class="conf"><b [class.word]="e.probability === null">{{ confidenceText(e) }}</b><span [class.tone]="e.probability !== null" [class.muted]="e.probability === null">{{ confidenceNote(e) }}</span></span> }
          </a>
        }
        @for (g of unrated(); track g.id) {
          <a class="card row" [routerLink]="['/courses', g.id]" [appMorph]="'goal:' + g.id">
            <span class="who"><b>{{ g.name }}</b><span class="muted">{{ shortDay(g.date) }} · {{ num(g.distanceKm, g.distanceKm % 1 ? 1 : 0) }} km · pas encore de chrono probable</span></span>
          </a>
        }
        @if (entries.available()) {
          <button type="button" class="btn" (click)="goalForm.open()"><app-icon name="plus" />Ajouter une course</button>
        }
      </div>
    </section>

    }

    @if (part() === 'cycles' && !cycles().length) {
      <p class="card">Pas de course en vue ? Un cycle te donne un but : reprendre, gagner en endurance ou en vitesse, entretenir, préparer le trail.</p>
    }
    @if (part() === 'cycles' && cycles().length) {
      <section class="section">
        <h2>Cycles sans course</h2>
        <div class="tiles">
          @for (x of cycles(); track x.c.id) {
            <a class="card tile cycle" [routerLink]="['/cycles', x.c.id]" [class.done]="x.st.status === 'done'">
              <div class="head">
                <h3>{{ x.c.name }}</h3>
                <span class="days display">{{ x.st.status === 'active' ? 'S' + x.st.week + '/' + x.c.weeks : x.st.status === 'upcoming' ? 'à venir' : 'terminé' }}</span>
              </div>
              <span class="muted small">{{ fmt(x.c.start) }} → {{ fmt(x.st.end) }}{{ x.c.plan?.sessions?.length ? ' · plan prêt' : ' · plan à préparer' }}</span>
              <div class="figures">
                <div><span class="v">{{ x.t.doneToDate }}<small> / {{ x.t.plannedToDate }}</small></span><span class="muted small">séances faites</span></div>
                <div><span class="v">{{ num(x.t.doneKmToDate) }}<small> km</small></span><span class="muted small">courus</span></div>
              </div>
              <div class="progress" aria-hidden="true"><span [style.width.%]="x.t.plannedToDate ? (x.t.doneToDate / x.t.plannedToDate) * 100 : 0"></span></div>
              <span class="verdict">{{ x.st.status === 'done' ? 'Bilan et cycle suivant' : 'Suivi du cycle' }} <app-icon name="arrow" /></span>
            </a>
          }
        </div>
      </section>
    }

    @if (part() === 'past' && !past().length) {
      <p class="card">Pas encore de course terminée. Son bilan arrivera ici dès que la sortie sera synchronisée.</p>
    }
    @if (part() === 'past' && past().length) {
      <section class="section">
        <h2>Passées <small class="muted">{{ past().length }}</small></h2>
        <div class="tiles">
          @for (p of past(); track p.e.goal.id) {
            <a class="card tile past" [routerLink]="['/courses', p.e.goal.id]" [attr.data-tone]="p.tone" [appMorph]="'goal:' + p.e.goal.id"
              [appSignature]="p.tone === 'good' ? 'objectif:' + p.e.goal.id : null">
              <div class="head">
                <h3>{{ p.e.goal.name }}</h3>
              </div>
              <span class="muted small">{{ fmt(p.e.goal.date) }} · {{ km(p.e) }}</span>
              <div class="figures">
                @if (p.official !== null) {
                  <div><span class="v">{{ clock(p.official) }}</span><span class="muted small">{{ p.fromChip ? 'temps officiel' : 'temps montre' }}</span></div>
                } @else {
                  <div><span class="v muted">–</span><span class="muted small">sortie non trouvée</span></div>
                }
                <div><span class="v muted">{{ clock(p.e.predicted) }}</span><span class="muted small">prédit la veille</span></div>
              </div>
              <span class="verdict">{{ p.label }} <app-icon name="arrow" /></span>
            </a>
          }
        </div>
        <a class="all" routerLink="/comprendre/classements">Toutes tes courses officielles et classements <app-icon name="arrow" /></a>
      </section>
    }

    @if (part() === 'upcoming') {
    <section class="section">
      <h2>Chronos estimés</h2>
      <p class="muted intro">Ce que les modèles prédisaient sur chaque distance, recalculé à chaque date avec les seules données connues ce jour-là.</p>
      <div class="card">
        <app-prediction-history [initial]="initialDistance()" />
      </div>
    </section>

    <details class="card method">
      <summary>Comment la confiance est calculée</summary>
      <ul>
        <li><b>Objectif chrono, une méthode par type de course</b>. Route : plusieurs modèles prédisent le temps ({{ sci.caps().corosFitness ? 'Coros, ' : '' }}VDOT de Daniels,
          Riegel avec ton exposant pondéré, VDOT actualisé par ta progression d'efficacité, vitesse critique, Tanda et Vickers au marathon),
          corrigés du profil du parcours. Trail : tes trails récents ramenés en distance équivalent plat avec ta courbe vitesse / pente
          (mesurée sur tes FIT à FC égale), extrapolés (Riegel, exposant 1,10 jusqu'à 6 h d'effort, puis plus fort jusqu'à 1,20 à 20 h : nuit, arrêts et gestion pèsent sur les longues courses) et pondérés par la ressemblance du terrain, plus ton niveau
          route actuel multiplié par ton coefficient trail. Ultra (dès 60 km-effort) : en plus, une simulation tronçon par tronçon à ta FC
          d'endurance, avec ton usure par heure et les ravitaillements.</li>
        <li><b>Jour J et probabilité</b> : la moyenne géométrique des modèles est corrigée par la fraîcheur projetée, la récupération
          (VFC, FC de repos), la météo (règle de Hadley), la nuit (simulée sur le profil) et la préparation spécifique. L'incertitude
          combine le désaccord entre modèles, la variabilité d'un jour de course (2 % sur 5 km à 4 % au marathon, 6 % en trail, 8 % en
          ultra) et, en ultra, l'extrapolation au-delà de ta plus longue sortie. Le résultat est <b>ton niveau le jour J</b>, un chrono
          médian : une chance sur deux de faire mieux. L'objectif est situé face à lui par sa probabilité : 70 % et plus, avec de la
          marge ; 30 à 70 %, à ton niveau ; 10 à 30 %, au-delà de ton niveau ; moins de 10 %, hors de portée.</li>
        <li><b>Tracé GPX</b> (Modifier l'objectif) : le profil et les points de passage servent à la prédiction et aux temps de passage ;
          seul le profil est gardé, pas les coordonnées.</li>
        <li><b>Finir avec une barrière horaire</b> : le même calcul, avec la barrière à la place du chrono visé. Il ignore les abandons
          (blessure, chute, estomac) : il dit si ton allure suffit, pas si tu iras au bout.</li>
        <li><b>Finir sans barrière</b> : pas de temps à battre, donc pas de pourcentage. Un mot résume ta préparation (volume, qualités
          travaillées, expérience, sorties de nuit, régularité, récupération).</li>
        <li><b>Course de référence</b> : ta dernière course sur la même distance (moins de 2 ans) est un modèle à part entière, de poids 1,5
          (le plus spécifique). Son chrono, ramené à des conditions neutres (Hadley), donne ton niveau de ce jour-là ; il est projeté à
          aujourd'hui en comparant les 8 semaines qui l'ont précédé aux 8 dernières : effet du volume (Tanda) × progrès de forme
          (moyenne de l'allure moyenne d'entraînement et de la moitié du gain d'efficacité aérobie), plafonné à ±10 %.</li>
        <li><b>Chronos estimés</b> : consensus des mêmes modèles (sans la prédiction de la montre, qui n'est qu'un instantané du jour)
          rejoué à chaque date ; l'évolution de la confiance d'une course est rejouée de la même façon, semaine après semaine.</li>
        <li><b>Stratégie</b> : allure par tronçon calée pour que la somme fasse le chrono visé (route : départ 2-3 s/km plus lent, final plus
          rapide ; trail : profil, usure, nuit et arrêts, tronçons entre les ravitaillements du GPX), zones de FC selon la distance, glucides 30-60 g/h jusqu'à 2 h 30 puis ≈ 60 g/h (ACSM, Burke), recharge 10-12 g/kg au-delà de 90 min.</li>
        <li>Les seuils de préparation sont des repères d'entraînement usuels, pas des lois : ils indiquent où porter l'effort.</li>
      </ul>
    </details>
    }
  `,
  styles: `
    :host { display: grid; gap: 1.25rem; }
    .add { display: flex; justify-content: flex-end; margin-top: 1rem; }
    .all { justify-self: start; display: inline-flex; align-items: center; min-height: 24px; gap: 0.3rem; color: var(--accent-text); font-weight: 600; font-size: var(--fs-m); text-decoration: none; --icon: 0.9rem; }
    .section { display: grid; gap: 0.75rem; }
    .section h2 small { font-size: var(--fs-m); margin-left: 0.3rem; }
    .intro { margin: -0.4rem 0 0; font-size: var(--fs-m); }
    .tiles { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }
    .tile { display: grid; gap: 0.55rem; align-content: start; color: inherit; text-decoration: none; }
    .tile:focus-visible { outline-offset: 3px; }
    .head { display: flex; justify-content: space-between; align-items: baseline; gap: 0.5rem; }
    .head h3 { font-size: var(--fs-base); line-height: 1.2; }
    .days { color: var(--accent); font-size: var(--fs-xl); white-space: nowrap; }
    .small { font-size: var(--fs-s); }
    .figures { display: flex; flex-wrap: wrap; gap: 0.4rem 1.5rem; }
    /* Chiffre héros : libellé discret au-dessus, valeur en grand */
    .figures div { display: grid; gap: 0.2rem; }
    .figures .small { order: -1; font-size: var(--fs-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; }
    .figures .v { font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; font-size: var(--fs-2xl); }
    .figures .v small { font-family: var(--font-body); font-size: max(0.42em, var(--fs-xs)); font-weight: 600; color: var(--text-secondary); }
    .tone { color: var(--tone); }
    .progress { height: 6px; border-radius: 3px; background: var(--surface-3); overflow: hidden; }
    .progress span { display: block; height: 100%; border-radius: 3px; background: var(--tone); }
    .verdict { display: inline-flex; align-items: center; gap: 0.3rem; font-size: var(--fs-m); font-weight: 600; color: var(--tone, var(--accent-text)); --icon: 0.9rem; }
    .past .verdict { color: var(--text-secondary); }
    .past[data-tone='good'] .verdict { color: var(--good-text, var(--good)); }
    .upcoming, .others { display: grid; gap: 0.75rem; align-content: start; }
    .upcoming { margin-top: 1rem; }
    .upcoming .btn { justify-content: center; min-height: 46px; text-decoration: none; }
    @media (min-width: 1024px) { .upcoming { grid-template-columns: 1fr 1fr; gap: 1rem; } }
    .next, .nocourse { display: grid; gap: 1rem; align-content: start; }
    .nocourse h2 { font: 700 var(--fs-s) var(--font-body); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-secondary); }
    .nocourse p { margin: 0; }
    .top, .row { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 0.3rem 0.75rem; color: inherit; text-decoration: none; }
    .top .days { font-size: var(--fs-4xl); line-height: 1; }
    .row { grid-template-columns: 4rem minmax(0, 1fr) auto; padding-block: 0.9rem; }
    .row > .who:first-child { grid-column: 1 / -1; }
    .who, .conf { display: grid; gap: 0.15rem; min-width: 0; }
    .who h2 { font: 700 var(--fs-l) var(--font-body); text-transform: none; letter-spacing: 0; }
    .who .muted, .conf span, .next .figures .muted { font-size: var(--fs-s); }
    .conf { justify-items: end; text-align: right; }
    .conf b:not(.word), .next .v { font-family: var(--font-mono); font-stretch: normal; font-weight: 700; font-size: var(--fs-l); }
    .next .v { font-size: var(--fs-xl); }
    .next .v.word { font-family: var(--font-body); font-size: var(--fs-l); }
    .next .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr)); align-items: end; gap: 0.6rem; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
    .cycle { --tone: var(--accent); }
    .cycle.done { --tone: var(--text-muted); }
    .method ul { gap: 0.5rem; }
    pre { background: var(--surface-2); padding: 0.8rem; border-radius: 8px; overflow-x: auto; font-size: var(--fs-s); }
  `,
})
export class GoalsPage {
  /** Cycles sans course : en cours et à venir d'abord, puis terminés (du plus récent) */
  protected readonly cycles = computed(() => {
    const order = { active: 0, upcoming: 1, done: 2 } as const;
    return this.sci
      .cycles()
      .map((c) => ({ c, st: this.sci.cycleState(c), t: this.sci.cycleTracking(c) }))
      .sort((a, b) => order[a.st.status] - order[b.st.status] || (a.st.status === 'done' ? b.c.start.localeCompare(a.c.start) : a.c.start.localeCompare(b.c.start)));
  });

  /** Nom de l'objectif principal d'un objectif secondaire */
  protected mainOf(id: string | undefined): string | null {
    return id ? (this.sci.goals().find((x) => x.goal.id === id)?.goal.name ?? null) : null;
  }

  /** Partie affichée : à venir et cycles dans Plan, passées dans Journal */
  readonly part = input<'upcoming' | 'cycles' | 'past'>('upcoming');

  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  protected readonly clock = clock;
  protected readonly num = num;
  protected readonly upcoming = this.sci.upcomingGoals;
  protected readonly unrated = this.sci.unratedGoals;

  /** Objectifs passés : temps réalisé (puce si saisi) face à l'objectif */
  protected readonly past = computed(() =>
    this.sci.archivedGoals().map((e) => {
      const d = this.sci.debriefs().get(e.goal.id) ?? null;
      const official = d?.official ?? null;
      const target = e.goal.targetSec ?? null;
      const label = official === null ? 'Voir la confiance de la veille'
        : target === null ? 'Terminé · voir le bilan'
        : official <= target ? 'Objectif atteint · voir le bilan' : `À ${clock(official - target)} de l'objectif · voir le bilan`;
      const tone = official === null ? null : target === null || official <= target ? 'good' : null;
      return { e, official, fromChip: d?.fromChip ?? false, label, tone };
    }),
  );

  /** Distance de la courbe des chronos : celle du prochain objectif sur route, sinon 10 km */
  protected readonly initialDistance = computed<DistanceKey | null>(() => {
    const g = this.upcoming().find((e) => e.goal.kind === 'road')?.goal;
    if (!g) return null;
    const d = officialDistance(g.distanceKm);
    return REFERENCE_DISTANCES.find((r) => r.km * 1000 === d)?.key ?? null;
  });

  protected tone = (e: GoalEvaluation) => (this.sci.pause() ? null : TONE[e.verdict.tone]);
  protected readonly confidenceText = confidenceText;
  protected readonly confidenceNote = confidenceNote;
  protected countdown = (e: GoalEvaluation) => (e.daysLeft > 0 ? `J-${e.daysLeft}` : 'Jour J');
  protected shortDay = (iso: string) => cap(shortFmt.format(parseDay(iso)));
  /** « Dim. 21 février, 9 h 30 · 10 km » */
  protected when = (e: GoalEvaluation) =>
    cap(nextFmt.format(parseDay(e.goal.date))) + (e.goal.startTime ? `, ${Number(e.goal.startTime.slice(0, 2))} h ${e.goal.startTime.slice(3)}` : '') + ` · ${this.km(e)}`;
  protected fmt = (iso: string) => dayFmt.format(parseDay(iso));
  protected km = (e: GoalEvaluation) =>
    `${num(e.goal.distanceKm, e.goal.distanceKm % 1 ? 1 : 0)} km${e.goal.elevGain ? ` · ${num(e.goal.elevGain)} m D+` : ''}`;
}
