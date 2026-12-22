import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { MatchRun, MatchSession, SessionMatch, pairScore, rankCandidates } from '../../../engine/plan/match';
import { PlanLink, sessionKey } from '../../../engine/plan/links';
import { PeriodService } from '../../core/period.service';
import { DataService } from '../../core/data.service';
import { EntriesService } from '../../core/entries.service';
import { ScienceService } from '../../core/science.service';
import { isRunning, manualLink, withLink, withoutLinks } from '../../core/plan-view';
import { SESSION_TYPES } from '../../core/science';
import { duration, num } from '../../core/format';
import { isoDay, parseDay } from '../../core/stats';
import { FormDialogComponent, errorList } from './form-dialog';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const dayOf = (iso: string) => dayFmt.format(parseDay(iso));
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Choice {
  id: string;
  title: string;
  detail: string;
  /** Ressemblance affichée (%) */
  score: number | null;
  tag: string | null;
  link: PlanLink | null;
  /** Retirer les liens (détection automatique) */
  auto?: boolean;
}

/**
 * « Quelle sortie correspond ? » (depuis une séance) ou « Quelle séance était-ce ? » (depuis une sortie) : corrige le
 * rapprochement automatique. Les effets (échange, sortie libérée) sont dits avant d'enregistrer ; un lien saisi ici
 * l'emporte sur la détection jusqu'à « Détection automatique ».
 */
@Component({
  selector: 'app-link-dialog',
  imports: [FormDialogComponent],
  template: `
    <app-form-dialog #dlg [heading]="heading()" [errors]="errors()" [busy]="entries.saving()" (save)="save()" (closed)="reset()">
      <p class="muted small sub">{{ subtitle() }}</p>
      <div class="choices" role="radiogroup" [attr.aria-label]="heading()">
        @for (c of choices(); track c.id) {
          <button type="button" class="choice" role="radio" [attr.aria-checked]="picked() === c.id" [class.on]="picked() === c.id" (click)="picked.set(c.id)">
            <span class="dot" aria-hidden="true"></span>
            <span class="txt">
              <span class="t">{{ c.title }} @if (c.score !== null) { <span class="score">{{ c.score }} %</span> }</span>
              <span class="d muted">{{ c.detail }}</span>
              @if (c.tag) { <span class="tag">{{ c.tag }}</span> }
            </span>
          </button>
        }
      </div>
      <p class="effect" aria-live="polite">{{ effect() }}</p>
    </app-form-dialog>
  `,
  styles: `
    .sub { margin: -0.4rem 0 0.8rem; }
    .choices { display: grid; gap: 0.45rem; }
    .choice {
      display: flex; gap: 0.7rem; align-items: flex-start; width: 100%; text-align: left; padding: 0.7rem 0.8rem; border-radius: var(--radius);
      border: 1px solid var(--border); background: var(--surface-2); color: inherit; font: inherit; cursor: pointer;
    }
    .choice.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent-fill) 10%, var(--surface-2)); }
    .dot { flex: none; width: 16px; height: 16px; margin-top: 2px; border-radius: 50%; border: 2px solid var(--text-muted); }
    .choice.on .dot { border-color: var(--accent); background: radial-gradient(var(--accent) 45%, transparent 50%); }
    .txt { display: grid; gap: 0.15rem; min-width: 0; }
    .t { display: flex; justify-content: space-between; gap: 0.5rem; font-weight: 600; }
    .score { font-family: var(--font-mono); font-weight: 500; color: var(--text-secondary); }
    .d { font-size: var(--fs-s); }
    .tag { justify-self: start; font-size: var(--fs-xs); padding: 0.05rem 0.45rem; border-radius: 99px; background: var(--surface-3); color: var(--text-secondary); }
    .effect { min-height: 2.6em; margin: 0.8rem 0 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .small { font-size: var(--fs-s); }
  `,
})
export class LinkDialogComponent {
  protected readonly entries = inject(EntriesService);
  private readonly sci = inject(ScienceService);
  private readonly data = inject(DataService);
  private readonly today = inject(PeriodService).today;
  private readonly dlg = viewChild.required<FormDialogComponent>('dlg');

  /** Séance (clé) ou sortie (identifiant) dont on corrige le lien */
  private readonly target = signal<{ session: string } | { run: string } | null>(null);
  protected readonly picked = signal<string | null>(null);
  protected readonly errors = signal<string[]>([]);

