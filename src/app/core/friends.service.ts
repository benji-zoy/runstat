import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { FriendCard, NO_SHARE, Share } from '../../engine/social/card';
import type { CoachCard } from '../../engine/social/coach';
import type { Challenge, ChallengeInput, Reaction } from '../../engine/social/challenge';
import { SharedTrace, TraceInfo, TraceMask, maskTimeline, sharedDistanceKm, shareableTimeline } from '../../engine/social/trace';
import { AccountService } from './account.service';
import { buildCoachCard } from './coach';
import { CompareService } from './compare.service';
import { DataService } from './data.service';
import { EntryError } from './entry-error';
import { buildFriendCard } from './friend-card';
import { predictionPoint } from './history';
import { isoDay } from './stats';
import { MeService } from './me.service';
import type { Activity } from './models';
import { PeriodService } from './period.service';
import { LOCAL_MODE } from './runtime';
import { ScienceService } from './science.service';
import { DeclaredRace, traceIdOf } from './shared-trace';

export interface Person {
  id: string;
  name: string;
}
export interface SocialState {
  me: Person & { code: string };
  share: Share;
  card: { updatedAt: string } | null;
  /** Accès coach : ceux que j'ai ouverts (par ami), les amis qui m'en ont ouvert un ; absent d'un serveur plus ancien */
  coach?: { granted: Record<string, { health: boolean }>; athletes: string[]; updatedAt: string | null };
  friends: (Person & { since: string; updatedAt: string | null })[];
  incoming: (Person & { at: string })[];
  outgoing: (Person & { at: string })[];
}
/** Défi vu du client : participants nommés */
/** `others` : participants qui ne sont pas mes amis (le serveur ne donne pas leur nom) */
export type ChallengeView = Omit<Challenge, 'members'> & { ownerName: string; members: Person[]; others?: number };
export interface Reactions {
  given: { to: string; item: string; kind: Reaction }[];
  received: { from: string; name: string; item: string; kind: Reaction; at: string }[];
}
export interface FriendTraces extends Person {
  traces: TraceInfo[];
}
/** Ami qui m'a ouvert un accès coach */
export interface Athlete extends Person {
  health: boolean;
  card: CoachCard | null;
}
export interface FriendWithCard extends Person {
  card: FriendCard | null;
}

