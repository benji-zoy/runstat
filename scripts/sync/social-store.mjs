// Amis entre comptes du même NAS (hébergés et local-first), dans RUNSTAT_USERS/social/ (dossier 700, fichiers 600) :
//   codes.json   : { <compte>: code d'ami } (8 caractères Crockford, un par compte ; « Nouveau code » révoque l'ancien)
//   links.json   : [{ a, b, from, status: pending|friends, at }] (a < b ; `from` : qui a demandé)
//   share.json   : { <compte>: { records, volume, matrix } } (ce que le compte a coché)
//   cards/<compte>.json : carte d'ami (src/engine/social/card.ts), en clair, servie aux seuls amis acceptés
//   challenges.json : défis [{ id, owner, title, metric, start, end, target?, members, createdAt }] (définition et participants, jamais un résultat)
//   reactions.json  : [{ from, to, item, kind, at }] (une réaction par personne et par élément)
//   coach.json      : { <athlète>: { <coach>: { health, at } } } (accès coach accordés, ami par ami)
//   coach/<athlète>.json : suivi (src/engine/social/coach.ts), gardé tant qu'un accord est actif ; ressenti et gênes tant qu'un accord santé l'est
//   traces/<compte>/<tracé>.json : tracés de courses déclarées (src/engine/social/trace.ts, sans FC), index.json = leur résumé
// Un seul processus écrit (server.mjs) : écritures synchrones, atomiques à l'échelle de la boucle d'événements.
import { randomBytes, randomInt } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_ALPHABET, NO_SHARE } from '#engine/social/card.ts';
import { withoutCoachHealth } from '#engine/social/coach.ts';
import { MAX_CHALLENGES_OWNED, MAX_REACTIONS } from '#engine/social/challenge.ts';
/** Durée de vie d'une réaction (le Fil n'affiche que 120 jours) */
const REACTION_DAYS = 180;
import { MAX_TRACES, TRACE_ID, traceInfo } from '#engine/social/trace.ts';

export const MAX_FRIENDS = 100;
/** Demandes en attente envoyées par un compte */
export const MAX_PENDING = 30;
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export class SocialError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const pair = (x, y) => (x < y ? [x, y] : [y, x]);

export class SocialStore {
  constructor(usersDir, now = Date.now) {
    this.dir = join(usersDir, 'social');
    this.now = now;
  }

