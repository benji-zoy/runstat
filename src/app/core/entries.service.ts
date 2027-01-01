import { Injectable, computed, inject, signal } from '@angular/core';
import { EntryError } from './entry-error';
import { LocalService } from './local.service';
import { LOCAL_MODE } from './runtime';
import { DataService } from './data.service';
import { SyncService } from './sync.service';
import { DeviceSyncService } from './device-sync.service';
import { Activity, ActivitySource, Athlete, CorosData, Goal, HealthSource, RaceResult, TrainingPlan, Cycle } from './models';
import type { RunnerCard, RunnerCardsFile } from '../../engine/runner-card';
import type { CourseNamesFile, Pause, PauseFile, RunNote, Shoe, ShoesFile } from '../../engine/journal';
import { remapPlanLinks, type PlanLinksFile } from '../../engine/plan/links';
import { addSession, editSession, type PlanSession, type SessionPatch } from '../../engine/plan/plan';

export { EntryError } from './entry-error';

/**
 * Saisie depuis le site (objectifs, bilans, classements, réglages, sources) : écrit dans data-raw/ sur le NAS
 * (scripts/sync/server.mjs → entries.mjs), affiche tout de suite le changement puis recharge après la reconstruction.
 * Appli publique (local-first) : écrit dans IndexedDB (core/local.service.ts) avec les mêmes règles, puis recalcule sur l'appareil.
 * Sans service de synchro ni mode local (ng serve), `available` reste faux et les boutons de saisie sont masqués.
 */
@Injectable({ providedIn: 'root' })
export class EntriesService {
  private readonly store = inject(DataService);
  private readonly sync = inject(SyncService);
  private readonly local = inject(LocalService);
  private readonly device = inject(DeviceSyncService);
  /** Peut saisir : NAS joignable, ou mode local-first */
  readonly available = computed(() => !this.store.demo() && (LOCAL_MODE || this.sync.writable()));
  readonly saving = signal(false);
  /** Envoi de l'archive Strava : part envoyée (0 à 1), null hors envoi */
  readonly uploading = signal<number | null>(null);

  /** Remplace toute la liste des objectifs (ajout, modification, suppression, bilan) */
  async saveGoals(goals: Goal[]): Promise<void> {
    // Prévision et plan : ajoutés par la reconstruction, enregistrés ailleurs
    const body = goals.map(({ forecast, plan, ...g }) => g);
    const saved = (await this.send('PUT', 'goals', body)).saved as Goal[];
    this.patch((d) => {
      // La prévision météo est recalculée par la reconstruction ; gardée en attendant si le départ n'a pas bougé
      const old = new Map((d.goals ?? []).map((g) => [g.id, g]));
      const goals = saved.map((g) => {
        const o = old.get(g.id);
        const kept = o?.plan ? { ...g, plan: o.plan } : g;
        return o?.forecast && o.date === g.date && o.startTime === g.startTime ? { ...kept, forecast: o.forecast } : kept;
      });
      return { ...d, goals };
    });
  }

  /** Remplace toute la liste des cycles d'entraînement sans course */
  async saveCycles(cycles: Cycle[]): Promise<void> {
    const body = cycles.map(({ plan, ...c }) => c);
    const saved = (await this.send('PUT', 'cycles', body)).saved as Cycle[];
    this.patch((d) => {
      const old = new Map((d.cycles ?? []).map((c) => [c.id, c]));
      return { ...d, cycles: saved.map((c) => (old.get(c.id)?.plan ? { ...c, plan: old.get(c.id)!.plan } : c)) };
    });
  }

  async saveAthlete(athlete: Athlete): Promise<void> {
    const saved = (await this.send('PUT', 'athlete', athlete)).saved as Athlete;
    this.patch((d) => ({ ...d, athlete: saved }));
  }

  /** Sources de l'instance ; la reconstruction complète (quelques minutes) suit, puis le rechargement */
  async saveSources(sources: { activities: ActivitySource; health: HealthSource }): Promise<void> {
    const saved = (await this.send('PUT', 'sources', sources)).saved as CorosData['sources'];
    this.patch((d) => ({ ...d, sources: saved }));
  }

