import { Injectable, computed, inject, signal } from '@angular/core';
import { LocalService } from './local.service';
import { LOCAL_MODE } from './runtime';
import { CorosData } from './models';
import { parseDay, startOfDay } from './stats';
import { MotionService } from '../ui/motion';

@Injectable({ providedIn: 'root' })
export class DataService {
  private readonly local = inject(LocalService);
  private readonly motion = inject(MotionService);
  readonly data = signal<CorosData | null>(null);
  readonly error = signal<string | null>(null);
  /** Date de génération du dernier snapshot reçu, même quand ses données sont identiques à celles gardées */
  readonly generatedAt = signal<string | null>(null);
  /** Compte sans données pour l'instant (nouveau compte hébergé : réglages et sources à renseigner, puis synchro) */
  readonly empty = signal(false);
  private upgradeChecked = false;
  /**
   * Données d'exemple à la place des miennes : fichiers de la zone snapshot, en mémoire seulement (core/engine.worker.ts). Tant
   * qu'elles sont affichées, ni saisie, ni synchro, ni rechargement ; on en sort en rechargeant la page (`leaveDemo`).
   */
  private readonly demoFiles = signal<Map<string, Uint8Array> | null>(null);
  readonly demo = computed(() => this.demoFiles() !== null);

  /** Toutes les sorties, triées de la plus ancienne à la plus récente */
  readonly activities = computed(() => this.data()?.activities ?? []);
  readonly firstDay = computed(() => {
    const first = this.activities()[0];
    return first ? parseDay(first.date) : startOfDay(new Date());
  });

  /** Traces GPS encodées (polyline), chargées à la demande */
  readonly routes = signal<Record<string, string> | null>(null);
  private routesLoading = false;

  constructor() {
    this.load();
  }

  async openDemo(): Promise<void> {
    const worker = new Worker(new URL('./engine.worker', import.meta.url), { type: 'module' });
    try {
      const files = await new Promise<Map<string, Uint8Array>>((resolve, reject) => {
        worker.onmessage = ({ data }) => (data.ok ? resolve(data.result) : reject(new Error(data.error)));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage({ id: 0, type: 'demo' });
      });
      const json = (path: string) => JSON.parse(new TextDecoder().decode(files.get(path)));
      this.demoFiles.set(files);
      this.routes.set(json('routes.json'));
      this.generatedAt.set(null);
      this.error.set(null);
      this.data.set(json('coros.json'));
    } finally {
      worker.terminate();
    }
  }

  /** Fichier des données d'exemple (chronologies) ; undefined hors exemple */
  demoFile(path: string): Uint8Array | null | undefined {
    const files = this.demoFiles();
    return files ? (files.get(path) ?? null) : undefined;
  }

  leaveDemo(): void {
    location.assign(document.baseURI);
  }

  loadRoutes(): void {
    if (this.demo()) return;
    if (this.routesLoading) return;
    this.routesLoading = true;
    (LOCAL_MODE ? this.local.routes() : fetch('data/routes.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})))
      .then((r) => this.routes.set(r))
      .catch(() => this.routes.set({}));
  }

  /** Empreinte du dernier snapshot appliqué (contenu sans `generatedAt`) */
  private fingerprint: string | null = null;

  /** Après une synchro : nouvelles données, traces GPS rechargées à la prochaine demande (seulement si le contenu a changé) */
  async reload(): Promise<void> {
    const before = this.fingerprint;
    await this.load();
    if (this.fingerprint !== before && this.routes()) {
      this.routesLoading = false;
      this.loadRoutes();
    }
  }

  /** Nouvelles données : les sorties qui n'existaient pas encore sont signalées (surbrillance dans les listes) */
  private setData(d: CorosData, text?: string): void {
    // Chargement encore en cours quand l'exemple s'est ouvert
    if (this.demo()) return;
    // Rien de changé (hors date de génération) : ni nouveau signal, ni calculs relancés, ni historiques invalidés
    this.generatedAt.set(d.generatedAt ?? null);
    const fp = fingerprintOf(text ?? JSON.stringify(d));
    if (this.data() && fp === this.fingerprint) return;
    this.fingerprint = fp;
    const before = this.data()?.activities;
    if (before) {
      const known = new Set(before.map((a) => a.id));
      const added = d.activities.filter((a) => !known.has(a.id)).map((a) => a.id);
      if (added.length) this.motion.markFresh(added);
    }
    this.data.set(d);
  }

  async load(): Promise<void> {
    if (this.demo()) return;
    if (LOCAL_MODE) {
      // Appli publique : snapshot calculé sur l'appareil ; aucun encore = compte vide (écran de bienvenue)
      try {
        const d = await this.local.snapshot();
        this.empty.set(!d);
        this.error.set(null);
        if (d) this.setData(d);
        // Une fois par ouverture : snapshot d'une version plus ancienne de l'analyse → recalcul, puis rechargement
        if (d && !this.upgradeChecked) {
          this.upgradeChecked = true;
          void this.local.upgrade().then((done) => (done ? this.reload() : undefined), () => undefined);
        }
      } catch (e) {
        this.error.set(`Stockage de l’appareil illisible (${(e as Error).message}).`);
      }
      return;
    }
    try {
      const res = await fetch('data/coros.json', { cache: 'no-cache' });
      // Servi par le NAS pour le compte de la requête : 404 = compte vide, 403 = pas de compte pour ce login
      const text = res.headers.get('content-type')?.includes('json') ? await res.text().catch(() => null) : null;
      const json = text ? parseJson(text) : null;
      if (res.status === 404 && json?.error) return this.empty.set(true);
      if (res.status === 403 && json?.error) return this.error.set(`Accès refusé : ${json.error}.`);
      if (!res.ok || !json) throw new Error(`HTTP ${res.status}`);
      this.empty.set(false);
      this.error.set(null);
      this.setData(json, text ?? undefined);
    } catch (e) {
      this.error.set(`Impossible de charger tes données (${(e as Error).message}). Recharge la page dans un instant.`);
    }
  }
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Contenu du snapshot sans la date de génération (qui change à chaque reconstruction, même sans nouvelle donnée) */
export function fingerprintOf(text: string): string {
  return text.replace(/"generatedAt"\s*:\s*"[^"]*"/, '"generatedAt":""');
}
