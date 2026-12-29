import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { monthWindow } from '../../engine/social/challenge';
import { describeItem, formatProgress, standings, succeeded } from '../core/challenges';
import { FriendTraces, FriendWithCard, FriendsService } from '../core/friends.service';
import { DataService } from '../core/data.service';
import { MeService } from '../core/me.service';
import { PeriodService } from '../core/period.service';
import { ProfileService } from '../core/profile.service';
import { ReactionBarComponent } from '../ui/reaction-bar';
import { clock, day, km } from '../core/format';
import { LOCAL_MODE } from '../core/runtime';
import { addDays, isoDay, parseDay, startOfWeek } from '../core/stats';
import { FFA_DISTANCE_LABELS } from '../core/ffa';
import { IconComponent, IconName } from '../ui/icon';

/** Le Club demande un compte sur un NAS RunStat : ce qu'il faut faire, selon la construction */
@Component({
  selector: 'app-club-unavailable',
  imports: [RouterLink, IconComponent],
  template: `
    <section class="card hero">
      <span class="badge"><app-icon name="users" /></span>
      <div>
        <p class="lead">Les amis passent par un serveur RunStat (le NAS d’un proche) : chacun y a son compte, et ce que vous
          partagez y est gardé.</p>
        @if (store.demo()) {
          <p class="muted small">Le Club n’est pas ouvert avec les données d’exemple : quitte-les pour retrouver tes amis.</p>
        } @else if (local) {
          <p class="muted small">Ouvre ton compte depuis <a routerLink="/moi">Moi</a> › Compte et sauvegarde (lien d’invitation
            reçu du propriétaire du NAS), puis reviens ici.</p>
        } @else if (me.lanLocked()) {
          <p class="muted small">Le Club n’est ouvert que par l’adresse Tailscale du NAS : le réseau local n’a pas
            d’authentification, tout appareil du Wi-Fi pourrait y agir en ton nom.</p>
        } @else {
          <p class="muted small">Ce site n’a pas de comptes (instance à une personne) : les amis n’y sont pas disponibles.</p>
        }
      </div>
    </section>
  `,
  styles: `
    .hero { display: flex; gap: 1rem; align-items: flex-start; margin-top: 1rem; }
    .badge { flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); --icon: 1.4rem; }
    .lead { margin: 0.2rem 0 0.4rem; font-size: var(--fs-base); color: var(--text-primary); }
  `,
})
export class ClubUnavailableComponent {
  protected readonly local = LOCAL_MODE;
  protected readonly me = inject(MeService);
  protected readonly store = inject(DataService);
}

interface FeedItem {
  date: string;
  icon: IconName;
  who: string;
  friendId: string;
  text: string;
  /** Élément encouragé (voir ITEM du moteur), sur le compte de `friendId` */
  item?: string;
}

/** Nouveautés des amis, tirées de leurs cartes : courses et records récents, semaine écoulée, nouvelles amitiés */
export function feedOf(cards: FriendWithCard[], since: Map<string, string>, today: Date, extra: FeedItem[] = []): FeedItem[] {
  const out: FeedItem[] = [...extra];
  const recent = isoDay(addDays(today, -120));
  const lastMonday = isoDay(addDays(startOfWeek(today), -7));
  for (const f of cards) {
    const c = f.card;
    const base = { who: f.name, friendId: f.id };
    const s = since.get(f.id);
    if (s && s.slice(0, 10) >= isoDay(addDays(today, -30))) out.push({ ...base, date: s.slice(0, 10), icon: 'users', text: 'Vous êtes amis' });
    if (!c) continue;
    for (const r of c.records?.races ?? [])
      if (r.date >= recent)
        out.push({ ...base, item: `race:${r.distM}:${r.date}`, date: r.date, icon: 'medal', text: `${FFA_DISTANCE_LABELS[r.distM] ?? km(r.distM / 1000)} en ${clock(r.sec)}${r.level ? ` (niveau ${r.level})` : ''}` });
    for (const e of c.records?.efforts ?? [])
      if (e.date >= recent) out.push({ ...base, item: `effort:${e.distM}:${e.date}`, date: e.date, icon: 'star', text: `Meilleur ${FFA_DISTANCE_LABELS[e.distM]?.toLowerCase() ?? km(e.distM / 1000)} : ${clock(e.sec)}` });
    const w = c.volume?.weeks.find((x) => x.w === lastMonday);
    if (w?.runs)
      out.push({ ...base, item: `week:${lastMonday}`, date: isoDay(addDays(parseDay(lastMonday), 6)), icon: 'calendar', text: `${km(w.km)} la semaine dernière, en ${w.runs} sortie${w.runs > 1 ? 's' : ''}` });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60);
}

