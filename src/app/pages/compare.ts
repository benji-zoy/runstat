import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import type { ChartConfiguration } from 'chart.js';
import type { TimelinePoint } from '../../engine/fit/timeline';
import { align, atTime, gapCurve, indexAt, latLonOf, portionRange, refDistanceAt, selfSeries, type AlignRange, type Series } from '../../engine/compare/align';
import { distanceM } from '../../engine/compare/geo';
import { commonPortion, distanceTolerance, findSameCourse, sameCourse, type CourseMatch, type CourseTrack } from '../../engine/compare/course';
import { biggest, compareSegments, segments, type Segment, type SegmentRow, type Verdict } from '../../engine/compare/segments';
import { DataService } from '../core/data.service';
import { ScienceService } from '../core/science.service';
import { CompareService, type ImportedTrack } from '../core/compare.service';
import { LocalService } from '../core/local.service';
import { LOCAL_MODE } from '../core/runtime';
import { courseWaypoints } from '../core/course';
import { FriendsService, type FriendTraces } from '../core/friends.service';
import { decodePolyline } from '../core/polyline';
import { usePageTitle } from '../core/page-title';
import { parseDay } from '../core/stats';
import { clock, num, pace } from '../core/format';
import type { Activity } from '../core/models';
import { ChartComponent } from '../ui/chart';
import { IconComponent } from '../ui/icon';
import { RouteMapComponent, type MapDot, type MapLine } from '../ui/route-map';
import { C, SERIES, alpha } from '../ui/palette';
import { prefersReducedMotion } from '../ui/motion';

/** Trois passages comparés au plus (quatre coureurs sur la carte avec cette sortie) */
const MAX_SELECTED = 3;
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const VERDICTS: Record<Verdict, string> = {
  'gain-efficace': 'plus vite, effort égal ou moindre',
  'gain-effort': 'plus vite, en forçant plus',
  'perte-egal': 'perdu à effort égal',
  'perte-economie': 'moins vite, moins d’effort',
  gain: 'plus vite',
  perte: 'moins vite',
  egal: 'à égalité',
};

/** Course partagée par un ami, au format d'un fichier importé (chronologie sans FC) */
interface FriendTrack extends ImportedTrack {
  friend: string;
  event: string;
  date: string;
}

/** Passage proposé : une de mes sorties (même parcours ou portion commune) ou un fichier importé */
interface Candidate {
  id: string;
  label: string;
  name: string;
  date: string | null;
  durationSec: number;
  distanceKm: number;
  activity: Activity | null;
  imported: ImportedTrack | null;
  /** Nom de l'ami qui partage ce tracé de course (null : à moi) */
  friend: string | null;
  match: CourseMatch | null;
  race: boolean;
  temp: number | null;
  standardSec: number | null;
}

interface Runner {
  id: string;
  label: string;
  color: string;
  timeline: TimelinePoint[];
  series: Series;
  /** Temps de la sortie au début de la partie comparée, et durée de cette partie */
  base: number;
  total: number;
}

interface Comparison {
  ref: TimelinePoint[];
  i0: number;
  i1: number;
  runners: Runner[];
  segs: Segment[];
  rows: SegmentRow[];
  top: { gains: number[]; losses: number[] };
  portion: boolean;
}

/**
 * Comparer des tracés d'un même parcours (`/comparer/:id`) : mes autres passages, toutes dates (moteur, compare/), ou un
 * fichier importé ; courbe d'écart, tronçons gagnés ou perdus, fantôme animé de tous les coureurs sur une seule carte.
 */
