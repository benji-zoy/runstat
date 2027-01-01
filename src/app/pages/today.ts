import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { sessionKey } from '../../engine/plan/links';
import { SessionMatch, weekOf } from '../../engine/plan/match';
import { currentCycle } from '../core/cycle';
import { DataService } from '../core/data.service';
import { DisplayService } from '../core/display.service';
import { EntriesService } from '../core/entries.service';
import { clock, day, duration, km, num, pace } from '../core/format';
import { daysBetween } from '../core/freshness';
import { dayIdea, freeWeek, weekTitleFree } from '../core/free-week';
import { FriendsService } from '../core/friends.service';
import { confidenceNote, confidenceText } from '../core/goals';
import { PlannedSession } from '../core/models';
import { restartCycle, softened } from '../core/pause';
import { PeriodService } from '../core/period.service';
import { alignSteps } from '../core/plan-slots';
import { doneSteps, isRunning, planWeek, planWeekNumber, planWeekStarts, plannedBlocks, sessionLink } from '../core/plan-view';
import { TERMS, nameInWords, withWork } from '../core/plain-words';
import { PwaService } from '../core/pwa.service';
import { raceRunning } from '../core/race-day';
import { yearRecords } from '../core/recap-stats';
import { ScienceService } from '../core/science.service';
import { addDays, inRange, isoDay, parseDay, startOfWeek, summarize } from '../core/stats';
import { blocksVerdict, dayRef, friendRun, frozenAt, isoWeek, mainRuns, momentOf, nextDay, nextWeekTitle, untilDay, weekTitle, yearAgo, yearInReview } from '../core/today-view';
import { TodayOverviewComponent } from '../sections/today-overview';
import { PlanWizardComponent } from '../ui/forms/plan-wizard';
import { errorList } from '../ui/forms/form-dialog';
import { IconComponent } from '../ui/icon';
import { MorphDirective } from '../ui/motion';
import { PauseCardComponent } from '../ui/pause-card';
import { PlanBlocksComponent } from '../ui/plan-blocks';
import { SessionHintsComponent } from '../ui/session-hints';
import { StaleBannerComponent } from '../ui/stale-banner';
import { SyncAlertComponent } from '../ui/sync-alert';
import { TermComponent } from '../ui/term';
import { WeekStripComponent, weekDays } from '../ui/week-strip';

const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const raceDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' });
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Aujourd'hui suit le moment : la séance et son feu avant de courir, le verdict et le ressenti après, le bilan le dimanche, et
 * une seule chose à réparer quand la synchro est en panne (core/today-view.ts, `momentOf`). Les chiffres de fond restent dessous.
 */
