// Routes des amis, communes au site du NAS (/api/social/…, compte de la zone) et à l'API publique (/social/…, session) :
//   GET    ''                       → mon code, ce que je partage, mes amis, demandes reçues et envoyées
//   POST   /code                    → nouveau code d'ami (l'ancien ne marche plus)
//   POST   /requests { code }       → demande d'ami (amitié tout de suite si l'autre avait déjà demandé)
//   POST   /requests/<id>/accept    → demande reçue acceptée
//   DELETE /requests/<id>           → demande refusée (reçue) ou annulée (envoyée)
//   DELETE /friends/<id>            → ami retiré, pour les deux
//   PUT    /share { records, volume, matrix } → ce que je partage (tout décoché : carte effacée)
//   PUT    /card  (carte d'ami)     → ma carte, gardée sans les parties décochées ; DELETE /card
//   PUT    /traces/<id> (tracé de course déclarée, sans FC) ; DELETE /traces/<id> ; GET /traces → mes tracés (index)
//   GET    /friends/<id>/traces → index des siens ; GET /friends/<id>/traces/<tracé> → un tracé
//   GET|POST /challenges ; DELETE /challenges/<id> ; POST|DELETE /challenges/<id>/join → défis du compte et de ses amis
//   GET|PUT /reactions { to, item, kind|null } → encouragements donnés et reçus
//   PUT|DELETE /coach/<id> { health } → j'ouvre (ou retire) à cet ami un accès coach ; PUT /coach-data → mon suivi
//   GET    /athletes            → les amis qui m'ont ouvert un accès, avec leur suivi ; GET /friends/<id>/coach → un seul
//   GET    /export                  → tout ce que le serveur garde de moi pour le Club (portabilité)
//   GET    /cards                   → cartes de mes amis ; GET /friends/<id>/card → celle d'un ami
// Un compte qui n'est pas ami ne lit rien : 404 comme pour un compte inconnu.
import { InvalidCard, MAX_CARD_BYTES, normalizeFriendCode, validateCard, validateShare } from '#engine/social/card.ts';
import { InvalidCoach, validateCoachCard, withoutCoachHealth } from '#engine/social/coach.ts';
import { ITEM, InvalidChallenge, REACTIONS, validateChallenge } from '#engine/social/challenge.ts';
import { InvalidTrace, MAX_TRACE_BYTES, validateTrace } from '#engine/social/trace.ts';
import { SocialError, SocialStore } from './social-store.mjs';

/** Demandes d'ami par compte et par heure (un code se devine mal, mais on ne laisse pas essayer en boucle) */
const REQUESTS_PER_HOUR = 20;
const ID = '([a-z0-9][a-z0-9_-]{0,39})';

export { SocialError };
export const SOCIAL_BODY_LIMIT = Math.max(MAX_CARD_BYTES, MAX_TRACE_BYTES) + 4096;

