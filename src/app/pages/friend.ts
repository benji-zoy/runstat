import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ChartConfiguration } from 'chart.js';
import { CardVolume } from '../../engine/social/card';
import type { TraceInfo } from '../../engine/social/trace';
import { DataService } from '../core/data.service';
import { commonYears, compareYear } from '../core/career';
import { FFA_DISTANCE_LABELS } from '../core/ffa';
import { myRunsOnCourse, traceCourse } from '../core/friend-traces';
import { Athlete, FriendWithCard, FriendsService } from '../core/friends.service';
import { clock, day, km, num } from '../core/format';
import { REFERENCE_DISTANCES } from '../core/history';
import { BRANCHES } from '../core/matrix';
import { ProfileService } from '../core/profile.service';
import { parseDay } from '../core/stats';
import { ChartComponent } from '../ui/chart';
import { CoachAccessComponent } from '../ui/coach-access';
import { CoachFollowComponent } from '../ui/coach-follow';
import { IconComponent } from '../ui/icon';
import { ReactionBarComponent } from '../ui/reaction-bar';
import { C, alpha } from '../ui/palette';

interface Row {
  label: string;
  mine: string;
  theirs: string;
  /** Qui est devant : -1 moi, 1 l'ami, 0 personne */
  lead: -1 | 0 | 1;
}

const EFFORT_LABELS: Record<number, string> = { 1000: '1 km', 5000: '5 km', 10000: '10 km', 21097: 'Semi', 42195: 'Marathon' };

