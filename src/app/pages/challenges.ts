import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MAX_CHALLENGE_DAYS, METRICS, monthWindow, type ChallengeInput, type Metric, progressOf, rank } from '../../engine/social/challenge';
import type { FriendCard } from '../../engine/social/card';
import { BEST_OPTIONS, METRIC_LABELS, formatProgress, metricLabel, standings, succeeded, teamProgress } from '../core/challenges';
import { DataService } from '../core/data.service';
import { tripFor } from '../core/equivalences';
import { FFA_DISTANCE_LABELS } from '../core/ffa';
import { FriendsService } from '../core/friends.service';
import { day, km, num } from '../core/format';
import { PeriodService } from '../core/period.service';
import { ProfileService } from '../core/profile.service';
import { addDays, isoDay, parseDay } from '../core/stats';
import { IconComponent } from '../ui/icon';
import { ClubUnavailableComponent } from './club';

interface Person {
  id: string;
  name: string;
  card: FriendCard | null | undefined;
}

/**
 * Club › Défis : le défi du mois (classement entre amis, calculé ici depuis les cartes), les défis lancés par toi ou un ami, et
 * les records à âge égal. Un défi « tous ensemble » additionne les participants, sans rang. Aucun résultat n'est gardé sur le serveur : chacun calcule depuis les cartes qu'il peut lire.
 */