const HASH_KEY = 'runstat-carte';
const SEEN_KEY = 'runstat-encouragements-vus';
function readSeen(): string {
  try {
    return localStorage.getItem(SEEN_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * Amis entre comptes du même NAS (scripts/sync/social.mjs) : site du NAS par /api/social (compte de la zone), appli publique
 * par /social avec la session du compte. Publie la carte d'ami (core/friend-card.ts) quand elle change, seulement les
 * parties cochées. Sans compte (appli sans NAS, instance mono-utilisateur) : indisponible.
 */
@Injectable({ providedIn: 'root' })
export class FriendsService {
  private readonly meService = inject(MeService);
  private readonly account = inject(AccountService);
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly compare = inject(CompareService);
  private readonly today = inject(PeriodService).today;

  readonly mode = computed<'nas' | 'account' | null>(() =>
    // Données d'exemple : rien n'est publié à mes amis
    this.store.demo() ? null : LOCAL_MODE
      ? this.account.state()?.token ? 'account' : null
      : // Réseau local (zone lan, sans authentification) : le Club est réservé à l'adresse Tailscale
        this.meService.me()?.multi && !this.meService.lanLocked() ? 'nas' : null,
  );
  readonly available = computed(() => this.mode() !== null);
  readonly state = signal<SocialState | null>(null);
  readonly cards = signal<FriendWithCard[] | null>(null);
  readonly error = signal<string | null>(null);
  readonly loading = signal(false);
  readonly share = computed(() => this.state()?.share ?? NO_SHARE);
  /** Mes tracés de courses partagés (null : pas encore chargés) */
  readonly traces = signal<TraceInfo[] | null>(null);
  readonly challenges = signal<ChallengeView[] | null>(null);
  readonly reactions = signal<Reactions | null>(null);
  readonly athletes = signal<Athlete[] | null>(null);
  /** Date de la dernière visite du Club : les encouragements plus récents sont « nouveaux » (pastille du sélecteur) */
  private readonly seenAt = signal(readSeen());
  readonly unseen = computed(() => (this.reactions()?.received ?? []).filter((r) => r.at > this.seenAt()).length);

  /** Ma carte telle que mes amis la verront (sans date : posée à l'envoi) */
  readonly myCard = computed<FriendCard | null>(() => {
    const share = this.share();
    return Object.values(share).some(Boolean) ? this.cardOf(share) : null;
  });

  /** Toutes mes données, pour la comparaison avec un ami : calculées et affichées sur l'appareil, jamais envoyées */
  readonly fullCard = computed(() => this.cardOf({ records: true, volume: true, matrix: true, career: true }));

  private cardOf(share: Share): FriendCard | null {
    if (!this.store.data()) return null;
    const acts = this.store.activities();
    const types = this.sci.types();
    const athlete = this.sci.athlete();
    return buildFriendCard(
      {
        acts,
        types,
        sex: athlete.sex === 'F' ? 'F' : 'M',
        chip: this.sci.chip(),
        matrix: share.matrix ? this.sci.matrix() : null,
        predicted: share.records && acts.length ? predictionPoint(acts, types, athlete, this.today) : null,
        today: this.today,
        birthday: athlete.birthday,
        share,
      },
      '',
    );
  }

  constructor() {
    // Compte connu : état des amis chargé une fois
    effect(() => {
      if (this.available()) untracked(() => void this.refresh());
      else this.state.set(null);
    });
    // Carte publiée quand elle change (empreinte gardée sur l'appareil), un peu après le chargement des données
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      // Déclenché par l'état des amis et par les données ; la carte n'est calculée qu'au moment de l'envoi
      const state = this.state();
      this.store.data();
      if (!state || !(Object.values(state.share).some(Boolean) || Object.keys(state.coach?.granted ?? {}).length)) return;
      clearTimeout(timer);
      // Calcul lourd (matrice, prédictions) : quand le navigateur est au repos
      timer = setTimeout(() => {
        const run = () => untracked(() => void this.publish().then(() => this.publishCoach()));
        if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 10000 });
        else run();
      }, 1500);
    });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (this.mode() === 'account') return this.account.social<T>(method, path, body);
    let res: Response;
    try {
      res = await fetch(`api/social${path}`, {
        method,
        headers: { Accept: 'application/json', ...(method === 'GET' ? {} : { 'X-RunStat': 'sync' }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new EntryError(['Serveur injoignable']);
    }
    if (res.status === 204) return null as T;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new EntryError([json?.error ?? `Erreur ${res.status}`]);
    return json as T;
  }

  /** Lance une action, garde l'erreur lisible ; renvoie null si elle a échoué */
  private async run<T>(fn: () => Promise<T>): Promise<T | null> {
    this.error.set(null);
    this.loading.set(true);
    try {
      return await fn();
    } catch (e) {
      this.error.set(e instanceof EntryError ? e.message : (e as Error).message);
      return null;
    } finally {
      this.loading.set(false);
    }
  }

  async refresh(): Promise<void> {
    const s = await this.run(() => this.call<SocialState>('GET', ''));
    if (s) this.state.set(s);
    void this.loadReactions();
  }

  async loadCards(): Promise<void> {
    const c = await this.run(() => this.call<FriendWithCard[]>('GET', '/cards'));
    if (c) this.cards.set(c);
  }

  async friendCard(id: string): Promise<FriendWithCard | null> {
    return this.run(() => this.call<FriendWithCard>('GET', `/friends/${encodeURIComponent(id)}/card`));
  }

  async loadChallenges(): Promise<void> {
    const c = await this.run(() => this.call<ChallengeView[]>('GET', '/challenges'));
    if (c) this.challenges.set(c);
  }

  private async setChallenges(method: string, path: string, body?: unknown): Promise<boolean> {
    const c = await this.run(() => this.call<ChallengeView[]>(method, path, body));
    if (c) this.challenges.set(c);
    return !!c;
  }
  createChallenge = (input: ChallengeInput) => this.setChallenges('POST', '/challenges', input);
  deleteChallenge = (id: string) => this.setChallenges('DELETE', `/challenges/${encodeURIComponent(id)}`);
  joinChallenge = (id: string) => this.setChallenges('POST', `/challenges/${encodeURIComponent(id)}/join`);
  leaveChallenge = (id: string) => this.setChallenges('DELETE', `/challenges/${encodeURIComponent(id)}/join`);

  async loadReactions(): Promise<void> {
    try {
      this.reactions.set(await this.call<Reactions>('GET', '/reactions'));
    } catch {
      // discret : la pastille n'apparaît pas
    }
  }

  /** Encourage un élément d'un ami (`kind` null : retire la réaction) ; mise à jour tout de suite, annulée en cas d'échec */
  async react(to: string, item: string, kind: Reaction | null): Promise<void> {
    const before = this.reactions();
    if (before) {
      const given = before.given.filter((g) => !(g.to === to && g.item === item));
      this.reactions.set({ ...before, given: kind ? [...given, { to, item, kind }] : given });
    }
    try {
      await this.call('PUT', '/reactions', { to, item, kind });
    } catch (e) {
      this.reactions.set(before);
      this.error.set((e as Error).message);
    }
  }

  /** Les encouragements reçus jusqu'ici sont vus (Club ouvert) */
  markSeen(): void {
    const latest = this.reactions()?.received.reduce((m, r) => (r.at > m ? r.at : m), '') || new Date().toISOString();
    this.seenAt.set(latest);
    try {
      localStorage.setItem(SEEN_KEY, latest);
    } catch {}
  }

  async loadTraces(): Promise<void> {
    const t = await this.run(() => this.call<TraceInfo[]>('GET', '/traces'));
    if (t) this.traces.set(t);
  }

  /** Index des tracés partagés par un ami */
  async friendTraces(id: string): Promise<FriendTraces | null> {
    return this.run(() => this.call<FriendTraces>('GET', `/friends/${encodeURIComponent(id)}/traces`));
  }

  /** Tracés partagés par tous mes amis (sans bruit : un ami injoignable est ignoré) */
  async allFriendTraces(): Promise<FriendTraces[]> {
    const friends = this.state()?.friends ?? [];
    const out = await Promise.all(friends.map((f) => this.call<FriendTraces>('GET', `/friends/${encodeURIComponent(f.id)}/traces`).catch(() => null)));
    return out.filter((x): x is FriendTraces => !!x && x.traces.length > 0);
  }

  async friendTrace(friendId: string, traceId: string): Promise<SharedTrace | null> {
    return this.run(() => this.call<SharedTrace>('GET', `/friends/${encodeURIComponent(friendId)}/traces/${encodeURIComponent(traceId)}`));
  }

  /** Partage le tracé entier d'une course déclarée, sans FC ; renvoie false (et l'erreur) si c'est impossible */
  async shareTrace(a: Activity, race: DeclaredRace, mask: TraceMask = { kind: 'none' }): Promise<boolean> {
    const timeline = await this.compare.timeline(a.id);
    const masked = timeline && maskTimeline(timeline, mask);
    const points = masked && shareableTimeline(masked);
    if (!points) {
      this.error.set(
        timeline && mask.kind !== 'none'
          ? 'Le masque cache tout ce tracé : réduis la distance ou le rayon.'
          : 'Cette sortie n’a pas de tracé GPS exploitable.',
      );
      return false;
    }
    const trace: SharedTrace = { v: 1, event: race.event.slice(0, 80), date: a.date, distanceKm: sharedDistanceKm(a.distanceKm, mask, masked!), race: true, timeline: points };
    if (race.officialSec) trace.officialSec = race.officialSec;
    const list = await this.run(async () => this.call<TraceInfo[]>('PUT', `/traces/${await traceIdOf(a.id)}`, trace));
    if (list) this.traces.set(list);
    return !!list;
  }

  /** Point de départ d'une sortie (pour définir une zone à cacher) ; la position reste sur l'appareil */
  async startPoint(a: Activity): Promise<{ lat: number; lon: number } | null> {
    const timeline = await this.compare.timeline(a.id);
    const p = timeline?.find((q) => q[2] != null && q[3] != null);
    return p ? { lat: p[2] as number, lon: p[3] as number } : null;
  }

  /** Tout ce que le serveur garde de moi pour le Club (JSON, pour l'export) ; null si le service est indisponible */
  exportClub(): Promise<unknown | null> {
    return this.run(() => this.call<unknown>('GET', '/export'));
  }

  async unshareTrace(traceId: string): Promise<boolean> {
    const list = await this.run(() => this.call<TraceInfo[]>('DELETE', `/traces/${encodeURIComponent(traceId)}`));
    if (list) this.traces.set(list);
    return !!list;
  }

  /** Demande d'ami par code ; renvoie le statut (pending | friends) */
  async add(code: string): Promise<{ status: 'pending' | 'friends'; friend: Person } | null> {
    const r = await this.run(() => this.call<{ status: 'pending' | 'friends'; friend: Person; state: SocialState }>('POST', '/requests', { code }));
    if (r) this.state.set(r.state);
    return r;
  }

  private async update(method: string, path: string, body?: unknown): Promise<boolean> {
    const s = await this.run(() => this.call<SocialState>(method, path, body));
    if (s) this.state.set(s);
    return !!s;
  }

  accept = (id: string) => this.update('POST', `/requests/${encodeURIComponent(id)}/accept`);
  decline = (id: string) => this.update('DELETE', `/requests/${encodeURIComponent(id)}`);
  remove = (id: string) => this.update('DELETE', `/friends/${encodeURIComponent(id)}`);
  newCode = () => this.update('POST', '/code');

  async setShare(share: Share): Promise<boolean> {
    const ok = await this.update('PUT', '/share', share);
    if (ok) await this.publish(true);
    return ok;
  }

  /** Ouvre (ou change) l'accès coach d'un ami, puis envoie mon suivi ; `health` : ressenti et gênes */
  async setCoach(friendId: string, health: boolean): Promise<boolean> {
    const ok = await this.update('PUT', `/coach/${encodeURIComponent(friendId)}`, { health });
    if (ok) await this.publishCoach(true);
    return ok;
  }
  revokeCoach = (friendId: string) => this.update('DELETE', `/coach/${encodeURIComponent(friendId)}`);

  async loadAthletes(): Promise<void> {
    const a = await this.run(() => this.call<Athlete[]>('GET', '/athletes'));
    if (a) this.athletes.set(a);
  }

  /** Suivi d'un ami ; null s'il ne m'a rien ouvert (sans bruit) */
  athlete(id: string): Promise<Athlete | null> {
    return this.call<Athlete>('GET', `/friends/${encodeURIComponent(id)}/coach`).catch(() => null);
  }

  /** Envoie mon suivi tant qu'un accès coach est ouvert, une fois par jour ou quand il change (ou `force`) */
  private async publishCoach(force = false): Promise<void> {
    const state = this.state();
    const grants = Object.values(state?.coach?.granted ?? {});
    if (!state || !grants.length || !this.store.data()) return;
    const next = this.sci.firstUpcoming();
    const card = buildCoachCard(
      {
        acts: this.store.activities(),
        types: this.sci.types(),
        match: this.sci.planMatch(),
        calendar: this.sci.planCalendar(),
        race: next ? { name: next.goal.name, date: next.goal.date, confidence: next.probability !== null && !this.sci.pause() ? next.index : null } : null,
        health: grants.some((g) => g.health),
        today: this.today,
      },
      '',
    );
    const key = `runstat-coach-${state.me.id}`;
    const hash = await digest(isoDay(this.today) + JSON.stringify(card));
    if (!force && state.coach!.updatedAt && stored(key) === hash) return;
    const updatedAt = new Date().toISOString();
    try {
      await this.call('PUT', '/coach-data', { ...card, updatedAt });
    } catch (e) {
      this.error.set(`Suivi non envoyé à ton coach : ${(e as Error).message}`);
      return;
    }
    store(key, hash);
    this.state.update((s) => (s?.coach ? { ...s, coach: { ...s.coach, updatedAt } } : s));
  }

  /** Envoie ma carte si elle a changé depuis le dernier envoi (ou `force`) */
  private async publish(force = false): Promise<void> {
    const state = this.state();
    if (!state) return;
    const key = `${HASH_KEY}-${state.me.id}`;
    // Entrées inchangées depuis le dernier envoi (snapshot, parties cochées, jour) et carte déjà chez le serveur : rien à calculer
    const inputs = `${this.store.data()?.generatedAt ?? ''}|${isoDay(this.today)}|${JSON.stringify(state.share)}`;
    const inputKey = `${key}-entrees`;
    if (!force && state.card && stored(inputKey) === inputs) return;
    const card = this.myCard();
    if (!card) return;
    const hash = await digest(JSON.stringify(card));
    if (!force && state.card && stored(key) === hash) return store(inputKey, inputs);
    const updatedAt = new Date().toISOString();
    try {
      await this.call('PUT', '/card', { ...card, updatedAt });
    } catch (e) {
      // Discret : nouvel essai au prochain changement ; l'erreur reste visible dans Amis
      this.error.set(`Carte d’ami non envoyée : ${(e as Error).message}`);
      return;
    }
    store(key, hash);
    store(inputKey, inputs);
    this.state.update((s) => (s ? { ...s, card: { updatedAt } } : s));
  }
}

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