/** Club › un ami : sa carte face à la mienne (records, volume, profil), seulement ce qu'il ou elle partage */
@Component({
  selector: 'app-friend',
  imports: [RouterLink, ChartComponent, IconComponent, ReactionBarComponent, CoachAccessComponent, CoachFollowComponent],
  template: `
    <header class="page-head">
      <a class="back" routerLink="/club/amis"><app-icon name="back" />Amis</a>
      <h1>{{ friend()?.name ?? '…' }}</h1>
      @if (friend()?.card?.updatedAt; as u) {
        <p class="muted small">Carte du {{ date(u) }} · face à tes propres données (toutes, même celles que tu ne partages pas : elles restent sur ton écran)</p>
      }
    </header>
    @if (missing()) {
      <p class="card muted">Cette personne n’est pas (ou plus) dans tes amis.</p>
    } @else if (friend(); as f) {
      @if (athlete(); as a) {
        <app-coach-follow [athlete]="a" />
      }
      @if (!f.card) {
        <p class="card muted">{{ f.name }} ne partage rien pour l’instant.</p>
      } @else {
        @if (f.card.records) {
          <section class="card">
            <h2>Records et chronos</h2>
            @if (f.card.records.level) {
              <p class="muted small">Niveau FFA acquis : {{ f.card.records.level }}{{ mine()?.records?.level ? ' · le tien : ' + mine()!.records!.level : '' }}</p>
            }
            @for (block of recordBlocks(); track block.title) {
              @if (block.rows.length) {
                <h3>{{ block.title }}</h3>
                <table class="vs">
                  <thead><tr><th></th><th>Toi</th><th>{{ f.name }}</th></tr></thead>
                  <tbody>
                    @for (r of block.rows; track r.label) {
                      <tr>
                        <th scope="row">{{ r.label }}</th>
                        <td [class.lead]="r.lead === -1">{{ r.mine }}</td>
                        <td [class.lead]="r.lead === 1">{{ r.theirs }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
            }
          </section>
        }
        @if (f.card.volume; as v) {
          <section class="card">
            <h2>Volume</h2>
            <dl class="stats">
              <div><dt>4 dernières semaines</dt><dd>{{ last4(mineVolume()) }} <small>toi</small></dd><dd>{{ last4(v) }} <small>{{ f.name }}</small></dd></div>
              <div><dt>Sur un an</dt><dd>{{ year(mineVolume()) }} <small>toi</small></dd><dd>{{ year(v) }} <small>{{ f.name }}</small></dd></div>
              <div><dt>Série de semaines</dt><dd>{{ mineVolume()?.streakWeeks ?? '–' }} <small>toi</small></dd><dd>{{ v.streakWeeks }} <small>{{ f.name }}</small></dd></div>
            </dl>
            <app-chart [label]="'Kilomètres par semaine, toi et ' + f.name" [config]="weeksChart()" />
          </section>
        }
        @if (f.card.matrix) {
          <section class="card">
            <h2>Profil coureur</h2>
            <p class="muted small">Chaque branche est notée par rapport à l’historique de chacun (100 = meilleur niveau de la
              personne) : elle compare des formes, pas des niveaux.</p>
            <app-chart [label]="'Profil coureur, toi et ' + f.name" [config]="radar()" />
          </section>
        }
      }
      @if (f.card?.career; as theirCareer) {
        <section class="card">
          <h2>À ancienneté égale</h2>
          @if (years().length) {
            <p class="muted small">Chaque année de pratique court de la première sortie de chacun à un an plus tard : compare ta deuxième année à la sienne, quelle que soit la date.
              {{ f.name }} partage seulement les rangs, jamais les dates.</p>
            <div class="seg" role="group" aria-label="Année de pratique">
              @for (n of years(); track n) {
                <button type="button" [class.active]="year_() === n" (click)="pickYear(n)">Année {{ n }}{{ isPartial(n) ? ' (en cours)' : '' }}</button>
              }
            </div>
            @for (block of careerBlocks(); track block.title) {
              <h3>{{ block.title }}</h3>
              <table class="vs">
                <thead><tr><th></th><th>Toi</th><th>{{ f.name }}</th></tr></thead>
                <tbody>
                  @for (r of block.rows; track r.label) {
                    <tr>
                      <th scope="row">{{ r.label }}</th>
                      <td [class.lead]="r.lead === -1">{{ r.mine }}</td>
                      <td [class.lead]="r.lead === 1">{{ r.theirs }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          } @else {
            <p class="muted small">Pas d’année de pratique en commun : il faut au moins une sortie chacun, et que {{ f.name }} partage son ancienneté.</p>
          }
        </section>
      }
      @if (traces().length) {
        <section class="card">
          <h2>Ses courses partagées</h2>
          <p class="muted small">Le tracé entier, sans fréquence cardiaque. « Comparer avec moi » cherche tes sorties sur ce parcours.</p>
          <ul class="shared">
            @for (t of traces(); track t.id) {
              <li>
                <span class="what"><b>{{ t.event }}</b><small class="muted">{{ dateOf(t.date) }} · {{ km(t.distanceKm) }}{{ t.officialSec ? ' · ' + clock(t.officialSec) : '' }}</small></span>
                <app-reaction-bar [to]="friendId" [item]="'trace:' + t.id" [name]="friend()?.name ?? 'cet ami'" />
                <button type="button" class="btn small" (click)="compareWithMe(t)" [disabled]="comparing() === t.id"><app-icon name="compare" />Comparer avec moi</button>
              </li>
            }
          </ul>
          @if (noMatch(); as m) {
            <p class="muted small" role="status">{{ m }}</p>
          }
        </section>
      }
      @if (coachable()) {
        <section class="card">
          <h2>Mon accès coach</h2>
          <app-coach-access [friendId]="friendId" [name]="f.name" />
        </section>
      }
    } @else {
      <p class="muted">Chargement…</p>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; align-content: start; }
    :host > .card, :host > section.card { margin: 0; }
    .seg { flex-wrap: wrap; margin: 0.5rem 0; }
    .back { display: inline-flex; align-items: center; gap: 0.25rem; color: var(--text-secondary); text-decoration: none; font-size: var(--fs-m); --icon: 0.95rem; }
    h3 { margin: 1rem 0 0.4rem; font-size: var(--fs-m); color: var(--text-secondary); }
    .vs { width: 100%; border-collapse: collapse; font-size: var(--fs-m); }
    .vs th, .vs td { padding: 0.35rem 0.5rem; text-align: right; border-top: 1px solid var(--border); }
    .vs thead th { border-top: 0; color: var(--text-muted); font-weight: 600; font-size: var(--fs-s); }
    .vs th[scope='row'] { text-align: left; font-weight: 600; }
    .vs td { font-family: var(--font-mono); }
    .vs td.lead { color: var(--accent-text); font-weight: 700; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.75rem; margin: 0.5rem 0 1rem; }
    .stats dt { color: var(--text-muted); font-size: var(--fs-s); }
    .stats dd { margin: 0; font: 600 1rem var(--font-mono); }
    .shared { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; }
    .shared li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.5rem 0; border-top: 1px solid var(--border); }
    .shared li:first-child { border-top: 0; }
    .shared .what { flex: 1 1 12rem; display: flex; flex-direction: column; }
    .stats small { font: 400 var(--fs-xs) var(--font-body); color: var(--text-muted); }
  `,
})
export class FriendPage {
  private readonly friends = inject(FriendsService);
  private readonly profile = inject(ProfileService);
  private readonly store = inject(DataService);
  private readonly router = inject(Router);
  protected friendId = '';
  protected readonly friend = signal<FriendWithCard | null>(null);
  protected readonly athlete = signal<Athlete | null>(null);
  protected readonly coachable = computed(() => !!this.friends.state()?.coach);
  protected readonly missing = signal(false);
  protected readonly traces = signal<TraceInfo[]>([]);
  protected readonly comparing = signal<string | null>(null);
  protected readonly noMatch = signal<string | null>(null);
  protected readonly clock = clock;
  protected readonly km = (v: number) => `${num(v, v % 1 ? 1 : 0)} km`;