@Component({
  selector: 'app-today',
  imports: [
    RouterLink, IconComponent, MorphDirective, PauseCardComponent, PlanWizardComponent, PlanBlocksComponent, SessionHintsComponent, StaleBannerComponent,
    TermComponent, TodayOverviewComponent, WeekStripComponent, SyncAlertComponent,
  ],
  template: `
    <header class="page-head lanes">
      <h1>{{ title }}</h1>
      @if (lede(); as l) { <p class="lede">{{ l }}</p> }
    </header>
    <app-plan-wizard #wizard />

    @if (raceDay(); as g) {
      <a class="year top" [routerLink]="['/courses', g.id, 'jour-j']">
        <span><b>Jour de course</b><span>{{ g.name }}</span></span><app-icon name="arrow" />
      </a>
    }
    @if (!sci.frozen()) { <app-sync-alert class="top" /> }
    @if (sci.frozen()) {
      @if (pwa.online()) { <app-stale-banner class="top" /> }
    } @else if (review(); as y) {
      <a class="year top" routerLink="/album">
        <span><b>Ton année {{ y.year }} est prête</b><span>{{ y.line }}</span></span><app-icon name="arrow" />
      </a>
    }

    <div class="now" [class.after]="moment() === 'after'">
      <div class="col">
        @switch (moment()) {
          @case ('after') {
            @if (done(); as d) {
              <section class="card">
                <div class="head"><h2 class="kicker">@if (d.help; as h) { <app-term [term]="h">{{ d.kicker }}</app-term> } @else { {{ d.kicker }} }</h2>
                  @if (d.pill; as p) { <span class="pill" [attr.data-tone]="p.tone">@if (p.tone === 'good') { <app-icon name="check" /> }{{ p.text }}</span> }
                </div>
                <p class="display title">{{ d.title }}</p>
                <dl class="figures">
                  <div><dd>{{ d.km }}</dd><dt>km</dt></div>
                  <div><dd>{{ d.time }}</dd><dt>temps</dt></div>
                  <div><dd>{{ d.pace }}</dd><dt>{{ d.paceLabel }}</dt></div>
                </dl>
                @if (d.slots; as slots) { <app-plan-blocks [slots]="slots" [bare]="true" /> }
                @if (d.text) { <p class="text">{{ d.text }}</p> }
                <a class="go start" [routerLink]="['/sortie', d.id]">Voir la sortie <app-icon name="arrow" /></a>
              </section>
            }
          }
          @case ('sunday') {
            @if (weekReview(); as w) {
              <section class="card">
                <h2 class="kicker">Bilan de la semaine</h2>
                <p class="display title">{{ w.title }}</p>
                <app-week-strip [days]="days()" />
                <dl class="figures">
                  @for (f of w.figures; track f[1]) { <div><dd>{{ f[0] }}</dd><dt>{{ f[1] }}</dt></div> }
                </dl>
                @if (w.findings.length) {
                  <ul class="findings">
                    @for (f of w.findings; track f.text) {
                      <li [class.fix]="f.fix"><app-icon [name]="f.fix ? 'info' : 'check'" /><div><b>{{ f.text }}</b><span>{{ f.proof }}</span></div></li>
                    }
                  </ul>
                }
              </section>
            }
          }
          @case ('paused') { <app-pause-card [resumed]="display.pleasure() ? undefined : prepareRestart" /> }
          @case ('stopped') { <app-pause-card /> }
          @default {
            <section class="card">
              @if (moment() === 'stale') {
                <!-- La forme d'aujourd'hui n'est pas connue : pas de feu -->
              } @else if (sci.light(); as l) {
                <div class="light" [attr.data-color]="l.color"><i aria-hidden="true"></i><div><b>{{ l.label }}</b><span>{{ l.reason }}@if (l.reason.includes('VFC')) { <app-term [term]="TERMS.hrv"><span class="sr-only">VFC : explication</span></app-term> }</span></div></div>
              }
              @for (s of todo(); track s.key; let first = $first) {
                <div class="session" [class.more]="!first">
                  <h2 class="kicker">{{ first ? 'Séance du jour' : 'Aussi aujourd’hui' }}</h2>
                  <p class="display title">{{ nameInWords(s.p.name) }}</p>
                  @if (s.line) { <p class="line">{{ s.line }}</p> }
                  @if (s.instead) { <p class="line">Tu reprends après un arrêt : en douceur, à la place de « {{ s.instead }} ».</p> }
                  @if (s.slots; as slots) { <app-plan-blocks [slots]="slots" [bare]="true" /> }
                  <app-session-hints [session]="s.p" />
                  @if (first && moment() !== 'stale') {
                    <div class="actions">
                      @if (s.link) { <a class="btn primary" [routerLink]="s.link">Voir la séance</a> }
                      @if (s.link && s.p.imported && entries.available()) { <a class="btn" [routerLink]="[...s.link, 'ajuster']"><app-icon name="edit" />Ajuster</a> }
                    </div>
                  }
                </div>
              } @empty {
                @if (!raceDay()) {
                <div class="session">
                  <h2 class="kicker">Aujourd’hui</h2>
                  <p class="display title">{{ hasPlan() ? (early() ? 'Séance déjà faite' : 'Repos') : 'Rien de prévu' }}</p>
                  @if (next(); as n) {
                    <p class="line">{{ n.text }}</p>
                    <app-session-hints [session]="n.p" />
                  } @else if (!hasPlan()) {
                    <p class="line">{{ idea() }}</p>
                  }
                  @if (weather(); as m) { <p class="weather" [class.warn]="m.warn"><app-icon [name]="m.icon" />{{ m.text }}@if (m.better) { . {{ m.better }} }</p> }
                </div>
                }
              }
              @if (moment() === 'stale') {
                <div class="light" data-color="none"><i aria-hidden="true"></i><div><span>Pas de feu aujourd’hui : ta forme n’est connue que {{ until() }}.</span></div></div>
              }
              @for (a of ranToday(); track a.id) {
                <a class="go start" [routerLink]="['/sortie', a.id]">Déjà couru aujourd’hui : {{ num(a.distanceKm, 1) }} km <app-icon name="arrow" /></a>
              }
            </section>
          }
        }

        @if (moment() === 'paused' || moment() === 'stopped') {
          @for (a of ranToday(); track a.id) { <a class="go start" [routerLink]="['/sortie', a.id]">Couru aujourd’hui : {{ num(a.distanceKm, 1) }} km <app-icon name="arrow" /></a> }
        } @else {
          @if (sci.comeback() && !restart() && !display.pleasure() && entries.available() && moment() !== 'stale') {
            <button type="button" class="btn start" (click)="prepareRestart()"><app-icon name="training" />Préparer ma reprise</button>
          }
          <app-pause-card />
        }

        @if (feeling(); as f) {
          <section class="card feeling">
            @if (f.rpe) {
              <div class="head"><h2>Ressenti {{ f.rpe }}/10</h2><a class="go" [routerLink]="['/sortie', f.id, 'ressenti']">Compléter <app-icon name="arrow" /></a></div>
            } @else {
              <h2 id="feel">Et toi, c’était comment ?</h2>
              <p class="muted small">Effort ressenti, de 1 (très facile) à 10 (maximal)</p>
              <div class="scale" role="group" aria-labelledby="feel">
                @for (n of SCALE; track n) { <button type="button" [disabled]="entries.saving()" [attr.aria-label]="n + ' sur 10'" (click)="rate(f.id, n)">{{ n }}</button> }
              </div>
            }
            @if (error()) { <p class="error small" role="alert">{{ error() }}</p> }
          </section>
        }

        @if (moment() === 'after' && hasPlan()) {
          <section class="card tomorrow">
            <h2 class="label">Demain</h2>
            <div class="head">
              <div>
                <b class="strong">{{ tomorrow().title }}</b>
                @if (tomorrow().line) { <p class="line">{{ tomorrow().line }}</p> }
              </div>
              @if (tomorrow().rest) { <app-icon name="moon" /> }
            </div>
            @if (next(); as n) { <app-session-hints [session]="n.p" /> }
          </section>
        }
        @if (moment() === 'sunday') {
          @if (nextWeek(); as w) {
            <section class="card">
              <div class="head"><h2 class="label">Semaine prochaine</h2><a class="go" routerLink="/plan">Voir le plan <app-icon name="arrow" /></a></div>
              <b class="strong">{{ w.title }}</b>
              @if (w.line) { <p class="line">{{ w.line }}</p> }
            </section>
          }
        }
      </div>

      <div class="col side">
        @if (!restart() && nextGoal(); as e) {
          <section class="card race" [class.frozen]="sci.frozen()">
            <div class="head"><h2 class="label">Prochaine course</h2><a class="go" [routerLink]="['/courses', e.goal.id]" [queryParams]="{ partie: 'strategie' }">Stratégie <app-icon name="arrow" /></a></div>
            <a class="race-id" [routerLink]="['/courses', e.goal.id]" [appMorph]="'goal:' + e.goal.id">
              <span class="display days">{{ e.daysLeft ? 'J-' + e.daysLeft : 'Jour J' }}</span>
              <span class="who"><b>{{ e.goal.name }}</b>
                <span class="muted small">{{ fmtRace(e.goal.date) }} · {{ e.goal.targetSec ? 'objectif ' + clock(e.goal.targetSec) : 'temps probable ' + clock(e.predicted) }}</span></span>
            </a>
            @if (sci.pause(); as p) {
              <p class="muted small">Confiance en pause depuis le {{ fmtDay(p.since) }}</p>
            } @else {
            @if (e.probability !== null) { <div class="progress" aria-hidden="true"><span [style.width.%]="e.index"></span></div> }
            <div class="head small"><span class="muted">@if (e.probability !== null) { <b>{{ confidence(e) }}</b> de chances de réussir } @else { {{ note(e) }} }</span>
              @if (sci.frozen()) { <span class="muted strong-s">{{ frozenAt(sci.asOf()) }}</span> } @else { <span class="strong-s" [attr.data-tone]="e.verdict.tone">{{ e.verdict.label }}</span> }
            </div>
            }
          </section>
        } @else if (cycleNow(); as x) {
          <section class="card race">
            <div class="head"><h2 class="label">{{ x.st.status === 'active' ? 'Cycle en cours' : 'Cycle à venir' }}</h2><a class="go" [routerLink]="['/cycles', x.c.id]">Suivi <app-icon name="arrow" /></a></div>
            <a class="race-id" [routerLink]="['/cycles', x.c.id]">
              <span class="display days">{{ x.st.status === 'active' ? 'S' + x.st.week : 'J-' + x.wait }}</span>
              <span class="who"><b>{{ x.c.name }}</b>
                <span class="muted small">{{ x.st.status === 'active' ? 'semaine ' + x.st.week + ' sur ' + x.c.weeks : 'commence le ' + fmtDay(x.c.start) }} · jusqu’au {{ fmtDay(x.st.end) }}</span></span>
            </a>
            <div class="progress" aria-hidden="true"><span [style.width.%]="x.t.plannedToDate ? (x.t.doneToDate / x.t.plannedToDate) * 100 : 0"></span></div>
            <span class="muted small"><b>{{ x.t.doneToDate }}</b> séance{{ x.t.doneToDate > 1 ? 's' : '' }} sur {{ x.t.plannedToDate }} · {{ num(x.t.doneKmToDate) }} km</span>
          </section>
        } @else if (propose()) {
          <section class="card race">
            <h2 class="label">Tu cours pour le plaisir ?</h2>
            <p class="line">RunStat peut arrêter de te proposer des courses et des cycles, et ne plus juger ton entraînement. Ça se change dans Moi.</p>
            <div class="actions">
              <button type="button" class="btn" (click)="display.setPleasure(true)"><app-icon name="heart" />Oui, pour le plaisir</button>
              <button type="button" class="btn" (click)="display.setPleasure(false)">Non merci</button>
            </div>
          </section>
        } @else if (entries.available() && !display.pleasure()) {
          <section class="card race">
            <h2 class="label">Envie d’un but ?</h2>
            <p class="line">Un cycle de 4 à 16 semaines sans course (endurance, vitesse, trail…), ou une course.</p>
            <div class="actions">
              <button type="button" class="btn" (click)="wizard.openCycle(null)"><app-icon name="training" />Préparer un cycle</button>
              <a class="btn" routerLink="/plan" [queryParams]="{ section: 'courses' }">Ajouter une course</a>
            </div>
          </section>
        }

        @if (moment() !== 'sunday') {
          <section class="card week">
            <div class="head"><h2 class="label">Ma semaine</h2>
              @if (hasPlan()) { <a class="go" routerLink="/plan">Mon plan <app-icon name="arrow" /></a> } @else { <a class="go" routerLink="/journal">Journal <app-icon name="arrow" /></a> }
            </div>
            <app-week-strip [days]="days()" />
            @if (!sci.frozen()) { <p class="muted small">{{ weekLine() }}</p> }
          </section>
        }

        @if (memory(); as a) {
          <a class="card memory" [routerLink]="['/sortie', a.id]">
            <h2 class="label">Il y a un an</h2>
            <span><b>{{ num(a.distanceKm, 1) }} km</b> en {{ clock(a.durationSec) }}<span class="muted small"> · {{ fmtDay(a.date.slice(0, 10)) }}</span></span>
          </a>
        }

        @if (friend(); as f) {
          <section class="card friend">
            <span class="avatar" aria-hidden="true">{{ f.name[0].toUpperCase() }}</span>
            <p><b>{{ f.name }}</b> {{ f.text }}.</p>
            <button type="button" [attr.aria-pressed]="cheered()" (click)="cheer()"><app-icon name="heart" />{{ cheered() ? 'Encouragé' : 'Encourager' }}</button>
          </section>
        }
      </div>
    </div>

    @if (!display.pleasure()) { <app-today-overview /> }
  `,
  styles: `
    :host { display: block; }
    p, dl, dd, ul { margin: 0; padding: 0; }
    .top { display: block; margin-top: 1rem; }
    .now, .col { display: grid; gap: 1rem; align-content: start; min-width: 0; }
    .now { margin-top: 1rem; }
    /* Téléphone : la semaine d'abord, la course ensuite ; après la séance, les amis passent devant */
    .week { order: 1; }
    .race { order: 2; }
    .friend { order: 3; }
    .memory { order: 2; gap: 0.3rem; color: inherit; text-decoration: none; }
    .weather { display: flex; align-items: center; gap: 0.35rem; font-size: var(--fs-m); color: var(--text-secondary); }
    .weather.warn { color: var(--warning); }
    .after .friend { order: 0; }
    @media (min-width: 900px) {
      .now { grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); }
      .race { order: 0; }
      .after .friend { order: 3; }
    }
    .card { display: grid; gap: 0.9rem; align-content: start; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; }
    .kicker { font: 700 var(--fs-xs)/1.3 var(--font-body); letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); }
    h2.label { font: 600 var(--fs-xs)/1.3 var(--font-body); letter-spacing: 0.08em; }
    .title { font-size: var(--fs-2xl); line-height: 1.1; overflow-wrap: anywhere; }
    .line, .text { font-size: var(--fs-m); color: var(--text-secondary); }
    .small { font-size: var(--fs-s); }
    .strong { font-size: var(--fs-base); }
    .small b { color: var(--text-primary); }
    .go { display: inline-flex; align-items: center; gap: 0.3rem; min-height: 24px; font-size: var(--fs-m); font-weight: 600; color: var(--accent-text); text-decoration: none; }
    .go.start { justify-self: start; min-height: 32px; }
    .btn.start { justify-self: start; min-height: 46px; }

    .year { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.75rem 1rem; border-radius: var(--radius); background: var(--accent-fill); color: var(--on-accent); text-decoration: none; }
    .year > span { display: grid; font-size: var(--fs-s); }
    .year b { font-size: var(--fs-base); }

    .light { display: flex; align-items: center; gap: 0.8rem; padding: 0.75rem 0.9rem; border-radius: var(--radius); --lamp: var(--text-muted); background: color-mix(in srgb, var(--lamp) 13%, var(--surface-1)); }
    .light[data-color='green'] { --lamp: var(--good); }
    .light[data-color='orange'] { --lamp: var(--amber); }
    .light[data-color='red'] { --lamp: var(--critical); }
    .light i { flex: none; width: 24px; height: 24px; border: 4px solid color-mix(in srgb, var(--surface-1) 75%, transparent); border-radius: 50%; background: var(--lamp); }
    .light div { display: grid; gap: 0.1rem; }
    .light app-term { margin-block: -6px; vertical-align: middle; }
    .light span { font-size: var(--fs-s); color: var(--text-secondary); }

    .session { display: grid; gap: 0.6rem; }
    .session.more { padding-top: 0.9rem; border-top: 1px solid var(--border); }
    .session.more .title { font-size: var(--fs-l); }
    .session .title { margin-top: -0.35rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-top: 0.3rem; }
    .actions .btn { min-height: 46px; justify-content: center; text-decoration: none; }
    @media (max-width: 600px) { .actions .primary { flex: 1; } }

    .pill { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.2rem 0.65rem; border-radius: 999px; font-size: var(--fs-xs); font-weight: 700; background: var(--surface-2); color: var(--text-secondary); white-space: nowrap; }
    .pill[data-tone='good'] { color: var(--good-text); background: color-mix(in srgb, var(--good) 14%, transparent); }
    .pill[data-tone='warning'] { color: var(--warning); background: color-mix(in srgb, var(--warning) 14%, transparent); }
    .figures { display: grid; grid-template-columns: repeat(3, auto); justify-content: space-between; gap: 0.75rem; }
    .figures div { display: grid; gap: 0.15rem; }
    .figures dd { font: 700 var(--fs-xl)/1.1 var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .figures dt { grid-row: 2; font-size: var(--fs-s); color: var(--text-muted); }
    .findings { display: grid; gap: 0.9rem; padding-top: 0.9rem; border-top: 1px solid var(--border); list-style: none; }
    .findings li { display: flex; gap: 0.75rem; color: var(--good-text); }
    .findings li.fix { color: var(--amber); }
    .findings app-icon { box-sizing: border-box; width: 30px; height: 30px; padding: 7px; border-radius: 50%; background: var(--surface-2); }
    .findings div { display: grid; gap: 0.1rem; color: var(--text-primary); font-size: var(--fs-m); }
    .findings span { font-size: var(--fs-s); color: var(--text-secondary); }

    .feeling { gap: 0.4rem; }
    .feeling h2 { font: 700 var(--fs-base)/1.35 var(--font-body); }
    .scale { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 0.3rem; margin-top: 0.4rem; }
    .scale button { min-height: 44px; padding: 0; border: 1px solid transparent; border-radius: var(--radius-s); background: var(--surface-2); color: var(--text-primary); font: 700 var(--fs-m) var(--font-mono); cursor: pointer; }
    .scale button:hover { border-color: var(--accent); }
    .error { color: var(--critical-text); }
    .tomorrow { gap: 0.5rem; }
    .tomorrow app-icon { color: var(--text-muted); --icon: 1.4rem; }

    .race-id { display: flex; align-items: center; gap: 0.9rem; color: inherit; text-decoration: none; }
    .days { font-size: var(--fs-3xl); color: var(--accent); white-space: nowrap; }
    .who { display: grid; gap: 0.15rem; min-width: 0; }
    .strong-s { font-weight: 700; }
    .strong-s[data-tone='good'] { color: var(--good-text); }
    .strong-s[data-tone='warning'] { color: var(--warning); }
    .strong-s[data-tone='critical'] { color: var(--critical-text); }
    .frozen .days { color: var(--text-muted); }
    .frozen .progress > span { background: var(--text-muted); }

    .friend { display: flex; align-items: center; gap: 0.75rem; padding: 0.85rem 1rem; }
    .friend p { flex: 1; min-width: 0; font-size: var(--fs-m); color: var(--text-secondary); }
    .friend p b { color: var(--text-primary); }
    .avatar { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; font-weight: 700; color: var(--space-club); background: color-mix(in srgb, var(--space-club) 18%, transparent); }
    .friend button { display: inline-flex; align-items: center; gap: 0.45rem; min-height: 46px; padding: 0 0.9rem; border: 0; border-radius: 9px; font: 600 var(--fs-m) var(--font-body); color: var(--text-primary); background: color-mix(in srgb, var(--space-club) 22%, transparent); cursor: pointer; }
    .friend button app-icon { color: var(--space-club); }
    .friend button[aria-pressed='true'] { background: var(--space-club); color: var(--on-space-club); }
    .friend button[aria-pressed='true'] app-icon { color: inherit; }
  `,
})
export class TodayPage {
  private readonly store = inject(DataService);
  protected readonly sci = inject(ScienceService);
  protected readonly entries = inject(EntriesService);
  protected readonly display = inject(DisplayService);
  protected readonly friends = inject(FriendsService);
  protected readonly pwa = inject(PwaService);
  private readonly router = inject(Router);
  private readonly today = inject(PeriodService).today;
  private readonly iso = isoDay(this.today);
  private readonly monday = weekOf(this.iso);