  /**
   * Archive Strava (zip de l'export du compte) envoyée au NAS, qui l'importe puis reconstruit les données.
   * XMLHttpRequest plutôt que fetch : seule façon de suivre la progression d'un envoi.
   */
  async uploadStravaArchive(file: File): Promise<void> {
    this.uploading.set(0);
    try {
      if (LOCAL_MODE) {
        // Sur l'appareil : lue par morceaux, jamais envoyée ; progression de l'import des tracés
        await this.local.importArchive(file, (p) => this.uploading.set(p));
        await this.store.reload();
        return;
      }
      const { status, body } = await new Promise<{ status: number; body: { error?: string } }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', 'api/strava/archive');
        xhr.setRequestHeader('X-RunStat', 'sync');
        xhr.setRequestHeader('Content-Type', 'application/zip');
        xhr.upload.onprogress = (e) => e.lengthComputable && this.uploading.set(e.loaded / e.total);
        xhr.onload = () => {
          let json = {};
          try {
            json = JSON.parse(xhr.responseText);
          } catch {}
          resolve({ status: xhr.status, body: json });
        };
        xhr.onerror = () => reject(new EntryError(['Service de synchro injoignable']));
        xhr.send(file);
      });
      if (status === 413) throw new EntryError(['Archive trop volumineuse (2 Go au plus)']);
      if (status < 200 || status >= 300) throw new EntryError([body.error ?? `HTTP ${status}`]);
      void this.sync.followImport();
    } finally {
      this.uploading.set(null);
    }
  }

  /** Appli Strava de l'athlète, écrite dans secrets/ du NAS : le secret n'est jamais relu par le site */
  async saveStravaClient(clientId: string, clientSecret: string): Promise<void> {
    // Appli publique : identifiants gardés sur l'appareil (et dans la sauvegarde chiffrée), jamais envoyés au NAS
    if (LOCAL_MODE) return this.device.saveStravaApp(clientId, clientSecret);
    await this.send('PUT', 'strava/client', { client_id: clientId, client_secret: clientSecret });
  }

  /** Clé personnelle Garmin : essayée auprès de Garmin puis gardée (secrets/ du NAS, ou l'appareil), jamais relue par le site */
  async saveGarminKey(apiKey: string, days: number): Promise<void> {
    if (LOCAL_MODE) return this.device.saveGarminKey(apiKey, days);
    await this.send('PUT', 'garmin/key', { apiKey, days });
  }

  async removeGarminKey(): Promise<void> {
    if (LOCAL_MODE) return this.device.removeGarminKey();
    await this.send('DELETE', 'garmin/key');
  }

  /** Classement officiel d'une course ; remplace l'éventuel fichier rattaché par la date */
  async saveResult(activityId: string, result: Omit<RaceResult, 'file'>, replaces?: string): Promise<void> {
    const { activityId: _, ...saved } = (await this.send('PUT', `results/${activityId}${query(replaces)}`, result)).saved as RaceResult & { activityId: string };
    this.patchActivity(activityId, (a) => ({ ...a, result: saved }));
    // Déclarer la course l'emporte sur un type corrigé avant
    const type = this.store.data()?.activities.find((a) => a.id === activityId)?.journal?.type;
    if (type && type !== 'race') await this.saveRunNote(activityId, { type: undefined });
  }

  async deleteResult(activityId: string, replaces?: string): Promise<void> {
    await this.send('DELETE', `results/${activityId}${query(replaces)}`);
    this.patchActivity(activityId, ({ result, ...a }) => a);
  }

  /** Ressenti, type corrigé ou paire d'une sortie : seuls les champs donnés changent, `undefined` en efface un */
  async saveRunNote(activityId: string, patch: Partial<RunNote>): Promise<void> {
    const current = this.store.data()?.activities.find((a) => a.id === activityId)?.journal;
    const saved = (await this.send('PUT', `run-notes/${activityId}`, { ...current, ...patch })).saved as RunNote;
    this.patchActivity(activityId, ({ journal, ...a }) => (Object.keys(saved).length ? { ...a, journal: saved } : a));
  }

  /** Paires de chaussures (remplace toute la liste) */
  async saveShoes(shoes: Shoe[]): Promise<void> {
    const saved = (await this.send('PUT', 'shoes', { v: 1, shoes })).saved as ShoesFile;
    this.patch((d) => ({ ...d, shoes: saved.shoes }));
  }

  /** Nom d'un parcours (`ids` : ses sorties, la première d'abord) ; vide : nom effacé */
  async saveCourseName(ids: string[], name: string): Promise<void> {
    const names = { ...this.store.data()?.courseNames };
    for (const id of ids) delete names[id];
    if (name.trim()) names[ids[0]] = name.trim();
    const saved = (await this.send('PUT', 'course-names', { v: 1, names })).saved as CourseNamesFile;
    this.patch((d) => ({ ...d, courseNames: saved.names }));
  }

  /** Arrêts déclarés (remplace toute la liste) */
  async savePauses(pauses: Pause[]): Promise<void> {
    const saved = (await this.send('PUT', 'pause', { v: 1, pauses })).saved as PauseFile;
    this.patch((d) => ({ ...d, pauses: saved.pauses }));
  }

  /** Liens manuels séances prévues ↔ sorties (remplace toute la liste) : sans reconstruction, le rapprochement est calculé à l'affichage */
  async savePlanLinks(file: PlanLinksFile): Promise<void> {
    const saved = (await this.send('PUT', 'plan-links', file, { rebuild: false })).saved as PlanLinksFile;
    this.patch((d) => ({ ...d, planLinks: saved }));
  }

  /** Carte de coureur générée : remplace celle de la même année ; la reconstruction qui suit la recopie dans le snapshot */
  async saveRunnerCard(card: RunnerCard): Promise<void> {
    const cards = [...(this.store.data()?.runnerCards ?? []).filter((c) => c.year !== card.year), card].sort((a, b) => a.year - b.year);
    const saved = (await this.send('PUT', 'runner-cards', { v: 1, cards })).saved as RunnerCardsFile;
    this.patch((d) => ({ ...d, runnerCards: saved.cards }));
  }

  /** Plan d'entraînement importé d'un objectif (remplace le précédent : la fusion est faite avant, par mergePlan) */
  async savePlan(plan: TrainingPlan): Promise<void> {
    const saved = (await this.send('PUT', `plans/${plan.goalId}`, plan)).saved as TrainingPlan;
    this.patch((d) => ({
      ...d,
      goals: (d.goals ?? []).map((g) => (g.id === plan.goalId ? { ...g, plan: saved } : g)),
      cycles: (d.cycles ?? []).map((c) => (c.id === plan.goalId ? { ...c, plan: saved } : c)),
    }));
  }

  /**
   * Modifie (`patch`) ou supprime (`null`) une séance du plan, à la main. Les liens manuels suivent la séance (nouvelle clé) ou
   * disparaissent avec elle ; un plan déjà envoyé dans COROS est marqué « à renvoyer » (`coros.editedAt`).
   */
  async editPlanSession(goalId: string, key: string, patch: SessionPatch | null): Promise<void> {
    const plan = this.planFor(goalId);
    if (!plan) throw new EntryError(['aucun plan pour cet objectif']);
    const { plan: next, moved } = editSession(plan, key, patch);
    if (next === plan) throw new EntryError(['séance introuvable : le plan a changé']);
    await this.savePlan(next);
    const links = this.store.data()?.planLinks;
    if (moved && links) {
      const remapped = remapPlanLinks(links, moved.from, moved.to);
      if (remapped !== links) await this.savePlanLinks(remapped);
    }
  }

  /** Ajoute une séance au plan (même effet sur COROS que `editPlanSession`) */
  async addPlanSession(goalId: string, session: PlanSession): Promise<void> {
    const plan = this.planFor(goalId);
    if (!plan) throw new EntryError(['aucun plan pour cet objectif']);
    try {
      await this.savePlan(addSession(plan, session));
    } catch (e) {
      if (e instanceof RangeError) throw new EntryError([e.message]);
      throw e;
    }
  }

  async deletePlan(goalId: string): Promise<void> {
    await this.send('DELETE', `plans/${goalId}`);
    this.patch((d) => ({
      ...d,
      goals: (d.goals ?? []).map(({ plan, ...g }) => (g.id === goalId ? g : { ...g, ...(plan ? { plan } : {}) })),
      cycles: (d.cycles ?? []).map(({ plan, ...c }) => (c.id === goalId ? c : { ...c, ...(plan ? { plan } : {}) })),
    }));
  }

  /** Envoi du plan dans le calendrier COROS : sur l'appareil tout de suite, sur le NAS en file (résultat au rechargement) */
  async sendPlanToCoros(goalId: string): Promise<string> {
    this.saving.set(true);
    try {
      if (LOCAL_MODE) {
        const msg = await this.device.pushPlan(goalId);
        await this.local.rebuild();
        await this.store.reload();
        return msg;
      }
      const stamp = () => {
        const c = this.planFor(goalId)?.coros;
        return `${c?.sentAt ?? ''}|${c?.errorAt ?? ''}`;
      };
      const before = stamp();
      let res: Response;
      try {
        res = await fetch(`api/plans/${goalId}/coros`, { method: 'POST', headers: { 'X-RunStat': 'sync' } });
      } catch {
        throw new EntryError(['Service de synchro injoignable']);
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new EntryError([json.error ?? `HTTP ${res.status}`]);
      await this.sync.follow();
      if (stamp() === before) return 'Envoi demandé : le résultat s’affichera ici dès que le NAS l’aura fait.';
      const plan = this.planFor(goalId);
      if (plan?.coros?.errorAt && (!plan.coros.sentAt || plan.coros.errorAt > plan.coros.sentAt)) throw new EntryError([`COROS : ${plan.coros.error}`]);
      return plan?.coros?.sentAt ? `Plan envoyé dans COROS : ${plan.coros.sessions} séances sur ${plan.coros.weeks} semaines.` : 'Envoi demandé.';
    } finally {
      this.saving.set(false);
    }
  }

  /** Plan importé d'un objectif ou d'un cycle */
  private planFor(id: string): TrainingPlan | undefined {
    const d = this.store.data();
    return d?.goals?.find((g) => g.id === id)?.plan ?? d?.cycles?.find((c) => c.id === id)?.plan;
  }

  private async send(method: 'PUT' | 'DELETE', path: string, body?: unknown, { rebuild = true } = {}): Promise<{ saved: unknown }> {
    if (this.store.demo()) throw new EntryError(['Données d’exemple : rien ne s’enregistre']);
    this.saving.set(true);
    try {
      if (LOCAL_MODE) {
        const out = await this.local.apply(method, path, body);
        // Recalcul sur l'appareil (zones FC, prévision météo…) puis rechargement, sans bloquer le formulaire
        if (rebuild) void this.local.rebuild().then(() => this.store.reload(), () => undefined);
        return out;
      }
      let res: Response;
      try {
        res = await fetch(`api/${path}`, {
          method,
          headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw new EntryError(['Service de synchro injoignable']);
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new EntryError(json.errors ?? [json.error ?? `HTTP ${res.status}`]);
      // Reconstruction en arrière-plan (prévision météo, zones FC…) : suivie sans bloquer le formulaire
      if (rebuild) void this.sync.follow();
      return json;
    } finally {
      this.saving.set(false);
    }
  }

  private patch(fn: (d: CorosData) => CorosData): void {
    const d = this.store.data();
    if (d) this.store.data.set(fn(d));
  }

  private patchActivity(id: string, fn: (a: Activity) => Activity): void {
    this.patch((d) => ({ ...d, activities: d.activities.map((a) => (a.id === id ? fn(a) : a)) }));
  }
}

const query = (replaces?: string) => (replaces ? `?replaces=${encodeURIComponent(replaces)}` : '');
