import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import { sessionKey } from '../../engine/plan/links';
import { weekOf } from '../../engine/plan/match';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { usePageTitle } from '../core/page-title';
import { PLAN_KIND_LABELS } from '../core/plan';
import { STATE_LABELS, planWeekStarts, scoreColor, sessionAt, stepBlocks, withLink, withoutLinks } from '../core/plan-view';
import { duration, num, pace } from '../core/format';
import { isoDay, parseDay } from '../core/stats';
import { Activity } from '../core/models';
import { IconComponent } from '../ui/icon';
import { RingComponent } from '../ui/ring';
import { PlanBlocksComponent } from '../ui/plan-blocks';
import { LinkDialogComponent } from '../ui/forms/link-dialog';
import { errorList } from '../ui/forms/form-dialog';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

/**
 * Fiche d'une séance prévue (`/seance/:date/:n`) : à venir, ses étapes en graphique, son déroulé et ses repères ; faite,
 * sa complétion face au prévu et la sortie rapprochée, avec « Changer l'association ».
 */
@Component({
  selector: 'app-session',
  imports: [RouterLink, IconComponent, RingComponent, PlanBlocksComponent, LinkDialogComponent],
  template: `
    <button type="button" class="back" (click)="back()"><app-icon name="back" />Retour</button>
    <app-link-dialog #links />

    @if (session(); as s) {
      @let p = planned();
      <header class="page-head">
        <p class="kicker">Semaine {{ weekNumber() }} · {{ kindLabel() }}{{ s.isKey ? ' · séance clé' : '' }}</p>
        <h1>{{ s.name }}</h1>
        <p class="lede">{{ whenText() }}</p>
      </header>

      @if (s.completion && (s.state === 'done' || s.state === 'adapted')) {
        @let c = s.completion;
        <section class="card done">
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
            @if (c.estimated) {
              <span class="muted small">Note estimée : pas de zones de FC (FIT) pour juger l'intensité.</span>
            }
          </div>
        </section>
      }

      @if (runs().length) {
        <section class="card">
          <span class="label">{{ runs().length > 1 ? 'Sorties rapprochées' : 'Sortie rapprochée' }}{{ s.origin === 'manual' ? ' · choisie par toi' : s.confidence === 'doubt' ? ' · à confirmer' : '' }}</span>
          @for (a of runs(); track a.id) {
            <a class="run" [routerLink]="['/sortie', a.id]">
              <b>{{ a.name || 'Sortie' }}</b>
              <span class="muted small">{{ day(a.date) }} · {{ num(a.distanceKm, 1) }} km · {{ duration(a.durationSec) }} · {{ pace(a.durationSec / a.distanceKm) }} /km{{ a.avgHr ? ' · ' + a.avgHr + ' bpm' : '' }}</span>
            </a>
          }
        </section>
      }

      @if (blocks(); as b) {
        <section class="card">
          <span class="label">{{ s.runs.length ? 'Prévu' : 'Déroulé' }}</span>
          <app-plan-blocks [blocks]="b" />
        </section>
      }

      @if (p) {
        <div class="figures">
          @if (p.distanceKm) { <div class="card fig"><span class="label">Distance</span><span class="v">{{ num(p.distanceKm, p.distanceKm % 1 ? 1 : 0) }}<small> km</small></span></div> }
          @if (p.durationSec) { <div class="card fig"><span class="label">Durée</span><span class="v">{{ duration(p.durationSec) }}</span></div> }
          @if (p.load) { <div class="card fig"><span class="label">Charge</span><span class="v">≈ {{ p.load }}</span></div> }
        </div>
        @if (p.steps || p.phase) {
          <section class="card">
            @if (p.steps) {
              <span class="label">Étapes</span>
              <ol class="steps">
                @for (st of stepLines(); track $index) { <li>{{ st }}</li> }
              </ol>
            }
            @if (p.phase) {
              <p class="muted small phase">Phase : {{ p.phase }}{{ p.imported ? '' : ' · calendrier COROS' }}</p>
            }
          </section>
        }
      }

      @if (entries.available()) {
        <div class="row-actions">
          @if (s.kind === 'strength') {
            @if (s.date <= today()) {
              <button type="button" class="btn" (click)="toggleStrength()">{{ s.state === 'done' ? 'Décocher' : 'Cocher faite' }}</button>
            }
          } @else {
            @if (s.state === 'skipped') {
              <button type="button" class="btn" (click)="auto()">Annuler « sautée »</button>
            } @else if (!s.runs.length && s.state !== 'missed') {
              <button type="button" class="btn" (click)="skip()">Je la saute</button>
            }
            <button type="button" class="btn" (click)="links.openSession(s.key)"><app-icon name="link" />{{ s.runs.length ? 'Changer l’association' : 'Associer une sortie' }}</button>
          }
        </div>
        @if (error().length) { <p class="error small" role="alert">{{ error()[0] }}</p> }
      }
      <a class="go" routerLink="/journal" [queryParams]="{ section: 'plan' }">Voir la semaine <app-icon name="arrow" /></a>
    } @else {
      <div class="card missing">
        <p>Cette séance n'existe pas (ou plus) : le plan a peut-être changé.</p>
        <a class="btn" routerLink="/journal" [queryParams]="{ section: 'plan' }">Voir le plan</a>
      </div>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; padding: 0; border: 0; background: none; color: var(--accent-text); font: inherit; font-weight: 600; cursor: pointer; }
    .kicker { margin: 0 0 0.2rem; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
    .card { display: grid; gap: 0.6rem; }
    .done { grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 1.1rem; }
    .parts { display: grid; gap: 0.3rem; font-size: 0.85rem; }
    .state { font-weight: 700; }
    .state[data-state='adapted'] { color: var(--amber); }
    .part { display: flex; justify-content: space-between; color: var(--text-secondary); }
    .m { font-family: var(--font-mono); color: var(--text-primary); }
    .bar { height: 5px; border-radius: 3px; background: var(--surface-3); overflow: hidden; margin-bottom: 0.25rem; }
    .bar i { display: block; height: 100%; border-radius: 3px; background: var(--accent-fill); }
    .bar i.warn { background: var(--amber); }
    .label { font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
    .run { display: grid; gap: 0.1rem; color: inherit; text-decoration: none; min-height: 44px; align-content: center; }
    .figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(30%, 110px), 1fr)); gap: 0.6rem; }
    .fig { gap: 0.15rem; padding: 0.7rem 0.85rem; }
    .v { font-family: var(--font-mono); font-size: 1.3rem; font-weight: 600; font-variant-numeric: tabular-nums; }
    .v small { font-size: 0.7em; color: var(--text-secondary); }
    .steps { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.25rem; font-size: 0.9rem; }
    .phase { margin: 0; }
    .row-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .go { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; color: var(--accent-text); font-weight: 600; text-decoration: none; min-height: 44px; }
    .missing { justify-items: start; }
    .small { font-size: 0.8rem; }
    .error { color: var(--bad); margin: 0; }
  `,
})
export class SessionPage {
  private readonly sci = inject(ScienceService);
  private readonly data = inject(DataService);
  protected readonly entries = inject(EntriesService);
  private readonly period = inject(PeriodService);
  private readonly location = inject(Location);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly links = viewChild.required<LinkDialogComponent>('links');