  protected readonly SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  protected readonly num = num;
  protected readonly TERMS = TERMS;
  protected readonly nameInWords = nameInWords;
  protected readonly clock = clock;
  protected readonly frozenAt = frozenAt;
  protected readonly confidence = confidenceText;
  protected readonly note = confidenceNote;
  protected readonly title = capital(longDate.format(this.today));
  protected fmtDay = (iso: string) => day(parseDay(iso));
  protected fmtRace = (iso: string) => capital(raceDate.format(parseDay(iso)));

  private readonly acts = this.store.activities;
  protected readonly error = signal<string | null>(null);

  constructor() {
    // Cartes des amis : une fois, discrètement
    effect(() => {
      if (!this.friends.available()) return;
      untracked(() => {
        if (!this.friends.cards()) void this.friends.loadCards();
        if (!this.friends.reactions()) void this.friends.loadReactions();
      });
    });
  }

  // --- Moment -------------------------------------------------------------

  private readonly soon = isoDay(addDays(this.today, 7));
  /** Plan en cours : des séances cette semaine ou dans les sept jours (un plan qui commence dans un mois ne dit rien d'aujourd'hui) */
  protected readonly hasPlan = computed(() => (this.sci.planMatch()?.sessions ?? []).some((s) => s.date >= this.monday && s.date <= this.soon));
  protected readonly ranToday = computed(() => this.acts().filter((a) => a.date.slice(0, 10) === this.iso));
  /** Séance réalisée par une sortie du jour */
  private readonly doneMatch = computed<SessionMatch | null>(() => {
    const ids = new Set(this.ranToday().map((a) => a.id));
    return (this.sci.planMatch()?.sessions ?? []).find((s) => s.runs.some((id) => ids.has(id))) ?? null;
  });
  private readonly doneRuns = computed(() => mainRuns(this.ranToday(), this.doneMatch(), this.acts()));
  private readonly week = computed(() => this.weekAt(this.monday));

