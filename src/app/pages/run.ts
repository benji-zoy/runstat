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
import { RunShoeComponent } from '../ui/run-shoe';
import { RunBadgesComponent } from '../ui/run-badges';
import { RouteMapComponent } from '../ui/route-map';
import { feelingText, hasFeeling } from '../core/feeling';
import { decodePolyline } from '../core/polyline';
import { PlanResultComponent } from '../ui/plan-result';
import { passOf } from '../core/my-courses';
import { MyCoursesService } from '../core/my-courses.service';
import { weekOf } from '../../engine/plan/match';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Fiche d'une sortie, avec sa propre adresse : liens depuis Aujourd'hui, le journal, les records */
@Component({
  selector: 'app-run',
  imports: [ActivityDetailComponent, IconComponent, RouterLink, ResultFormComponent, RouteMapComponent, ShareTraceComponent, AiExportDialogComponent, CountUpDirective, LinkDialogComponent, SessionQualitiesComponent, RaceReviewComponent, RunShoeComponent, RunBadgesComponent, PlanResultComponent],
  template: `
    <button type="button" class="back" (click)="back()"><app-icon name="back" />Retour</button>
    @if (activity(); as a) {
      <header class="page-head vt-hero">
        <h1>{{ title() }}</h1>
        @if (a.name && a.name.toLowerCase() !== title().toLowerCase()) { <p class="run-name">{{ a.name }}</p> }
        <div class="when">
          <p class="lede">{{ when() }}</p>
          @if (entries.available()) {
            <a class="link" [routerLink]="['/sortie', a.id, 'type']"><app-icon name="edit" />Changer le type</a>
          }
        </div>
      </header>
      <div class="figures hero">
        <div><span class="v" [appCountUp]="num(a.distanceKm, 1)"></span><span class="muted">km</span></div>
        <div><span class="v" [appCountUp]="clock(a.durationSec)"></span><span class="muted">temps</span></div>
        <div><span class="v" [appCountUp]="pace(a.durationSec / a.distanceKm)"></span><span class="muted">min/km</span></div>
      </div>
      @if (track(); as t) {
        <app-route-map [tracks]="[t]" />
      }
      @if (isRace()) {
        <app-race-review [activity]="a" />
      } @else {
        <app-session-qualities [activity]="a" />
      }
      @if (isRace() && !a.result && entries.available()) {
        <div class="declare">
          <span class="muted">Ajoute ton temps officiel et ton classement.</span>
          <button type="button" class="btn small" (click)="resultForm.open(a)"><app-icon name="plus" />Saisir le résultat</button>
        </div>
      }
      <app-result-form #resultForm />

      <div class="rows">
        @if (hasFeeling(a.journal)) {
          <details class="fold-row">
            <summary>Ton ressenti<span class="muted">{{ a.journal?.rpe ? a.journal?.rpe + ' sur 10' : feelingText(a.journal) || 'noté' }}</span><app-icon name="plus" /></summary>
            <div class="unfold">
              @if (feelingText(a.journal); as f) { <p>{{ f }}</p> }
              @if (a.journal?.note; as n) { <p class="muted">{{ n }}</p> }
              @if (entries.available()) { <a class="btn small" [routerLink]="['/sortie', a.id, 'ressenti']"><app-icon name="edit" />Modifier</a> }
            </div>
          </details>
        } @else if (entries.available()) {
          <a class="row-link" [routerLink]="['/sortie', a.id, 'ressenti']">Ton ressenti<span class="muted">C'était comment ?</span><app-icon name="arrow" /></a>
        }
      @if (a.result; as r) {
        <details class="fold-row">
          <summary>Course officielle<span class="muted">{{ r.pending ? 'classement à compléter' : r.rank ? num(r.rank) + (r.finishers ? ' / ' + num(r.finishers) : '') : r.event }}</span><app-icon name="plus" /></summary>
          <div class="official">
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
            @if (entries.available()) {
              <button type="button" class="btn small" (click)="resultForm.open(a)"><app-icon name="edit" />Modifier</button>
            }
            <a routerLink="/comprendre/classements">Niveau FFA et classements <app-icon name="arrow" /></a>
          </div>
          </div>
        </details>
      }
        <app-run-badges [run]="a" />
        @if (pass(); as p) {
          <a class="row-link" [routerLink]="['/parcours', p.course.id]">{{ p.rank === 1 ? '1er' : p.rank + 'e' }} passage sur ce parcours<span class="muted">{{ p.course.passes.length }} au total</span><app-icon name="arrow" /></a>
        }
        <app-share-trace [activity]="a" />
      @if (planInfo(); as pi) {
        @if (pi.session; as ps) {
          <app-plan-result [session]="ps" [activity]="a">
            @if (entries.available()) {
              <div class="plan-actions">
                <button type="button" class="btn small" (click)="linkDialog.openRun(a.id)"><app-icon name="link" />Changer l'association</button>
              </div>
            }
          </app-plan-result>
        } @else {
          <details class="fold-row">
            <summary>Prévu et réalisé<span class="muted">hors plan</span><app-icon name="plus" /></summary>
            <div class="unfold">
            <p class="muted">Sortie non prévue par ton plan.</p>
            @if (entries.available()) {
              <button type="button" class="btn small" (click)="linkDialog.openRun(a.id)"><app-icon name="link" />Associer à une séance</button>
            }
            </div>
          </details>
        }
        <app-link-dialog #linkDialog />
      }
        <app-activity-detail [activity]="a" />
        <app-run-shoe [run]="a" />
      </div>

      <app-ai-export-dialog #aiDialog />
      <div class="actions">
        @if (comparable()) {
          <a class="btn" [routerLink]="['/comparer', a.id]"><app-icon name="compare" />Comparer</a>
        }
        <button type="button" class="btn" (click)="aiDialog.open({ run: a })"><app-icon name="chat" />Avis d'une IA</button>
        @if (!a.result && !isRace() && entries.available()) {
          <button type="button" class="btn" (click)="resultForm.open(a)"><app-icon name="flag" />Déclarer une course</button>
        }
      </div>
    } @else {
      <div class="card missing">
        <p>Cette sortie n'existe pas (ou plus) dans tes données.</p>
        <a class="btn" routerLink="/journal">Ouvrir le journal</a>
      </div>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; }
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
    .actions { display: flex; flex-wrap: wrap; gap: 0.6rem; }
    .actions .btn { flex: 1 1 10rem; justify-content: center; min-height: 46px; text-decoration: none; }
    app-route-map { --map-h: 320px; }
    @media (max-width: 800px) { app-route-map { --map-h: 220px; } }
    .run-name { margin: 0; font-weight: 600; }
    .when { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 1rem; }
    .link { display: inline-flex; align-items: center; gap: 0.35rem; min-height: 44px; color: var(--accent-text); font-size: var(--fs-m); font-weight: 600; text-decoration: none; --icon: 0.95rem; }
    .unfold { display: grid; gap: 0.6rem; justify-items: start; font-size: var(--fs-m); overflow-wrap: anywhere; }
    .unfold p { margin: 0; }
    .row-link { display: flex; align-items: center; gap: 0.75rem; min-height: 50px; border-top: 1px solid var(--border); color: inherit; font-weight: 600; text-decoration: none; --icon: 1rem; }
    .row-link .muted { margin-left: auto; font-size: var(--fs-s); font-weight: 400; }
    .row-link app-icon { color: var(--text-muted); }
    .official { display: grid; gap: 0.6rem; }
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
  protected readonly feelingText = feelingText;
  protected readonly hasFeeling = hasFeeling;

  protected readonly activity = computed(() => {
    const id = this.params()?.get('id');
    return this.store.activities().find((a) => a.id === id) ?? null;
  });

  /** Type de la séance en toutes lettres (« Séance de seuil ») ; « Course » pour une course */
  protected readonly title = computed(() => {
    const a = this.activity();
    return !a ? '' : this.isRace() ? 'Course' : this.sci.purpose(a).label;
  });

  protected readonly track = computed(() => {
    const encoded = this.store.routes()?.[this.activity()?.id ?? ''];
    return encoded ? decodePolyline(encoded) : null;
  });

  /** Séance du plan réalisée par cette sortie (rapprochement), seulement pendant un plan */
  protected readonly planInfo = computed(() => {
    const a = this.activity();
    const m = this.sci.planMatch();
    if (!a || !m) return null;
    const key = m.byRun.get(a.id);
    if (key) return { session: m.sessions.find((s) => s.key === key) ?? null };
    const week = weekOf(a.date);
    return m.sessions.some((s) => weekOf(s.date) === week) ? { session: null } : null;
  });

  /** Parcours habituel (trois passages au moins) ; null tant que le calcul tourne */
  private readonly courses = inject(MyCoursesService).courses;
  protected readonly pass = computed(() => passOf(this.courses() ?? [], this.activity()?.id ?? ''));

  constructor() {
    // Au retour, la carte de cette sortie (Aujourd'hui, Journal) reprend la place de l'en-tête
    const motion = inject(MotionService);
    effect(() => {
      const id = this.params()?.get('id');
      if (id) motion.last = 'run:' + id;
    });
    usePageTitle(() => this.activity()?.name);
    this.store.loadRoutes();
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
