import { Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import { DataService } from '../core/data.service';
import { usePageTitle } from '../core/page-title';
import { parseDay } from '../core/stats';
import { clock, num, pace } from '../core/format';
import { ActivityDetailComponent } from '../ui/activity-detail';
import { IconComponent } from '../ui/icon';
import { ResultFormComponent } from '../ui/forms/result-form';
import { ShareTraceComponent } from '../ui/share-trace';
import { AiExportDialogComponent } from '../ui/forms/ai-export-dialog';
import { EntriesService } from '../core/entries.service';
import { ScienceService } from '../core/science.service';
import { CountUpDirective } from '../ui/count-up';
import { MotionService } from '../ui/motion';
import { LinkDialogComponent } from '../ui/forms/link-dialog';
import { SessionQualitiesComponent } from '../ui/session-qualities';
import { RaceReviewComponent } from '../ui/race-review';
import { sessionLink } from '../core/plan-view';
import { weekOf } from '../../engine/plan/match';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Fiche d'une sortie, avec sa propre adresse : liens depuis Aujourd'hui, le journal, les records */
@Component({
  selector: 'app-run',
  imports: [ActivityDetailComponent, IconComponent, RouterLink, ResultFormComponent, ShareTraceComponent, AiExportDialogComponent, CountUpDirective, LinkDialogComponent, SessionQualitiesComponent, RaceReviewComponent],
  template: `
    <button type="button" class="back" (click)="back()"><app-icon name="back" />Retour</button>
    @if (activity(); as a) {
      <header class="page-head vt-hero">
        <h1>{{ a.name || 'Sortie' }}</h1>
        <p class="lede">{{ when() }}</p>
      </header>
      <div class="figures hero">
        <div><span class="v" [appCountUp]="num(a.distanceKm, 1)"></span><span class="muted">km</span></div>
        <div><span class="v" [appCountUp]="clock(a.durationSec)"></span><span class="muted">durée</span></div>
        <div><span class="v" [appCountUp]="pace(a.durationSec / a.distanceKm)"></span><span class="muted">min/km</span></div>
        @if (a.avgHr) {
          <div><span class="v">{{ a.avgHr }}</span><span class="muted">FC moy.</span></div>
        }
      </div>
      @if (planInfo(); as pi) {
        <section class="card plan-link">
          @if (pi.session; as ps) {
            <a class="pl-main" [routerLink]="pi.route">
              <span class="label">Séance du plan{{ ps.origin === 'manual' ? ' · choisie par toi' : '' }}</span>
              <b>{{ ps.name }}</b>
              <span class="muted small">{{ ps.completion?.global != null ? ps.completion!.global + ' % de la séance prévue' : 'réalisée' }}{{ ps.moved ? ' · un autre jour que prévu' : '' }}</span>
            </a>
          } @else {
            <div class="pl-main">
              <span class="label">Séance du plan</span>
              <span class="muted small">Sortie non prévue par le plan.</span>
            </div>
          }
          @if (entries.available()) {
            <button type="button" class="btn small" (click)="linkDialog.openRun(a.id)"><app-icon name="link" />{{ pi.session ? 'Changer' : 'Associer à une séance' }}</button>
          }
        </section>
        <app-link-dialog #linkDialog />
      }
      @if (isRace()) {
        <app-race-review [activity]="a" />
      } @else {
        <app-session-qualities [activity]="a" />
      }
      @if (a.result; as r) {
        <section class="card official">
          <div class="o-head">
            <span class="label">Course officielle{{ r.pending ? ' · classement à compléter' : '' }}</span>
            @if (entries.available()) {
              <button type="button" class="btn small" (click)="resultForm.open(a)"><app-icon name="edit" />Modifier</button>
            }
          </div>
          <b class="event">{{ r.event }}@if (r.course) {<span class="muted"> · {{ r.course }}</span>}</b>
          <div class="figures">
            @if (r.distanceKm) {
              <div><span class="v">{{ distLabel(r.distanceKm) }}</span><span class="muted">distance officielle · montre {{ num(a.distanceKm, 2) }} km</span></div>
            }
            @if (r.officialSec) {
              <div><span class="v">{{ clock(r.officialSec) }}</span><span class="muted">temps officiel · montre {{ clock(a.durationSec) }}</span></div>
            }
            @if (r.rank) {
              <div><span class="v">{{ r.rank }}<small>{{ r.finishers ? ' / ' + r.finishers : '' }}</small></span><span class="muted">scratch</span></div>
            }
            @if (r.sexRank) {
              <div><span class="v">{{ r.sexRank }}<small>{{ r.sexCount ? ' / ' + r.sexCount : '' }}</small></span><span class="muted">{{ r.sex === 'F' ? 'femmes' : 'hommes' }}</span></div>
            }
            @if (r.catRank) {
              <div><span class="v">{{ r.catRank }}<small>{{ r.catCount ? ' / ' + r.catCount : '' }}</small></span><span class="muted">{{ r.category ?? 'catégorie' }}</span></div>
            }
          </div>
          @if (r.note) {
            <p class="muted note">{{ r.note }}</p>
          }
          <div class="links">
            @if (r.source) {
              <a [href]="r.source" target="_blank" rel="noopener">Résultats officiels ↗</a>
            }
            <a routerLink="/comprendre/classements">Niveau FFA et classements <app-icon name="arrow" /></a>
          </div>
        </section>
      } @else if (entries.available()) {
        <div class="declare">
          @if (isRace()) {
            <span class="muted">Course détectée : ajoute ton temps officiel et ton classement.</span>
            <button type="button" class="btn small" (click)="resultForm.open(a)"><app-icon name="plus" />Saisir le résultat</button>
          } @else {
            <span class="muted">C'était une course officielle ?</span>
            <button type="button" class="btn small" (click)="resultForm.open(a)"><app-icon name="flag" />Déclarer la course</button>
          }
        </div>
      }
      <app-result-form #resultForm />
      <app-share-trace [activity]="a" />
      <app-ai-export-dialog #aiDialog />
      <div class="actions">
        @if (comparable()) {
          <a class="btn small" [routerLink]="['/comparer', a.id]"><app-icon name="compare" />Comparer avec mes autres passages</a>
        }
        <button type="button" class="btn small" (click)="aiDialog.open({ run: a })"><app-icon name="chat" />Discuter de cette sortie avec une IA</button>
      </div>

      <div class="card detail">
        <app-activity-detail [activity]="a" />
      </div>
    } @else {
      <div class="card missing">
        <p>Cette sortie n'existe pas (ou plus) dans tes données.</p>
        <a class="btn" routerLink="/journal">Ouvrir le journal</a>
      </div>
    }
  `,
  styles: `
    .plan-link { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
    .pl-main { display: grid; gap: 0.1rem; color: inherit; text-decoration: none; min-width: 0; }
    :host { display: grid; gap: 1.25rem; }
    .back {
      justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem;
      padding: 0 0.4rem 0 0; border: none; background: none; color: var(--accent-text); font: 600 0.95rem var(--font-body); cursor: pointer;
    }
    .figures { display: flex; flex-wrap: wrap; gap: 1.5rem 2.25rem; }
    .figures div { display: grid; }
    .figures .v { font: 600 1.5rem var(--font-mono); }
    .figures .muted { font-size: var(--fs-s); }
    /* Chiffres héros de la sortie : libellé discret au-dessus, valeur en grand */
    .figures.hero div { gap: 0.25rem; }
    .figures.hero .muted { order: -1; font-size: var(--fs-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; }
    .figures.hero .v { font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; font-size: var(--fs-3xl); }
    @media (max-width: 600px) { .figures.hero { gap: 1rem 1.6rem; } .figures.hero .v { font-size: var(--fs-2xl); } }
    .missing { display: grid; gap: 0.75rem; justify-items: start; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .actions a { text-decoration: none; }
    .official { display: grid; gap: 0.6rem; }
    .o-head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text); }
    .event { font-size: var(--fs-base); }
    .figures small { font-size: var(--fs-m); color: var(--text-muted); }
    .note { margin: 0; font-size: var(--fs-m); }
    .links { display: flex; flex-wrap: wrap; gap: 0.4rem 1.25rem; font-size: var(--fs-m); }
    .links a { display: inline-flex; align-items: center; gap: 0.25rem; color: var(--accent-text); font-weight: 600; text-decoration: none; --icon: 0.85rem; }
    .declare {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem;
      padding: 0.6rem 0.9rem; border: 1px dashed var(--border); border-radius: var(--radius);
    }
  `,
})
export class RunPage {
  private readonly store = inject(DataService);
  private readonly location = inject(Location);
  private readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly num = num;
  protected readonly clock = clock;
  protected readonly pace = pace;

  protected readonly activity = computed(() => {
    const id = this.params()?.get('id');
    return this.store.activities().find((a) => a.id === id) ?? null;
  });

  /** Séance du plan réalisée par cette sortie (rapprochement), seulement pendant un plan */
  protected readonly planInfo = computed(() => {
    const a = this.activity();
    const m = this.sci.planMatch();
    if (!a || !m) return null;
    const key = m.byRun.get(a.id);
    if (key) return { session: m.sessions.find((s) => s.key === key) ?? null, route: sessionLink(m, key) };
    const week = weekOf(a.date);
    return m.sessions.some((s) => weekOf(s.date) === week) ? { session: null, route: null } : null;
  });

  constructor() {
    // Au retour, la carte de cette sortie (Aujourd'hui, Journal) reprend la place de l'en-tête
    const motion = inject(MotionService);
    effect(() => {
      const id = this.params()?.get('id');
      if (id) motion.last = 'run:' + id;
    });
    usePageTitle(() => this.activity()?.name);
  }
  protected distLabel = (km: number) =>
    Math.abs(km - 42.195) < 0.05 ? 'Marathon' : Math.abs(km - 21.0975) < 0.05 ? 'Semi' : `${num(km, km % 1 ? 1 : 0)} km`;
  /** Tracé seconde par seconde (FIT ou tracé GPS), hors tapis : comparable à d'autres passages */
  protected readonly comparable = computed(() => {
    const a = this.activity();
    return !!a?.fit && a.sportType !== 101;
  });
  protected readonly isRace = computed(() => {
    const a = this.activity();
    return !!a && this.sci.types().get(a.id) === 'race';
  });
  protected readonly when = computed(() => {
    const a = this.activity();
    if (!a) return '';
    const d = longDate.format(parseDay(a.date));
    const time = a.start ? new Date(a.start * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null;
    return d.charAt(0).toUpperCase() + d.slice(1) + (time ? ` · ${time}` : '');
  });

  protected back(): void {
    this.location.back();
  }
}
