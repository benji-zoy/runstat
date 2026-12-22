import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { BlockRoles, PlanLink } from '../../../engine/plan/links';
import { SessionMatch } from '../../../engine/plan/match';
import { DoneBlock, doneBlocks } from '../../../engine/plan/structure';
import { DataService } from '../../core/data.service';
import { EntriesService } from '../../core/entries.service';
import { blockKey, manualLink, withLink } from '../../core/plan-view';
import { clock, num, pace } from '../../core/format';
import { FormDialogComponent, errorList } from './form-dialog';

/** Bloc fait à corriger : `role` = répétition (à partir de 1), 0 ignoré, −1 aucune répétition */
interface Row {
  run: string;
  block: DoneBlock;
  role: number;
}

/**
 * « Corriger les blocs » : à quelle répétition prévue va chaque bloc de travail de la sortie, ou lequel ignorer (tour lancé
 * par erreur). Enregistre aussi l'association séance ↔ sortie ; « Détection auto » oublie la correction des blocs seulement.
 */
@Component({
  selector: 'app-blocks-dialog',
  imports: [FormDialogComponent],
  template: `
    <app-form-dialog #dlg heading="Corriger les blocs" [errors]="errors()" [busy]="entries.saving()" (save)="save()">
      <p class="muted small sub">Deux blocs sur la même répétition s'additionnent. Le volume de la sortie ne change pas.</p>
      <ul class="rows">
        @for (r of rows(); track $index) {
          <li>
            <label [attr.for]="'bloc-' + $index">
              <b>{{ clock(r.block.sec) }}</b>
              <span class="muted small">{{ num(r.block.m) }} m · {{ pace(r.block.pace) }} /km · à {{ clock(r.block.startSec!) }}</span>
            </label>
            <select [id]="'bloc-' + $index" (change)="setRole($index, +$any($event.target).value)">
              @for (p of reps(); track $index) { <option [value]="$index + 1" [selected]="r.role === $index + 1">{{ $index + 1 }} · {{ p }}</option> }
              <option [value]="-1" [selected]="r.role === -1">Aucune répétition</option>
              <option [value]="0" [selected]="r.role === 0">Ignorer (erreur)</option>
            </select>
          </li>
        }
      </ul>
      <p class="effect" aria-live="polite">{{ effect() }}</p>
      @if (link()?.blocks) { <button danger type="button" class="btn" [disabled]="entries.saving()" (click)="auto()">Détection auto</button> }
    </app-form-dialog>
  `,
  styles: `
    .sub { margin: -0.4rem 0 0.8rem; }
    .small { font-size: var(--fs-s); }
    .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
    li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 12rem); align-items: center; gap: 0.7rem; padding: 0.5rem 0.8rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); }
    label { display: grid; gap: 0.1rem; }
    b { font-family: var(--font-mono); }
    select { width: 100%; min-height: 44px; padding: 0 0.5rem; border: 1px solid var(--border); border-radius: var(--radius-s); background: var(--surface-1); color: var(--text-primary); font: inherit; font-size: var(--fs-m); }
    .effect { min-height: 2.6em; margin: 0.8rem 0 0; font-size: var(--fs-m); color: var(--text-secondary); }
  `,
})
export class BlocksDialogComponent {
  protected readonly entries = inject(EntriesService);
  private readonly data = inject(DataService);
  private readonly dlg = viewChild.required<FormDialogComponent>('dlg');

  private readonly session = signal<SessionMatch | null>(null);
  protected readonly rows = signal<Row[]>([]);
  protected readonly errors = signal<string[]>([]);
  protected readonly reps = computed(() => (this.session()?.completion?.checks ?? []).map((c) => c.planned.label));
  protected readonly link = computed(() => {
    const s = this.session();
    return s ? manualLink(this.data.data()?.planLinks, s.key) : null;
  });

  protected readonly clock = clock;
  protected readonly num = num;
  protected readonly pace = pace;

  /** `proposal` : association proposée sous le graphique, déjà choisie à l'ouverture */
  open(s: SessionMatch, proposal?: { key: string; rep: number }): void {
    this.session.set(s);
    this.errors.set([]);
    const roles = this.link()?.blocks;
    // Rôle actuel : la répétition où le bloc est compté, sinon ce que dit la correction enregistrée
    const reps = new Map((s.completion?.checks ?? []).flatMap((c, i) => (c.done ? (c.done.pieces ?? [c.done]).map((d) => [blockKey(d), i + 1] as const) : [])));
    this.rows.set(s.runs.flatMap((run) =>
      (doneBlocks(this.data.activities().find((a) => a.id === run)?.fit?.blocks, roles?.[run]) ?? []).map((block) => {
        const key = blockKey(block);
        return { run, block, role: proposal?.key === key ? proposal.rep : block.rep === 0 ? 0 : (reps.get(key) ?? -1) };
      })));
    this.dlg().open();
  }

  protected setRole(i: number, role: number): void {
    this.rows.update((rows) => rows.map((r, k) => (k === i ? { ...r, role } : r)));
  }

  protected readonly effect = computed(() => {
    const rows = this.rows();
    const parts: string[] = [];
    const missing: number[] = [];
    this.reps().forEach((_, i) => {
      const own = rows.filter((r) => r.role === i + 1).map((r) => r.block.sec);
      if (own.length > 1) parts.push(`Répétition ${i + 1} : ${own.map(clock).join(' + ')} = ${clock(own.reduce((a, b) => a + b, 0))}.`);
      if (!own.length) missing.push(i + 1);
    });
    if (missing.length) parts.push(`${missing.length > 1 ? 'Répétitions manquantes' : 'Répétition manquante'} : ${missing.join(', ')}.`);
    const ignored = rows.filter((r) => r.role === 0).length;
    if (ignored) parts.push(`${ignored} bloc${ignored > 1 ? 's ignorés' : ' ignoré'}.`);
    return parts.join(' ') || 'Un bloc par répétition.';
  });

  protected async save(): Promise<void> {
    const s = this.session();
    if (!s) return;
    const blocks: Record<string, BlockRoles> = Object.fromEntries(s.runs.map((id) => [id, []]));
    for (const r of this.rows()) if (r.role >= 0) blocks[r.run].push([r.block.startSec!, r.role]);
    await this.store({ session: s.key, activities: s.runs, blocks, at: new Date().toISOString() });
  }

  protected async auto(): Promise<void> {
    const { blocks, ...link } = this.link()!;
    await this.store({ ...link, at: new Date().toISOString() });
  }

  private async store(link: PlanLink): Promise<void> {
    try {
      await this.entries.savePlanLinks(withLink(this.data.data()?.planLinks, link));
      this.dlg().close();
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