  openSession(key: string): void {
    this.target.set({ session: key });
    this.picked.set(this.initial());
    this.errors.set([]);
    this.dlg().open();
  }

  openRun(id: string): void {
    this.target.set({ run: id });
    this.picked.set(this.initial());
    this.errors.set([]);
    this.dlg().open();
  }

  protected reset(): void {
    this.target.set(null);
  }

  private readonly match = computed(() => this.sci.planMatch());
  private readonly calendar = computed(() => new Map(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p])));
  private readonly runs = computed(() => new Map(this.sci.matchRuns().map((r) => [r.id, r])));
  private readonly acts = computed(() => new Map(this.data.activities().map((a) => [a.id, a])));
  private readonly session = computed<SessionMatch | null>(() => {
    const t = this.target();
    return t && 'session' in t ? (this.match()?.sessions.find((m) => m.key === t.session) ?? null) : null;
  });

  private matchSession(m: SessionMatch): MatchSession {
    const p = this.calendar().get(m.key);
    return { date: m.date, name: m.name, kind: m.kind, durationSec: p?.durationSec ?? null, distanceKm: p?.distanceKm ?? null };
  }

  private runText(ids: string[]): string {
    return ids
      .map((id) => this.acts().get(id))
      .filter((a) => !!a)
      .map((a) => `${dayOf(a!.date)} · ${num(a!.distanceKm, 1)} km · ${duration(a!.durationSec)} · ${SESSION_TYPES[this.sci.types().get(a!.id) ?? 'easy'].label.toLowerCase()}`)
      .join(' + ');
  }

  protected readonly heading = computed(() => (this.target() && 'run' in this.target()! ? 'Quelle séance était-ce ?' : 'Quelle sortie correspond ?'));
  protected readonly subtitle = computed(() => {
    const m = this.session();
    if (m) return `${m.name} · prévue ${dayOf(m.date)}`;
    const t = this.target();
    return t && 'run' in t ? `Sortie du ${this.runText([t.run])}` : '';
  });

  protected readonly choices = computed<Choice[]>(() => {
    const t = this.target();
    const match = this.match();
    if (!t || !match) return [];
    const file = this.data.data()?.planLinks;
    if ('session' in t) {
      const m = this.session();
      if (!m) return [];
      const today = isoDay(this.today);
      const pool = [...this.runs().values()].filter((r) => r.date >= plusDays(m.date, -3) && r.date <= plusDays(m.date, 3) && r.date <= today);
      const ranked = rankCandidates(this.matchSession(m), pool).slice(0, 6);
      if (m.runs.length && !ranked.some((c) => c.runs.join() === m.runs.join())) ranked.unshift({ runs: m.runs, pair: { score: m.score ?? 0, nature: 0, volume: null, ratio: null, shift: 0, structure: null } });
      const out: Choice[] = ranked.map((c) => {
        const owner = c.runs.map((id) => match.byRun.get(id)).find((k) => k && k !== m.key);
        const ownerName = owner ? match.sessions.find((s) => s.key === owner)?.name : null;
        return {
          id: 'runs:' + c.runs.join(','),
          title: c.runs.length > 1 ? `${c.runs.length} sorties additionnées` : dayOf(this.acts().get(c.runs[0])?.date ?? m.date),
          detail: this.runText(c.runs),
          score: Math.round(Math.max(0, c.pair.score) * 100),
          tag: c.runs.join() === m.runs.join() ? (m.origin === 'manual' ? 'choisie par toi' : 'détection automatique') : ownerName ? `liée à ${ownerName}` : null,
          link: { session: m.key, activities: c.runs, at: '' },
        };
      });
      out.push({ id: 'missed', title: 'Aucune, séance manquée', detail: 'Compte dans l’assiduité', score: null, tag: null, link: { session: m.key, activities: [], missed: true, at: '' } });
      out.push({ id: 'skipped', title: 'Aucune, je l’ai sautée', detail: 'Volontairement (fatigue, gêne, feu rouge) : dit à part dans l’assiduité', score: null, tag: null, link: { session: m.key, skipped: true, at: '' } });
      if (manualLink(file, m.key)) out.push({ id: 'auto', title: 'Détection automatique', detail: 'Oublier ton choix et laisser RunStat rapprocher', score: null, tag: null, link: null, auto: true });
      return out;
    }
    const run = this.runs().get(t.run);
    if (!run) return [];
    const near = match.sessions.filter((s) => isRunning(s) && s.date >= plusDays(run.date, -3) && s.date <= plusDays(run.date, 3));
    const out: Choice[] = near
      .map((s) => ({ s, pair: pairScore(this.matchSession(s), run as MatchRun) }))
      .sort((a, b) => (b.pair?.score ?? -1) - (a.pair?.score ?? -1))
      .map(({ s, pair }) => ({
        id: 'session:' + s.key,
        title: s.name,
        detail: `prévue ${dayOf(s.date)}`,
        score: pair ? Math.round(Math.max(0, pair.score) * 100) : null,
        tag: s.runs.includes(run.id) ? (s.origin === 'manual' ? 'choisie par toi' : 'détection automatique') : s.runs.length ? 'déjà faite par une autre sortie' : null,
        link: { session: s.key, activities: [run.id], at: '' },
      }));
    out.push({ id: 'unplanned', title: 'Aucune, sortie non prévue', detail: 'Jamais rapprochée d’une séance', score: null, tag: null, link: { activity: run.id, unplanned: true, at: '' } });
    const manual = file?.links.some((l) => l.activity === run.id || l.activities?.includes(run.id));
    if (manual) out.push({ id: 'auto', title: 'Détection automatique', detail: 'Oublier ton choix et laisser RunStat rapprocher', score: null, tag: null, link: null, auto: true });
    return out;
  });

  /** Choix de départ : la situation actuelle */
  private initial(): string | null {
    const t = this.target();
    const match = this.match();
    if (!t || !match) return null;
    if ('session' in t) {
      const m = match.sessions.find((s) => s.key === t.session);
      if (!m) return null;
      return m.runs.length ? 'runs:' + m.runs.join(',') : m.state === 'skipped' ? 'skipped' : m.state === 'missed' && m.origin === 'manual' ? 'missed' : null;
    }
    const key = match.byRun.get(t.run);
    return key ? 'session:' + key : match.unplanned.includes(t.run) ? 'unplanned' : null;
  }

  protected readonly effect = computed(() => {
    const c = this.choices().find((x) => x.id === this.picked());
    const match = this.match();
    if (!c || !match) return 'Choisis une réponse.';
    if (c.id === this.initial()) return 'C’est l’association actuelle.';
    if (c.auto) return 'Ton choix sera oublié : RunStat refera le rapprochement de la semaine.';
    const parts: string[] = [];
    const m = this.session();
    for (const id of c.link?.activities ?? []) {
      const owner = match.byRun.get(id);
      if (owner && owner !== m?.key) parts.push(`${match.sessions.find((s) => s.key === owner)?.name ?? 'Une autre séance'} perdra cette sortie et sera recalculée.`);
    }
    if (m) {
      const freed = m.runs.filter((id) => !c.link?.activities?.includes(id));
      if (freed.length) parts.push(`${freed.length > 1 ? 'Les sorties actuelles seront rapprochées' : 'La sortie actuelle sera rapprochée'} d'une autre séance, ou non prévue.`);
    } else if (c.link?.session) {
      const s = match.sessions.find((x) => x.key === c.link!.session);
      if (s?.runs.length) parts.push(`${s.name} quittera sa sortie actuelle.`);
    }
    if (c.link?.unplanned) parts.push('La séance qu’elle remplissait sera rapprochée d’une autre sortie, ou passera en manquée.');
    return parts.join(' ') || 'Ce lien sera gardé, même après une nouvelle synchro.';
  });

  protected async save(): Promise<void> {
    const c = this.choices().find((x) => x.id === this.picked());
    const t = this.target();
    if (!c || !t) {
      this.errors.set(['Choisis une réponse.']);
      return;
    }
    if (c.id === this.initial() && !c.auto) {
      // Confirmer la détection en fait un choix : la question ne reviendra plus
      if (this.match()?.sessions.some((s) => ('session' in t ? s.key === t.session : s.runs.includes(t.run)) && s.origin === 'manual')) return this.dlg().close();
    }
    const file = this.data.data()?.planLinks;
    const next = c.auto
      ? withoutLinks(file, 'session' in t ? { session: t.session } : { activity: t.run })
      : withLink(file, { ...c.link!, at: new Date().toISOString() });
    try {
      await this.entries.savePlanLinks(next);
      this.dlg().close();
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