/** Club : Fil (nouveautés des amis) et Défis (bientôt) */
@Component({
  selector: 'app-club',
  imports: [RouterLink, IconComponent, ClubUnavailableComponent, ReactionBarComponent],
  template: `
    <header class="page-head"><h1>Fil</h1></header>
    @if (friends.available() && monthLine(); as line) {
      <a class="card month" routerLink="/club/defis"><app-icon name="trophy" /><span>{{ line }}</span><app-icon name="arrow" /></a>
    }
    @if (recentReactions().length) {
      <section class="card">
        <h2>Ils t’ont encouragé</h2>
        <ul class="got">
          @for (r of recentReactions(); track $index) {
            <li><app-icon [name]="r.kind" /><span><b>{{ r.name }}</b> a encouragé {{ describe(r.item) }}</span><small class="muted">{{ date(r.at.slice(0, 10)) }}</small></li>
          }
        </ul>
      </section>
    }
    @if (!friends.available()) {
      <app-club-unavailable />
    } @else if (friends.state()?.friends?.length === 0) {
      <section class="card hero">
        <span class="badge"><app-icon name="users" /></span>
        <div>
          <p class="lead">Ici, les nouveautés de tes amis : leurs courses, leurs records, leur semaine.</p>
          <p class="muted small"><a routerLink="/club/amis">Ajoute un ami</a> avec son code ou son QR code pour commencer.</p>
        </div>
      </section>
    } @else if (feed(); as items) {
      @if (items.length) {
        <ol class="feed">
          @for (it of items; track $index) {
            <li class="card">
              <span class="badge small"><app-icon [name]="it.icon" /></span>
              <span class="txt">
                <span><a [routerLink]="['/club/amis', it.friendId]"><b>{{ it.who }}</b></a> · {{ it.text }}</span>
                <small class="muted">{{ date(it.date) }}</small>
              </span>
              @if (it.item) {
                <app-reaction-bar [to]="it.friendId" [item]="it.item" [name]="it.who" />
              }
            </li>
          }
        </ol>
      } @else {
        <p class="muted">Rien de neuf chez tes amis ces derniers temps (ou ils ne partagent rien encore).</p>
      }
    } @else {
      <p class="muted">Chargement…</p>
    }
  `,
  styles: `
    :host { display: block; }
    .hero { display: flex; gap: 1rem; align-items: flex-start; margin-top: 1rem; }
    .badge { flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); --icon: 1.4rem; }
    .badge.small { width: 2.25rem; height: 2.25rem; --icon: 1.05rem; }
    .lead { margin: 0.2rem 0 0.4rem; font-size: var(--fs-base); color: var(--text-primary); }
    .feed { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.6rem; }
    .feed li { display: flex; gap: 0.8rem; align-items: center; margin: 0; }
    .feed li .txt { flex: 1; }
    .month { display: flex; align-items: center; gap: 0.75rem; margin-top: 1rem; color: inherit; text-decoration: none; --icon: 1.1rem; }
    .month span { flex: 1; }
    .month:hover { color: var(--accent-text); }
    .got { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.4rem; }
    .got li { display: flex; align-items: center; gap: 0.6rem; --icon: 1rem; }
    .got li > span { flex: 1; }
    .got app-icon { color: var(--accent-text); }
    .txt { display: flex; flex-direction: column; gap: 0.1rem; }
    .txt a { color: inherit; text-decoration: none; }
    .txt a:hover b { color: var(--accent-text); }
  `,
})
export class ClubPage {
  protected readonly friends = inject(FriendsService);
  private readonly profile = inject(ProfileService);
  private readonly today = inject(PeriodService).today;
  protected readonly describe = describeItem;
  private readonly traces = signal<FriendTraces[]>([]);

  /** Nouveautés qui ne sont pas dans les cartes : tracés partagés et défis réussis */
  private readonly extra = computed<FeedItem[]>(() => {
    const out: FeedItem[] = [];
    const recent = isoDay(addDays(this.today, -120));
    for (const f of this.traces())
      for (const t of f.traces)
        if (t.date >= recent) out.push({ date: t.date, icon: 'flag', who: f.name, friendId: f.id, text: `a partagé le tracé de ${t.event} (${km(t.distanceKm)})`, item: `trace:${t.id}` });
    const cards = this.friends.cards() ?? [];
    for (const c of this.friends.challenges() ?? []) {
      if (!c.target || c.end < recent) continue;
      for (const m of c.members) {
        const card = cards.find((x) => x.id === m.id)?.card;
        if (m.id !== this.friends.state()?.me.id && succeeded(c, card)) out.push({ date: c.end < isoDay(this.today) ? c.end : isoDay(this.today), icon: 'trophy', who: m.name, friendId: m.id, text: `a réussi le défi « ${c.title} »`, item: `challenge:${c.id}` });
      }
    }
    return out;
  });
  protected readonly feed = computed(() => {
    const cards = this.friends.cards();
    if (!cards) return null;
    const since = new Map((this.friends.state()?.friends ?? []).map((f) => [f.id, f.since]));
    return feedOf(cards, since, this.today, this.extra());
  });
  protected readonly recentReactions = computed(() => [...(this.friends.reactions()?.received ?? [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8));

  /** Ma place au défi du mois (kilomètres), en une phrase */
  protected readonly monthLine = computed(() => {
    const cards = this.friends.cards();
    const me = this.friends.state()?.me;
    if (!cards || !me || !this.friends.state()?.friends.length) return null;
    const w = monthWindow(this.today);
    const people = [{ id: me.id, name: me.name, card: this.friends.fullCard() }, ...cards.map((c) => ({ id: c.id, name: c.name, card: c.card }))];
    const st = standings(people, 'km', w.start, w.end);
    const mine = st.find((s) => s.id === me.id);
    const n = st.filter((s) => s.rank != null).length;
    return mine?.rank ? `Défi du mois : tu es ${mine.rank === 1 ? '1er' : mine.rank + 'e'} sur ${n} en kilomètres (${formatProgress('km', mine.value)})` : 'Défis : le classement du mois et les défis de tes amis';
  });

  constructor() {
    effect(() => {
      if (this.friends.available()) {
        void this.friends.loadCards();
        void this.friends.loadChallenges();
        void this.friends.loadReactions().then(() => this.friends.markSeen());
        void this.friends.allFriendTraces().then((t) => this.traces.set(t));
      }
    });
  }

  protected date(iso: string): string {
    return day(parseDay(iso));
  }
}
