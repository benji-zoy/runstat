import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { DataService } from '../../core/data.service';
import { EntriesService } from '../../core/entries.service';
import { Goal, GoalCourse } from '../../core/models';
import { clock, num, raceDuration } from '../../core/format';
import { parseGpx } from '../../core/course';
import { IconComponent } from '../icon';
import { FormDialogComponent, durationHint, errorList, opt } from './form-dialog';

type Mode = 'finish' | 'time' | 'range';

const PRESETS = [
  { label: '5 km', km: 5 },
  { label: '10 km', km: 10 },
  { label: 'Semi', km: 21.0975 },
  { label: 'Marathon', km: 42.195 },
];

/** « Semi de Paris » le 2027-05-16 → semi-de-paris-2027-05 */
export function goalId(name: string, date: string, taken: string[]): string {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'course';
  const id = `${base}-${date.slice(0, 7)}`;
  let out = id;
  for (let i = 2; taken.includes(out); i++) out = `${id}-${i}`;
  return out;
}

/** Ajout et modification d'un objectif (Courses) : distance, terrain, chrono visé ou « finir », lieu pour la météo */
@Component({
  selector: 'app-goal-form',
  imports: [ReactiveFormsModule, FormDialogComponent, IconComponent],
  template: `
    <app-form-dialog heading="Ta course" [errors]="errors()"
      [busy]="entries.saving()" (save)="save()">
      <div class="fields" [formGroup]="form">
        <label class="field wide">Nom
          <input formControlName="name" required maxlength="80" autofocus placeholder="Semi-marathon de Paris" />
        </label>
        <div class="wide trio">
          <label class="field">Date <input type="date" formControlName="date" required /></label>
          <label class="field">Distance (km)
            <input type="number" formControlName="distanceKm" min="0.4" max="500" step="any" inputmode="decimal" required />
          </label>
          <label class="field">D+ (m)
            <input type="number" formControlName="elevGain" min="0" step="10" inputmode="numeric" />
          </label>
        </div>
        <div class="wide terrain">
          <div class="chips" role="group" aria-label="Distances courantes">
            @for (p of presets; track p.km) {
              <button type="button" class="chip" [class.active]="form.controls.distanceKm.value === p.km" (click)="form.controls.distanceKm.setValue(p.km)">{{ p.label }}</button>
            }
          </div>
          <div class="seg" role="group" aria-label="Terrain">
            <button type="button" [class.active]="form.controls.kind.value === 'road'" (click)="form.controls.kind.setValue('road')">Route</button>
            <button type="button" [class.active]="form.controls.kind.value === 'trail'" (click)="form.controls.kind.setValue('trail')">Trail</button>
          </div>
        </div>

        <h3 class="wide">Ton objectif</h3>
        <div class="wide aims">
          <button type="button" [attr.aria-pressed]="mode() !== 'finish'" (click)="mode() === 'finish' && mode.set('time')"><b>Un chrono</b><small>ou une fourchette</small></button>
          <button type="button" [attr.aria-pressed]="mode() === 'finish'" (click)="mode.set('finish')"><b>Finir</b><small>sans viser de temps</small></button>
        </div>
        @if (mode() !== 'finish') {
          @if (mode() === 'range') {
            <label class="field">Au mieux
              <input formControlName="stretch" placeholder="1:42:00" autocomplete="off" />
              <span class="hint">{{ preview(form.controls.stretch.value) }}</span>
            </label>
          }
          <label class="field">{{ mode() === 'range' ? 'Au plus' : 'Chrono visé' }}
            <input formControlName="target" placeholder="1:45:00 ou 1h45" autocomplete="off" />
            <span class="hint">{{ preview(form.controls.target.value) }}</span>
          </label>
          <button type="button" class="wide switch" (click)="mode.set(mode() === 'range' ? 'time' : 'range')">{{ mode() === 'range' ? 'Un seul chrono' : 'Viser une fourchette' }}</button>
        }
        <label class="field wide">Barrière horaire à l’arrivée (facultatif)
          <input formControlName="cutoff" placeholder="4:30" autocomplete="off" />
          <span class="hint">{{ preview(form.controls.cutoff.value, 'Le temps maximal pour finir, depuis le départ. Laisse vide s’il n’y en a pas.') }}</span>
        </label>
        @if (course()?.waypoints; as wps) {
          <details class="wide more">
            <summary>Barrières aux points de passage</summary>
            <div class="fields">
              @for (w of wps; track $index) {
                <label class="field">{{ w.name }} · km {{ num(w.km, 1) }}
                  <input [value]="cuts()[$index]" (input)="setCut($index, $any($event.target).value)" placeholder="2:15" autocomplete="off" />
                  <span class="hint">{{ preview(cuts()[$index], 'Temps depuis le départ', w.km) }}</span>
                </label>
              }
            </div>
          </details>
        }
        <p class="wide shows" role="status"><app-icon name="target" /><span><small>RunStat affichera</small><b>{{ shows() }}</b></span></p>

        <details class="wide more" [open]="more()" (toggle)="more.set($any($event.target).open)">
          <summary>Départ, tracé GPX, lieu{{ mains().length ? ', course de préparation' : '' }}</summary>
          <div class="fields">
            <label class="field">Heure de départ <input type="time" formControlName="startTime" /></label>
            <label class="field">Dénivelé négatif (m)
              <input type="number" formControlName="elevLoss" min="0" step="10" inputmode="numeric" placeholder="= D+ si vide" />
            </label>
            <div class="field wide">Tracé GPX
              <div class="gpx">
                <label class="btn">{{ course() ? 'Remplacer le tracé' : 'Importer un GPX' }}
                  <input type="file" accept=".gpx,application/gpx+xml" (change)="importGpx($event)" hidden />
                </label>
                @if (course(); as c) {
                  <span class="hint">{{ c.file ?? 'Tracé' }} · {{ c.waypoints?.length ?? 0 }} point{{ (c.waypoints?.length ?? 0) > 1 ? 's' : '' }} de passage</span>
                  <button type="button" class="btn" (click)="course.set(null); gpxNote.set('')">Retirer</button>
                }
              </div>
              <span class="hint">{{ gpxNote() || 'Le profil et les points de passage (ravitaillements) servent à la prédiction et aux temps de passage. Seul le profil est gardé, pas les coordonnées.' }}</span>
            </div>
            <label class="field">Latitude du départ <input type="number" formControlName="lat" step="any" min="-90" max="90" inputmode="decimal" placeholder="45.00" /></label>
            <label class="field">Longitude du départ <input type="number" formControlName="lon" step="any" min="-180" max="180" inputmode="decimal" placeholder="3.00" /></label>
            <span class="hint wide">Pour la prévision météo, 15 jours avant. Sans lieu : ton lieu de sortie habituel.</span>
            @if (mains().length) {
              <label class="field wide">Course de préparation pour
                <select formControlName="parent">
                  <option value="">Aucune : objectif principal</option>
                  @for (m of mains(); track m.id) {
                    <option [value]="m.id">{{ m.name }} ({{ m.date }})</option>
                  }
                </select>
                <span class="hint">Un objectif secondaire est intégré au plan d'entraînement de l'objectif principal.</span>
              </label>
            }
          </div>
        </details>
      </div>
      @if (editing()) {
        <button danger type="button" class="btn danger" (click)="remove()" [disabled]="entries.saving()">Supprimer</button>
      }
    </app-form-dialog>
  `,
  styles: `
    .gpx { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .gpx label.btn { cursor: pointer; }
    .trio { display: grid; grid-template-columns: 1.45fr 1fr 1fr; gap: 0.6rem; }
    .trio .field { min-width: 0; }
    .trio input { width: 100%; min-width: 0; }
    .terrain { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: space-between; align-items: center; }
    h3 { margin-top: 0.4rem; }
    .aims { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
    .aims button {
      display: grid; justify-items: center; align-content: center; min-height: 64px; padding: 0.5rem; cursor: pointer; font: inherit;
      color: var(--text-primary); background: var(--surface-2); border: 2px solid transparent; border-radius: 10px;
    }
    .aims button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); }
    .aims small { color: var(--text-secondary); font-size: var(--fs-s); }
    .switch { justify-self: start; min-height: 44px; margin: -0.5rem 0; padding: 0; border: 0; background: none; color: var(--accent-text); font: 600 var(--fs-m) var(--font-body); cursor: pointer; }
    .shows { display: flex; gap: 0.75rem; align-items: center; margin: 0; padding: 0.8rem 0.95rem; border-radius: var(--radius); background: var(--surface-2); }
    .shows app-icon { flex: none; color: var(--accent); --icon: 1.4rem; }
    .shows span { display: grid; }
    .shows small { color: var(--text-muted); font-size: var(--fs-s); }
    .fields > .hint { font-size: var(--fs-s); color: var(--text-muted); }
    .more summary { padding: 0.7rem 0; cursor: pointer; font-weight: 600; font-size: var(--fs-m); color: var(--accent-text); }
  `,
})
export class GoalFormComponent {
  protected readonly entries = inject(EntriesService);
  private readonly store = inject(DataService);
  private readonly router = inject(Router);
  private readonly dialog = viewChild.required(FormDialogComponent);

