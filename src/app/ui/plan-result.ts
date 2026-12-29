import { Component, computed, inject, input, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { sessionKey } from '../../engine/plan/links';
import type { SessionMatch } from '../../engine/plan/match';
import { BlockCheck, compareStructure, doneBlocks, plannedWork } from '../../engine/plan/structure';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { clock, duration, num, pace } from '../core/format';
import { Activity } from '../core/models';
import { alignSteps, lapNotes, regroup, suggestLinks } from '../core/plan-slots';
import { STATE_LABELS, blockKey, doneSteps, isStrayLap, manualLink, plannedBlocks, scoreColor } from '../core/plan-view';
import { ScienceService } from '../core/science.service';
import { parseDay } from '../core/stats';
import { BlocksDialogComponent } from './forms/blocks-dialog';
import { IconComponent } from './icon';
import { PlanBlocksComponent } from './plan-blocks';
import { RingComponent } from './ring';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Sur la fiche d'une sortie : la séance du plan qu'elle réalise, sa note, le prévu face au réalisé et les répétitions */
@Component({
  selector: 'app-plan-result',
  imports: [RouterLink, IconComponent, RingComponent, PlanBlocksComponent, BlocksDialogComponent],
  template: `
    @let s = session();
    <app-blocks-dialog #blocksDlg />
    <details class="fold-row">
      <summary>Prévu et réalisé<span class="muted">{{ hint() }}</span><app-icon name="plus" /></summary>
      <div class="body">
      <div>
        <h2>{{ s.name }}</h2>
        <p class="muted small note">{{ plannedText() }}{{ s.origin === 'manual' ? ' · associée par toi' : '' }}</p>
      </div>
      @if (s.completion && (s.state === 'done' || s.state === 'adapted')) {
        @let c = s.completion;
        <div class="done">
          <app-ring [value]="c.global ?? 100" [max]="100" [size]="92" [thickness]="11" [color]="ringColor()" [center]="c.global !== null ? '' + c.global : '✓'" />
          <div class="parts">
            <span class="state" [attr.data-state]="s.state">{{ stateText() }}</span>
            @if (c.volume !== null) {
              <div class="part"><span>Volume</span><span class="m">{{ c.ratio !== null ? num(c.ratio * 100) + ' %' : '' }}</span></div>
              <div class="bar"><i [style.width.%]="c.volume"></i></div>
            }
            @if (c.intensity !== null) {
              <div class="part"><span>Intensité</span><span class="m">{{ c.intensity }}</span></div>
              <div class="bar"><i [style.width.%]="c.intensity" [class.warn]="c.intensity < 80"></i></div>
            }
            @if (c.structure !== null) {
              <div class="part"><span>Structure</span><span class="m">{{ c.structure }}</span></div>
              <div class="bar"><i [style.width.%]="c.structure" [class.warn]="c.structure < 80"></i></div>
            }
            @if (c.estimated) {
              <span class="muted small">Note estimée : pas de zones de FC (FIT) pour juger l'intensité.</span>
            }
          </div>
        </div>
      }


      @for (a of others(); track a.id) {
        <a class="run" [routerLink]="['/sortie', a.id]"><b>Avec {{ a.name || 'une autre sortie' }}</b><span class="muted small">{{ num(a.distanceKm, 1) }} km · {{ duration(a.durationSec) }}</span></a>
      }
      @if (slots(); as b) {
          <app-plan-blocks [slots]="b.slots" [doneSec]="doneSec()" />
          @for (n of b.notes; track n) { <p class="muted small note">{{ n }}</p> }
          @for (g of b.suggestions; track g.key) {
            <p class="small note hint"><app-icon name="link" /><span>{{ g.kind === 'missing'
              ? 'Le bloc de ' + clock(g.sec) + ' en plus ressemble à la répétition ' + g.rep + ', manquante.'
              : 'Le bloc de ' + clock(g.sec) + ' en plus semble finir la répétition ' + g.rep + ', coupée en deux.' }}</span>
              @if (canFix()) { <button type="button" class="btn" (click)="blocksDlg.open(s, g)">Associer</button> }
            </p>
          }
          @if (doneEstimated()) {
            <p class="muted small note">{{ runs().every((a) => a.fit) ? 'Les blocs de travail seront lus à la prochaine analyse du FIT (synchro suivante).' : 'Les blocs de travail ne sont pas lus : il faut le FIT (« Affiner avec le tracé »).' }}</p>
          }
      }


      @if (s.completion?.checks; as checks) {
        <details class="fold-row">
          <summary>Répétitions<span class="muted">{{ hits(checks) }}{{ s.completion!.extra ? ' · ' + s.completion!.extra + ' en plus' : '' }}</span><app-icon name="plus" /></summary>
          <div class="table-wrap">
            <table class="reps">
              <thead><tr><th>#</th><th>Prévu</th><th>Fait</th><th>Allure</th><th>FC</th><th></th></tr></thead>
              <tbody>
                @for (c of checks; track $index) {
                  <tr [attr.data-status]="c.status">
                    <td class="m">{{ $index + 1 }}</td>
                    <td>{{ c.planned.label }}</td>
                    @if (c.done; as d) {
                      <td class="m">{{ num(d.m) }} m · {{ clock(d.sec) }}</td>
                      <td class="m">{{ pace(d.pace) }}</td>
                      <td class="m" [title]="c.hr ? hrHint[c.hr.by] : ''">{{ c.hr && c.hr.by !== 'mean' ? hrWord[c.hr.by] + ' ' + c.hr.bpm : (d.hr ?? '–') }}</td>
                    } @else {
                      <td colspan="3" class="muted">non fait</td>
                    }
                    <td><span class="st">{{ c.hr && c.status === 'fast' ? 'FC haute' : c.hr && c.status === 'slow' ? 'FC basse' : statusLabel[c.status] }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (canFix()) {
            <button type="button" class="btn fix" (click)="blocksDlg.open(s)"><app-icon name="edit" />Corriger les blocs</button>
          }
          @if (shortHr(checks)) {
            <p class="muted small note">Le cœur met une à deux minutes à monter : un bloc de 2 min au plus est jugé sur son pic de FC (jusqu'à 20 s après), un bloc de 2 à 4 min sans sa première minute (« stable »).</p>
          }
        </details>
      }


      <ng-content />
      </div>
    </details>
  `,
  styles: `
    :host { display: block; }
    .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.8rem; }
    h2 { margin: 0.15rem 0; font-size: var(--fs-l); overflow-wrap: anywhere; }
    .done { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 1.1rem; }
    .parts { display: grid; gap: 0.3rem; font-size: var(--fs-m); }
    .state { font-weight: 700; }
    .state[data-state='adapted'] { color: var(--amber); }
    .part { display: flex; justify-content: space-between; color: var(--text-secondary); }
    .m { font-family: var(--font-mono); color: var(--text-primary); }
    .bar { height: 5px; border-radius: 3px; background: var(--surface-3); overflow: hidden; margin-bottom: 0.25rem; }
    .bar i { display: block; height: 100%; border-radius: 3px; background: var(--accent-fill); }
    .bar i.warn { background: var(--amber); }
    .run { display: grid; gap: 0.1rem; color: inherit; text-decoration: none; min-height: 44px; align-content: center; }
    .note { margin: 0; }
    .hint { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; color: var(--accent-text); }
    .hint span { flex: 1 1 12rem; }
    .fix { justify-self: start; }
    .table-wrap { overflow-x: auto; }
    .reps { width: 100%; border-collapse: collapse; font-size: var(--fs-s); }
    .reps th { text-align: left; font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); padding: 0 0.5rem 0.35rem 0; }
    .reps td { padding: 0.35rem 0.5rem 0.35rem 0; border-top: 1px solid var(--border); white-space: nowrap; }
    .reps .st { font-size: var(--fs-xs); font-weight: 600; padding: 0.1rem 0.45rem; border-radius: 99px; background: color-mix(in srgb, var(--accent-fill) 20%, transparent); color: var(--accent-text); }
    .reps tr[data-status='fast'] .st, .reps tr[data-status='slow'] .st { background: color-mix(in srgb, var(--amber) 18%, transparent); color: var(--amber); }
    .reps tr[data-status='missing'] .st { background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--bad); }
    .reps tr[data-status='free'] .st { background: var(--surface-3); color: var(--text-secondary); }
    .small { font-size: var(--fs-s); }
    .table-wrap { margin-bottom: 0.6rem; }
    details .note { margin-top: 0.6rem; }
  `,
})
export class PlanResultComponent {
  readonly session = input.required<SessionMatch>();
  /** Sortie de la fiche : les autres de la même séance sont citées */
  readonly activity = input.required<Activity>();
  private readonly sci = inject(ScienceService);
  private readonly data = inject(DataService);
  protected readonly entries = inject(EntriesService);
  protected readonly blocksDlg = viewChild.required<BlocksDialogComponent>('blocksDlg');
  protected readonly num = num;
  protected readonly clock = clock;
  protected readonly duration = duration;
  protected readonly pace = pace;

  protected readonly planned = computed(() => {
    const s = this.session();
    return s ? (this.sci.planCalendar().find((p) => sessionKey(p.date, p.name) === s.key) ?? null) : null;
  });
  protected readonly runs = computed(() => this.data.activities().filter((a) => this.session().runs.includes(a.id)));
  protected readonly others = computed(() => this.runs().filter((a) => a.id !== this.activity().id));
  protected readonly plannedText = computed(() => {
    const s = this.session();
    const p = this.planned();
    const moved = s.date !== this.activity().date.slice(0, 10) ? `Prévue ${longDate.format(parseDay(s.date))}` : 'Prévue ce jour-là';
    return [moved, p?.distanceKm && `${num(p.distanceKm, p.distanceKm % 1 ? 1 : 0)} km`, p?.durationSec && duration(p.durationSec), p?.steps].filter(Boolean).join(' · ');
  });
  protected readonly stateText = computed(() => STATE_LABELS[this.session().state]);
  /** Dit sans déplier s'il y a quelque chose à vérifier */
  protected readonly hint = computed(() => {
    const s = this.session();
    if (s.confidence === 'doubt') return 'association à confirmer';
    if (this.canFix() && this.slots()?.suggestions.length) return 'un bloc à vérifier';
    return s.completion?.global != null ? `${s.completion.global} %` : this.stateText();
  });
  protected hits = (checks: BlockCheck[]) => `${checks.filter((c) => c.status === 'ok').length} sur ${checks.length} dans la cible`;
  /** Déroulé réalisé (fit.blocks des sorties rapprochées) */
  private readonly done = computed(() => doneSteps(this.runs(), this.sci.loadRates().easyPace));
  protected readonly doneSec = computed(() => this.runs().reduce((t, a) => t + a.durationSec, 0) || null);
  protected readonly statusLabel = { ok: 'dans la cible', fast: 'trop vite', slow: 'trop lent', missing: 'manquant', free: 'fait' } as const;
  protected readonly hrWord = { peak: 'pic', settled: 'stable', mean: '' } as const;
  protected readonly hrHint = { peak: 'Pic de FC du bloc', settled: 'FC moyenne sans la première minute', mean: 'FC moyenne' } as const;
  protected shortHr = (checks: BlockCheck[]) => checks.some((c) => c.hr && c.hr.by !== 'mean');

  /** Chaque bloc fait dans la case de son étape prévue */
  protected readonly slots = computed(() => {
    const p = this.planned();
    const blocks = plannedBlocks(p, this.sci.loadRates().easyPace, this.sci.athlete().hrMax);
    if (!blocks) return null;
    // Hors séance de qualité (lignes droites d'un footing), les blocs sont placés mais pas jugés
    const checks = this.session()?.completion?.checks ??
      compareStructure(plannedWork(p?.steps) ?? [], doneBlocks(this.runs().flatMap((a) => a.fit?.blocks ?? [])) ?? []).checks.map((c) => ({ ...c, status: 'free' as const }));
    const roles = this.roles();
    // Blocs corrigés à la main : le graphique suit la correction, plus rien à proposer
    const ignored = new Set(roles ? this.runs().flatMap((a) => (doneBlocks(a.fit?.blocks, roles[a.id]) ?? []).filter((b) => b.rep === 0).map(blockKey)) : []);
    const raw = this.done();
    const done = raw && roles ? regroup(raw, checks, ignored) : raw;
    const slots = alignSteps(blocks, done, checks);
    const strays = this.runs().flatMap((a) => (a.fit?.watchLaps ?? []).filter(isStrayLap));
    const notes = lapNotes(slots, strays);
    if (roles) notes.push(`Blocs corrigés par toi${ignored.size ? `, ${ignored.size} ignoré${ignored.size > 1 ? 's' : ''}` : ''}.`);
    return { slots, notes, suggestions: roles ? [] : suggestLinks(blocks, done, checks) };
  });
  /** Correction des blocs enregistrée avec le lien de la séance */
  private readonly roles = computed(() => {
    const s = this.session();
    return s?.completion?.checks ? manualLink(this.data.data()?.planLinks, s.key)?.blocks : undefined;
  });
  /** Blocs repérés par leur chrono de départ : il faut une analyse récente du FIT */
  protected readonly canFix = computed(() => {
    const blocks = this.runs().flatMap((a) => a.fit?.blocks ?? []);
    return this.entries.available() && blocks.length > 0 && blocks.every((b) => typeof b[5] === 'number');
  });
  protected readonly doneEstimated = computed(() => !!this.done()?.some((b) => b.estimated));
  protected readonly ringColor = computed(() => {
    const c = scoreColor(this.session()?.completion?.global);
    return c === 'orange' ? 'var(--bad)' : c === 'yellow' ? 'var(--amber)' : 'var(--accent)';
  });

}
