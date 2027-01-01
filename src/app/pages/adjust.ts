import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { remapPlanLinks, sessionKey, type PlanLinksFile } from '../../engine/plan/links';
import { Adjustment, lightenSession, shiftSession } from '../core/adjust';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { CorosData } from '../core/models';
import { usePageTitle } from '../core/page-title';
import { PeriodService } from '../core/period.service';
import { cycleTarget, goalTarget, planSessionByKey } from '../core/plan';
import { plannedBlocks, sessionAt, sessionLink, withLink } from '../core/plan-view';
import { alignSteps } from '../core/plan-slots';
import { ScienceService } from '../core/science.service';
import { isoDay, parseDay } from '../core/stats';
import { errorList } from '../ui/forms/form-dialog';
import { IconComponent } from '../ui/icon';
import { PlanBlocksComponent } from '../ui/plan-blocks';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

type OptionId = 'shift' | 'lighten' | 'skip';
interface Option {
  id: OptionId;
  title: string;
  text: string;
  /** Plan modifié (décaler, alléger) ; absent : la séance est passée */
  change?: Adjustment;
  /** Adresse de la séance ensuite */
  key: string;
}

/**
 * Ajuster une séance (`/seance/:date/:n/ajuster`) : la décaler, l'alléger ou la passer, chaque option avec la confiance de la
 * prochaine course telle qu'elle serait ensuite. Rien n'est enregistré avant le bouton.
 */