  protected readonly presets = PRESETS;
  protected readonly editing = signal<Goal | null>(null);
  protected readonly mode = signal<Mode>('time');
  protected readonly errors = signal<string[]>([]);
  /** Champs moins courants dépliés */
  protected readonly more = signal(false);
  /** Barrière saisie (pour dire ce que RunStat affichera) */
  private readonly cutoff = signal('');
  protected readonly shows = computed(() => this.mode() === 'range' ? 'Tes chances pour chaque bout de la fourchette'
    : this.mode() === 'time' ? 'Tes chances de passer sous ce chrono'
    : this.cutoff().trim() ? 'Tes chances d’arriver avant la barrière' : 'Un mot sur ta préparation, sans pourcentage');
  /** Profil du tracé importé (gardé tel quel à l'enregistrement) */
  protected readonly course = signal<GoalCourse | null>(null);
  protected readonly gpxNote = signal('');
  /** Barrières saisies, dans l'ordre des points de passage du tracé */
  protected readonly cuts = signal<string[]>([]);
  protected readonly num = num;

  private readonly fb = inject(FormBuilder).nonNullable;
  protected readonly form = this.fb.group({
    name: '',
    date: '',
    startTime: '',
    distanceKm: this.fb.control<number | null>(null),
    kind: 'road' as 'road' | 'trail',
    elevGain: this.fb.control<number | null>(null),
    elevLoss: this.fb.control<number | null>(null),
    target: '',
    stretch: '',
    cutoff: '',
    lat: this.fb.control<number | null>(null),
    lon: this.fb.control<number | null>(null),
    parent: '',
  });
  /** Après l'enregistrement d'un nouvel objectif : ouvrir sa fiche (faux depuis l'assistant de plan) */
  private navigate = true;
  private readonly date = signal('');

