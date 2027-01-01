/**
 * Comprendre : une réponse courte par question, sa raison en une phrase et deux ou trois chiffres qui la portent. Chaque question ne
 * retient qu'un calcul, celui des analyses qu'elle ouvre (mêmes seuils que leurs « En bref ») ; sans donnée suffisante, `known` est faux
 * et la réponse le dit.
 */
import { Injectable, computed, inject } from '@angular/core';
import { DataService } from './data.service';
import { DisplayService } from './display.service';
import { HistoryService } from './history.service';
import { Activity, Athlete, Health } from './models';
import { PeriodService } from './period.service';
import { ScienceService } from './science.service';
import { EfPoint, SessionType, acwr, dailyLoads, efSeries, theilSen, vo2maxCurve } from './science';
import { AcwrReading, acwrReading, dataAge, dayVerdict } from './freshness';
import { Status, baselineSeries, estimateOverruled, healthNow, hrvStatus, readinessFor, rhrStatus } from './health';
import { freshnessState, pmc } from './insights';
import { PredictionPoint, REFERENCE_DISTANCES, predictionPoint, sampleDates } from './history';
import { FFA_DISTANCE_LABELS, confirmedLevel, ffaTier, levelRank, racePerformances } from './ffa';
import { durabilitySummary } from './durability';
import { EASY_ABOVE_LT1 } from './plan-review';
import { EASY_OK } from './run-review';
import { QuestionId } from './topics';
import { addDays, parseDay } from './stats';
import { clock, num } from './format';
import { C } from '../ui/palette';

export interface Spark {
  values: (number | null)[];
  color: string;
  /** Zone habituelle, en fond */
  band?: [number, number];
}

export interface Fact {
  label: string;
  value: string;
  note: string;
  spark?: Spark;
}

export interface Answer {
  title: string;
  reason: string;
  /** Faux : pas assez de données pour répondre */
  known: boolean;
  warning?: true;
  facts: Fact[];
  spark?: Spark;
}

