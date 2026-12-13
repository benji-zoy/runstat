import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MAX_CHALLENGE_DAYS, METRICS, monthWindow, type ChallengeInput, type Metric, rank } from '../../engine/social/challenge';
import type { FriendCard } from '../../engine/social/card';
import { BEST_OPTIONS, METRIC_LABELS, formatProgress, metricLabel, standings, succeeded } from '../core/challenges';
import { FFA_DISTANCE_LABELS } from '../core/ffa';
import { FriendsService } from '../core/friends.service';
import { day, num } from '../core/format';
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
 * les records à âge égal. Aucun résultat n'est gardé sur le serveur : chacun calcule depuis les cartes qu'il peut lire.
 */
@Component({
  selector: 'app-challenges',
  imports: [FormsModule, RouterLink, IconComponent, ClubUnavailableComponent],
  template: `
    <header class="page-head"><h1>Défis</h1></header>
    @if (!friends.available()) {
      <app-club-unavailable />
    } @else if (!friends.state()?.friends?.length) {
      <section class="card hero">
        <p class="lead">Les défis se jouent entre amis.</p>
        <p class="muted small"><a routerLink="/club/amis">Ajoute un ami</a> avec son code ou son QR code pour commencer.</p>
      </section>
    } @else {
      <section class="card">
        <div class="head">
          <h2>Défi du mois</h2>
          <div class="seg" role="group" aria-label="Mesure">
            @for (m of metrics; track m) {
              <button type="button" [class.active]="month() === m" (click)="month.set(m)">{{ labels[m] }}</button>
            }
          </div>
        </div>
        <p class="muted small">{{ monthName() }}, d’après les volumes que chacun partage (un ami qui ne partage pas son volume n’apparaît pas au classement).</p>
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
            <label class="field"><span>Titre</span><input name="title" [(ngModel)]="draft.title" maxlength="60" required placeholder="Défi de décembre" /></label>
            <label class="field"><span>Mesure</span>
              <select name="metric" [(ngModel)]="draft.metric">
                @for (m of metrics; track m) { <option [value]="m">{{ labels[m] }}</option> }
                @for (b of bests; track b.value) { <option [value]="b.value">{{ b.label }}</option> }
              </select>
            </label>
            <label class="field"><span>Du</span><input name="start" type="date" [(ngModel)]="draft.start" required /></label>
            <label class="field"><span>Au ({{ max }} jours au plus)</span><input name="end" type="date" [(ngModel)]="draft.end" required /></label>
            @if (!draft.metric.startsWith('best:')) {
              <label class="field"><span>Objectif (facultatif)</span><input name="target" type="number" min="1" step="any" [(ngModel)]="draft.target" /></label>
            }
            <p class="muted small">Tes amis le voient et le rejoignent ; la progression de chacun vient de sa carte (il doit partager {{ draft.metric.startsWith('best:') ? 'ses records' : 'son volume' }}).</p>
            <div class="actions">
              <button type="submit" class="btn primary" [disabled]="friends.loading()">Lancer</button>
              <button type="button" class="btn" (click)="creating.set(false)">Annuler</button>
            </div>
          </form>
        }
        @if (friends.error(); as e) {
          <p class="error small" role="alert">{{ e }}</p>
        }
        @for (c of challenges(); track c.id) {
          <article class="challenge">
            <header>
              <div>
                <b>{{ c.title }}</b>
                <small class="muted">{{ metricLabel(c.metric) }} · {{ dayOf(c.start) }} → {{ dayOf(c.end) }} · lancé par {{ c.owner === meId() ? 'toi' : c.ownerName }}{{ c.target ? ' · objectif ' + fmt(c.metric, c.target) : '' }}</small>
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
          </article>
        } @empty {
          <p class="muted small">Aucun défi pour l’instant : lance-en un, ou attends qu’un ami en lance.</p>
        }
      </section>

      <section class="card">
        <h2>Records à âge égal</h2>
        <p class="muted small">Le pourcentage du niveau mondial de chaque course, ramené à l’âge de la personne le jour de la course (approximation
          lisse des facteurs d’âge de la WMA) : l’âge de chacun reste chez lui, seul le pourcentage est partagé.</p>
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
    .lead { margin: 0 0 0.3rem; font-size: 1.05rem; color: var(--text-primary); }
    .rank { list-style: none; margin: 0.6rem 0 0; padding: 0; display: grid; }
    .rank li { display: flex; align-items: center; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); }
    .rank li:first-child { border-top: 0; }
    .rank li.me .who { font-weight: 700; color: var(--accent-text); }
    .rank li.none { color: var(--text-muted); }
    .pos { width: 1.6rem; text-align: right; font: 700 0.95rem var(--font-mono); color: var(--text-muted); }
    .who { flex: 1; min-width: 0; }
    .val { font-size: 0.92rem; }
    .tag { font-size: 0.7rem; font-weight: 700; padding: 0.1rem 0.45rem; border-radius: 999px; background: var(--accent-soft); color: var(--accent-text); }
    .challenge { margin-top: 1rem; padding-top: 0.9rem; border-top: 1px solid var(--border); }
    .challenge header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.5rem; }
    .challenge header > div { display: flex; flex-direction: column; gap: 0.15rem; }
    .create { margin: 0.75rem 0; }
    .actions { display: flex; gap: 0.5rem; }
    h3 { margin: 1rem 0 0; font-size: 0.9rem; color: var(--text-secondary); }
    .error { color: var(--bad); }
    .seg { flex-wrap: wrap; }
  `,
})
export class ChallengesPage {
  protected readonly friends = inject(FriendsService);
  private readonly profile = inject(ProfileService);
  private readonly today = inject(PeriodService).today;
  protected readonly metrics = METRICS;
  protected readonly labels = METRIC_LABELS;
  protected readonly bests = BEST_OPTIONS;
  protected readonly max = MAX_CHALLENGE_DAYS;
  protected readonly metricLabel = metricLabel;
  protected readonly num = num;
  protected readonly month = signal<Metric>('km');
  protected readonly creating = signal(false);
  protected draft = { title: '', metric: 'km' as string, start: isoDay(this.today), end: isoDay(addDays(this.today, 29)), target: null as number | null };