  protected readonly moment = computed(() => momentOf({
    paused: this.sci.pause() !== null,
    stopped: this.sci.unexplainedStop() !== null,
    frozen: this.sci.frozen(),
    sunday: this.today.getDay() === 0,
    ran: this.ranToday().length > 0,
    linked: this.doneMatch() !== null,
    race: this.doneRuns().some((a) => this.sci.types().get(a.id) === 'race'),
    left: this.todo().some((s) => s.p.kind !== 'strength' && s.p.kind !== 'other'),
    planned: this.hasPlan() ? !!this.week()?.rings.sessions.max : this.free().runs.length > 0,
  }));

  protected readonly lede = computed(() => {
    const n = this.next();
    switch (this.moment()) {
      case 'stale': return null;
      case 'paused': return 'Ta santé d’abord.';
      case 'sunday': return 'Ta semaine est finie : le bilan.';
      case 'after': return `${this.doneMatch() ? 'Séance' : this.sci.types().get(this.doneRuns()[0]?.id) === 'race' ? 'Course' : 'Sortie'} faite. ${n ? `Récupère, la prochaine est ${nextDay(n.p.date, this.today)}.` : 'Récupère bien.'}`;
    }
    const m = this.sci.planMatch();
    const starts = m ? planWeekStarts(m) : [];
    const i = starts.indexOf(this.monday);
    const w = i >= 0 ? planWeekNumber(starts, i) : null;
    const e = this.nextGoal();
    const last = this.acts().at(-1);
    return [
      w ? `Semaine ${w.n} sur ${w.of}` : `Semaine ${isoWeek(this.today)}`,
      e ? `${e.goal.name} ${e.daysLeft ? `dans ${e.daysLeft} jour${e.daysLeft > 1 ? 's' : ''}` : 'aujourd’hui'}`
        : last ? `dernière sortie ${dayRef(parseDay(last.date), daysBetween(parseDay(last.date), this.today) <= 6)}, ${km(last.distanceKm)}` : null,
    ].filter(Boolean).join(' · ');
  });