const DAY_MS = 86_400_000;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const signed = (x: number, d: 0 | 1 = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(Math.abs(x), d)}`;
const unknown = (title: string, reason: string, facts: Fact[] = []): Answer => ({ title, reason, known: false, facts });
const daysAgo = (iso: string, today: Date) => Math.round((today.getTime() - parseDay(iso).getTime()) / DAY_MS);
const facts = (...list: (Fact | null)[]) => list.filter((f): f is Fact => f !== null).slice(0, 3);

// ---------------------------------------------------------------------------
// Suis-je en forme ? Même verdict que la page Aujourd'hui (`dayVerdict`)
// ---------------------------------------------------------------------------

/** Lecture du ratio de charge aigu / chronique */
export function loadState(r: AcwrReading): { title: string; short: string; text: string } {
  if (r.stale) return { title: `Pas de charge depuis ${r.idleDays} jours`, short: 'À l\'arrêt', text: 'le ratio ne mesure plus que cet arrêt.' };
  if (r.ratio > 1.5) return { title: 'Charge en forte hausse', short: 'En forte hausse', text: 'hausse brutale, prudence.' };
  if (r.ratio > 1.3) return { title: 'Charge en hausse', short: 'En hausse', text: 'charge en nette hausse.' };
  if (r.ratio < 0.8) return { title: 'Charge en baisse', short: 'En baisse', text: 'charge en baisse (affûtage ou repos).' };
  return { title: 'Charge maîtrisée', short: 'Équilibrée', text: 'progression maîtrisée.' };
}

export function formeAnswer(i: { acts: Activity[]; health: Health | null; generatedAt: string | null; today: Date }): Answer {
  const now = i.health ? healthNow(i.health) : null;
  const days = pmc(i.acts, i.today);
  const tsb = days.at(-1)?.tsb ?? null;
  const fresh = freshnessState(tsb ?? 0);
  const hrv = hrvStatus(now?.hrv), rhr = rhrStatus(now?.rhr);
  const ready = now && readinessFor(i.health!, now.date);
  const readiness = ready && !estimateOverruled(ready, hrv, rhr) ? ready.score : null;
  const age = now ? dataAge(now.date, i.today) : i.generatedAt ? dataAge(new Date(i.generatedAt), i.today) : null;
  const v = dayVerdict({
    age, freshLabel: fresh.label, freshTone: fresh.tone, freshText: fresh.text, hrvTone: hrv?.tone, rhrTone: rhr?.tone, readiness,
    parts: [tsb !== null ? 'fraîcheur' : '', hrv ? 'VFC' : ''].filter(Boolean),
  });

  const daily = dailyLoads(i.acts, addDays(i.today, -240), i.today, (a) => a.trainingLoad ?? null);
  const ratios = acwr(daily);
  const load = acwrReading(ratios, daily);
  const vital = (metric: 'hrv' | 'rhr', color: string, s: Status | null, label: string, unit: string, note: (avg: number, mean: number, sd: number) => string): Fact | null => {
    const b = now?.[metric];
    if (!s || b?.avg7 == null || b.mean === null || b.sd === null) return null;
    const values = baselineSeries(i.health!, metric, addDays(now!.date, -29), now!.date).map((x) => x.avg7);
    return { label, value: `${num(b.avg7)} ${unit}`, note: note(b.avg7, b.mean, b.sd), spark: { values, color, band: [b.mean - b.sd, b.mean + b.sd] } };
  };
  const list = facts(
    vital('hrv', C.s3, hrv, 'Variabilité cardiaque', 'ms', (_, m, sd) => `Ta zone habituelle : ${num(m - sd)} à ${num(m + sd)} ms`),
    vital('rhr', C.s1, rhr, 'Cœur au repos', 'bpm', (avg, m) => {
      const d = Math.round(avg - m);
      return d ? `${Math.abs(d)} de ${d > 0 ? 'plus' : 'moins'} que d'habitude` : 'Comme d\'habitude';
    }),
    load && {
      label: 'Charge des 7 derniers jours', value: loadState(load).short,
      note: load.stale ? `Rien depuis ${load.idleDays} jours` : `${num(load.ratio, 2)} fois ta charge habituelle`,
      spark: { values: ratios.slice(-60), color: C.s4, band: [0.8, 1.3] },
    },
    tsb !== null ? { label: 'Fraîcheur', value: signed(tsb, 0), note: fresh.text, spark: { values: days.slice(-60).map((d) => d.tsb), color: C.s2 } } : null,
  );

  if (!v) return unknown('Pas encore de réponse', 'Il faut quelques sorties avec leur charge, ou quelques nuits mesurées.', list);
  if (v.state === 'stale') return unknown('Données trop anciennes', `Dernières données ${age!.label} : synchronise pour une réponse du jour.`, list);
  const hrvText = hrv ? `VFC ${lower(hrv.text)}` : null;
  // Mêmes signaux, dans le même ordre, que `dayVerdict`
  const tired = hrv && !['good', 'neutral'].includes(hrv.tone) ? hrvText! : rhr && rhr.tone !== 'good' ? rhr.text
    : fresh.tone === 'critical' ? fresh.text : `Préparation du jour basse : ${readiness}/100.`;
  const [title, reason] = {
    tired: ['Fatigué, vas-y doucement', tired],
    detrained: ['Très reposé, reprends doucement', fresh.text],
    fresh: ['Oui, frais et reposé', hrvText ?? fresh.text],
    normal: ['Oui, rien à signaler', hrvText ?? fresh.text],
  }[v.state];
  return { title, reason, known: true, ...(v.state === 'tired' ? { warning: true as const } : {}), facts: list, spark: list[0]?.spark };
}

// ---------------------------------------------------------------------------
// Est-ce que je progresse ? La vitesse à FC égale, sinon l'indice de forme
// ---------------------------------------------------------------------------

/** Tendance de l'efficacité (vitesse / FC) sur 12 mois, en % par trimestre */
export function efTrend(series: EfPoint[], today: Date): number | null {
  const pts = series.filter((p) => daysAgo(p.activity.date, today) <= 365);
  if (pts.length < 6) return null;
  const slope = theilSen(pts.map((p) => ({ x: parseDay(p.activity.date).getTime() / DAY_MS, y: p.ef })));
  return (slope * 91) / (sum(pts.map((p) => p.ef)) / pts.length) * 100;
}

/** Tendance de l'indice de forme FC/allure sur 6 mois, en points par mois */
export function formTrend(curve: { date: Date; value: number }[], today: Date): number | null {
  const c = curve.filter((p) => Math.round((today.getTime() - p.date.getTime()) / DAY_MS) <= 182);
  return c.length > 4 ? theilSen(c.map((p) => ({ x: p.date.getTime() / DAY_MS, y: p.value }))) * 30 : null;
}

export function progressOf(ef: number | null, form: number | null): 'up' | 'down' | 'stable' | null {
  const [x, limit] = ef !== null ? [ef, 0.5] : [form, 0.2];
  return x === null ? null : x > limit ? 'up' : x < -limit ? 'down' : 'stable';
}