  #ensure(dir = this.dir) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700);
    }
  }

  #read(name, fallback) {
    const file = join(this.dir, name);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
  }

  #write(name, value) {
    this.#ensure();
    if (name.includes('/')) this.#ensure(join(this.dir, name.split('/')[0]));
    const file = join(this.dir, name);
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    chmodSync(`${file}.tmp`, 0o600);
    renameSync(`${file}.tmp`, file);
  }

  // ---------- codes ----------

  /** Code d'ami du compte, créé au premier appel */
  code(userId) {
    const codes = this.#read('codes.json', {});
    return codes[userId] ?? this.newCode(userId);
  }

  newCode(userId) {
    const codes = this.#read('codes.json', {});
    const used = new Set(Object.values(codes));
    let code;
    do code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    while (used.has(code));
    codes[userId] = code;
    this.#write('codes.json', codes);
    return code;
  }

  userOfCode(code) {
    return Object.entries(this.#read('codes.json', {})).find(([, c]) => c === code)?.[0] ?? null;
  }

  // ---------- liens ----------

  links(userId) {
    return this.#read('links.json', []).filter((l) => l.a === userId || l.b === userId);
  }

  friendIds(userId) {
    return this.links(userId)
      .filter((l) => l.status === 'friends')
      .map((l) => (l.a === userId ? l.b : l.a));
  }

  areFriends(x, y) {
    const [a, b] = pair(x, y);
    return this.#read('links.json', []).some((l) => l.a === a && l.b === b && l.status === 'friends');
  }

  /** Demande de `from` vers `to` ; si `to` avait déjà demandé, amitié tout de suite. Renvoie le statut du lien. */
  request(from, to) {
    if (from === to) throw new SocialError(400, 'c’est ton propre code');
    const all = this.#read('links.json', []);
    const [a, b] = pair(from, to);
    const cur = all.find((l) => l.a === a && l.b === b);
    if (cur?.status === 'friends') throw new SocialError(409, 'vous êtes déjà amis');
    if (cur?.from === from) return 'pending';
    if (cur) {
      // Demande croisée : l'autre avait déjà demandé
      if (this.friendIds(from).length >= MAX_FRIENDS || this.friendIds(to).length >= MAX_FRIENDS) throw new SocialError(409, `${MAX_FRIENDS} amis au plus`);
      Object.assign(cur, { status: 'friends', at: this.now() });
      this.#write('links.json', all);
      return 'friends';
    }
    if (this.friendIds(from).length >= MAX_FRIENDS) throw new SocialError(409, `${MAX_FRIENDS} amis au plus`);
    if (all.filter((l) => l.status === 'pending' && l.from === from).length >= MAX_PENDING) throw new SocialError(429, 'trop de demandes en attente');
    all.push({ a, b, from, status: 'pending', at: this.now() });
    this.#write('links.json', all);
    return 'pending';
  }

  /** Acceptation d'une demande reçue de `other` */
  accept(userId, other) {
    const all = this.#read('links.json', []);
    const [a, b] = pair(userId, other);
    const cur = all.find((l) => l.a === a && l.b === b && l.status === 'pending' && l.from === other);
    if (!cur) throw new SocialError(404, 'demande introuvable');
    if (this.friendIds(userId).length >= MAX_FRIENDS || this.friendIds(other).length >= MAX_FRIENDS) throw new SocialError(409, `${MAX_FRIENDS} amis au plus`);
    Object.assign(cur, { status: 'friends', at: this.now() });
    this.#write('links.json', all);
  }

  /** Demande refusée ou annulée, ami retiré : le lien disparaît pour les deux */
  unlink(userId, other) {
    const otherId = other;
    const all = this.#read('links.json', []);
    const [a, b] = pair(userId, other);
    const next = all.filter((l) => !(l.a === a && l.b === b));
    if (next.length === all.length) return false;
    this.#write('links.json', next);
    this.revokeCoach(userId, other);
    this.revokeCoach(other, userId);
    // Plus amis : plus de participation aux défis de l'autre, plus de réactions entre eux
    const ch = this.#read('challenges.json', []);
    let changed = false;
    for (const c of ch) {
      const other = c.owner === userId ? otherId : c.owner === otherId ? userId : null;
      if (other && c.members.includes(other)) (c.members = c.members.filter((m) => m !== other), (changed = true));
    }
    if (changed) this.#write('challenges.json', ch);
    const re = this.#read('reactions.json', []);
    const keep = re.filter((r) => !((r.from === userId && r.to === otherId) || (r.from === otherId && r.to === userId)));
    if (keep.length !== re.length) this.#write('reactions.json', keep);
    return true;
  }

  // ---------- partage et cartes ----------

  share(userId) {
    return { ...NO_SHARE, ...(this.#read('share.json', {})[userId] ?? {}) };
  }

  setShare(userId, share) {
    const all = this.#read('share.json', {});
    all[userId] = share;
    this.#write('share.json', all);
    // Plus rien de coché : la carte disparaît aussitôt ; une partie décochée en est retirée aussitôt
    if (!Object.values(share).some(Boolean)) this.removeCard(userId);
    else if (this.card(userId)) this.putCard(userId, this.card(userId));
  }

  card(userId) {
    if (!ID.test(userId)) return null;
    return this.#read(`cards/${userId}.json`, null);
  }

  /** Carte gardée sans les parties décochées (le serveur ne garde jamais plus que ce que le compte partage) */
  putCard(userId, card) {
    if (!ID.test(userId)) throw new SocialError(400, 'compte invalide');
    const share = this.share(userId);
    const kept = { v: card.v, updatedAt: card.updatedAt };
    for (const part of Object.keys(share)) if (share[part] && card[part]) kept[part] = card[part];
    this.#write(`cards/${userId}.json`, kept);
    return kept;
  }

  removeCard(userId) {
    if (ID.test(userId)) rmSync(join(this.dir, 'cards', `${userId}.json`), { force: true });
  }

  // ---------- accès coach ----------

  /** Accords donnés par un athlète : { <coach>: { health, at } } */
  coachGrants(athlete) {
    return this.#read('coach.json', {})[athlete] ?? {};
  }

  /** Athlètes qui ont ouvert un accès à ce coach (amis seulement) */
  coachAthletes(coach) {
    return Object.entries(this.#read('coach.json', {}))
      .filter(([athlete, grants]) => grants[coach] && this.areFriends(athlete, coach))
      .map(([athlete]) => athlete);
  }

  /** Ouvre (ou change) l'accès d'un ami ; `health` : ressenti et gênes */
  grantCoach(athlete, coach, health) {
    const all = this.#read('coach.json', {});
    all[athlete] = { ...all[athlete], [coach]: { health, at: this.now() } };
    this.#write('coach.json', all);
    this.#settleCoach(athlete);
  }

  revokeCoach(athlete, coach) {
    const all = this.#read('coach.json', {});
    if (!all[athlete]?.[coach]) return false;
    delete all[athlete][coach];
    if (!Object.keys(all[athlete]).length) delete all[athlete];
    this.#write('coach.json', all);
    this.#settleCoach(athlete);
    return true;
  }

  coachCard(athlete) {
    return ID.test(athlete) ? this.#read(`coach/${athlete}.json`, null) : null;
  }

  /** Suivi déjà validé ; refusé sans accord, sans ressenti ni gênes si aucun accord santé */
  putCoachCard(athlete, card) {
    if (!ID.test(athlete)) throw new SocialError(400, 'compte invalide');
    const grants = Object.values(this.coachGrants(athlete));
    if (!grants.length) throw new SocialError(409, 'aucun accès coach ouvert');
    const kept = grants.some((g) => g.health) ? card : withoutCoachHealth(card);
    this.#write(`coach/${athlete}.json`, kept);
    return kept;
  }

  /** Après un changement d'accord : fichier effacé sans accord, ressenti retiré sans accord santé */
  #settleCoach(athlete) {
    const card = this.coachCard(athlete);
    if (!card) return;
    if (Object.keys(this.coachGrants(athlete)).length) this.putCoachCard(athlete, card);
    else rmSync(join(this.dir, 'coach', `${athlete}.json`), { force: true });
  }

  /** Compte supprimé ou retiré : code, liens, choix, carte et accès coach (donnés et reçus) effacés */
  forget(userId) {
    const codes = this.#read('codes.json', {});
    if (userId in codes) (delete codes[userId], this.#write('codes.json', codes));
    const links = this.#read('links.json', []);
    const next = links.filter((l) => l.a !== userId && l.b !== userId);
    if (next.length !== links.length) this.#write('links.json', next);
    const share = this.#read('share.json', {});
    if (userId in share) (delete share[userId], this.#write('share.json', share));
    this.removeCard(userId);
    this.removeTraces(userId);
    for (const [athlete, grants] of Object.entries(this.#read('coach.json', {}))) {
      for (const coach of Object.keys(grants)) if (athlete === userId || coach === userId) this.revokeCoach(athlete, coach);
    }
    if (ID.test(userId)) rmSync(join(this.dir, 'coach', `${userId}.json`), { force: true });
    const ch = this.#read('challenges.json', []);
    const nextCh = ch.filter((c) => c.owner !== userId).map((c) => ({ ...c, members: c.members.filter((m) => m !== userId) }));
    if (JSON.stringify(nextCh) !== JSON.stringify(ch)) this.#write('challenges.json', nextCh);
    const re = this.#read('reactions.json', []);
    const nextRe = re.filter((r) => r.from !== userId && r.to !== userId);
    if (nextRe.length !== re.length) this.#write('reactions.json', nextRe);
  }

  /** Ménage : tout ce qui concerne un compte absent de `knownIds` */
  prune(knownIds) {
    const known = new Set(knownIds);
    const ids = new Set([
      ...Object.keys(this.#read('codes.json', {})),
      ...Object.keys(this.#read('share.json', {})),
      ...this.#read('challenges.json', []).map((c) => c.owner),
      ...this.#read('reactions.json', []).flatMap((r) => [r.from, r.to]),
      ...this.#read('links.json', []).flatMap((l) => [l.a, l.b]),
      ...Object.entries(this.#read('coach.json', {})).flatMap(([athlete, grants]) => [athlete, ...Object.keys(grants)]),
      ...(existsSync(join(this.dir, 'coach')) ? readdirSync(join(this.dir, 'coach')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []),
      ...(existsSync(join(this.dir, 'traces')) ? readdirSync(join(this.dir, 'traces')) : []),
      ...(existsSync(join(this.dir, 'cards')) ? readdirSync(join(this.dir, 'cards')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []),
    ]);
    for (const id of ids) if (!known.has(id)) this.forget(id);
  }

  // ---------- tracés de courses ----------

  /** Résumés des tracés d'un compte (index.json) */
  traces(userId) {
    if (!ID.test(userId)) return [];
    return this.#read(`traces/${userId}/index.json`, []);
  }

  /** Un tracé (null s'il n'existe pas) */
  trace(userId, traceId) {
    if (!ID.test(userId) || !TRACE_ID.test(traceId) || traceId === 'index') return null;
    return this.#read(`traces/${userId}/${traceId}.json`, null);
  }

  /** Tracé déjà validé ; remplace celui de même identifiant, 50 au plus par compte */
  putTrace(userId, traceId, trace) {
    if (!ID.test(userId)) throw new SocialError(400, 'compte invalide');
    if (!TRACE_ID.test(traceId) || traceId === 'index') throw new SocialError(400, 'identifiant de tracé invalide');
    const index = this.traces(userId);
    if (!index.some((t) => t.id === traceId) && index.length >= MAX_TRACES) throw new SocialError(409, `${MAX_TRACES} tracés partagés au plus : retires-en un d’abord`);
    this.#ensure(join(this.dir, 'traces'));
    this.#ensure(join(this.dir, 'traces', userId));
    this.#write(`traces/${userId}/${traceId}.json`, trace);
    const info = traceInfo(traceId, trace);
    this.#write(`traces/${userId}/index.json`, [...index.filter((t) => t.id !== traceId), info].sort((a, b) => b.date.localeCompare(a.date)));
    return info;
  }

  removeTrace(userId, traceId) {
    if (!ID.test(userId) || !TRACE_ID.test(traceId) || traceId === 'index') return false;
    const index = this.traces(userId);
    if (!index.some((t) => t.id === traceId)) return false;
    rmSync(join(this.dir, 'traces', userId, `${traceId}.json`), { force: true });
    this.#write(`traces/${userId}/index.json`, index.filter((t) => t.id !== traceId));
    return true;
  }

  removeTraces(userId) {
    if (ID.test(userId)) rmSync(join(this.dir, 'traces', userId), { recursive: true, force: true });
  }

  // ---------- défis ----------

  /** Défis, sans ceux finis depuis plus de 30 jours */
  challenges() {
    const limit = new Date(this.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    return this.#read('challenges.json', []).filter((c) => c.end >= limit);
  }

  addChallenge(owner, input) {
    const all = this.challenges();
    if (all.filter((c) => c.owner === owner).length >= MAX_CHALLENGES_OWNED) throw new SocialError(409, `${MAX_CHALLENGES_OWNED} défis au plus : supprime-en un d’abord`);
    const challenge = { id: randomBytes(6).toString('hex'), owner, ...input, members: [owner], createdAt: new Date(this.now()).toISOString() };
    this.#write('challenges.json', [...all, challenge]);
    return challenge;
  }

  /** Supprime un défi du créateur ; false s'il n'existe pas ou n'est pas à lui */
  removeChallenge(owner, id) {
    const all = this.challenges();
    const next = all.filter((c) => !(c.id === id && c.owner === owner));
    if (next.length === all.length) return false;
    this.#write('challenges.json', next);
    this.#write('reactions.json', this.#read('reactions.json', []).filter((r) => r.item !== `challenge:${id}`));
    return true;
  }

  /** Rejoint (join = true) ou quitte un défi d'un ami ; false s'il n'est pas visible de cette personne */
  setMember(userId, id, join) {
    const all = this.challenges();
    const c = all.find((x) => x.id === id);
    if (!c || (c.owner !== userId && !this.areFriends(userId, c.owner))) return false;
    if (c.owner === userId) return true;
    if (c.solo) return false;
    c.members = join ? [...new Set([...c.members, userId])] : c.members.filter((m) => m !== userId);
    this.#write('challenges.json', all);
    return true;
  }

  // ---------- encouragements ----------

  reactions() {
    return this.#read('reactions.json', []);
  }

  /** Réaction de `from` à un élément de `to` (remplace la précédente) ; `kind` null la retire */
  react(from, to, item, kind) {
    // Réactions de plus de 180 jours oubliées : sans cela, le plafond, une fois atteint, bloquait pour toujours
    const since = new Date(this.now() - REACTION_DAYS * 86_400_000).toISOString();
    const all = this.reactions().filter((r) => r.at >= since && !(r.from === from && r.to === to && r.item === item));
    if (kind) {
      if (all.filter((r) => r.from === from).length >= MAX_REACTIONS) throw new SocialError(429, 'trop de réactions');
      all.push({ from, to, item, kind, at: new Date(this.now()).toISOString() });
    }
    this.#write('reactions.json', all);
  }
}