  /** Course du jour sans sortie encore, ou course en cours partie la veille (ultra de nuit) */
  protected readonly raceDay = computed(() => (this.store.data()?.goals ?? [])
    .find((g) => (g.date === this.iso || raceRunning(g.id)) && !this.sci.evaluation(g.id)()?.result));

  // --- Avant la séance ----------------------------------------------------

  private readonly wizard = viewChild.required(PlanWizardComponent);
  protected readonly prepareRestart = () => {
    if (!this.restart()) this.wizard().openCycle(null, { focus: 'restart' });
  };
  /** Cycle « Reprendre » en cours : il passe avant le plan de course */
  protected readonly restart = computed(() => restartCycle(this.sci.cycles(), this.iso));
  /** Séances à venir ; pendant une reprise, un footing facile prend la place d'une séance dure ou trop longue (`instead`) */
  private readonly upcoming = computed(() => {
    const ease = !!this.sci.comeback() && !this.restart();
    return this.sci.upcomingPlanned().map((p) => {
      const soft = ease ? softened(p) : null;
      return { p: soft ?? p, key: sessionKey(p.date, p.name), instead: soft ? nameInWords(p.name) : null };
    });
  });

  /** Séances du jour pas encore faites, la course d'abord, le renfo ensuite */
  protected readonly todo = computed(() => {
    const m = this.sci.planMatch();
    const states = this.sci.planStates();
    const { easyPace } = this.sci.loadRates();
    return this.upcoming()
      .filter(({ p, key }) => p.date === this.iso && (states.get(key) ?? 'upcoming') === 'upcoming')
      .sort((a, b) => Number(a.p.kind === 'strength') - Number(b.p.kind === 'strength'))
      .map(({ p, key, instead }) => {
        const blocks = plannedBlocks(p, easyPace, this.sci.athlete().hrMax);
        return {
          p, key, instead,
          link: m ? sessionLink(m, key) : null,
          slots: blocks && blocks.length > 1 ? alignSteps(blocks, null, []) : null,
          line: withWork(what(p), p),
        };
      });
  });
  /** Séance d'aujourd'hui faite un autre jour de la semaine */
  protected readonly early = computed(() => (this.sci.planMatch()?.sessions ?? [])
    .some((s) => s.date === this.iso && isRunning(s) && (s.state === 'done' || s.state === 'adapted')));