export function createSocial({ usersDir, accounts, now = Date.now }) {
  const store = new SocialStore(usersDir, now);
  const attempts = new Map();

  const userOf = (id) => accounts().users.find((u) => u.id === id) ?? null;
  const person = (id, extra = {}) => ({ id, name: userOf(id)?.name ?? id, ...extra });

  function limited(userId) {
    const t = now();
    const recent = (attempts.get(userId) ?? []).filter((x) => t - x < 3_600_000);
    if (attempts.size > 5000) attempts.clear();
    if (recent.length >= REQUESTS_PER_HOUR) return true;
    attempts.set(userId, [...recent, t]);
    return false;
  }

  function state(user) {
    const links = store.links(user.id).filter((l) => userOf(l.a === user.id ? l.b : l.a));
    const other = (l) => (l.a === user.id ? l.b : l.a);
    const card = store.card(user.id);
    return {
      me: { id: user.id, name: user.name, code: store.code(user.id) },
      share: store.share(user.id),
      card: card ? { updatedAt: card.updatedAt } : null,
      coach: {
        granted: Object.fromEntries(Object.entries(store.coachGrants(user.id)).filter(([id]) => userOf(id) && store.areFriends(user.id, id)).map(([id, g]) => [id, { health: g.health }])),
        athletes: store.coachAthletes(user.id).filter(userOf),
        updatedAt: store.coachCard(user.id)?.updatedAt ?? null,
      },
      friends: links
        .filter((l) => l.status === 'friends')
        .map((l) => person(other(l), { since: new Date(l.at).toISOString(), updatedAt: store.card(other(l))?.updatedAt ?? null })),
      incoming: links.filter((l) => l.status === 'pending' && l.from !== user.id).map((l) => person(other(l), { at: new Date(l.at).toISOString() })),
      outgoing: links.filter((l) => l.status === 'pending' && l.from === user.id).map((l) => person(other(l), { at: new Date(l.at).toISOString() })),
    };
  }

  /** Suivi d'un athlète tel que ce coach le lit ; null sans accord (ou plus amis) */
  function athleteFor(coachId, athlete) {
    const grant = userOf(athlete) && store.areFriends(coachId, athlete) ? store.coachGrants(athlete)[coachId] : null;
    if (!grant) return null;
    const card = store.coachCard(athlete);
    return person(athlete, { health: grant.health, card: card && !grant.health ? withoutCoachHealth(card) : card });
  }

  /** Défis que je vois : les miens et ceux de mes amis, avec le nom du créateur et des participants */
  function challengesOf(user) {
    const friends = new Set(store.friendIds(user.id));
    return store
      .challenges()
      .filter((c) => c.owner === user.id || (friends.has(c.owner) && !c.solo))
      .map((c) => {
        // Participants nommés : moi, le créateur et mes amis seulement (un non-ami ne lit rien, pas même un nom) ; les autres comptés
        const members = c.members.filter(userOf);
        const seen = members.filter((id) => id === user.id || id === c.owner || friends.has(id));
        return { ...c, ownerName: userOf(c.owner)?.name ?? c.owner, members: seen.map((id) => person(id)), others: members.length - seen.length };
      })
      .sort((a, b) => b.end.localeCompare(a.end));
  }

  /**
   * Tout ce que le serveur garde du compte pour le Club : carte telle que ses amis la lisent, liens, parties cochées, défis
   * (créés ou rejoints), encouragements donnés et reçus, tracés partagés en entier. Rien des autres comptes que leur nom.
   */
  function exportOf(user) {
    const s = state(user);
    const traces = store.traces(user.id).map((info) => ({ id: info.id, ...store.trace(user.id, info.id) }));
    const mine = store.challenges().filter((c) => c.owner === user.id || c.members.includes(user.id));
    const all = store.reactions();
    return {
      format: 'runstat-club-v1',
      exportedAt: new Date(now()).toISOString(),
      me: s.me,
      share: s.share,
      card: store.card(user.id),
      coach: {
        access: Object.entries(store.coachGrants(user.id)).map(([id, g]) => ({ id, name: userOf(id)?.name ?? id, health: g.health, at: new Date(g.at).toISOString() })),
        data: store.coachCard(user.id),
        athletes: s.coach.athletes.map((id) => person(id)),
      },
      friends: s.friends.map(({ id, name, since }) => ({ id, name, since })),
      requestsReceived: s.incoming.map(({ id, name, at }) => ({ id, name, at })),
      requestsSent: s.outgoing.map(({ id, name, at }) => ({ id, name, at })),
      challenges: mine.map((c) => {
        const friends = new Set(store.friendIds(user.id));
        const members = c.members.filter(userOf);
        const seen = members.filter((id) => id === user.id || id === c.owner || friends.has(id));
        return { ...c, ownerName: userOf(c.owner)?.name ?? c.owner, members: seen.map((id) => person(id)), others: members.length - seen.length };
      }),
      reactionsGiven: all.filter((r) => r.from === user.id).map(({ to, item, kind, at }) => ({ to, toName: userOf(to)?.name ?? to, item, kind, at })),
      reactionsReceived: all.filter((r) => r.to === user.id && userOf(r.from)).map(({ from, item, kind, at }) => ({ from, fromName: userOf(from).name, item, kind, at })),
      traces,
    };
  }

  /**
   * `sub` : chemin après le préfixe (/api/social ou /social) ; `readJson` : corps JSON de la requête (lève sur un corps invalide).
   * Renvoie { status, body } ; lève SocialError.
   */
  async function handle({ method, sub, user, readJson }) {
    const m = method;
    if (m === 'GET' && (sub === '' || sub === '/')) return { status: 200, body: state(user) };
    if (m === 'GET' && sub === '/export') return { status: 200, body: exportOf(user) };
    if (m === 'POST' && sub === '/code') return (store.newCode(user.id), { status: 200, body: state(user) });
    if (m === 'POST' && sub === '/requests') {
      if (limited(user.id)) throw new SocialError(429, 'trop de demandes : réessaie dans une heure');
      const body = await readJson();
      const code = normalizeFriendCode(body?.code);
      const target = code && store.userOfCode(code);
      if (!target || !userOf(target)) throw new SocialError(404, 'code inconnu sur ce serveur : vérifie-le avec ton ami');
      const status = store.request(user.id, target);
      return { status: 200, body: { status, friend: person(target), state: state(user) } };
    }
    let p;
    if (m === 'POST' && (p = new RegExp(`^/requests/${ID}/accept$`).exec(sub))) {
      if (!userOf(p[1])) throw new SocialError(404, 'demande introuvable');
      store.accept(user.id, p[1]);
      return { status: 200, body: state(user) };
    }
    if (m === 'DELETE' && ((p = new RegExp(`^/requests/${ID}$`).exec(sub)) || (p = new RegExp(`^/friends/${ID}$`).exec(sub)))) {
      if (!store.unlink(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: state(user) };
    }
    if (m === 'PUT' && sub === '/share') {
      let share;
      try {
        share = validateShare(await readJson());
      } catch (e) {
        if (e instanceof InvalidCard) throw new SocialError(400, e.message);
        throw e;
      }
      store.setShare(user.id, share);
      return { status: 200, body: state(user) };
    }
    if (m === 'PUT' && sub === '/card') {
      let card;
      try {
        card = validateCard(await readJson());
      } catch (e) {
        if (e instanceof InvalidCard) throw new SocialError(400, e.message);
        throw e;
      }
      if (!Object.values(store.share(user.id)).some(Boolean)) throw new SocialError(409, 'rien n’est partagé : coche d’abord ce que tu montres');
      const kept = store.putCard(user.id, card);
      return { status: 200, body: { updatedAt: kept.updatedAt } };
    }
    if (m === 'DELETE' && sub === '/card') return (store.removeCard(user.id), { status: 204 });
    if (m === 'GET' && sub === '/cards') {
      return {
        status: 200,
        body: store
          .friendIds(user.id)
          .filter(userOf)
          .map((id) => person(id, { card: store.card(id) })),
      };
    }
    if (m === 'GET' && (p = new RegExp(`^/friends/${ID}/card$`).exec(sub))) {
      if (!userOf(p[1]) || !store.areFriends(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: person(p[1], { card: store.card(p[1]) }) };
    }
    if (m === 'PUT' && (p = new RegExp(`^/coach/${ID}$`).exec(sub))) {
      if (!userOf(p[1]) || !store.areFriends(user.id, p[1])) throw new SocialError(404, 'introuvable');
      const body = await readJson();
      store.grantCoach(user.id, p[1], body?.health === true);
      return { status: 200, body: state(user) };
    }
    if (m === 'DELETE' && (p = new RegExp(`^/coach/${ID}$`).exec(sub))) {
      if (!store.revokeCoach(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: state(user) };
    }
    if (m === 'PUT' && sub === '/coach-data') {
      let card;
      try {
        card = validateCoachCard(await readJson());
      } catch (e) {
        if (e instanceof InvalidCoach) throw new SocialError(400, e.message);
        throw e;
      }
      return { status: 200, body: { updatedAt: store.putCoachCard(user.id, card).updatedAt } };
    }
    if (m === 'GET' && sub === '/athletes') {
      return { status: 200, body: store.coachAthletes(user.id).map((id) => athleteFor(user.id, id)).filter(Boolean) };
    }
    if (m === 'GET' && (p = new RegExp(`^/friends/${ID}/coach$`).exec(sub))) {
      const athlete = athleteFor(user.id, p[1]);
      if (!athlete) throw new SocialError(404, 'introuvable');
      return { status: 200, body: athlete };
    }
    if (m === 'GET' && sub === '/challenges') return { status: 200, body: challengesOf(user) };
    if (m === 'POST' && sub === '/challenges') {
      let input;
      try {
        input = validateChallenge(await readJson());
      } catch (e) {
        if (e instanceof InvalidChallenge) throw new SocialError(400, e.message);
        throw e;
      }
      store.addChallenge(user.id, input);
      return { status: 200, body: challengesOf(user) };
    }
    if (m === 'DELETE' && (p = new RegExp(`^/challenges/${ID}$`).exec(sub))) {
      if (!store.removeChallenge(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: challengesOf(user) };
    }
    if ((m === 'POST' || m === 'DELETE') && (p = new RegExp(`^/challenges/${ID}/join$`).exec(sub))) {
      if (!store.setMember(user.id, p[1], m === 'POST')) throw new SocialError(404, 'introuvable');
      return { status: 200, body: challengesOf(user) };
    }
    if (m === 'GET' && sub === '/reactions') {
      const all = store.reactions();
      return {
        status: 200,
        body: {
          given: all.filter((r) => r.from === user.id).map(({ to, item, kind }) => ({ to, item, kind })),
          received: all.filter((r) => r.to === user.id && userOf(r.from)).map((r) => ({ from: r.from, name: userOf(r.from).name, item: r.item, kind: r.kind, at: r.at })),
        },
      };
    }
    if (m === 'PUT' && sub === '/reactions') {
      const b = await readJson();
      const kind = b?.kind ?? null;
      if (typeof b?.to !== 'string' || typeof b?.item !== 'string' || !ITEM.test(b.item) || (kind !== null && !REACTIONS.includes(kind))) throw new SocialError(400, 'réaction invalide');
      if (!userOf(b.to) || !store.areFriends(user.id, b.to)) throw new SocialError(404, 'introuvable');
      store.react(user.id, b.to, b.item, kind);
      return { status: 204 };
    }
    if (m === 'GET' && sub === '/traces') return { status: 200, body: store.traces(user.id) };
    if (m === 'PUT' && (p = new RegExp(`^/traces/${ID}$`).exec(sub))) {
      let trace;
      try {
        trace = validateTrace(await readJson());
      } catch (e) {
        if (e instanceof InvalidTrace) throw new SocialError(400, e.message);
        throw e;
      }
      store.putTrace(user.id, p[1], trace);
      return { status: 200, body: store.traces(user.id) };
    }
    if (m === 'DELETE' && (p = new RegExp(`^/traces/${ID}$`).exec(sub))) {
      if (!store.removeTrace(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: store.traces(user.id) };
    }
    if (m === 'GET' && (p = new RegExp(`^/friends/${ID}/traces$`).exec(sub))) {
      if (!userOf(p[1]) || !store.areFriends(user.id, p[1])) throw new SocialError(404, 'introuvable');
      return { status: 200, body: person(p[1], { traces: store.traces(p[1]) }) };
    }
    if (m === 'GET' && (p = new RegExp(`^/friends/${ID}/traces/${ID}$`).exec(sub))) {
      const trace = userOf(p[1]) && store.areFriends(user.id, p[1]) ? store.trace(p[1], p[2]) : null;
      if (!trace) throw new SocialError(404, 'introuvable');
      return { status: 200, body: trace };
    }
    throw new SocialError(404, 'introuvable');
  }

  return { handle, store, exportOf };
}