  /** Objectifs principaux possibles : ni secondaires, ni celui-ci, après la date choisie */
  protected readonly mains = computed(() => {
    const me = this.editing();
    const date = this.date();
    const goals = this.store.data()?.goals ?? [];
    const hasChildren = me && goals.some((g) => g.parent === me.id);
    if (hasChildren) return [];
    return goals.filter((g) => !g.parent && g.id !== me?.id && (!date || g.date > date)).sort((a, b) => a.date.localeCompare(b.date));
  });

  constructor() {
    this.form.controls.date.valueChanges.subscribe((d) => this.date.set(d));
    this.form.controls.cutoff.valueChanges.subscribe((c) => this.cutoff.set(c));
  }

  /** Sans argument : nouvel objectif ; `parent` : nouvel objectif secondaire de cet objectif (sans quitter la page) */
  open(goal?: Goal, { parent }: { parent?: string } = {}): void {
    this.navigate = !parent;
    this.editing.set(goal ?? null);
    this.errors.set([]);
    this.course.set(goal?.course ?? null);
    this.cuts.set((goal?.course?.waypoints ?? []).map((w) => (w.cutoffSec ? clock(w.cutoffSec) : '')));
    this.gpxNote.set('');
    this.more.set(!goal && !!parent);
    this.mode.set(!goal ? 'time' : goal.stretchSec ? 'range' : goal.targetSec ? 'time' : 'finish');
    this.form.reset({
      name: goal?.name ?? '',
      date: goal?.date ?? '',
      startTime: goal?.startTime ?? '',
      distanceKm: goal?.distanceKm ?? null,
      kind: goal?.kind ?? 'road',
      elevGain: goal?.elevGain ?? null,
      elevLoss: goal?.elevLoss ?? null,
      target: goal?.targetSec ? clock(goal.targetSec) : '',
      stretch: goal?.stretchSec ? clock(goal.stretchSec) : '',
      cutoff: goal?.cutoffSec ? clock(goal.cutoffSec) : '',
      lat: goal?.lat ?? null,
      lon: goal?.lon ?? null,
      parent: goal?.parent ?? parent ?? '',
    });
    this.date.set(goal?.date ?? '');
    this.dialog().open();
  }

