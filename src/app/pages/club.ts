import { Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { FriendWithCard, FriendsService } from '../core/friends.service';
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
        @if (local) {
          <p class="muted small">Ouvre ton compte depuis <a routerLink="/moi">Moi</a> › Compte et sauvegarde (lien d’invitation
            reçu du propriétaire du NAS), puis reviens ici.</p>
        } @else {
          <p class="muted small">Ce site n’a pas de comptes (instance à une personne) : les amis n’y sont pas disponibles.</p>
        }
      </div>
    </section>
  `,
  styles: `
    .hero { display: flex; gap: 1rem; align-items: flex-start; margin-top: 1rem; }
    .badge { flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); --icon: 1.4rem; }
    .lead { margin: 0.2rem 0 0.4rem; font-size: 1.02rem; color: var(--text-primary); }
  `,
})
export class ClubUnavailableComponent {
  protected readonly local = LOCAL_MODE;
}

interface FeedItem {
  date: string;
  icon: IconName;
  who: string;
  friendId: string;
  text: string;
}

/** Nouveautés des amis, tirées de leurs cartes : courses et records récents, semaine écoulée, nouvelles amitiés */
export function feedOf(cards: FriendWithCard[], since: Map<string, string>, today: Date): FeedItem[] {
  const out: FeedItem[] = [];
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
        out.push({ ...base, date: r.date, icon: 'medal', text: `${FFA_DISTANCE_LABELS[r.distM] ?? km(r.distM / 1000)} en ${clock(r.sec)}${r.level ? ` (niveau ${r.level})` : ''}` });
    for (const e of c.records?.efforts ?? [])
      if (e.date >= recent) out.push({ ...base, date: e.date, icon: 'star', text: `Meilleur ${FFA_DISTANCE_LABELS[e.distM]?.toLowerCase() ?? km(e.distM / 1000)} : ${clock(e.sec)}` });
    const w = c.volume?.weeks.find((x) => x.w === lastMonday);
    if (w?.runs)
      out.push({ ...base, date: isoDay(addDays(parseDay(lastMonday), 6)), icon: 'calendar', text: `${km(w.km)} la semaine dernière, en ${w.runs} sortie${w.runs > 1 ? 's' : ''}` });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60);
}

/** Club : Fil (nouveautés des amis) et Défis (bientôt) */
@Component({
  selector: 'app-club',
  imports: [RouterLink, IconComponent, ClubUnavailableComponent],
  template: `
    @if (part() === 'defis') {
      <header class="page-head"><h1>Défis</h1></header>
      <section class="card hero">
        <span class="badge"><app-icon name="trophy" /></span>
        <div>
          <p class="lead">Un peu d’émulation entre amis, sans rien changer à ton entraînement.</p>
          <p class="muted small">Bientôt : défi du mois (kilomètres, dénivelé, heures, jours courus), défis lancés par un ami,
            records ramenés à l’âge égal.</p>
        </div>
      </section>
    } @else {
      <header class="page-head"><h1>Fil</h1></header>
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
              </li>
            }
          </ol>
        } @else {
          <p class="muted">Rien de neuf chez tes amis ces derniers temps (ou ils ne partagent rien encore).</p>
        }
      } @else {
        <p class="muted">Chargement…</p>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .hero { display: flex; gap: 1rem; align-items: flex-start; margin-top: 1rem; }
    .badge { flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); --icon: 1.4rem; }
    .badge.small { width: 2.25rem; height: 2.25rem; --icon: 1.05rem; }
    .lead { margin: 0.2rem 0 0.4rem; font-size: 1.05rem; color: var(--text-primary); }
    .feed { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.6rem; }
    .feed li { display: flex; gap: 0.8rem; align-items: center; margin: 0; }
    .txt { display: flex; flex-direction: column; gap: 0.1rem; }
    .txt a { color: inherit; text-decoration: none; }
    .txt a:hover b { color: var(--accent-text); }
  `,
})
export class ClubPage {
  protected readonly friends = inject(FriendsService);
  protected readonly part = toSignal(inject(ActivatedRoute).data.pipe(map((d) => (d['part'] ?? 'fil') as 'fil' | 'defis')), { initialValue: 'fil' as const });
  protected readonly feed = computed(() => {
    const cards = this.friends.cards();
    if (!cards) return null;
    const since = new Map((this.friends.state()?.friends ?? []).map((f) => [f.id, f.since]));
    return feedOf(cards, since, new Date());
  });

  constructor() {
    effect(() => {
      if (this.part() === 'fil' && this.friends.available()) void this.friends.loadCards();
    });
  }

  protected date(iso: string): string {
    return day(parseDay(iso));
  }
}
