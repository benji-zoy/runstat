import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { ScienceService } from '../core/science.service';
import { confidenceText, evaluateWhatIf, plannedKmPerWeek } from '../core/goals';
import { clock } from '../core/format';
import { reachableVolume } from '../core/plan';
import { parseDay } from '../core/stats';
import { usePageTitle } from '../core/page-title';
import { errorList } from '../ui/forms/form-dialog';
import { IconComponent } from '../ui/icon';

interface Range {
  value: number;
  min: number;
  max: number;
  step: number;
}

const TONE: Record<string, string> = { good: 'var(--good-text)', neutral: 'var(--accent-text)', warning: 'var(--warning)', serious: 'var(--serious)' };

/** Curseur centré sur la valeur actuelle : elle tombe pile sur un cran, sinon l'ouverture de la page la changerait */
export function rangeAround(value: number, low: number, high: number, step: number): Range {
  const down = Math.max(1, Math.ceil((value - low) / step)), up = Math.max(1, Math.ceil((high - value) / step));
  return { value, min: value - down * step, max: value + up * step, step };
}

/**
 * « Et si… ? » (`/courses/:id/et-si`) : bouger le chrono visé (ou la barrière), le volume et les séances tenues, et voir la
 * confiance suivre, recalculée par le modèle de la fiche. Seul le chrono (ou la barrière) s'enregistre, au bouton ; un volume
 * essayé mène au plan (partie Préparation de la fiche).
 */