@Component({
  selector: 'app-adjust',
  imports: [RouterLink, IconComponent, PlanBlocksComponent],
  template: `
    <a class="back" routerLink="/plan"><app-icon name="back" />Plan</a>
    @if (session(); as s) {
      <header class="page-head">
        <p class="kicker">{{ date(s.date) }}</p>
        <h1>{{ s.name }}</h1>
      </header>
      @if (slots(); as b) { <app-plan-blocks [slots]="b" [bare]="true" /> }

      <section class="card">
        @if (light(); as l) {
          <div class="light" [attr.data-color]="l.color"><i aria-hidden="true"></i><div><b>{{ l.label }}</b><span class="soft small">{{ l.reason }}</span></div></div>
        }
        @if (options().length) {
          <div class="q"><h2 id="q">Que faire de la séance ?</h2>@if (race(); as r) { <span class="muted small">confiance · {{ r.goal.name }}</span> }</div>
          <div class="options" role="radiogroup" aria-labelledby="q">
            @for (o of options(); track o.id) {
              <label class="opt">
                <input type="radio" name="option" class="sr-only" [checked]="o.id === choice().id" (change)="picked.set(o.id)" />
                <span class="txt"><b>{{ o.title }}</b><span class="soft small">{{ o.text }}</span></span>
                @if (effects().get(o.id); as e) {
                  <span class="eff"><b>{{ e.index }}</b><span class="small" [attr.data-tone]="e.tone">{{ e.delta }}</span></span>
                }
              </label>
            }
          </div>
          @for (n of notes(); track n) { <p class="muted small note">{{ n }}</p> }
          @if (choice().id === 'skip') {
            <label class="field">Pourquoi ? <input #why maxlength="120" autocomplete="off" placeholder="facultatif : fatigue, gêne, malade…" [value]="reason()" (input)="reason.set(why.value)" /></label>
          }
          @if (error().length) { <p class="error small" role="alert">{{ error()[0] }}</p> }
          <button type="button" class="btn primary go" [disabled]="entries.saving() || !entries.available()" (click)="save()">{{ choice().id === 'shift' ? choice().title : choice().title + ' la séance' }}</button>
          @if (!entries.available()) { <p class="muted small note">La saisie n'est pas possible ici : ouvre RunStat par son adresse habituelle, hors du réseau local.</p> }
          <a class="keep" [routerLink]="['/seance', s.date, n()]" replaceUrl>Garder la séance prévue</a>
        } @else {
          <p class="note">{{ s.state === 'skipped' ? 'Cette séance est déjà passée.' : 'Cette séance est faite : il n’y a plus rien à ajuster.' }}</p>
          <a class="keep" [routerLink]="['/seance', s.date, n()]" replaceUrl>Voir la séance</a>
        }
      </section>
    } @else {
      <div class="card"><p class="note">Cette séance n'existe pas (ou plus) : le plan a peut-être changé.</p></div>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; max-width: 42rem; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    .kicker { margin: 0; font-size: var(--fs-xs); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
    app-plan-blocks { --bars-h: 64px; }
    .card { display: grid; gap: 0.9rem; }
    .light { display: flex; align-items: center; gap: 0.9rem; padding: 0.8rem; border-radius: var(--radius); --lamp: var(--good); background: color-mix(in srgb, var(--lamp) 14%, transparent); }
    .light[data-color='orange'] { --lamp: var(--amber); }
    .light[data-color='red'] { --lamp: var(--bad); }
    .light i { flex: none; width: 16px; height: 16px; border-radius: 50%; background: var(--lamp); box-shadow: 0 0 0 5px color-mix(in srgb, var(--lamp) 25%, transparent); }
    .light div, .txt { display: grid; gap: 0.15rem; min-width: 0; }
    .q { display: flex; align-items: baseline; justify-content: space-between; gap: 0.8rem; }
    .q h2 { margin: 0; font: 700 var(--fs-l) var(--font-body); }
    .q span { text-align: right; }
    .options { display: grid; gap: 0.6rem; }
    .opt { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; padding: 0.9rem; border: 2px solid transparent; border-radius: var(--radius); background: var(--surface-2); cursor: pointer; }
    .opt:has(:checked) { border-color: var(--accent); }
    .opt:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
    .eff { flex: none; display: grid; justify-items: end; }
    .eff b { font: 700 var(--fs-l) var(--font-mono); }
    .soft { color: var(--text-secondary); }
    .eff span { color: var(--text-secondary); }
    .eff [data-tone='good'] { color: var(--good-text); }
    .eff [data-tone='warning'] { color: var(--warning); }
    .go { justify-content: center; min-height: 46px; font-size: var(--fs-base); }
    .keep { justify-self: center; display: inline-flex; align-items: center; min-height: 44px; color: var(--text-secondary); font-weight: 600; text-decoration: none; }
    .note { margin: 0; }
    .small { font-size: var(--fs-s); }
    .error { margin: 0; color: var(--bad); }
  `,
})
export class AdjustPage {
  private readonly sci = inject(ScienceService);
  private readonly data = inject(DataService);
  protected readonly entries = inject(EntriesService);
  private readonly router = inject(Router);
  private readonly today = isoDay(inject(PeriodService).today);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);

  protected readonly picked = signal<OptionId | null>(null);
  protected readonly reason = signal('');
  protected readonly error = signal<string[]>([]);
  protected date = (iso: string) => longDate.format(parseDay(iso));

  protected readonly n = computed(() => Number(this.params()?.get('n') ?? 0));
  protected readonly session = computed(() => {
    const m = this.sci.planMatch();
    return m && sessionAt(m, this.params()?.get('date') ?? '', this.n());
  });
  private readonly pageTitle = usePageTitle(() => this.session() && `Ajuster : ${this.session()!.name}`);
  private readonly planned = computed(() => this.sci.planCalendar().find((p) => sessionKey(p.date, p.name) === this.session()?.key) ?? null);
  protected readonly slots = computed(() => {
    const b = plannedBlocks(this.planned(), this.sci.loadRates().easyPace, this.sci.athlete().hrMax);
    return b && alignSteps(b, null, []);
  });

  /** Feu du jour : il ne dit rien d'une séance d'un autre jour */
  protected readonly light = computed(() => (this.session()?.date === this.today ? this.sci.lightFor(this.session()!.kind) : null));
  /** Feu rouge ou reprise après un arrêt : passer d'abord, alléger aussi l'intensité, décaler en dernier */
  private readonly gentle = computed(() => this.light()?.color === 'red' || !!this.sci.comeback());

  /** Plan importé qui contient la séance ; null : calendrier COROS */
  private readonly target = computed(() => {
    const key = this.session()?.key;
    return (key && [...this.sci.goals().map(goalTarget), ...this.sci.cycles().map(cycleTarget)].find((t) => planSessionByKey(t, key))) || null;
  });

  private readonly shift = computed(() => {
    const [s, t] = [this.session(), this.target()];
    if (!s || !t?.plan) return null;
    const settled = new Set(this.sci.planMatch()!.sessions.filter((m) => m.runs.length || m.state === 'skipped').map((m) => m.key));
    return shiftSession(t.plan, s.key, this.today, t.end, settled);
  });
  private readonly lighten = computed(() => {
    const [s, t] = [this.session(), this.target()];
    return s && t?.plan ? lightenSession(t.plan, s.key, this.sci.loadRates().easyPace, this.sci.athlete().hrMax, this.gentle()) : null;
  });

  protected readonly options = computed((): Option[] => {
    const s = this.session();
    if (!s || s.runs.length || s.state === 'skipped' || s.state === 'done') return [];
    const out: Option[] = [];
    const move = this.shift();
    if (move) {
      const day = weekday.format(parseDay(move.date));
      const back = s.date === this.today ? "aujourd'hui" : weekday.format(parseDay(s.date));
      out.push({
        id: 'shift', title: `Décaler à ${day}`, change: move, key: sessionKey(move.date, s.name),
        text: move.swap ? `« ${s.name} » passe ${day}, « ${move.swap.name} » prend sa place ${back}.` : `« ${s.name} » passe ${day}, jour sans course.`,
      });
    }
    const less = this.lighten();
    if (less) {
      out.push({
        id: 'lighten', title: 'Alléger', change: less, key: less.moved[0]?.to ?? s.key,
        text: `${less.what}. ${this.gentle() && s.kind !== 'easy' ? 'Tu bouges sans forcer.' : s.kind === 'quality' ? 'Tu gardes la qualité, avec moins de fatigue.' : 'Même allure, moins de fatigue.'}`,
      });
    }
    const skip: Option = { id: 'skip', title: 'Passer', key: s.key, text: 'La séance est sautée et comptée comme telle.' };
    return this.gentle() ? [skip, ...out.reverse()] : [...out, skip];
  });
  protected readonly choice = computed(() => this.options().find((o) => o.id === this.picked()) ?? this.options()[0]);

  /** Ce qui n'est pas proposé, et pourquoi */
  protected readonly notes = computed(() => {
    const s = this.session()!;
    const t = this.target();
    if (!t) return ['Cette séance vient du calendrier COROS : ici, tu peux seulement la passer. Pour la décaler ou l’alléger, passe par l’appli COROS.'];
    const has = (id: OptionId) => this.options().some((o) => o.id === id);
    return [
      ...(s.kind === 'race' ? ['Une course ne se décale pas et ne s’allège pas.'] : [
        ...(has('shift') ? [] : ['Pas de décalage proposé : aucun autre jour de la semaine ne convient sans enchaîner deux séances dures.']),
        ...(has('lighten') ? [] : ['Pas d’allègement proposé : la séance est déjà courte, ou ses étapes ne sont pas lisibles.']),
      ]),
      ...(t.plan?.coros?.sentAt ? ['Ce plan est dans COROS : si tu décales ou allèges, il faudra le renvoyer pour que ta montre suive.'] : []),
    ];
  });

  /** Prochaine course après la séance : celle dont la confiance peut changer */
  protected readonly race = computed(() => {
    const s = this.session();
    return s && !this.sci.pause() ? this.sci.firstUpcoming((g) => g.date > s.date) : null;
  });

  private links(): PlanLinksFile {
    const reason = this.reason().trim();
    return withLink(this.data.data()?.planLinks, { session: this.session()!.key, skipped: true, ...(reason ? { reason } : {}), at: new Date().toISOString() });
  }

  protected readonly effects = computed(() => {
    const race = this.race();
    const d = this.data.data();
    const out = new Map<OptionId, { index: string; delta: string; tone: string }>();
    if (!race || !d) return out;
    for (const o of this.options()) {
      const swap = <T extends { id: string }>(x: T): T => (x.id === o.change!.plan.goalId ? { ...x, plan: o.change!.plan } : x);
      const next: CorosData = o.change ? { ...d, goals: d.goals?.map(swap), cycles: d.cycles?.map(swap) } : { ...d, planLinks: this.skipLinks() };
      const goal = next.goals!.find((g) => g.id === race.goal.id)!;
      const e = this.sci.evaluate(goal, undefined, next);
      if (!e) continue;
      const pts = e.index - race.index;
      out.set(o.id, {
        index: goal.targetSec ? `${e.index} %` : `${e.index}/100`,
        delta: pts ? `${pts > 0 ? '+' : '−'}${Math.abs(pts)} point${Math.abs(pts) > 1 ? 's' : ''}` : 'Sans effet',
        tone: pts > 0 ? 'good' : pts <= -3 ? 'warning' : '',
      });
    }
    return out;
  });
  /** Liens si la séance est passée, sans la raison : la saisir ne relance pas le calcul */
  private readonly skipLinks = computed(() => withLink(this.data.data()?.planLinks, { session: this.session()!.key, skipped: true, at: '' }));

  protected async save(): Promise<void> {
    const o = this.choice();
    this.error.set([]);
    try {
      if (!o.change) await this.entries.savePlanLinks(this.links());
      else {
        // Le plan en une fois : un échange ne reste jamais à moitié fait ; les liens suivent les séances déplacées
        const before = this.data.data()?.planLinks;
        const { plan, moved } = o.change;
        await this.entries.savePlan(plan);
        const after = before && moved.reduce((l, m) => remapPlanLinks(l, m.from, m.to), before);
        if (after && after !== before) await this.entries.savePlanLinks(after);
      }
      const match = this.sci.planMatch();
      await this.router.navigate((match && sessionLink(match, o.key)) ?? ['/plan'], { replaceUrl: true });
    } catch (e) {
      this.error.set(errorList(e));
    }
  }
}