  /** Années de pratique que nous avons toutes les deux, et celle qu'on regarde (la dernière complète par défaut) */
  protected readonly years = computed(() => commonYears(this.mine()?.career?.years, this.friend()?.card?.career?.years));
  private readonly pickedYear = signal<number | null>(null);
  protected readonly year_ = computed(() => {
    const ys = this.years();
    const p = this.pickedYear();
    if (p != null && ys.includes(p)) return p;
    const complete = ys.filter((n) => !this.isPartial(n));
    return complete.at(-1) ?? ys.at(-1) ?? 0;
  });
  protected readonly careerBlocks = computed(() => compareYear(this.mine()?.career?.years, this.friend()?.card?.career?.years, this.year_()));
  protected pickYear(n: number): void {
    this.pickedYear.set(n);
  }
  protected isPartial(n: number): boolean {
    return !!this.mine()?.career?.years.find((y) => y.n === n)?.partial || !!this.friend()?.card?.career?.years.find((y) => y.n === n)?.partial;
  }

  /** Mes données complètes, calculées sur l'appareil pour la comparaison (rien n'est envoyé) */
  protected readonly mine = this.friends.fullCard;
  protected readonly mineVolume = computed(() => this.mine()?.volume ?? null);

  protected readonly recordBlocks = computed(() => {
    const t = this.friend()?.card?.records;
    const m = this.mine()?.records;
    if (!t) return [];
    const row = (label: string, a?: number, b?: number): Row => ({
      label,
      mine: a ? clock(a) : '–',
      theirs: b ? clock(b) : '–',
      lead: a && b ? (a < b ? -1 : a > b ? 1 : 0) : 0,
    });
    const dists = (xs: { distM: number }[][]) => [...new Set(xs.flat().map((x) => x.distM))].sort((a, b) => a - b);
    return [
      {
        title: 'Meilleure course',
        rows: dists([t.races, m?.races ?? []]).map((d) =>
          row(FFA_DISTANCE_LABELS[d] ?? km(d / 1000), m?.races.find((x) => x.distM === d)?.sec, t.races.find((x) => x.distM === d)?.sec),
        ),
      },
      {
        title: 'Meilleurs efforts mesurés',
        rows: dists([t.efforts, m?.efforts ?? []]).map((d) =>
          row(EFFORT_LABELS[d] ?? km(d / 1000), m?.efforts.find((x) => x.distM === d)?.sec, t.efforts.find((x) => x.distM === d)?.sec),
        ),
      },
      {
        title: 'Chronos probables aujourd’hui',
        rows: REFERENCE_DISTANCES.filter((d) => t.predicted.some((p) => p.key === d.key)).map((d) =>
          row(d.label, m?.predicted.find((p) => p.key === d.key)?.sec, t.predicted.find((p) => p.key === d.key)?.sec),
        ),
      },
    ];
  });