@Component({
  selector: 'app-what-if',
  imports: [RouterLink, IconComponent],
  template: `
    @if (base(); as b) {
      <a class="back" [routerLink]="['/courses', b.goal.id]"><app-icon name="back" />{{ b.goal.name }}</a>
      <header class="page-head">
        <h1>Et si… ?</h1>
        @if (!sci.pause()) { <p class="lede">Bouge un réglage, la confiance suit.</p> }
      </header>

      @if (sci.pauseText(); as t) {
        <p class="card">{{ t }}. Tu pourras essayer d’autres réglages à ton retour.</p>
      } @else if (result(); as r) {
        <div class="columns">
          <section class="card outcome" [style.--tone]="tone(r.verdict.tone)" aria-live="polite">
            @if (r.probability !== null) {
              <span class="display big">{{ r.index }}<small>%</small></span>
              <b>{{ r.verdict.label }}</b>
            } @else {
              <span class="display word">{{ confidenceText(r) }}</span>
              <b>Pour finir</b>
            }
            <span class="muted">{{ delta() }}</span>
            @if (r.probability !== null) {
              <div class="progress" aria-hidden="true"><span [style.width.%]="r.index"></span></div>
            }
            <span class="muted">Chrono probable : <b class="mono">{{ clock(r.predicted) }}</b></span>
          </section>

          <section class="card sliders" aria-label="Réglages">
            @if (timeRange(); as s) {
              <label><span>{{ timeLabel() }}</span><output class="mono">{{ clock(time()!) }}</output>
                <input type="range" [min]="s.min" [max]="s.max" [step]="s.step" [value]="time()" [attr.aria-valuetext]="clock(time()!)" (input)="time.set(read($event))" />
              </label>
            }
            @if (kmRange(); as s) {
              <label><span>Volume moyen par semaine <small>pour voir</small></span><output class="mono">{{ km() }} km</output>
                <input type="range" [min]="s.min" [max]="s.max" [step]="s.step" [value]="km()" [attr.aria-valuetext]="km() + ' km'" (input)="km.set(read($event))" />
              </label>
            }
            @if (followRange(); as s) {
              <label><span>Séances tenues <small>pour voir</small></span><output class="mono">{{ follow() }} %</output>
                <input type="range" [min]="s.min" [max]="s.max" [step]="s.step" [value]="follow()" [attr.aria-valuetext]="follow() + ' %'" (input)="follow.set(read($event))" />
              </label>
            }
            @if (!timeRange() && !kmRange() && !followRange()) {
              <p class="muted">L'affûtage a commencé : ton niveau du jour J ne dépend plus du volume.</p>
            }
          </section>

          <div class="actions">
            <button type="button" class="btn" [disabled]="!changed()" (click)="reset()">{{ b.plannedPrep ? 'Revenir au plan' : 'Tout remettre' }}</button>
            @if (entries.available() && timeMoved()) {
              <button type="button" class="btn primary" [disabled]="entries.saving()" (click)="keep()">{{ b.goal.targetSec ? 'Garder ce chrono' : 'Garder cette barrière' }}</button>
            }
            @if (kmMoved()) {
              <a class="btn" [routerLink]="['/courses', b.goal.id]" [queryParams]="{ partie: 'preparation' }" fragment="plan"><app-icon name="calendar" />{{ hasPlan() ? 'Ajuster mon plan' : 'Préparer mon plan' }}</a>
            }
            @if (tooMuch(); as t) {
              <p class="warn" role="status">{{ t }}</p>
            }
            <p class="muted" role="status">{{ message() ?? hint() }}</p>
          </div>
        </div>
      }
    } @else {
      <a class="back" routerLink="/plan" [queryParams]="{ section: 'courses' }"><app-icon name="back" />Courses</a>
      <p class="card">Cette course est passée, ou n'existe plus dans tes objectifs.</p>
    }
  `,
  styles: `
    :host { display: grid; gap: 1.1rem; }
    .back {
      justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem;
      color: var(--accent-text); font-weight: 600; text-decoration: none;
    }
    .columns { display: grid; gap: 0.9rem; }
    @media (min-width: 1024px) { .columns { grid-template-columns: 1fr 1.4fr; } .actions { grid-column: 2; } }
    .outcome { display: grid; gap: 0.4rem; align-content: start; }
    .outcome > b { font-size: var(--fs-l); }
    .big { font-size: 5rem; line-height: 0.95; color: var(--tone); font-variant-numeric: tabular-nums; }
    .big small { font-size: 0.5em; margin-left: 0.15em; }
    .word { font-size: var(--fs-3xl); line-height: 1.1; color: var(--tone); }
    .mono { font-family: var(--font-mono); font-weight: 700; color: var(--text-primary); }
    .progress { height: 8px; margin: 0.3rem 0; border-radius: 4px; background: var(--surface-3); overflow: hidden; }
    .progress span { display: block; height: 100%; border-radius: 4px; background: var(--tone); }
    .sliders { display: grid; gap: 0.8rem; align-content: start; }
    .sliders label { display: grid; grid-template-columns: 1fr auto; align-items: baseline; font-weight: 600; }
    .sliders small { margin-left: 0.3rem; font-size: var(--fs-s); font-weight: 400; color: var(--text-muted); }
    .sliders output { font-size: var(--fs-l); }
    .sliders input { grid-column: 1 / -1; width: 100%; height: 44px; margin: 0; accent-color: var(--accent); touch-action: pan-y; cursor: pointer; }
    .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
    .actions .btn { justify-content: center; min-height: 46px; }
    .actions .btn:only-of-type { grid-column: 1 / -1; }
    .actions .warn { color: var(--warning); }
    .actions p { grid-column: 1 / -1; margin: 0; font-size: var(--fs-s); }
  `,
})
export class WhatIfPage {
  protected readonly sci = inject(ScienceService);
  private readonly store = inject(DataService);
  private readonly today = inject(ScienceService).asOf();
  protected readonly entries = inject(EntriesService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly clock = clock;
  protected readonly confidenceText = confidenceText;

  /** L'évaluation de la fiche : le point de départ des curseurs et de la comparaison */
  protected readonly base = computed(() => {
    const e = this.sci.evaluation(this.params()?.get('id') ?? '')();
    return e && e.daysLeft >= 0 && !e.result ? e : null;
  });
  private readonly title = usePageTitle(() => (this.base() ? `Et si… ? ${this.base()!.goal.name}` : null));
  private readonly inputs = computed(() => (this.base() ? this.sci.goalInputs(this.base()!.goal) : null));

  protected readonly timeLabel = computed(() => (this.base()?.goal.targetSec ? 'Chrono visé' : 'Barrière horaire'));
  protected readonly timeRange = computed<Range | null>(() => {
    const b = this.base();
    const t = b?.goal.targetSec ?? b?.goal.cutoffSec;
    if (!b || !t) return null;
    return rangeAround(t, Math.min(t * 0.92, b.predicted * 0.97), Math.max(t * 1.08, b.predicted * 1.05), t < 3600 ? 5 : t < 4 * 3600 ? 15 : 60);
  });
  protected readonly kmRange = computed<Range | null>(() => {
    const km = this.base() ? plannedKmPerWeek(this.base()!) : null;
    return km === null || km < 1 ? null : rangeAround(Math.round(km), Math.max(1, km * 0.6), km * 1.4, 1);
  });
  /** Assiduité : bornée à 60 % comme dans le modèle (planFollow) */
  protected readonly followRange = computed<Range | null>(() =>
    this.base()?.plannedPrep ? { value: Math.round((this.inputs()?.ctx.follow?.factor ?? 1) * 100), min: 60, max: 100, step: 1 } : null);

  protected readonly time = linkedSignal(() => this.timeRange()?.value ?? null);
  protected readonly km = linkedSignal(() => this.kmRange()?.value ?? null);
  protected readonly follow = linkedSignal(() => this.followRange()?.value ?? null);
  protected readonly message = signal<string | null>(null);

  protected readonly timeMoved = computed(() => this.time() !== (this.timeRange()?.value ?? null));
  protected readonly kmMoved = computed(() => this.km() !== (this.kmRange()?.value ?? null));
  protected readonly changed = computed(() => this.timeMoved() || this.kmMoved() || this.follow() !== (this.followRange()?.value ?? null));
  protected readonly hasPlan = computed(() => !!(this.base()?.plannedPrep || this.base()?.goal.plan));

  /** Volume essayé au-delà de ce qui s'atteint sans risque (+10 % par semaine) : le gain affiché ne vaut pas conseil */
  protected readonly tooMuch = computed(() => {
    const b = this.base(), v = b?.readiness?.find((i) => i.volume)?.volume;
    if (!b || !v || !this.kmMoved() || this.km()! < this.kmRange()!.value) return null;
    const weeks = Math.floor((parseDay(b.projection.taperStart).getTime() - this.today.getTime()) / 604_800_000);
    // Une montée régulière jusqu'au volume atteignable fait, en moyenne, le milieu : même repère que le levier « Monter vers… »
    const top = (v.now + reachableVolume(v.now, Math.max(0, weeks))) / 2;
    return this.km()! > top * 1.05 ? `Tu cours ≈ ${Math.round(v.now)} km par semaine : au-delà de ≈ ${Math.round(top)} km en moyenne d'ici l'affûtage, la hausse serait trop rapide.` : null;
  });

  /** Ce que devient chaque réglage : le chrono s'enregistre, le volume passe par le plan, le reste est pour voir */
  protected readonly hint = computed(() => {
    const chrono = !!this.base()?.goal.targetSec, savable = this.entries.available() && !!this.timeRange();
    const plan = this.kmMoved() ? ` Pour changer de volume, ${this.hasPlan() ? 'ajuste' : 'prépare'} ton plan.` : '';
    if (savable && this.timeMoved()) return `Seul${chrono ? ' le chrono visé' : 'e la barrière'} s’enregistre ici.${plan}`;
    return `C’est pour voir : rien n’est enregistré.${plan || (savable ? ` Bouge ${chrono ? 'le chrono' : 'la barrière'} pour pouvoir ${chrono ? 'le' : 'la'} garder.` : '')}`;
  });

  protected readonly result = computed(() => {
    const b = this.base(), x = this.inputs();
    if (!b || !x || !this.changed()) return b;
    const moved = <T>(v: T | null, range: Range | null) => (v === null || v === range?.value ? undefined : v);
    return evaluateWhatIf({ ...x.goal, ...this.kept() }, x.ctx, this.today, b, {
      kmPerWeek: moved(this.km(), this.kmRange()),
      follow: this.follow() === this.followRange()?.value ? undefined : this.follow()! / 100,
    }) ?? b;
  });

  protected readonly delta = computed(() => {
    const b = this.base()!, r = this.result()!;
    const ref = b.plannedPrep ? 'e ton plan actuel' : '’aujourd’hui';
    const d = r.index - b.index;
    if (!d) return b.plannedPrep ? 'Comme ton plan actuel' : 'Comme aujourd’hui';
    if (r.probability === null) return `${d > 0 ? 'Mieux' : 'Moins bien'} qu${ref}`;
    return `${d > 0 ? '+' : '−'}${Math.abs(d)} point${Math.abs(d) > 1 ? 's' : ''} face ${b.plannedPrep ? 'au plan actuel' : 'à aujourd’hui'}`;
  });

  /** Chrono (ou barrière) du curseur ; un chrono ambitieux devenu plus lent que lui n'a plus de sens */
  private kept() {
    const g = this.base()!.goal, t = this.time();
    if (t === null) return {};
    return g.targetSec ? { targetSec: t, stretchSec: g.stretchSec && g.stretchSec < t ? g.stretchSec : undefined } : { cutoffSec: t };
  }

  protected read = (e: Event) => {
    this.message.set(null);
    return Number((e.target as HTMLInputElement).value);
  };
  protected tone = (t: string) => TONE[t];

  protected reset(): void {
    this.time.set(this.timeRange()?.value ?? null);
    this.km.set(this.kmRange()?.value ?? null);
    this.follow.set(this.followRange()?.value ?? null);
    this.message.set(null);
  }

  protected async keep(): Promise<void> {
    const id = this.base()!.goal.id, kept = this.kept(), t = this.time()!;
    const what = this.base()!.goal.targetSec ? 'Chrono visé' : 'Barrière';
    try {
      await this.entries.saveGoals((this.store.data()?.goals ?? []).map((g) => (g.id === id ? { ...g, ...kept } : g)));
      this.message.set(`${what} enregistré${what === 'Barrière' ? 'e' : ''} : ${clock(t)}.`);
    } catch (e) {
      this.message.set(errorList(e).join(' '));
    }
  }
}