  /** Prochaine séance de course, de demain à dans sept jours */
  protected readonly next = computed(() => {
    const states = this.sci.planStates();
    const p = this.upcoming()
      .filter(({ p: s, key }) => s.date > this.iso && s.date <= this.soon && s.kind !== 'strength' && s.kind !== 'other' && (states.get(key) ?? 'upcoming') === 'upcoming')
      .sort((a, b) => a.p.date.localeCompare(b.p.date))[0]?.p;
    return p ? { p, text: `${capital(nextDay(p.date, this.today))} : ${short(p)}` } : null;
  });

  protected readonly until = computed(() => untilDay(this.sci.asOf(), daysBetween(this.sci.asOf(), this.today) <= 6));

  // --- Après la séance ----------------------------------------------------

  protected readonly done = computed(() => {
    const runs = this.doneRuns();
    const a = [...runs].sort((x, y) => y.distanceKm - x.distanceKm)[0];
    if (!a) return null;
    const match = this.doneMatch();
    const dist = runs.reduce((t, r) => t + r.distanceKm, 0);
    const sec = runs.reduce((t, r) => t + r.durationSec, 0);
    const steps = doneSteps(runs, this.sci.loadRates().easyPace);
    const base = {
      id: a.id, km: num(dist, 1), time: clock(sec), pace: pace(sec / dist), paceLabel: 'allure /km',
      slots: steps && steps.length > 1 ? alignSteps(steps, null, []) : null,
    };
    const race = this.sci.raceReview(a)?.review;
    if (race) {
      const pill = race.record?.best ? { text: 'Record', tone: 'good' } : null;
      return { ...base, slots: null, kicker: 'Course', help: null, pill, title: race.headline, text: race.record?.text ?? race.predicted?.text ?? race.recovery };
    }
    const blocks = blocksVerdict(match);
    const purpose = this.sci.purpose(a);
    const review = this.sci.runReview(a);
    const off = review?.fix.some((f) => f.id === 'easy-fast' || f.id === 'reps-fast' || f.id === 'plan');
    const best = off ? review!.fix[0] : (review?.keep[0] ?? review?.fix[0]);
    const global = match?.completion?.global;
    const pill = !match ? (this.hasPlan() ? { text: 'Non prévue', tone: 'neutral' } : null)
      : off || (global != null && global < 80) ? { text: 'Différente du prévu', tone: 'warning' }
      : global != null ? { text: 'Dans la cible', tone: 'good' } : null;
    return {
      ...base, pill,
      ...(blocks ? { pace: pace(blocks.pace), paceLabel: 'allure des efforts' } : {}),
      kicker: purpose.label,
      help: blocks?.last || best ? { title: purpose.label, text: purpose.text } : null,
      title: blocks?.title ?? best?.text ?? 'Sortie faite',
      text: blocks?.last ?? (best ? `${capital(best.proof)}.` : purpose.text),
    };
  });