@Component({
  selector: 'app-challenges',
  imports: [FormsModule, RouterLink, IconComponent, ClubUnavailableComponent],
  template: `
    <header class="page-head"><h1>Défis</h1></header>
    @if (!friends.available()) {
      <app-club-unavailable />
    } @else {
      @for (t of teams(); track t.c.id) {
        <section class="team" [attr.aria-label]="t.c.title">
          <div class="goal">
            <h2>{{ t.c.title }}</h2>
            <p class="total"><b>{{ total(t.c.metric, t.p.total) }}</b> / {{ fmt(t.c.metric, t.c.target!) }}</p>
            <div class="bar" role="progressbar" [attr.aria-valuenow]="t.p.pct" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'Avancement de ' + t.c.title"><i [style.width.%]="t.p.pct"></i></div>
            <p>
              @if (!t.p.left) {
                Total atteint, bravo à tous.
              } @else if (t.c.end < todayIso) {
                Défi terminé le {{ dayOf(t.c.end) }} : il restait {{ fmt(t.c.metric, t.p.left) }}.
              } @else {
                Encore {{ fmt(t.c.metric, t.p.left) }} avant le {{ dayOf(t.c.end) }}.
              }
              @if (t.trip; as trip) { Ensemble, vous avez déjà couvert {{ trip.from }} → {{ trip.to }} ({{ km(trip.km) }} à vol d’oiseau). }
            </p>
          </div>
          <div class="card">
            <p class="muted small">Un total à atteindre ensemble, sans classement. {{ metricLabel(t.c.metric) }} · depuis le {{ dayOf(t.c.start) }} · lancé par {{ t.c.owner === meId() ? 'toi' : t.c.ownerName }}</p>
            <ul class="parts">
              @for (s of t.p.parts; track s.id) {
                <li>
                  <span class="avatar" aria-hidden="true">{{ s.name[0] }}</span>
                  <span class="part">
                    <span class="line"><b>{{ s.id === meId() ? 'Toi' : s.name }}</b><span class="mono">{{ fmt(t.c.metric, s.value) }}</span></span>
                    <span class="bar thin" aria-hidden="true"><i [style.width.%]="(s.value / (t.p.parts[0].value || 1)) * 100"></i></span>
                  </span>
                </li>
              }
            </ul>
            @if (t.p.hidden.length || t.c.others || t.p.truncated) {
              <p class="note">
                <b>Total incomplet.</b>
                @if (t.p.hidden.length) { {{ names(t.p.hidden) }} ne {{ t.p.hidden.length > 1 ? 'partagent' : 'partage' }} pas {{ t.p.hidden.length > 1 ? 'leur' : 'son' }} volume. }
                @if (t.c.others) { {{ t.c.others }} participant{{ t.c.others > 1 ? 's ne sont' : ' n’est' }} pas de tes amis : tu ne vois pas {{ t.c.others > 1 ? 'leur' : 'sa' }} part. }
                @if (t.p.truncated) { Les premiers jours du défi ont plus de {{ max }} jours et ne sont plus comptés. }
                D’autres participants peuvent voir un total différent.
              </p>
            }
            @if (joined(t.c) && !friends.share().volume) {
              <p class="note">Tu ne partages pas ton volume : tes amis ne voient pas ta part. <a routerLink="/moi/partage">Choisir ce que je partage</a></p>
            }
          </div>
          @if (joined(t.c)) {
            @if (t.mates.length) {
              <button type="button" class="btn primary wide" [disabled]="cheered(t.c.id, t.mates)" (click)="cheer(t.c.id, t.mates)">
                <app-icon name="heart" />{{ cheered(t.c.id, t.mates) ? 'Groupe encouragé' : 'Encourager le groupe' }}
              </button>
            }
          } @else {
            <button type="button" class="btn primary wide" (click)="friends.joinChallenge(t.c.id)">Rejoindre</button>
          }
          @if (t.c.owner === meId()) {
            <button type="button" class="btn small end" (click)="remove(t.c.id, t.c.title)">Supprimer ce défi</button>
          } @else if (joined(t.c)) {
            <button type="button" class="btn small end" (click)="friends.leaveChallenge(t.c.id)">Quitter ce défi</button>
          }
        </section>
      }

      <section class="card">
        <div class="head">
          <h2>Défi du mois</h2>
          <div class="seg" role="group" aria-label="Mesure">
            @for (m of metrics; track m) {
              <button type="button" [class.active]="month() === m" (click)="month.set(m)">{{ labels[m] }}</button>
            }
          </div>
        </div>
        <p class="muted small">{{ monthName() }}, d’après les volumes que chacun partage (un ami qui ne partage pas son volume n’apparaît pas au classement).
          @if (!hasFriends()) { Sans ami pour l’instant : <a routerLink="/club/amis">ajoute-en un</a> pour te comparer, ou lance un défi pour toi seul. }</p>
        <ol class="rank">
          @for (s of monthStandings(); track s.id) {
            <li [class.me]="s.id === meId()" [class.none]="s.rank == null">
              <span class="pos">{{ s.rank ?? '–' }}</span>
              <span class="who">{{ s.name }}{{ s.id === meId() ? ' (toi)' : '' }}</span>
              <span class="val mono">{{ s.rank == null ? 'ne partage pas son volume' : fmt(month(), s.value) }}</span>
            </li>
          }
        </ol>
      </section>

      <section class="card">
        <div class="head">
          <h2>Défis lancés</h2>
          <button type="button" class="btn small" (click)="creating.set(!creating())"><app-icon name="plus" />Lancer un défi</button>
        </div>
        @if (creating()) {
          <form class="fields create" (ngSubmit)="create()">
            <label class="field"><span>Titre</span><input name="title" [(ngModel)]="draft.title" maxlength="60" required [placeholder]="titleHint" /></label>
            <label class="field"><span>Mesure</span>
              <select name="metric" [(ngModel)]="draft.metric">
                @for (m of metrics; track m) { <option [value]="m">{{ labels[m] }}</option> }
                @for (b of bests; track b.value) { <option [value]="b.value">{{ b.label }}</option> }
              </select>
            </label>
            <label class="field"><span>Du</span><input name="start" type="date" [(ngModel)]="draft.start" required /></label>
            <label class="field"><span>Au ({{ max }} jours au plus)</span><input name="end" type="date" [(ngModel)]="draft.end" required /></label>
            @if (!draft.metric.startsWith('best:')) {
              <label class="field"><span>{{ draft.together ? 'Total à atteindre ensemble' : 'Objectif (facultatif)' }}</span><input name="target" type="number" min="1" step="any" [required]="draft.together" [(ngModel)]="draft.target" /></label>
              <label class="check"><input type="checkbox" name="together" [disabled]="draft.solo" [(ngModel)]="draft.together" /> Tous ensemble : un total à atteindre à plusieurs, sans classement</label>
            }
            <label class="check"><input type="checkbox" name="solo" [disabled]="draft.together && !draft.metric.startsWith('best:')" [(ngModel)]="draft.solo" /> Pour moi seul : personne d’autre ne le voit</label>
            @if (!draft.solo) {
              <p class="muted small">Tes amis le voient et le rejoignent ; la progression de chacun vient de sa carte (il doit partager {{ draft.metric.startsWith('best:') ? 'ses records' : 'son volume' }}).</p>
            }
            <div class="actions">
              <button type="submit" class="btn primary" [disabled]="friends.loading()">Lancer</button>
              <button type="button" class="btn" (click)="creating.set(false)">Annuler</button>
            </div>
          </form>
        }
        @if (friends.error(); as e) {
          <p class="error small" role="alert">{{ e }}</p>
        }
        @for (c of ranked(); track c.id) {
          <article class="challenge">
            <header>
              <div>
                <b>{{ c.title }}</b>
                <small class="muted">{{ metricLabel(c.metric) }} · {{ dayOf(c.start) }} → {{ dayOf(c.end) }} · {{ c.solo ? 'pour toi seul' : 'lancé par ' + (c.owner === meId() ? 'toi' : c.ownerName) }}{{ c.target ? ' · objectif ' + fmt(c.metric, c.target) : '' }}</small>
              </div>
              <span class="btns">
                @if (c.owner === meId()) {
                  <button type="button" class="btn small" (click)="remove(c.id, c.title)">Supprimer</button>
                } @else if (joined(c)) {
                  <button type="button" class="btn small" (click)="friends.leaveChallenge(c.id)">Quitter</button>
                } @else {
                  <button type="button" class="btn small primary" (click)="friends.joinChallenge(c.id)">Rejoindre</button>
                }
              </span>
            </header>
            @if (c.solo) {
              @if (soloProgress(c); as p) {
                <div class="solo">
                  <span class="mono big">{{ fmt(c.metric, p.value) }}</span>
                  @if (p.pct != null) {
                    <div class="bar" role="progressbar" [attr.aria-valuenow]="p.pct" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'Avancement du défi ' + c.title"><i [style.width.%]="p.pct"></i></div>
                    <span class="muted small">{{ p.pct }} % de l’objectif{{ p.left }}</span>
                  }
                </div>
              }
            } @else {
            <ol class="rank">
              @for (s of challengeStandings(c); track s.id) {
                <li [class.me]="s.id === meId()" [class.none]="s.rank == null">
                  <span class="pos">{{ s.rank ?? '–' }}</span>
                  <span class="who">{{ s.name }}{{ s.id === meId() ? ' (toi)' : '' }}</span>
                  <span class="val mono">{{ s.rank == null && s.value == null ? 'carte non visible' : fmt(c.metric, s.value) }}</span>
                  @if (c.target && s.value != null && won(c, s.id)) { <span class="tag">Réussi</span> }
                </li>
              }
            </ol>
            @if (c.others) {
              <p class="muted small">Et {{ c.others }} participant{{ c.others > 1 ? 's' : '' }} qui ne {{ c.others > 1 ? 'sont' : 'est' }} pas de tes amis.</p>
            }
            }
          </article>
        } @empty {
          <p class="muted small">Aucun {{ teams().length ? 'autre ' : '' }}défi pour l’instant : lance-en un, ou attends qu’un ami en lance.</p>
        }
      </section>

      <section class="card">
        <h2>Records à âge égal</h2>
        <p class="muted small">Le pourcentage du niveau mondial de chaque course, ramené à l’âge de la personne le jour de la course (facteurs d’âge
          WMA route 2020) : l’âge de chacun reste chez lui, seul le pourcentage est partagé.</p>
        @if (!hasAge()) {
          <p class="muted small">Renseigne ta date de naissance dans <a routerLink="/moi">Moi</a> › Réglages pour être classé à âge égal.</p>
        }
        @for (d of agedRows(); track d.label) {
          <h3>{{ d.label }}</h3>
          <ol class="rank">
            @for (s of d.rows; track s.id) {
              <li [class.me]="s.id === meId()"><span class="pos">{{ s.rank }}</span><span class="who">{{ s.name }}{{ s.id === meId() ? ' (toi)' : '' }}</span><span class="val mono">{{ num(s.value!, 1) }} %</span></li>
            }
          </ol>
        } @empty {
          <p class="muted small">Pas encore de course de référence partagée avec un âge connu.</p>
        }
      </section>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; }
    .head h2 { margin: 0; }
    .hero { margin-top: 1rem; }
    .lead { margin: 0 0 0.3rem; font-size: var(--fs-base); color: var(--text-primary); }
    .rank { list-style: none; margin: 0.6rem 0 0; padding: 0; display: grid; }
    .rank li { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); }
    .rank li:first-child { border-top: 0; }
    .rank li.me .who { font-weight: 700; color: var(--accent-text); }
    .rank li.none { color: var(--text-muted); }
    .pos { width: 1.6rem; text-align: right; font: 700 0.95rem var(--font-mono); color: var(--text-muted); }
    .who { flex: 1; min-width: 0; }
    .val { font-size: var(--fs-m); }
    .tag { font-size: var(--fs-xs); font-weight: 700; padding: 0.1rem 0.45rem; border-radius: 999px; background: var(--accent-soft); color: var(--accent-text); }
    .challenge { margin-top: 1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
    .challenge header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.5rem; }
    .challenge header > div { display: flex; flex-direction: column; gap: 0.15rem; }
    .create { margin: 0.75rem 0; }
    .actions { display: flex; gap: 0.5rem; }
    h3 { margin: 1rem 0 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .error { color: var(--bad); }
    .seg { flex-wrap: wrap; }
    .check { display: flex; gap: 0.5rem; align-items: center; grid-column: 1 / -1; }
    .team { display: grid; gap: 1rem; }
    .goal { display: grid; gap: 0.75rem; padding: 1.25rem; border-radius: var(--radius-l); background: var(--accent-soft); }
    .goal h2, .goal p { margin: 0; }
    .goal h2 { font-size: var(--fs-l); }
    .goal .total { font: 800 var(--fs-xl) / 1 var(--font-display); font-stretch: var(--display-stretch); color: var(--accent-text); }
    .goal .total b { font-size: clamp(3.2rem, 18vw, 4.6rem); }
    .goal .bar { height: 0.75rem; }
    .parts { list-style: none; margin: 0.75rem 0 0; padding: 0; display: grid; gap: 0.9rem; }
    .parts li { display: flex; align-items: center; gap: 0.75rem; }
    .avatar { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); font-weight: 700; text-transform: uppercase; }
    .part { flex: 1; min-width: 0; display: grid; gap: 0.35rem; }
    .line { display: flex; justify-content: space-between; gap: 0.75rem; }
    .bar.thin { height: 0.4rem; }
    .note { margin: 0.9rem 0 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .btn.wide { justify-content: center; min-height: 3rem; }
    .end { justify-self: end; }
    .solo { display: grid; gap: 0.4rem; margin-top: 0.6rem; }
    .solo .big { font-size: var(--fs-xl); font-weight: 600; }
    .bar { height: 0.55rem; border-radius: 999px; background: var(--surface-3); overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--accent-fill); }
  `,
})
export class ChallengesPage {
  protected readonly friends = inject(FriendsService);
  private readonly profile = inject(ProfileService);
  private readonly store = inject(DataService);
  private readonly today = inject(PeriodService).today;
  protected readonly metrics = METRICS;
  protected readonly labels = METRIC_LABELS;
  protected readonly bests = BEST_OPTIONS;
  protected readonly max = MAX_CHALLENGE_DAYS;
  protected readonly metricLabel = metricLabel;
  protected readonly num = num;
  protected readonly month = signal<Metric>('km');
  protected readonly creating = signal(false);
  private readonly shortMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(this.today);
  protected readonly titleHint = `Défi ${/^[ao]/.test(this.shortMonth) ? 'd’' : 'de '}${this.shortMonth}`;
  protected draft = { title: '', metric: 'km' as string, start: isoDay(this.today), end: isoDay(addDays(this.today, 29)), target: null as number | null, solo: false, together: false };