  protected readonly weeksChart = computed<ChartConfiguration>(() => {
    const theirs = this.friend()?.card?.volume?.weeks.slice(-16) ?? [];
    const mine = new Map((this.mineVolume()?.weeks ?? []).map((w) => [w.w, w.km]));
    return {
      type: 'bar',
      data: {
        labels: theirs.map((w) => day(parseDay(w.w)).replace(/ \d{4}$/, '')),
        datasets: [
          { label: this.profile.name() || 'Toi', data: theirs.map((w) => mine.get(w.w) ?? 0), backgroundColor: C.accent, borderRadius: 3 },
          { label: this.friend()?.name ?? 'Ami', data: theirs.map((w) => w.km), backgroundColor: C.s1, borderRadius: 3 },
        ],
      },
      options: {
        plugins: { legend: { display: true, labels: { color: C.neutral } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} : ${num(Number(c.raw), 1)} km` } } },
        scales: { x: { grid: { display: false }, ticks: { color: C.muted, maxRotation: 0, autoSkip: true } }, y: { grid: { color: C.border }, ticks: { color: C.muted } } },
      },
    };
  });

  protected readonly radar = computed<ChartConfiguration>(() => {
    const t = new Map((this.friend()?.card?.matrix?.branches ?? []).map((b) => [b.id, b.score]));
    const m = new Map((this.mine()?.matrix?.branches ?? []).map((b) => [b.id, b.score]));
    return {
      type: 'radar',
      data: {
        labels: BRANCHES.map((b) => b.label),
        datasets: [
          { label: this.profile.name() || 'Toi', data: BRANCHES.map((b) => m.get(b.id) ?? null), borderColor: C.accent, backgroundColor: alpha(C.accent, 0.15), borderWidth: 2, pointRadius: 3, pointBackgroundColor: C.accent, spanGaps: true },
          { label: this.friend()?.name ?? 'Ami', data: BRANCHES.map((b) => t.get(b.id) ?? null), borderColor: C.s1, backgroundColor: alpha(C.s1, 0.12), borderWidth: 2, pointRadius: 3, pointBackgroundColor: C.s1, spanGaps: true },
        ],
      },
      options: {
        plugins: { legend: { display: true, labels: { color: C.neutral } } },
        scales: {
          r: {
            min: 0,
            max: 100,
            ticks: { stepSize: 25, backdropColor: 'transparent', color: C.muted, font: { size: 12 } },
            grid: { color: C.border },
            angleLines: { color: C.border },
            pointLabels: { color: C.neutral, font: { size: 12, weight: 600 } },
          },
        },
      },
    };
  });

  constructor() {
    const id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
    this.friendId = id;
    void this.friends.friendCard(id).then((f) => (f ? this.friend.set(f) : this.missing.set(true)));
    void this.friends.athlete(id).then((a) => this.athlete.set(a));
    void this.friends.friendTraces(id).then((r) => r && this.traces.set(r.traces));
    this.store.loadRoutes();
  }

  protected date(iso: string): string {
    return day(new Date(iso));
  }

  protected dateOf(d: string): string {
    return day(parseDay(d));
  }

  /**
   * Cherche mes sorties sur le parcours de cette course (toutes dates) et ouvre Comparer sur la meilleure, le tracé de l'ami déjà
   * coché. Le tracé de l'ami est téléchargé pour l'occasion ; mes sorties restent sur l'appareil.
   */
  protected async compareWithMe(info: TraceInfo): Promise<void> {
    this.noMatch.set(null);
    this.comparing.set(info.id);
    try {
      const routes = this.store.routes();
      const trace = await this.friends.friendTrace(this.friendId, info.id);
      if (!trace || !routes) {
        this.noMatch.set('Tes tracés ne sont pas encore chargés : réessaie dans un instant.');
        return;
      }
      const ref = traceCourse(info.id, trace);
      let found = myRunsOnCourse(ref, this.store.activities(), routes);
      if (!found.length) found = myRunsOnCourse(ref, this.store.activities(), routes, true);
      // La plus ressemblante ; à ressemblance égale, la plus récente
      const best = found.sort((a, b) => a.match.meanDistance - b.match.meanDistance || b.activity.date.localeCompare(a.activity.date))[0];
      if (!best) {
        this.noMatch.set(`Aucune de tes sorties ne suit le parcours de ${info.event}, même en partie.`);
        return;
      }
      await this.router.navigate(['/comparer', best.activity.id], { queryParams: { ami: this.friendId, trace: info.id } });
    } finally {
      this.comparing.set(null);
    }
  }

  protected last4(v: CardVolume | null): string {
    return v ? km(v.weeks.slice(-4).reduce((s, w) => s + w.km, 0)) : '–';
  }

  protected year(v: CardVolume | null): string {
    return v ? km(v.weeks.reduce((s, w) => s + w.km, 0)) : '–';
  }
}