export function progresAnswer(i: { acts: Activity[]; types: Map<string, SessionType>; athlete: Athlete; today: Date }): Answer {
  const series = efSeries(i.acts, i.types);
  const ef = efTrend(series, i.today);
  const curve = vo2maxCurve(i.acts, i.athlete, i.today);
  const form = formTrend(curve, i.today);
  const state = progressOf(ef, form);
  const year = series.filter((p) => daysAgo(p.activity.date, i.today) <= 365);
  const held = durabilitySummary(i.acts, i.today, 365, (a) => ['interval', 'tempo'].includes(i.types.get(a.id) ?? '')).road;
  const efSpark: Spark = { values: year.map((p) => p.baseline), color: C.s1 };
  const formSpark: Spark = { values: curve.slice(-26).map((p) => p.value), color: C.s2 };
  const list = facts(
    ef !== null ? { label: 'Vitesse à cardio égal', value: `${signed(ef)} %`, note: 'par trimestre, sur 12 mois', spark: efSpark } : null,
    form !== null ? { label: 'Indice de forme', value: num(curve.at(-1)!.value, 1), note: `${signed(form)} par mois sur 6 mois`, spark: formSpark } : null,
    held ? { label: 'Tenue en fin de sortie', value: `${signed(-held.median)} %`, note: `d'efficacité au dernier tiers, sur ${held.n} sorties sur route` } : null,
  );
  if (state === null) return unknown('Pas encore assez de recul', 'Il faut une dizaine de footings comparables sur l\'année : plat, 30 à 100 min, avec la FC.', list);
  const last = year.slice(-15).map((p) => p.activity);
  const perKm = ef !== null ? Math.round((sum(last.map((a) => a.durationSec)) / sum(last.map((a) => a.distanceKm)) * Math.abs(ef)) / 100) : 0;
  const reason = ef === null
    ? `Ton indice de forme : ${signed(form!)} par mois depuis six mois.`
    : state === 'stable'
      ? 'À cardio égal, ton allure bouge à peine d\'un trimestre à l\'autre.'
      : `À cardio égal, ≈ ${perKm} s/km ${state === 'up' ? 'plus vite' : 'plus lent'} à chaque trimestre.`;
  // La vitesse à cardio égal et l'indice de forme, affichés côte à côte, disent l'inverse : le titre ne tranche pas
  const mixed = ef !== null && form !== null && ((state === 'up' && form < -0.2) || (state === 'down' && form > 0.2));
  return {
    title: mixed ? 'C’est partagé' : state === 'up' ? ((ef ?? 0) >= 2 ? 'Oui, nettement' : 'Oui, doucement') : state === 'down' ? 'Un peu plus lent' : 'Tu te maintiens',
    reason: mixed ? `${reason} Mais ton indice de forme ${form! < 0 ? 'recule' : 'monte'} depuis six mois.` : reason, known: true, ...(state === 'down' ? { warning: true as const } : {}), facts: list, spark: ef !== null ? efSpark : formSpark,
  };
}

// ---------------------------------------------------------------------------
// Est-ce que je m'entraîne bien ? Footings vraiment faciles, puis dosage des séances intenses
// ---------------------------------------------------------------------------