  protected readonly meId = computed(() => this.friends.state()?.me.id ?? '');
  /** Moi (toutes mes données, calculées ici) puis mes amis (leurs cartes) */
  private readonly people = computed<Person[]>(() => {
    const cards = this.friends.cards() ?? [];
    return [
      { id: this.meId(), name: this.profile.name() || 'Toi', card: this.friends.fullCard() },
      ...(this.friends.state()?.friends ?? []).map((f) => ({ id: f.id, name: f.name, card: cards.find((c) => c.id === f.id)?.card })),
    ];
  });
  protected readonly hasFriends = computed(() => !!this.friends.state()?.friends?.length);
  protected readonly ranked = computed(() => (this.friends.challenges() ?? []).filter((c) => !c.together));
  /** Défis « tous ensemble » : total de ce que je peux lire, trajet équivalent en km, amis à encourager */
  protected readonly teams = computed(() =>
    (this.friends.challenges() ?? [])
      .filter((c) => c.together)
      .map((c) => {
        const p = teamProgress(c, this.membersOf(c), this.today);
        return { c, p, trip: c.metric === 'km' ? tripFor(p.total, this.store.data()?.athlete?.homeCity).done : null, mates: c.members.map((m) => m.id).filter((id) => id !== this.meId()) };
      }),
  );
  protected readonly todayIso = isoDay(this.today);
  protected readonly monthName = computed(() => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(this.today));
  protected readonly monthStandings = computed(() => {
    const w = monthWindow(this.today);
    return standings(this.people(), this.month(), w.start, w.end);
  });
  protected readonly hasAge = computed(() => !!this.friends.fullCard()?.records?.races.some((r) => r.aged != null) || !this.friends.fullCard()?.records?.races.length);
  protected readonly agedRows = computed(() => {
    const dists = new Set<number>();
    for (const p of this.people()) for (const r of p.card?.records?.races ?? []) if (r.aged != null) dists.add(r.distM);
    return [...dists]
      .sort((a, b) => a - b)
      .map((d) => ({
        label: FFA_DISTANCE_LABELS[d] ?? `${d / 1000} km`,
        rows: rank(this.people().map((p) => ({ id: p.id, value: p.card?.records?.races.find((r) => r.distM === d)?.aged ?? null })), 'km')
          .filter((r) => r.rank != null)
          .map((r) => ({ ...r, name: this.people().find((p) => p.id === r.id)!.name })),
      }));
  });

