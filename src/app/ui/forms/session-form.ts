import { Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { PLAN_KINDS, PlanKind, PlanSession, parseSteps } from '../../../engine/plan/plan';
import { sessionKey } from '../../../engine/plan/links';
import { EntriesService } from '../../core/entries.service';
import { SyncService } from '../../core/sync.service';
import { parseDuration } from '../../core/format';
import { PLAN_KIND_LABELS, PlanTarget, hardNeighbour, planSessionByKey } from '../../core/plan';
import { parseDay } from '../../core/stats';
import { FormDialogComponent, durationHint, errorList } from './form-dialog';

export { COROS_ONLY_NOTE, isPlanSessionEditable } from '../../core/plan';

const dayLabel = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** 1.5 ou 1,5 → 1.5 ; vide → undefined ; illisible → NaN */
const km = (text: string): number | undefined => {
  const t = text.trim().replace(',', '.');
  return t ? Number(t) : undefined;
};

/**
 * Modifier, supprimer ou ajouter une séance du plan importé (sans IA). `open(cible, clé de la séance | null, date)` : la clé
 * est `sessionKey(date, nom)` ; null pour ajouter, avec une date choisie à l'avance. Les liens manuels suivent la séance
 * (`EntriesService.editPlanSession`) et un plan déjà envoyé dans COROS est marqué « à renvoyer ».
 */
@Component({
  selector: 'app-session-form',
  imports: [ReactiveFormsModule, FormDialogComponent],
  template: `
    <app-form-dialog [heading]="editKey() ? 'Modifier la séance' : 'Ajouter une séance'" [errors]="errors()" [busy]="entries.saving()" (save)="save()">
      <div class="fields" [formGroup]="form">
        <label class="field">Date
          <input type="date" formControlName="date" />
          @if (form.controls.date.value) {
            <span class="hint">{{ label(form.controls.date.value) }}</span>
          }
        </label>
        <label class="field">Type
          <select formControlName="kind">
            @for (k of kinds; track k) {
              <option [value]="k">{{ labels[k] }}</option>
            }
          </select>
        </label>
        <label class="field wide">Nom
          <input formControlName="name" maxlength="100" autocomplete="off" placeholder="Fractionné 6 × 1000 m" />
        </label>
        <label class="field">Durée
          <input formControlName="duration" autocomplete="off" placeholder="45 min, 1h05" />
          <span class="hint">{{ durationNote() }}</span>
        </label>
        <label class="field">Distance (km)
          <input formControlName="distance" inputmode="decimal" autocomplete="off" placeholder="facultatif" />
        </label>
        <label class="field wide">Étapes
          <textarea formControlName="steps" rows="2" maxlength="300" placeholder="15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1"></textarea>
          <span class="hint" [class.bad]="stepsNote().bad">{{ stepsNote().text }}</span>
        </label>
        <label class="field wide">Phase
          <input formControlName="phase" maxlength="40" autocomplete="off" placeholder="Foncier, Développement…" />
        </label>
        @if (neighbour(); as n) {
          <p class="soft wide" role="status">{{ n.name }} ({{ labels[n.kind].toLowerCase() }}) tombe {{ n.date < form.controls.date.value ? 'la veille' : 'le lendemain' }} : deux séances dures de suite laissent peu de temps pour récupérer. Tu peux quand même enregistrer.</p>
        }
        @if (coros()) {
          <p class="soft wide">Ce plan est dans COROS : après cette modification, il faudra le renvoyer pour que la montre la prenne en compte.</p>
        }
      </div>
      @if (editKey()) {
        <span danger class="del">
          @if (confirming()) {
            <button type="button" class="btn danger" (click)="remove()" [disabled]="entries.saving()">Oui, supprimer</button>
            <button type="button" class="btn" (click)="confirming.set(false)">Non</button>
          } @else {
            <button type="button" class="btn danger" (click)="confirming.set(true)" [disabled]="entries.saving()">Supprimer la séance</button>
          }
        </span>
      }
    </app-form-dialog>
  `,
  styles: `
    .soft { margin: 0; font-size: var(--fs-m); color: var(--warning); }
    .hint.bad { color: var(--warning); }
    .del { display: inline-flex; gap: 0.4rem; }
  `,
})
export class SessionFormComponent {
  protected readonly entries = inject(EntriesService);
  private readonly sync = inject(SyncService);
  private readonly corosReady = computed(() => !!this.sync.status()?.corosConnected);
  private readonly dialog = viewChild.required(FormDialogComponent);
  protected readonly kinds = PLAN_KINDS;
  protected readonly labels = PLAN_KIND_LABELS;
  protected readonly label = dayLabel;

  private target: PlanTarget | null = null;
  protected readonly editKey = signal<string | null>(null);
  protected readonly errors = signal<string[]>([]);
  protected readonly confirming = signal(false);
  private readonly values = signal({ date: '', kind: 'easy' as PlanKind, steps: '', duration: '' });

  private readonly fb = inject(FormBuilder).nonNullable;
  protected readonly form = this.fb.group({ date: '', kind: 'easy' as PlanKind, name: '', duration: '', distance: '', steps: '', phase: '' });

  constructor() {
    this.form.valueChanges.subscribe((v) => this.values.set({ date: v.date ?? '', kind: v.kind ?? 'easy', steps: v.steps ?? '', duration: v.duration ?? '' }));
  }

  protected readonly coros = computed(() => !!(this.values(), this.target?.plan?.coros?.sentAt));
  protected readonly durationNote = computed(() => durationHint(this.values().duration, 'ex. 45 min, 1h05 : un nombre seul = minutes'));
  protected readonly stepsNote = computed(() => {
    const text = this.values().steps.trim();
    if (!text) return { text: this.corosReady() ? 'Facultatif : sans étapes, COROS reçoit une seule section sur la durée.' : 'Facultatif : sans étapes, la séance se lit sur sa durée ou sa distance.', bad: false };
    const parts = parseSteps(text);
    if (!parts) return { text: `Étapes illisibles : elles seront gardées telles quelles, sans graphique ni comparaison au réalisé${this.corosReady() ? ', et COROS ne les verra pas' : ''}. Format : 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1)`, bad: true };
    const n = parts.reduce((t, p) => t + ('step' in p ? 1 : p.steps.length * p.repeat), 0);
    return { text: `${n} étape${n > 1 ? 's' : ''} lue${n > 1 ? 's' : ''}`, bad: false };
  });
  protected readonly neighbour = computed(() => {
    const { date, kind } = this.values();
    const key = this.editKey();
    return date && this.target?.plan ? hardNeighbour(this.target.plan.sessions, date, kind, key ?? undefined) : null;
  });

  /** `key` : séance à modifier (`sessionKey`), null pour en ajouter une à `defaultDate` */
  open(target: PlanTarget, key: string | null, defaultDate?: string): void {
    const s = key ? planSessionByKey(target, key) : undefined;
    if (key && !s) return;
    this.target = target;
    this.editKey.set(s ? key : null);
    this.errors.set([]);
    this.confirming.set(false);
    this.form.reset({
      date: s?.date ?? defaultDate ?? '',
      kind: s?.kind ?? 'easy',
      name: s?.name ?? '',
      duration: s?.durationMin ? `${s.durationMin} min` : '',
      distance: s?.distanceKm ? String(s.distanceKm).replace('.', ',') : '',
      steps: s?.steps ?? '',
      phase: s?.phase ?? '',
    });
    this.values.set({ date: this.form.controls.date.value, kind: this.form.controls.kind.value, steps: this.form.controls.steps.value, duration: this.form.controls.duration.value });
    this.dialog().open();
  }

  private read(): { session: PlanSession } | { errors: string[] } {
    const v = this.form.getRawValue();
    const errors: string[] = [];
    if (!v.date) errors.push('Indique la date');
    if (!v.name.trim()) errors.push('Donne un nom à la séance');
    const sec = v.duration.trim() ? parseDuration(v.duration) : undefined;
    if (sec === null || (sec !== undefined && (sec < 60 || sec > 72 * 3600))) errors.push('Durée illisible (ex. 45 min, 1h05)');
    const dist = km(v.distance);
    if (dist !== undefined && !(dist >= 0.1 && dist <= 500)) errors.push('Distance : entre 0,1 et 500 km');
    if (errors.length) return { errors };
    return {
      session: {
        date: v.date,
        kind: v.kind,
        name: v.name.trim(),
        durationMin: sec ? Math.round(sec / 60) : undefined,
        distanceKm: dist,
        steps: v.steps.trim() || undefined,
        phase: v.phase.trim() || undefined,
      },
    };
  }

  /** Séance enregistrée : sa clé (nouvelle si la date ou le nom ont changé), null si elle a été supprimée */
  readonly saved = output<string | null>();

  protected async save(): Promise<void> {
    const r = this.read();
    if ('errors' in r) return this.errors.set(r.errors);
    const t = this.target!;
    const key = this.editKey();
    try {
      const newKey = sessionKey(r.session.date, r.session.name);
      if (key && newKey !== key && t.plan?.sessions.some((s) => sessionKey(s.date, s.name) === newKey)) {
        return this.errors.set(['Une séance du même nom existe déjà ce jour-là : change le nom ou la date']);
      }
      if (key) {
        // Champs vidés : `undefined` explicite pour les retirer de la séance
        await this.entries.editPlanSession(t.id, key, { ...r.session });
      } else {
        const exists = t.plan?.sessions.some((s) => sessionKey(s.date, s.name) === sessionKey(r.session.date, r.session.name));
        if (exists) return this.errors.set(['Une séance du même nom existe déjà ce jour-là : change le nom ou la date']);
        await this.entries.addPlanSession(t.id, r.session);
      }
      this.dialog().close();
      this.saved.emit(newKey);
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }

  protected async remove(): Promise<void> {
    try {
      await this.entries.editPlanSession(this.target!.id, this.editKey()!, null);
      this.dialog().close();
      this.saved.emit(null);
    } catch (e) {
      this.errors.set(errorList(e));
      this.confirming.set(false);
    }
  }
}