  /** Sortie du jour à noter, ou déjà notée */
  protected readonly feeling = computed(() => {
    const a = this.moment() === 'stale' || !this.entries.available() ? null : this.ranToday().find((x) => this.doneRuns().includes(x)) ?? this.ranToday()[0];
    return a ? { id: a.id, rpe: a.journal?.rpe ?? null } : null;
  });
  protected async rate(id: string, rpe: number): Promise<void> {
    this.error.set(null);
    try {
      await this.entries.saveRunNote(id, { rpe });
      await this.router.navigate(['/sortie', id, 'ressenti']);
    } catch (e) {
      this.error.set(errorList(e)[0]);
    }
  }

  protected readonly tomorrow = computed(() => {
    const date = isoDay(addDays(this.today, 1));
    const list = this.upcoming().map((x) => x.p).filter((s) => s.date === date);
    const run = list.find((s) => s.kind !== 'strength') ?? list[0];
    return run ? { title: nameInWords(run.name), line: withWork(what(run), run), rest: false } : { title: 'Repos', line: this.next()?.text ?? '', rest: true };
  });

  // --- Semaine ------------------------------------------------------------

  private weekAt(start: string) {
    const m = this.sci.planMatch();
    if (!m) return null;
    return planWeek(m, start, new Map(this.sci.planCalendar().map((p) => [sessionKey(p.date, p.name), p])), this.acts(), this.sci.loadRates().easyPace);
  }
  private readonly weekSum = computed(() => summarize(inRange(this.acts(), startOfWeek(this.today), addDays(this.today, 1))));
  protected readonly days = computed(() => weekDays(this.sci.planMatch(), new Set(this.acts().map((a) => a.date.slice(0, 10))), this.iso, isoDay(this.sci.asOf())));
  protected readonly weekLine = computed(() => {
    const r = this.week()?.rings;
    const s = this.weekSum();
    return r?.sessions.max
      ? `${r.sessions.value} séance${r.sessions.value > 1 ? 's' : ''} sur ${r.sessions.max} · ${r.km.value} km sur ${r.km.max}`
      : `${s.count} sortie${s.count > 1 ? 's' : ''} · ${km(s.km)}${this.free().avgKm !== null ? `, ta moyenne est de ${km(this.free().avgKm!)} par semaine` : ''}`;
  });