  constructor() {
    void this.friends.loadCards();
    void this.friends.loadChallenges();
    // Depuis « Défier » d'un ami : le formulaire s'ouvre
    const route = inject(ActivatedRoute);
    if (route.snapshot.queryParamMap.has('nouveau')) {
      this.creating.set(true);
      // Le paramètre ne sert qu'une fois : retiré de l'adresse (sinon il suit les liens des onglets)
      void inject(Router).navigate([], { relativeTo: route, queryParams: { nouveau: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  protected fmt = formatProgress;
  protected dayOf(d: string): string {
    return day(parseDay(d));
  }
  protected joined(c: { members: { id: string }[] }): boolean {
    return c.members.some((m) => m.id === this.meId());
  }
  protected challengeStandings(c: { metric: Metric; start: string; end: string; members: { id: string; name: string }[] }) {
    return standings(this.membersOf(c), c.metric, c.start, c.end);
  }
  private membersOf(c: { members: { id: string; name: string }[] }): Person[] {
    return c.members.map((m) => this.people().find((p) => p.id === m.id) ?? { id: m.id, name: m.name, card: undefined });
  }
  protected readonly km = km;
  /** Total sans son unité : elle suit l'objectif, juste à côté */
  protected total(metric: Metric, v: number): string {
    return num(v, metric === 'hours' ? 1 : 0);
  }
  protected names(list: { id: string; name: string }[]): string {
    return new Intl.ListFormat('fr').format(list.map((p) => p.name));
  }
  protected cheered(id: string, mates: string[]): boolean {
    const given = this.friends.reactions()?.given ?? [];
    return mates.every((to) => given.some((g) => g.to === to && g.item === `challenge:${id}`));
  }
  /** « Encourager le groupe » : un encouragement à chaque ami du défi (la réaction existante, une par personne) */
  protected async cheer(id: string, mates: string[]): Promise<void> {
    for (const to of mates) await this.friends.react(to, `challenge:${id}`, 'heart');
  }
  /** Avancement d'un défi pour soi seul : ma valeur, part de l'objectif et ce qu'il reste */
  protected soloProgress(c: { metric: Metric; start: string; end: string; target?: number }): { value: number | null; pct: number | null; left: string } | null {
    const v = progressOf(this.friends.fullCard(), c.metric, c.start, c.end);
    if (v == null) return { value: null, pct: null, left: '' };
    if (!c.target || c.metric.startsWith('best:')) return { value: v, pct: null, left: '' };
    const pct = Math.min(100, Math.round((v / c.target) * 100));
    return { value: v, pct, left: v >= c.target ? ' : réussi' : ` : encore ${formatProgress(c.metric, c.target - v)}` };
  }
  protected won(c: { metric: Metric; start: string; end: string; target?: number }, id: string): boolean {
    return succeeded(c, this.people().find((p) => p.id === id)?.card);
  }

  protected async create(): Promise<void> {
    const input: ChallengeInput = { title: this.draft.title, metric: this.draft.metric as Metric, start: this.draft.start, end: this.draft.end };
    if (this.draft.target && !input.metric.startsWith('best:')) input.target = Number(this.draft.target);
    if (this.draft.solo) input.solo = true;
    else if (this.draft.together && !input.metric.startsWith('best:')) input.together = true;
    if (await this.friends.createChallenge(input)) {
      this.creating.set(false);
      this.draft = { ...this.draft, title: '', target: null, solo: false, together: false };
    }
  }

  protected remove(id: string, title: string): void {
    if (confirm(`Supprimer le défi « ${title} » ?`)) void this.friends.deleteChallenge(id);
  }
}