  /** Lecture du GPX sur l'appareil : profil compact, distance, D+ et D− (modifiables), départ pour la météo */
  protected async importGpx(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) return this.errors.set(['GPX trop volumineux (30 Mo au plus)']);
    try {
      const p = parseGpx(await file.text(), file.name);
      const c = this.form.controls;
      // Les barrières déjà saisies suivent les points de même nom
      const typed = new Map((this.course()?.waypoints ?? []).map((w, i) => [w.name, this.cuts()[i] ?? '']));
      this.cuts.set((p.course.waypoints ?? []).map((w) => typed.get(w.name) ?? ''));
      this.course.set(p.course);
      c.distanceKm.setValue(p.distanceKm);
      c.elevGain.setValue(p.gain);
      c.elevLoss.setValue(p.loss);
      if (p.gain / p.distanceKm > 15) c.kind.setValue('trail');
      if (p.start && c.lat.value === null && c.lon.value === null) {
        c.lat.setValue(p.start.lat);
        c.lon.setValue(p.start.lon);
      }
      this.errors.set([]);
      this.gpxNote.set(`Tracé lu : ${num(p.distanceKm, 1)} km, ${num(p.gain)} m D+, ${num(p.loss)} m D−. Remets la distance et le dénivelé officiels s'ils diffèrent : le profil s'y recale.`);
    } catch (e) {
      this.errors.set([e instanceof Error ? e.message : 'GPX illisible']);
    }
  }

  /** Durée relue comme elle sera enregistrée : « 4:30 » sur 24 km = 4 h 30 min */
  protected preview(text: string, empty = "ex. 1:45:00, 1h45, 42'30", km = this.form.controls.distanceKm.value): string {
    const sec = raceDuration(text, km);
    return durationHint(sec === null ? text : clock(sec), empty);
  }

  protected setCut(i: number, text: string): void {
    this.cuts.update((c) => Object.assign([...c], { [i]: text }));
  }

  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    const errors: string[] = [];
    if (!v.name.trim()) errors.push('Donne un nom à la course');
    if (!v.date) errors.push('Indique la date');
    if (!v.distanceKm || v.distanceKm < 0.4) errors.push('Indique la distance (km)');
    const target = this.mode() === 'finish' ? undefined : raceDuration(v.target, v.distanceKm);
    const stretch = this.mode() === 'range' ? raceDuration(v.stretch, v.distanceKm) : undefined;
    const cutoff = v.cutoff.trim() ? raceDuration(v.cutoff, v.distanceKm) : undefined;
    const course = this.course();
    const waypoints = course?.waypoints?.map(({ cutoffSec: _, ...w }, i) => {
      const text = this.cuts()[i]?.trim();
      const sec = text ? raceDuration(text, w.km) : undefined;
      if (sec === null) errors.push(`Barrière illisible à « ${w.name} » (ex. 2:15)`);
      return sec ? { ...w, cutoffSec: sec } : w;
    });
    if (target === null) errors.push('Chrono visé illisible (ex. 1:45:00 ou 1h45)');
    if (stretch === null) errors.push('« Au mieux » illisible (ex. 1:42:00)');
    if (cutoff === null) errors.push('Barrière horaire illisible (ex. 4:30 ou 4h30)');
    if (target && stretch && stretch >= target) errors.push('« Au mieux » doit être plus rapide que « Au plus »');
    if ((v.lat === null) !== (v.lon === null)) {
      this.more.set(true);
      errors.push('Lieu : indique la latitude et la longitude');
    }
    const main = v.parent ? (this.store.data()?.goals ?? []).find((g) => g.id === v.parent) : null;
    if (main && v.date && v.date >= main.date) errors.push(`Une course de préparation doit avoir lieu avant ${main.name}`);
    if (errors.length) return this.errors.set(errors);

    const goals = this.store.data()?.goals ?? [];
    const old = this.editing();
    const goal: Goal = {
      id: old?.id ?? goalId(v.name, v.date, goals.map((g) => g.id)),
      name: v.name.trim(),
      date: v.date,
      startTime: v.startTime || undefined,
      distanceKm: v.distanceKm!,
      elevGain: opt(v.elevGain),
      elevLoss: opt(v.elevLoss),
      targetSec: target ?? undefined,
      stretchSec: stretch ?? undefined,
      cutoffSec: cutoff ?? undefined,
      kind: v.kind,
      lat: opt(v.lat),
      lon: opt(v.lon),
      debrief: old?.debrief,
      course: course ? { ...course, ...(waypoints ? { waypoints } : {}) } : undefined,
      parent: v.parent || undefined,
      // Test de fin de cycle : reste rattaché à son cycle
      cycle: old?.cycle,
    };
    await this.write(old ? goals.map((g) => (g.id === old.id ? goal : g)) : [...goals, goal], old ? null : goal.id);
  }

  protected async remove(): Promise<void> {
    const old = this.editing();
    if (!old || !confirm(`Supprimer l’objectif « ${old.name} » ?`)) return;
    // Ses objectifs secondaires redeviennent des objectifs principaux
    const rest = (this.store.data()?.goals ?? []).filter((g) => g.id !== old.id).map(({ parent, ...g }) => (parent && parent !== old.id ? { ...g, parent } : g));
    await this.write(rest, null);
    if (this.router.url.startsWith(`/courses/${old.id}`)) void this.router.navigate(['/plan'], { queryParams: { section: 'courses' }, replaceUrl: true });
  }

  private async write(goals: Goal[], show: string | null): Promise<void> {
    try {
      await this.entries.saveGoals(goals);
      this.dialog().close();
      // Nouvel objectif : ouvrir sa fiche
      if (show && this.navigate) void this.router.navigate(['/courses', show]);
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