  // Sans plan : la semaine face à ses habitudes, et une idée pour aujourd'hui
  private readonly free = computed(() => freeWeek(this.acts(), this.today));
  protected readonly idea = computed(() => dayIdea(this.acts(), this.sci.types(), this.today, !!this.sci.comeback() || ['orange', 'red'].includes(this.sci.light()?.color ?? '')));

  protected readonly weekReview = computed(() => {
    const w = this.week();
    const r = this.sci.planReview(this.monday, this.iso);
    const time: [string, string] = [duration(this.weekSum().sec), 'de course'];
    if (!w?.rings.sessions.max) {
      const f = this.free();
      const avg: [string, string][] = f.avgKm === null ? [] : [[km(f.avgKm), 'ta moyenne']];
      return { title: weekTitleFree(f), figures: [[km(f.km), 'cette semaine'] as [string, string], time, ...avg], findings: [] };
    }
    const { rings } = w;
    const fix = (r?.fix ?? []).map((f) => ({ ...f, fix: true }));
    const keep = (r?.keep ?? []).map((f) => ({ ...f, fix: false }));
    return {
      title: weekTitle(rings.sessions.value, rings.sessions.max),
      figures: [[`${rings.km.value} km`, `sur ${rings.km.max} prévus`] as [string, string], time, [`${rings.sessions.value} / ${rings.sessions.max}`, 'séances'] as [string, string]],
      // Trois constats, dont un à corriger s'il y en a
      findings: [...keep.slice(0, fix.length ? 2 : 3), ...fix].slice(0, 3),
    };
  });
  protected readonly nextWeek = computed(() => {
    const w = this.weekAt(isoDay(addDays(parseDay(this.monday), 7)));
    // Reprise : les séances dures du plan ne sont pas annoncées
    if (this.sci.comeback() && !this.restart()) return null;
    if (!w?.rings.sessions.max) return null;
    const keys = w.sessions.filter((s) => s.isKey).slice(0, 3).map((s) => nameInWords(s.name));
    return {
      title: nextWeekTitle({ km: w.rings.km.max, sessions: w.rings.sessions.max }, this.week()?.rings.km.max ?? 0),
      line: [w.phase, ...keys].filter(Boolean).join(' · '),
    };
  });

  // --- Pour le plaisir, souvenir ------------------------------------------

  protected readonly memory = computed(() => yearAgo(this.acts(), this.today));
  /** Météo du jour en mode « Pour le plaisir », sans séance (la séance porte déjà la sienne) */
  protected readonly weather = computed(() => this.display.pleasure()
    ? this.sci.weatherFor({ date: this.iso, name: '', kind: 'easy', distanceKm: null, durationSec: 3600, load: null }) : null);
  /** Proposé une fois, à qui court sans course, sans plan ni cycle, avec déjà un historique */
  protected readonly propose = computed(() => this.display.pleasureChoice() === null && this.acts().length >= 20
    && !this.nextGoal() && !this.cycleNow() && !this.sci.planCalendar().some((p) => p.date >= this.iso));

  // --- Course, amis, année ------------------------------------------------

  /** Prochaine vraie course (le test de fin d'un cycle s'affiche dans la carte du cycle) */
  protected readonly nextGoal = computed(() => this.sci.firstUpcoming((g) => !g.cycle));
  /** Sans course à venir : le cycle en cours (ou le prochain) */
  protected readonly cycleNow = computed(() => {
    const c = currentCycle(this.sci.cycles(), this.store.data()?.goals ?? [], this.today);
    return c ? { c, st: this.sci.cycleState(c), t: this.sci.cycleTracking(c), wait: daysBetween(this.today, parseDay(c.start)) } : null;
  });

  protected readonly friend = computed(() => (this.friends.available() ? friendRun(this.friends.cards(), this.today) : null));
  /** Encouragement posé sur la semaine de l'ami, comme dans le Fil du Club */
  private readonly cheerItem = computed(() => `week:${weekOf(this.friend()?.date ?? this.iso)}`);
  protected readonly cheered = computed(() => !!this.friends.reactions()?.given.some((g) => g.to === this.friend()?.id && g.item === this.cheerItem()));
  protected cheer(): void {
    void this.friends.react(this.friend()!.id, this.cheerItem(), this.cheered() ? null : 'heart');
  }

  protected readonly review = computed(() => {
    const year = yearInReview(this.today);
    if (year === null) return null;
    const s = summarize(inRange(this.acts(), new Date(year, 0, 1), new Date(year + 1, 0, 1)));
    if (!s.count) return null;
    const records = yearRecords(this.acts(), year).filter((r) => r.pr).length;
    return { year, line: [km(Math.round(s.km)), `${s.count} sorties`, records ? `${records} record${records > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ') };
  });
}

/** « 58 min · 10,7 km » */
const what = (p: PlannedSession) => [p.durationSec ? duration(p.durationSec) : null, p.distanceKm ? `${num(p.distanceKm, 1)} km` : null].filter(Boolean).join(' · ');
/** « Footing · 45 min », sans répéter une durée déjà dans le nom */
const short = (p: PlannedSession) => (/\d/.test(p.name) || !p.durationSec ? nameInWords(p.name) : `${p.name}, ${duration(p.durationSec)}`);