  protected readonly num = num;
  protected readonly duration = duration;
  protected readonly pace = pace;
  protected readonly today = computed(() => isoDay(this.period.today));
  protected readonly error = signal<string[]>([]);

  protected readonly session = computed(() => {
    const m = this.sci.planMatch();
    const p = this.params();
    if (!m || !p) return null;
    return sessionAt(m, p.get('date') ?? '', Number(p.get('n') ?? 0));
  });
  private readonly pageTitle = usePageTitle(() => this.session()?.name);

  protected readonly planned = computed(() => {
    const s = this.session();
    return s ? (this.sci.planCalendar().find((p) => sessionKey(p.date, p.name) === s.key) ?? null) : null;
  });
  protected readonly runs = computed(() => {
    const ids = this.session()?.runs ?? [];
    return ids.map((id) => this.data.activities().find((a) => a.id === id)).filter((a): a is Activity => !!a);
  });
  protected readonly blocks = computed(() => stepBlocks(this.planned()?.steps, this.sci.loadRates().easyPace, this.sci.athlete().hrMax));
  protected readonly stepLines = computed(() => (this.planned()?.steps ?? '').split(/\s\+\s/).map((x) => x.trim()).filter(Boolean));
  protected readonly weekNumber = computed(() => {
    const m = this.sci.planMatch();
    const s = this.session();
    return m && s ? planWeekStarts(m).indexOf(weekOf(s.date)) + 1 : 0;
  });
  protected readonly kindLabel = computed(() => (this.session() ? PLAN_KIND_LABELS[this.session()!.kind] : ''));

  protected readonly whenText = computed(() => {
    const s = this.session()!;
    const planned = `Prévue ${longDate.format(parseDay(s.date))}`;
    const first = this.runs()[0];
    if (first && first.date !== s.date) return `${planned} · faite ${shortDay.format(parseDay(first.date))}`;
    if (s.state === 'upcoming') return s.date === this.today() ? `Aujourd'hui · ${longDate.format(parseDay(s.date))}` : planned;
    return planned;
  });
  protected readonly stateText = computed(() => {
    const s = this.session()!;
    return `${STATE_LABELS[s.state]}${s.moved ? ', un autre jour' : ''}`;
  });
  protected readonly ringColor = computed(() => {
    const c = scoreColor(this.session()?.completion?.global);
    return c === 'orange' ? 'var(--bad)' : c === 'yellow' ? 'var(--amber)' : 'var(--accent-fill)';
  });

  protected day = (iso: string) => longDate.format(parseDay(iso));

  protected back(): void {
    this.location.back();
  }

  protected async skip(): Promise<void> {
    const s = this.session();
    if (!s) return;
    const reason = prompt('Pourquoi la sauter ? (facultatif : fatigue, gêne, malade…)')?.trim().slice(0, 120);
    await this.save(withLink(this.data.data()?.planLinks, { session: s.key, skipped: true, ...(reason ? { reason } : {}), at: new Date().toISOString() }));
  }

  protected async auto(): Promise<void> {
    const s = this.session();
    if (s) await this.save(withoutLinks(this.data.data()?.planLinks, { session: s.key }));
  }

  protected async toggleStrength(): Promise<void> {
    const s = this.session();
    if (!s) return;
    const file = this.data.data()?.planLinks;
    await this.save(s.state === 'done' ? withoutLinks(file, { session: s.key }) : withLink(file, { session: s.key, done: true, at: new Date().toISOString() }));
  }

  private async save(file: Parameters<EntriesService['savePlanLinks']>[0]): Promise<void> {
    this.error.set([]);
    try {
      await this.entries.savePlanLinks(file);
    } catch (e) {
      this.error.set(errorList(e));
    }
  }
}