  protected readonly meId = computed(() => this.friends.state()?.me.id ?? '');
  /** Moi (toutes mes données, calculées ici) puis mes amis (leurs cartes) */
  private readonly people = computed<Person[]>(() => {
    const cards = this.friends.cards() ?? [];
    return [
      { id: this.meId(), name: this.profile.name() || 'Toi', card: this.friends.fullCard() },
      ...(this.friends.state()?.friends ?? []).map((f) => ({ id: f.id, name: f.name, card: cards.find((c) => c.id === f.id)?.card })),
    ];
  });
  protected readonly challenges = computed(() => this.friends.challenges() ?? []);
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
  }

  protected fmt = formatProgress;
  protected dayOf(d: string): string {
    return day(parseDay(d));
  }
  protected joined(c: { members: { id: string }[] }): boolean {
    return c.members.some((m) => m.id === this.meId());
  }
  protected challengeStandings(c: { metric: Metric; start: string; end: string; members: { id: string; name: string }[] }) {
    const people = c.members.map((m) => this.people().find((p) => p.id === m.id) ?? { id: m.id, name: m.name, card: undefined });
    return standings(people, c.metric, c.start, c.end);
  }
  protected won(c: { metric: Metric; start: string; end: string; target?: number }, id: string): boolean {
    return succeeded(c, this.people().find((p) => p.id === id)?.card);
  }

  protected async create(): Promise<void> {
    const input: ChallengeInput = { title: this.draft.title, metric: this.draft.metric as Metric, start: this.draft.start, end: this.draft.end };
    if (this.draft.target && !input.metric.startsWith('best:')) input.target = Number(this.draft.target);
    if (await this.friends.createChallenge(input)) {
      this.creating.set(false);
      this.draft = { ...this.draft, title: '', target: null };
    }
  }

  protected remove(id: string, title: string): void {
    if (confirm(`Supprimer le défi « ${title} » ?`)) void this.friends.deleteChallenge(id);
  }
}