@Component({
  selector: 'app-compare',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ChartComponent, IconComponent, RouteMapComponent],
  template: `
    <button type="button" class="back" (click)="back()"><app-icon name="back" />Retour</button>
    @if (activity(); as a) {
      <header class="page-head">
        <h1>Comparer</h1>
        <p class="lede">{{ a.name || 'Sortie' }} · {{ when(a) }}</p>
      </header>

      @if (refTimeline() === null) {
        <div class="card">
          @if (computing()) {
            <p class="computing" role="status"><app-icon name="sync" />Calcul des tracés sur cet appareil… La comparaison s’affichera dès qu’il sera fini.</p>
          } @else if (a.fit) {
            <p>Le tracé détaillé de cette sortie n’est pas encore calculé : il le sera à la prochaine synchronisation.</p>
            <a class="btn" [routerLink]="['/sortie', a.id]">Revenir à la sortie</a>
          } @else {
            <p>Cette sortie n’a pas de tracé seconde par seconde : la comparaison a besoin de son fichier FIT ou de son tracé GPS.</p>
            <a class="btn" [routerLink]="['/sortie', a.id]">Revenir à la sortie</a>
          }
        </div>
      } @else {
        <section class="card pick">
          <div class="head">
            <h2>Tracés identiques</h2>
            <span class="muted">{{ countLabel() }}</span>
          </div>
          <p class="muted intro">Tes sorties sur ce parcours, toutes dates : courses et entraînements{{ hasFriends() ? ', et les courses que tes amis ont partagées' : '' }}. Coche jusqu’à {{ max }} passages à comparer à celui-ci.</p>
          <div class="chips">
            <button type="button" class="chip" [class.active]="racesOnly()" (click)="racesOnly.set(!racesOnly())">Courses seulement</button>
            <button type="button" class="chip" [class.active]="portions()" (click)="portions.set(!portions())">Portions communes (3 km et plus)</button>
            @if (hasFriends()) {
              <button type="button" class="chip" [class.active]="source() === 'mine'" (click)="source.set(source() === 'mine' ? 'all' : 'mine')">Les miennes</button>
              <button type="button" class="chip" [class.active]="source() === 'friends'" (click)="source.set(source() === 'friends' ? 'all' : 'friends')">Mes amis</button>
            }
          </div>
          @if (!routesReady()) {
            <p class="muted">Recherche des tracés…</p>
          } @else {
            @if (autoPortions() && shown().length) {
              <p class="muted note">Aucune autre sortie sur tout ce parcours : voici celles qui en partagent une portion (3 km et plus).</p>
            }
            <ul class="list">
              @for (c of shown(); track c.id) {
                <li [class.on]="isSelected(c.id)">
                  <label>
                    <input type="checkbox" [checked]="isSelected(c.id)" [disabled]="!isSelected(c.id) && selected().length >= max" (change)="toggle(c.id)" />
                    <span class="swatch" [style.background]="colorOf(c.id)"></span>
                    <span class="what">
                      <b>{{ c.label }}</b>
                      <span class="muted">{{ c.name }}</span>
                    </span>
                    <span class="fig mono">{{ clock(c.durationSec) }}</span>
                    <span class="fig mono muted">{{ pace(c.durationSec / c.distanceKm) }}/km</span>
                    <span class="tags">
                      @if (c.race) { <span class="tag">Course</span> }
                      @if (c.match?.kind === 'portion') { <span class="tag">{{ portionLabel(c.match!) }}</span> }
                      @if (elsewhere(c)) { <span class="tag" title="Sa portion commune ne recoupe pas celle des passages déjà cochés : il serait mis à part">ailleurs que ta sélection</span> }
                      @if (c.temp != null) { <span class="tag">{{ num(c.temp) }} °C</span> }
                      @if (c.standardSec) { <span class="tag" title="Temps ramené à des conditions standard (plat, 12 °C, sans vent)">standard {{ clock(c.standardSec) }}</span> }
                    </span>
                  </label>
                  @if (c.imported && !c.friend && compare.canKeep) {
                    @if (c.id.startsWith('garde:')) {
                      <button type="button" class="btn small" (click)="forget(c.imported!)">Oublier</button>
                    } @else {
                      <button type="button" class="btn small" (click)="keep(c.imported!)">Garder</button>
                    }
                  }
                </li>
              } @empty {
                <li class="empty muted">C’est ta seule sortie sur ce parcours, même en partie. Pour la comparer, importe l’enregistrement d’une autre édition ou d’un autre passage (GPX, TCX ou FIT).</li>
              }
            </ul>
          }
          <div class="import">
            <label class="btn small">
              <app-icon name="upload" />Importer un fichier
              <input type="file" accept=".gpx,.tcx,.fit,.gz" (change)="onFile($event)" hidden />
            </label>
            <span class="muted">GPX, TCX ou FIT, lu sur cet appareil, jamais envoyé.{{ compare.canKeep ? ' « Garder » le range avec tes données.' : '' }}</span>
          </div>
          @if (importError()) { <p class="error">{{ importError() }}</p> }
        </section>

        @if (comparison(); as cmp) {
          <section class="card ghost">
            <div class="head">
              <h2>Fantôme</h2>
              <span class="muted mono">{{ clock(clockSec()) }} / {{ clock(duration()) }}</span>
            </div>
            <ul class="legend">
              @for (r of cmp.runners; track r.id; let k = $index) {
                <li>
                  <span class="swatch" [style.background]="r.color"></span>
                  <b>{{ r.label }}</b>
                  @if (k > 0 && liveGaps()[k] != null) {
                    <span class="muted mono">{{ gapWords(liveGaps()[k]!) }}</span>
                  }
                </li>
              }
            </ul>
            <app-route-map [lines]="ghostLines()" [dots]="ghostDots()" />
            <div class="profile" aria-hidden="true">
              <svg viewBox="0 0 1000 100" preserveAspectRatio="none"><path class="area" [attr.d]="profile().area" /><path class="line" [attr.d]="profile().line" /></svg>
              @for (p of profileDots(); track p.id) {
                <span class="pdot" [style.left.%]="p.x" [style.top.%]="p.y" [style.background]="p.color"></span>
              }
            </div>
            <div class="controls">
              @if (!reduced) {
                <button type="button" class="btn small" (click)="playing() ? pause() : play()" [attr.aria-pressed]="playing()">
                  {{ playing() ? 'Pause' : clockSec() >= duration() ? 'Rejouer' : 'Lancer' }}
                </button>
                <div class="seg" role="group" aria-label="Vitesse">
                  @for (s of speeds; track s) {
                    <button type="button" [class.active]="speed() === s" (click)="speed.set(s)">×{{ s }}</button>
                  }
                </div>
              }
              <input type="range" min="0" [max]="duration()" step="1" [value]="clockSec()" (input)="seek($event)" aria-label="Temps écoulé" />
            </div>
          </section>

          <section class="card">
            <h2>Écart au fil du parcours</h2>
            <p class="muted intro">Au-dessus de zéro, cette sortie est devant ; la pente montre où l’écart se creuse ou se comble.</p>
            <app-chart [config]="gapConfig()" label="Écart en secondes selon la distance" />
          </section>

          <section class="card">
            <h2>Où tu gagnes et où tu perds</h2>
            @if (cmp.runners.length > 1) {
              <p class="muted intro">
                Face à {{ cmp.runners[1].label }}@if (cmp.portion) {, sur la portion commune (km {{ num(cmp.ref[cmp.i0][0] / 1000, 1) }} à {{ num(cmp.ref[cmp.i1][0] / 1000, 1) }})} @else if (cmp.i1 < cmp.ref.length - 1) {, jusqu’au km {{ num(cmp.ref[cmp.i1][0] / 1000, 1) }} (bout commun aux passages)}.
                Allure ajustée à la pente (Minetti) et FC moyenne : « à effort égal » quand ta FC n’était pas plus basse.
              </p>
              <div class="tops">
                <div>
                  <span class="label good">Plus gros gains</span>
                  @for (i of cmp.top.gains; track i) { <span>{{ segLabel(cmp.rows[i].segment) }} · <b class="mono">{{ deltaWords(cmp.rows[i].delta[1]!) }}</b></span> }
                  @empty { <span class="muted">aucun</span> }
                </div>
                <div>
                  <span class="label bad">Plus grosses pertes</span>
                  @for (i of cmp.top.losses; track i) { <span>{{ segLabel(cmp.rows[i].segment) }} · <b class="mono">{{ deltaWords(cmp.rows[i].delta[1]!) }}</b></span> }
                  @empty { <span class="muted">aucune</span> }
                </div>
              </div>
              <app-route-map class="seg-map" [lines]="segmentLines()" />
            }
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tronçon</th>
                    @for (r of cmp.runners; track r.id) { <th><span class="swatch" [style.background]="r.color"></span>{{ r.label }}</th> }
                  </tr>
                </thead>
                <tbody>
                  @for (row of cmp.rows; track row.segment.i0) {
                    <tr>
                      <td>
                        <b>{{ segLabel(row.segment) }}</b>
                        <span class="muted">km {{ num(row.segment.from / 1000, 1) }} → {{ num(row.segment.to / 1000, 1) }}{{ gradeLabel(row.segment) }}</span>
                      </td>
                      @for (r of row.runners; track $index; let k = $index) {
                        <td>
                          <b class="mono">{{ r.time != null ? clock(r.time) : '–' }}</b>
                          <span class="muted mono">{{ pace(r.gap) }} ajustée{{ r.hr ? ' · ' + r.hr + ' bpm' : '' }}</span>
                          @if (k > 0 && row.delta[k] != null) {
                            <span class="delta" [class.good]="row.delta[k]! >= 1" [class.bad]="row.delta[k]! <= -1">{{ deltaWords(row.delta[k]!) }}</span>
                            @if (row.verdict[k]; as v) { <span class="muted small">{{ verdictWords(v) }}</span> }
                          }
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (notCompared()) { <p class="muted small">{{ notCompared() }}</p> }
          </section>
        } @else if (selected().length && loading()) {
          <p class="muted">Chargement des tracés…</p>
        } @else if (notCompared()) {
          <p class="muted">{{ notCompared() }}</p>
        }
      }
    } @else {
      <div class="card">
        <p>Cette sortie n’existe pas (ou plus) dans tes données.</p>
        <a class="btn" routerLink="/journal">Ouvrir le journal</a>
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 1.25rem; }
    .back {
      justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem;
      padding: 0 0.4rem 0 0; border: none; background: none; color: var(--accent-text); font: 600 0.95rem var(--font-body); cursor: pointer;
    }
    h2 { margin: 0; font-size: var(--fs-base); }
    .card { display: grid; gap: 0.8rem; }
    .head { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; flex-wrap: wrap; }
    .intro { margin: 0; font-size: var(--fs-m); }
    .mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    .small { font-size: var(--fs-s); }
    .swatch { display: inline-block; width: 0.7rem; height: 0.7rem; border-radius: 50%; flex: none; margin-right: 0.35rem; vertical-align: -0.05rem; }
    .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; }
    .list li { display: flex; align-items: center; gap: 0.5rem; border: 1px solid var(--border); border-radius: var(--radius-s); padding: 0.45rem 0.6rem; }
    .list li.on { border-color: var(--accent); background: var(--accent-soft); }
    .list li.empty { border-style: dashed; }
    .list label { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.8rem; cursor: pointer; min-height: 36px; }
    .list input[type='checkbox'] { width: 1.1rem; height: 1.1rem; accent-color: var(--accent-fill); }
    .what { display: grid; flex: 1 1 12rem; min-width: 0; }
    .what .muted { font-size: var(--fs-s); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fig { font-size: var(--fs-m); }
    .tags { display: flex; flex-wrap: wrap; gap: 0.3rem; }
    .tag { font-size: var(--fs-xs); padding: 0.1rem 0.45rem; border-radius: 6px; background: var(--surface-2); color: var(--text-secondary); }
    .import { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.9rem; font-size: var(--fs-s); }
    .import label { cursor: pointer; }
    .error { margin: 0; color: var(--critical-text); font-size: var(--fs-m); }
    .note { margin: 0; font-size: var(--fs-m); }
    .computing { display: flex; align-items: center; gap: 0.5rem; margin: 0; }
    .computing app-icon { animation: compare-spin 1.2s linear infinite; }
    @keyframes compare-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .computing app-icon { animation: none; opacity: 0.6; } }
    .legend { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; font-size: var(--fs-m); }
    .legend li { display: flex; align-items: center; flex-wrap: wrap; gap: 0.2rem 0.5rem; min-width: 0; }
    app-route-map { --map-h: 340px; }
    @media (max-width: 800px) { app-route-map { --map-h: 260px; } }
    .profile { position: relative; height: 90px; }
    .profile svg { width: 100%; height: 100%; display: block; }
    .profile .area { fill: color-mix(in srgb, var(--text-muted) 16%, transparent); stroke: none; }
    .profile .line { fill: none; stroke: var(--text-muted); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
    .pdot { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; border: 2px solid var(--surface-1); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem 0.9rem; }
    .controls input[type='range'] { flex: 1 1 12rem; accent-color: var(--accent-fill); min-height: 32px; }
    .tops { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.8rem; }
    .tops div { display: grid; gap: 0.2rem; font-size: var(--fs-m); }
    .label { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .label.good, .delta.good { color: var(--good-text); }
    .label.bad, .delta.bad { color: var(--bad); }
    .seg-map { --map-h: 280px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-m); }
    th, td { text-align: left; vertical-align: top; padding: 0.45rem 0.6rem; border-bottom: 1px solid var(--border); }
    th { font-size: var(--fs-xs); color: var(--text-secondary); white-space: nowrap; }
    td { min-width: 8.5rem; }
    td > * { display: block; }
    td .muted { font-size: var(--fs-s); }
    .delta { font-weight: 700; font-family: var(--font-mono); }
  `,
})
export class ComparePage {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly location = inject(Location);
  protected readonly compare = inject(CompareService);
  private readonly friends = inject(FriendsService);
  private readonly local = inject(LocalService);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);
  protected readonly num = num;
  protected readonly clock = clock;
  protected readonly pace = pace;
  protected readonly max = MAX_SELECTED;
  protected readonly speeds = [10, 60] as const;
  protected readonly reduced = prefersReducedMotion();

  protected readonly racesOnly = signal(false);
  /** Passages affichés : tous, les miens, ceux de mes amis */
  protected readonly source = signal<'all' | 'mine' | 'friends'>('all');
  protected readonly portions = signal(false);
  protected readonly selected = signal<string[]>([]);
  protected readonly importError = signal<string | null>(null);
  private readonly imported = signal<ImportedTrack[]>([]);
  /** Courses partagées par mes amis qui partent près de ce parcours (téléchargées au besoin) */
  protected readonly friendTracks = signal<FriendTrack[]>([]);
  private readonly friendCache = new Map<string, FriendTrack | null>();
  private friendIndex: FriendTraces[] | null = null;
  private friendsAsked = false;
  /** Chronologies chargées (null : la sortie n'en a pas) */
  private readonly timelines = signal<Map<string, TimelinePoint[] | null>>(new Map());
  protected readonly refTimeline = signal<TimelinePoint[] | null | undefined>(undefined);
  protected readonly loading = signal(false);
  private refId: string | null = null;
  /** Calcul en cours sur l'appareil (local-first) : les chronologies manquantes vont peut-être arriver */
  protected readonly computing = computed(() => LOCAL_MODE && (this.local.upgrading() || this.local.busy()));

  protected readonly activity = computed(() => {
    const id = this.params()?.get('id');
    return this.store.activities().find((a) => a.id === id) ?? null;
  });
  protected readonly routesReady = computed(() => this.store.routes() != null);

  /**
   * Passages proposés : mêmes parcours, plus les portions communes si le filtre est mis, ou d'office quand aucune
   * autre sortie ne suit tout le parcours (édition unique d'une course, longue sortie).
   */
  private readonly found = computed<{ list: CourseMatch[]; auto: boolean }>(() => {
    const a = this.activity();
    const routes = this.store.routes();
    if (!a || !routes?.[a.id]) return { list: [], auto: false };
    const ref: CourseTrack = { id: a.id, distanceKm: a.distanceKm, route: decodePolyline(routes[a.id]) };
    const asked = this.portions();
    const list = this.scan(a, ref, routes, asked);
    if (asked || list.length) return { list, auto: false };
    const parts = this.scan(a, ref, routes, true);
    return { list: parts, auto: parts.length > 0 };
  });
  private readonly matches = computed(() => this.found().list);
  protected readonly autoPortions = computed(() => this.found().auto);

  /** Tracé de chaque sortie (routes.json), décodé seulement pour celles qui passent le préfiltre */
  private scan(a: Activity, ref: CourseTrack, routes: Record<string, string>, portions: boolean): CourseMatch[] {
    const start = ref.route[0];
    const cos = Math.cos((start[0] * Math.PI) / 180);
    const candidates: CourseTrack[] = [];
    for (const b of this.store.activities()) {
      const poly = routes[b.id];
      if (b.id === a.id || !poly) continue;
      const longest = Math.max(a.distanceKm, b.distanceKm);
      const closeDistance = Math.abs(b.distanceKm - a.distanceKm) <= distanceTolerance(longest) * longest;
      // Écart des départs (km) : plus de 30 km, pas le même parcours ; plus que les deux distances réunies, aucune portion possible
      const apart = b.lat != null && b.lon != null ? Math.hypot(b.lat - start[0], (b.lon - start[1]) * cos) * 111 : 0;
      if (portions ? apart > a.distanceKm + b.distanceKm : !closeDistance || apart > 30) continue;
      candidates.push({ id: b.id, distanceKm: b.distanceKm, route: decodePolyline(poly) });
    }
    return findSameCourse(ref, candidates, { portions });
  }

  /** Fichiers importés ou gardés, rattachés au parcours de cette sortie */
  private readonly importMatches = computed(() => {
    const ref = this.refTimeline();
    const a = this.activity();
    const out = new Map<string, CourseMatch | null>();
    if (!ref || !a) return out;
    const refRoute = latLonOf(ref).filter((_, i) => i % 4 === 0);
    for (const t of [...this.compare.kept(), ...this.imported(), ...this.friendTracks()]) {
      const route = latLonOf(t.timeline).filter((_, i) => i % 4 === 0);
      const mean = sameCourse({ id: a.id, distanceKm: a.distanceKm, route: refRoute }, { id: t.id, distanceKm: t.distanceKm, route });
      if (mean != null) out.set(t.id, { id: t.id, kind: 'same', meanDistance: Math.round(mean), similarity: 1 - mean / 100 });
      else {
        const portion = commonPortion(refRoute, route);
        out.set(t.id, portion ? { id: t.id, kind: 'portion', meanDistance: 40, similarity: 0, portion } : null);
      }
    }
    return out;
  });

  private readonly candidates = computed<Candidate[]>(() => {
    const byId = new Map(this.store.activities().map((x) => [x.id, x]));
    const types = this.sci.types();
    const out: Candidate[] = [];
    for (const m of this.matches()) {
      const b = byId.get(m.id);
      if (!b) continue;
      out.push({
        id: b.id, label: shortDate.format(parseDay(b.date)), name: b.name, date: b.date, durationSec: b.durationSec, distanceKm: b.distanceKm,
        activity: b, imported: null, friend: null, match: m, race: types.get(b.id) === 'race', temp: b.weather?.temp ?? null,
        standardSec: this.sci.conditions(b)?.standardSec ?? null,
      });
    }
    const im = this.importMatches();
    for (const t of [...this.compare.kept(), ...this.imported()]) {
      out.push({
        id: t.id, label: t.name, name: im.get(t.id) ? 'Fichier importé' : 'Fichier importé · parcours différent', date: null,
        durationSec: t.durationSec, distanceKm: t.distanceKm, activity: null, imported: t, friend: null, match: im.get(t.id) ?? null,
        race: false, temp: null, standardSec: null,
      });
    }
    // Courses partagées par mes amis : seulement celles qui suivent ce parcours (ou en partagent une portion)
    for (const t of this.friendTracks()) {
      const match = im.get(t.id);
      if (!match) continue;
      out.push({
        id: t.id, label: t.friend, name: `${t.event} · ${shortDate.format(parseDay(t.date))}`, date: t.date,
        durationSec: t.durationSec, distanceKm: t.distanceKm, activity: null, imported: t, friend: t.friend, match,
        race: true, temp: null, standardSec: null,
      });
    }
    return out;
  });

  protected readonly shown = computed(() => {
    const sel = new Set(this.selected());
    const source = this.source();
    return this.candidates().filter(
      (c) => (!this.racesOnly() || c.race || c.imported || sel.has(c.id)) && (source === 'all' || (source === 'friends') === !!c.friend || sel.has(c.id)),
    )
      // Du plus récent au plus ancien ; les fichiers importés, sans date, en tête
      .sort((a, b) => (b.date ?? '9999').localeCompare(a.date ?? '9999'));
  });
  /** Bout du parcours (m, le long du tracé) commun aux passages cochés, d'après leurs portions communes */
  private readonly selectedSpan = computed<[number, number] | null>(() => {
    const byId = new Map(this.candidates().map((c) => [c.id, c]));
    let span: [number, number] | null = null;
    for (const id of this.selected()) {
      const p = byId.get(id)?.match?.portion;
      const r: [number, number] = p ? [p.refFrom, p.refTo] : [0, Infinity];
      const next: [number, number] = span ? [Math.max(span[0], r[0]), Math.min(span[1], r[1])] : r;
      if (next[1] - next[0] >= 1000) span = next;
    }
    return span;
  });
  /** Portion commune qui ne recouperait pas (1 km au moins) celle des passages déjà cochés */
  protected elsewhere(c: Candidate): boolean {
    const span = this.selectedSpan();
    const p = c.match?.portion;
    if (!span || !p || this.isSelected(c.id)) return false;
    return Math.min(span[1], p.refTo) - Math.max(span[0], p.refFrom) < 1000;
  }
  protected readonly hasFriends = computed(() => this.candidates().some((c) => c.friend));
  protected readonly countLabel = computed(() => {
    const n = this.matches().filter((m) => m.kind === 'same').length;
    return n ? `${n} autre${n > 1 ? 's' : ''} passage${n > 1 ? 's' : ''} sur ce parcours` : '';
  });

  /**
   * Passages cochés alignés sur cette sortie, dans l'ordre de la sélection. Partie comparée = bout commun aux passages
   * retenus : un passage dont la partie ne recoupe pas celle des précédents (portions communes à des endroits différents
   * du parcours) est mis à part plutôt que de tout annuler.
   */
  private readonly aligned = computed(() => {
    const ref = this.refTimeline();
    const tls = this.timelines();
    const sel = this.selected();
    const out = { others: [] as { c: Candidate; tl: TimelinePoint[]; al: ReturnType<typeof align> }[], i0: 0, i1: -1, skipped: [] as string[], apart: [] as string[] };
    if (!ref || !sel.length) return out;
    const byId = new Map(this.candidates().map((c) => [c.id, c]));
    for (const id of sel) {
      const c = byId.get(id);
      const tl = c?.imported?.timeline ?? tls.get(id);
      if (!c || !tl) continue;
      const p = c.match?.portion;
      const range: AlignRange | undefined = p ? portionRange(p, ref, tl) : undefined;
      const al = align(ref, tl, range);
      if (al.i1 - al.i0 < 30 || al.meanDistance > 150) {
        out.skipped.push(c.label);
        continue;
      }
      const i0 = out.others.length ? Math.max(out.i0, al.i0) : al.i0;
      const i1 = out.others.length ? Math.min(out.i1, al.i1) : al.i1;
      // Moins de 1 km en commun avec les passages déjà retenus : à part
      if (i1 - i0 < 30 || ref[i1][0] - ref[i0][0] < 1000) {
        out.apart.push(c.label);
        continue;
      }
      out.others.push({ c, tl, al });
      out.i0 = i0;
      out.i1 = i1;
    }
    return out;
  });

  /** Passages cochés mais pas comparés, en mots (aussi quand aucun ne l'est) */
  protected readonly notCompared = computed(() => {
    const { skipped, apart } = this.aligned();
    const words: string[] = [];
    if (skipped.length) words.push(`${skipped.join(', ')} (tracé trop éloigné de celui-ci)`);
    if (apart.length) words.push(`${apart.join(', ')} (portion commune ailleurs sur le parcours que celle des autres passages cochés : décoche-les pour le comparer)`);
    return words.length ? `Non comparé : ${words.join(' ; ')}.` : '';
  });

  /** Cette sortie, puis les passages cochés, dans l'ordre de la sélection */
  protected readonly comparison = computed<Comparison | null>(() => {
    const ref = this.refTimeline();
    const a = this.activity();
    const { others, i0, i1 } = this.aligned();
    if (!ref || !a || !others.length) return null;
    const self = selfSeries(ref);
    const runners: Runner[] = [
      { id: a.id, label: 'Cette sortie', color: C.s1, timeline: ref, series: self, base: ref[i0][1], total: ref[i1][1] - ref[i0][1] },
      ...others.map(({ c, tl, al }, k) => ({
        id: c.id, label: c.label, color: SERIES[k + 1], timeline: tl, series: al as Series, base: al.t[i0]!, total: al.t[i1]! - al.t[i0]!,
      })),
    ];
    const segs = segments(ref, { i0, i1, waypoints: this.waypoints(a) });
    const rows = compareSegments(segs, runners.map((r) => r.series));
    return { ref, i0, i1, runners, segs, rows, top: biggest(rows, 1), portion: others.some((o) => o.c.match?.kind === 'portion') };
  });

  // ---------- fantôme ----------
  protected readonly clockSec = signal(0);
  protected readonly playing = signal(false);
  protected readonly speed = signal<10 | 60>(60);
  protected readonly duration = computed(() => Math.ceil(Math.max(0, ...(this.comparison()?.runners.map((r) => r.total) ?? [0]))));
  private frame = 0;
  private lastFrame = 0;

  /** Position de chaque coureur au temps commun : sur la carte (son propre tracé) et sur la référence (profil) */
  private readonly positions = computed(() => {
    const cmp = this.comparison();
    const t = this.clockSec();
    if (!cmp) return [];
    return cmp.runners.map((r) => {
      const time = r.base + Math.min(t, r.total);
      return { r, at: atTime(r.timeline, time), d: refDistanceAt(cmp.ref, r.series, cmp.i0, cmp.i1, time) };
    });
  });
  protected readonly ghostDots = computed<MapDot[]>(() =>
    this.positions()
      .filter((p) => p.at.lat != null && p.at.lon != null)
      .map((p) => ({ lat: p.at.lat!, lon: p.at.lon!, color: p.r.color, label: p.r.label })),
  );
  protected readonly ghostLines = computed<MapLine[]>(() => {
    const cmp = this.comparison();
    if (!cmp) return [];
    const lines: MapLine[] = [];
    if (cmp.i0 > 0 || cmp.i1 < cmp.ref.length - 1) lines.push({ points: pts(cmp.ref, 0, cmp.ref.length - 1), color: C.neutral, weight: 3, opacity: 0.35 });
    // Les autres d'abord, cette sortie par-dessus
    for (const r of [...cmp.runners].reverse()) {
      const a = indexAtTime(r.timeline, r.base), b = indexAtTime(r.timeline, r.base + r.total);
      lines.push({ points: pts(r.timeline, a, b), color: r.color, weight: 3.5, opacity: 0.8 });
    }
    return lines;
  });
  /** Écart en direct (s) de chaque autre coureur au point où se trouve cette sortie ; positif : il est derrière */
  protected readonly liveGaps = computed<(number | null)[]>(() => {
    const cmp = this.comparison();
    const pos = this.positions();
    if (!cmp || !pos.length) return [];
    const ref = cmp.runners[0];
    const t = Math.min(this.clockSec(), ref.total);
    const d = pos[0].d;
    return cmp.runners.map((r, k) => {
      if (k === 0) return null;
      const passed = seriesAt(cmp.ref, r.series, d);
      return passed == null ? null : Math.round(passed - r.base - t);
    });
  });

  protected readonly profile = computed(() => {
    const cmp = this.comparison();
    if (!cmp) return { line: '', area: '' };
    const { ref, i0, i1 } = cmp;
    const scale = profileScale(ref, i0, i1);
    const step = Math.max(1, Math.floor((i1 - i0) / 400));
    const p: string[] = [];
    for (let i = i0; i <= i1; i += step) p.push(`${scale.x(ref[i][0]).toFixed(1)},${scale.y(ref[i][4]).toFixed(1)}`);
    p.push(`${scale.x(ref[i1][0]).toFixed(1)},${scale.y(ref[i1][4]).toFixed(1)}`);
    return { line: `M${p.join('L')}`, area: `M0,100L${p.join('L')}L1000,100Z` };
  });
  protected readonly profileDots = computed(() => {
    const cmp = this.comparison();
    if (!cmp) return [];
    const scale = profileScale(cmp.ref, cmp.i0, cmp.i1);
    return this.positions().map((p) => {
      const i = Math.min(cmp.i1, indexAt(cmp.ref, p.d));
      return { id: p.r.id, color: p.r.color, x: scale.x(p.d) / 10, y: scale.y(cmp.ref[i][4]) };
    });
  });

  protected readonly gapConfig = computed<ChartConfiguration>(() => {
    const cmp = this.comparison();
    const datasets = (cmp?.runners.slice(1) ?? []).map((r) => ({
      label: r.label,
      data: gapCurve(cmp!.ref, r.series, cmp!.i0, cmp!.i1).map((g) => ({ x: Math.round(g.d / 10) / 100, y: g.gap })),
      borderColor: r.color,
      backgroundColor: alpha(r.color, 0.15),
      pointRadius: 0,
      borderWidth: 2,
      tension: 0.2,
    }));
    return {
      type: 'line',
      data: { datasets },
      options: {
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        scales: {
          x: {
            type: 'linear', min: cmp ? cmp.ref[cmp.i0][0] / 1000 : 0, max: cmp ? cmp.ref[cmp.i1][0] / 1000 : 1,
            title: { display: true, text: 'km' }, ticks: { callback: (v) => num(Number(v), 1) },
          },
          y: { title: { display: true, text: 'avance de cette sortie (s)' }, grid: { color: (c) => (c.tick?.value === 0 ? C.muted : C.border) } },
        },
        plugins: {
          legend: { display: datasets.length > 1 },
          tooltip: { callbacks: { title: (items) => `km ${num(Number(items[0]?.parsed.x), 2)}`, label: (c) => `${c.dataset.label} : ${this.gapWords(Number(c.parsed.y))}` } },
        },
      },
    } as ChartConfiguration;
  });

  protected readonly segmentLines = computed<MapLine[]>(() => {
    const cmp = this.comparison();
    if (!cmp) return [];
    const lines: MapLine[] = [];
    if (cmp.i0 > 0 || cmp.i1 < cmp.ref.length - 1) lines.push({ points: pts(cmp.ref, 0, cmp.ref.length - 1), color: C.neutral, weight: 3, opacity: 0.3 });
    for (const row of cmp.rows) {
      const d = row.delta[1];
      lines.push({ points: pts(cmp.ref, row.segment.i0, row.segment.i1, 1), color: d == null || Math.abs(d) < 1 ? C.neutral : d > 0 ? C.good : C.bad, weight: 5 });
    }
    return lines;
  });

  constructor() {
    usePageTitle(() => (this.activity() ? `Comparer · ${this.activity()!.name || 'Sortie'}` : null));
    this.store.loadRoutes();
    void this.compare.loadKept();
    // Chronologie de cette sortie
    // (relue avec de nouvelles données : synchro, ou recalcul de l'appareil après une mise à jour de l'analyse)
    effect(() => {
      const a = this.activity();
      this.store.data();
      if (!a) return;
      untracked(() => {
        if (a.id !== this.refId) {
          this.refId = a.id;
          this.refTimeline.set(undefined);
          this.selected.set([]);
          this.friendTracks.set([]);
          this.friendsAsked = false;
        } else if (this.refTimeline()) return;
        // Chronologies absentes : redemandées (calculées depuis, peut-être)
        this.timelines.update((m) => new Map([...m].filter(([, tl]) => tl)));
        this.compare.timeline(a.id).then((tl) => this.activity()?.id === a.id && this.refTimeline.set(tl));
      });
    });
    // Courses partagées par mes amis, quand cette sortie a son tracé
    effect(() => {
      const ref = this.refTimeline();
      const a = this.activity();
      if (!ref || !a || !this.friends.available()) return;
      untracked(() => void this.loadFriendTracks(a, ref));
    });
    // Chronologies des passages cochés
    effect(() => {
      const sel = this.selected();
      untracked(() => {
        const missing = sel.filter((id) => !id.startsWith('fichier:') && !id.startsWith('garde:') && !id.startsWith('ami:') && !this.timelines().has(id));
        if (!missing.length) return;
        this.loading.set(true);
        Promise.all(missing.map(async (id) => [id, await this.compare.timeline(id)] as const)).then((loaded) => {
          this.timelines.update((m) => new Map([...m, ...loaded]));
          this.loading.set(false);
        });
      });
    });
    // Nouvelle sélection : le fantôme repart du début
    effect(() => {
      this.comparison();
      untracked(() => {
        this.pause();
        this.clockSec.set(0);
      });
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
  }

  /** Tracés d'amis qui partent près de cette sortie, téléchargés un par un (au plus 24) et mis en cache */
  private async loadFriendTracks(a: Activity, ref: TimelinePoint[]): Promise<void> {
    if (this.friendsAsked) return;
    this.friendsAsked = true;
    if (!this.friends.state()) await this.friends.refresh();
    this.friendIndex ??= await this.friends.allFriendTraces();
    const first = ref.find((p) => p[2] != null && p[3] != null);
    if (!first || this.activity()?.id !== a.id) return;
    const start: [number, number] = [first[2]!, first[3]!];
    const wanted: { friend: FriendTraces; id: string }[] = [];
    for (const f of this.friendIndex) {
      for (const t of f.traces) {
        // Départ plus loin que les deux distances réunies : aucune portion commune possible
        if (distanceM(start, t.start) / 1000 <= a.distanceKm + t.distanceKm) wanted.push({ friend: f, id: t.id });
      }
    }
    const out: FriendTrack[] = [];
    for (const { friend, id } of wanted.slice(0, 24)) {
      const key = `ami:${friend.id}:${id}`;
      if (!this.friendCache.has(key)) {
        const t = await this.friends.friendTrace(friend.id, id);
        this.friendCache.set(
          key,
          t && {
            id: key,
            name: t.event,
            event: t.event,
            date: t.date,
            friend: friend.name,
            distanceKm: t.distanceKm,
            durationSec: t.timeline.at(-1)?.[1] ?? t.officialSec ?? 0,
            timeline: t.timeline.map((p) => [p[0], p[1], p[2], p[3], p[4], null] as TimelinePoint),
          },
        );
      }
      const hit = this.friendCache.get(key);
      if (hit) out.push(hit);
    }
    if (this.activity()?.id !== a.id) return;
    this.friendTracks.set(out);
    // Arrivé depuis la fiche d'un ami (« Comparer avec moi ») : son tracé est déjà coché
    const q = this.query();
    const wantedKey = q?.get('ami') && q.get('trace') ? `ami:${q.get('ami')}:${q.get('trace')}` : null;
    if (wantedKey && out.some((t) => t.id === wantedKey)) {
      if (this.importMatches().get(wantedKey) && !this.selected().includes(wantedKey)) this.toggle(wantedKey);
      else if (!this.importMatches().get(wantedKey)) this.importError.set('Le tracé de cet ami ne suit pas le parcours de cette sortie (ni portion commune de 3 km).');
    }
  }

  protected isSelected(id: string): boolean {
    return this.selected().includes(id);
  }
  protected colorOf(id: string): string {
    const k = this.selected().indexOf(id);
    return k < 0 ? 'transparent' : SERIES[k + 1];
  }
  protected toggle(id: string): void {
    this.selected.update((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_SELECTED ? s : [...s, id]));
  }

  protected async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.importError.set(null);
    try {
      const t = await this.compare.importFile(file, this.sci.athlete());
      this.imported.update((list) => [...list, t]);
      if (this.importMatches().get(t.id)) this.toggle(t.id);
      else this.importError.set(`${t.name} : ce tracé ne suit pas le parcours de cette sortie (ni portion commune de 3 km).`);
    } catch (err) {
      this.importError.set(`Lecture impossible : ${(err as Error).message}.`);
    }
  }
  protected async keep(t: ImportedTrack): Promise<void> {
    const kept = await this.compare.keep(t);
    this.imported.update((list) => list.filter((x) => x.id !== t.id));
    this.selected.update((s) => s.map((id) => (id === t.id ? kept.id : id)));
  }
  protected async forget(t: ImportedTrack): Promise<void> {
    this.selected.update((s) => s.filter((id) => id !== t.id));
    await this.compare.forget(t);
  }

  protected play(): void {
    if (this.reduced) return;
    if (this.clockSec() >= this.duration()) this.clockSec.set(0);
    this.playing.set(true);
    this.lastFrame = performance.now();
    const tick = (now: number) => {
      const next = this.clockSec() + ((now - this.lastFrame) / 1000) * this.speed();
      this.lastFrame = now;
      if (next >= this.duration()) {
        this.clockSec.set(this.duration());
        this.playing.set(false);
        return;
      }
      this.clockSec.set(next);
      this.frame = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(tick);
  }
  protected pause(): void {
    cancelAnimationFrame(this.frame);
    this.playing.set(false);
  }
  protected seek(e: Event): void {
    this.clockSec.set(Number((e.target as HTMLInputElement).value));
  }

  protected when(a: Activity): string {
    const d = longDate.format(parseDay(a.date));
    return d.charAt(0).toUpperCase() + d.slice(1);
  }
  protected portionLabel(m: CourseMatch): string {
    const p = m.portion!;
    return `portion commune de ${num((p.refTo - p.refFrom) / 1000, 1)} km`;
  }
  protected segLabel(s: Segment): string {
    const rows = this.comparison()?.rows ?? [];
    const n = rows.filter((r) => r.segment.kind === s.kind && r.segment.i0 <= s.i0).length;
    switch (s.kind) {
      case 'montee': return `Montée ${n}`;
      case 'descente': return `Descente ${n}`;
      case 'plat': return `Plat ${n}`;
      case 'passage': return `Jusqu’à ${s.name}`;
      default: return `km ${num(s.to / 1000, s.to % 1000 ? 1 : 0)}`;
    }
  }
  protected gradeLabel(s: Segment): string {
    if (s.kind === 'montee' || s.kind === 'descente') return ` · ${num(Math.abs(s.grade) * 100, 1)} % · ${s.kind === 'montee' ? '+' + s.up : '−' + s.down} m`;
    return s.up + s.down > 20 ? ` · +${s.up} / −${s.down} m` : '';
  }
  protected deltaWords(d: number): string {
    const v = Math.abs(d) < 60 ? `${num(Math.abs(d))} s` : clock(Math.abs(d));
    return Math.abs(d) < 1 ? 'égal' : d > 0 ? `${v} gagnées` : `${v} perdues`;
  }
  protected gapWords(g: number): string {
    const v = Math.abs(g) < 60 ? `${num(Math.abs(Math.round(g)))} s` : clock(Math.abs(Math.round(g)));
    return Math.abs(g) < 1 ? 'à hauteur' : g > 0 ? `${v} derrière` : `${v} devant`;
  }
  protected verdictWords(v: Verdict): string {
    return VERDICTS[v];
  }

  /** Points de passage du GPX de l'objectif dont cette sortie est la course (?objectif=), ramenés à la distance de la montre */
  private waypoints(a: Activity): { name: string; km: number }[] | undefined {
    const id = this.query()?.get('objectif');
    const goal = id ? this.store.data()?.goals?.find((g) => g.id === id) : null;
    if (!goal) return undefined;
    const scale = a.distanceKm / goal.distanceKm;
    return courseWaypoints(goal).map((w) => ({ name: w.name, km: w.km * scale }));
  }

  protected back(): void {
    this.location.back();
  }
}

/** Points [lat, lon] d'une chronologie entre deux indices, un sur `every` */
function pts(tl: TimelinePoint[], a: number, b: number, every = 3): [number, number][] {
  const out: [number, number][] = [];
  for (let i = a; i <= b; i += every) if (tl[i][2] != null) out.push([tl[i][2]!, tl[i][3]!]);
  if (tl[b]?.[2] != null) out.push([tl[b][2]!, tl[b][3]!]);
  return out;
}

function indexAtTime(tl: TimelinePoint[], t: number): number {
  let i = 0;
  while (i < tl.length - 1 && tl[i][1] < t) i++;
  return i;
}

/** Temps de passage d'une série à la distance `d` de la référence (interpolé) */
function seriesAt(ref: TimelinePoint[], s: Series, d: number): number | null {
  const i = indexAt(ref, d);
  const b = s.t[i];
  if (i === 0 || b == null) return b;
  const a = s.t[i - 1];
  if (a == null) return b;
  const f = (d - ref[i - 1][0]) / Math.max(1e-6, ref[i][0] - ref[i - 1][0]);
  return a + Math.max(0, Math.min(1, f)) * (b - a);
}

/** Échelles du profil : x de 0 à 1 000 sur la partie comparée, y de 0 (haut) à 100 */
function profileScale(ref: TimelinePoint[], i0: number, i1: number) {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) {
    const e = ref[i][4];
    if (e != null) (lo = Math.min(lo, e)), (hi = Math.max(hi, e));
  }
  if (!isFinite(lo)) (lo = 0), (hi = 1);
  // Au moins 40 m de haut : le bruit de l'altimètre sur le plat ne devient pas une scie
  const pad = Math.max(20 - (hi - lo) / 2, (hi - lo) * 0.15);
  const from = ref[i0][0], span = Math.max(1, ref[i1][0] - from);
  return {
    x: (d: number) => ((d - from) / span) * 1000,
    y: (e: number | null) => (e == null ? 60 : 100 - ((e - lo + pad) / (hi - lo + 2 * pad)) * 100),
  };
}