/** Séances des 8 dernières semaines par type, et part des séances intenses */
export function intensityOf(acts: Activity[], types: Map<string, SessionType>, today: Date) {
  const recent = acts.filter((a) => daysAgo(a.date, today) < 56);
  const counts = new Map<SessionType, number>();
  for (const a of recent) {
    const t = types.get(a.id) ?? 'easy';
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const n = (t: SessionType) => counts.get(t) ?? 0;
  const hard = n('interval') + n('tempo') + n('race');
  const pct = recent.length ? (hard / recent.length) * 100 : 0;
  return { recent, counts, hard, pct, dose: pct > 25 ? 'high' as const : pct < 8 ? 'low' as const : 'ok' as const };
}

/** Part du temps des footings au-dessus de LT1 (zones du FIT) ; null sous trois footings mesurés */
function aboveLt1(easy: Activity[], min = 3): number | null {
  const z = easy.map((a) => a.fit?.zones3 ?? [0, 0, 0]).filter((x) => sum(x) > 600);
  return z.length >= min ? sum(z.map((x) => x[1] + x[2])) / sum(z.map(sum)) : null;
}

export function entrainementAnswer(i: {
  acts: Activity[]; types: Map<string, SessionType>; today: Date; lt1: number; qualities: { overall: number; goal: string | null } | null;
  /** Mode « Pour le plaisir » : les faits, sans verdict ni manque */
  pleasure?: boolean;
}): Answer {
  const { recent, hard, pct, dose } = intensityOf(i.acts, i.types, i.today);
  const isEasy = (a: Activity) => ['easy', 'recovery'].includes(i.types.get(a.id) ?? 'easy');
  const above = aboveLt1(recent.filter(isEasy));
  const weeks = Array.from({ length: 12 }, (_, k) => aboveLt1(i.acts.filter((a) => isEasy(a) && Math.floor(daysAgo(a.date, i.today) / 7) === 11 - k), 1));
  const sessions = `${hard} séance${hard > 1 ? 's' : ''} intense${hard > 1 ? 's' : ''} sur ${recent.length} sorties en 8 semaines`;
  const list = facts(
    above !== null ? { label: 'Footings au-dessus du premier seuil', value: `${num(above * 100)} %`, note: `du temps au-dessus de ${i.lt1} bpm, 25 % au plus`, spark: { values: weeks, color: C.s4, band: [0, EASY_ABOVE_LT1] } } : null,
    recent.length ? { label: 'Séances intenses', value: `${num(pct)} %`, note: sessions } : null,
    i.qualities ? { label: 'Qualités travaillées', value: `${num(i.qualities.overall * 100)} %`, note: i.qualities.goal ? `de ce que demande ${i.qualities.goal}` : 'des repères d\'un 10 km' } : null,
  );
  if (i.pleasure && recent.length) {
    const plain = list.filter((f) => f.label !== 'Qualités travaillées')
      .map((f) => (f.spark ? { ...f, note: `du temps au-dessus de ${i.lt1} bpm`, spark: { values: weeks, color: C.s4 } } : f));
    return { title: `${recent.length} sortie${recent.length > 1 ? 's' : ''} en 8 semaines`, reason: `${hard} intense${hard > 1 ? 's' : ''}, ${recent.length - hard} en endurance.`, known: true, facts: plain };
  }
  if (recent.length < 4) return unknown('Trop peu de sorties', `${recent.length} sortie${recent.length > 1 ? 's' : ''} en 8 semaines : il en faut au moins quatre pour juger.`, list);
  const base = { known: true, facts: list, ...(above !== null ? { spark: list[0].spark } : {}) };
  if (above !== null && above > EASY_ABOVE_LT1) {
    return { ...base, title: 'Footings trop rapides', reason: `${num(above * 100)} % de leur temps au-dessus de ton premier seuil.`, warning: true };
  }
  if (dose === 'high') return { ...base, title: 'Beaucoup d\'intensité', reason: `${sessions} : garde des jours vraiment faciles autour.`, warning: true };
  if (dose === 'low') return { ...base, title: 'Surtout de l\'endurance', reason: `${sessions}. Une par semaine aiderait à gagner en vitesse.`, warning: true };
  return { ...base, title: 'Oui, bon dosage', reason: `${sessions}${above !== null && above <= EASY_OK ? ', et des footings vraiment faciles' : ''}.` };
}

// ---------------------------------------------------------------------------
// Que puis-je viser ? Consensus des modèles d'aujourd'hui (la courbe des chronos estimés de Courses)
// ---------------------------------------------------------------------------

export function viserAnswer(now: PredictionPoint['times'], history: PredictionPoint[] | null, pleasure = false): Answer {
  // « Pour le plaisir » : le niveau du jour seul, sans le comparer
  if (pleasure) history = null;
  const list = facts(...REFERENCE_DISTANCES.filter((d) => d.key !== '5k').map((d): Fact | null => {
    const sec = now[d.key];
    if (!sec) return null;
    const past = (history ?? []).map((p) => p.times[d.key] ?? null);
    const first = past.find((x) => x !== null) ?? null;
    // Sous 0,5 %, l'écart est du bruit
    const delta = first !== null && past.length > 1 ? first - sec : null;
    const note = delta === null ? 'Ton niveau d\'aujourd\'hui' : Math.abs(delta) < sec * 0.005 ? 'Comme il y a six mois' : `${clock(Math.abs(delta))} de ${delta > 0 ? 'mieux' : 'plus'} qu'il y a six mois`;
    // Plus rapide en haut
    return { label: d.label, value: clock(sec), note, ...(pleasure ? {} : { spark: { values: past.map((x) => (x === null ? null : -x)), color: C.s2 } }) };
  }));
  const ten = now['10k'];
  if (!ten) return unknown('Pas encore d\'estimation', 'Il faut une course ou un effort soutenu récent pour estimer tes chronos.', list);
  return { title: `${clock(ten)} sur 10 km`, reason: now.semi ? `Et ${clock(now.semi)} au semi, à ton niveau d'aujourd'hui.` : 'À ton niveau d\'aujourd\'hui.', known: true, facts: list, spark: list[0].spark };
}

// ---------------------------------------------------------------------------
// Où je me situe ? Barème FFA, sinon la place dans la dernière course classée
// ---------------------------------------------------------------------------

export function situerAnswer(i: { acts: Activity[]; types: Map<string, SessionType>; sex: 'M' | 'F'; chip: Map<string, number>; today: Date }): Answer {
  const races = i.acts.filter((a) => i.types.get(a.id) === 'race' || a.result);
  const perfs = racePerformances(races, i.sex, i.chip);
  const confirmed = confirmedLevel(perfs, i.today);
  const best = perfs.length ? perfs.reduce((b, p) => (levelRank(p.grade.level) < levelRank(b.grade.level) ? p : b)) : null;
  const ranked = races.filter((a) => a.result?.rank && a.result.finishers).at(-1)?.result ?? null;
  const ahead = ranked ? Math.floor((1 - ranked.rank! / ranked.finishers!) * 100) : null;
  const spark: Spark = { values: perfs.slice(-12).map((p) => -levelRank(p.grade.level)), color: C.s1 };
  const list = facts(
    confirmed ? { label: 'Niveau acquis', value: confirmed, note: `${ffaTier(confirmed)} · deux courses de ce niveau en 12 mois` } : null,
    best?.grade.level ? { label: 'Meilleur niveau', value: best.grade.level, note: `${FFA_DISTANCE_LABELS[best.distM]} en ${clock(best.sec)}${best.grade.next ? ` · ${best.grade.next} en ${clock(best.grade.nextSec!)}` : ''}`, spark } : null,
    ranked ? { label: 'Dernière course classée', value: `Top ${Math.max(1, 100 - ahead!)} %`, note: `${num(ranked.rank!)}ᵉ sur ${num(ranked.finishers!)} arrivants` } : null,
  );
  const placed = ahead ? `Devant ${ahead} % des arrivants de ta dernière course classée.` : null;
  const level = confirmed ?? best?.grade.level ?? null;
  if (level) {
    const reason = confirmed ? placed ?? `${confirmed} au barème FFA : deux courses de ce niveau en 12 mois.` : `${level} sur ta meilleure course ; il en faut deux en 12 mois pour l'acquérir.`;
    return { title: `Niveau ${ffaTier(level).toLowerCase()}`, reason, known: true, facts: list, spark };
  }
  if (ahead) return { title: `Devant ${ahead} % des arrivants`, reason: 'À ta dernière course classée. Aucune course au niveau du barème FFA pour l\'instant.', known: true, facts: list };
  if (best) return { title: 'Barème à portée', reason: `Le premier niveau, D7, demande ${clock(best.grade.nextSec!)} sur ${FFA_DISTANCE_LABELS[best.distM]}.`, known: true, facts: list };
  return unknown('Pas encore de course', 'Déclare une course de 5 km au marathon pour te situer au barème FFA.', list);
}

/** Les cinq réponses, calculées une fois pour Comprendre, la page d'une question et les « En bref » des analyses */
@Injectable({ providedIn: 'root' })
export class AnswersService {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly hist = inject(HistoryService);
  private readonly display = inject(DisplayService);
  private readonly today = inject(PeriodService).today;
  private readonly acts = this.store.activities;

  /** Chrono estimé aujourd'hui sur les distances de référence */
  readonly times = computed(() => predictionPoint(this.acts(), this.sci.types(), this.sci.athlete(), this.today).times);

  private readonly forme = computed(() =>
    formeAnswer({ acts: this.acts(), health: this.store.data()?.health ?? null, generatedAt: this.store.generatedAt(), today: this.today }));
  private readonly progres = computed(() =>
    progresAnswer({ acts: this.acts(), types: this.sci.types(), athlete: this.sci.athlete(), today: this.today }));
  private readonly entrainement = computed(() => {
    const q = this.sci.qualityLoad();
    return entrainementAnswer({
      acts: this.acts(), types: this.sci.types(), today: this.today, lt1: this.sci.hrLimits().lt1,
      qualities: q && { overall: q.report.overall, goal: q.goal?.name ?? null }, pleasure: this.display.pleasure(),
    });
  });
  private readonly viser = computed(() => viserAnswer(this.times(), this.hist.predictions(sampleDates(addDays(this.today, -182), this.today)), this.display.pleasure()));
  private readonly situer = computed(() =>
    situerAnswer({ acts: this.acts(), types: this.sci.types(), sex: this.sci.athlete().sex, chip: this.sci.chip(), today: this.today }));

  answer(id: QuestionId): Answer {
    return this[id]();
  }
}
