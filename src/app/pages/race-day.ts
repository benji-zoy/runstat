import { Component, DestroyRef, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { clock, num } from '../core/format';
import { usePageTitle } from '../core/page-title';
import { RaceRun, correctStart, delayText, loadRace, raceDayPlan, raceState, saveRace } from '../core/race-day';
import { hourLabel } from '../core/race-plan';
import { ScienceService } from '../core/science.service';
import { IconComponent } from '../ui/icon';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Jour de course (`/courses/:id/jour-j`) : plein écran sombre, à lire en courant. « Je pars » note l'heure sur l'appareil, puis
 * « Passé » à chaque point recale les suivants (core/race-day.ts). Ni réseau, ni position.
 */
@Component({
  selector: 'app-race-day',
  imports: [RouterLink, IconComponent, NgTemplateOutlet],
  host: { class: 'always-dark', '(document:visibilitychange)': 'wake()' },
  template: `
    <ng-template #help>
      <details class="method">
        <summary>Comment ça marche</summary>
        <ol class="steps">
          <li><b>Avant le départ.</b> Ouvre cette page tant que tu as du réseau et garde-la ouverte. Ensuite, elle marche sans réseau.</li>
          <li><b>«&nbsp;Je pars&nbsp;».</b> Touche-le en passant la ligne de départ. Trop tôt ou trop tard&nbsp;? Corrige l'heure tout en bas.</li>
          <li><b>«&nbsp;Passé&nbsp;».</b> Touche-le à chaque point, au panneau du parcours plutôt qu'au kilomètre de ta montre, qui mesure souvent un peu long.</li>
          <li><b>L'arrivée.</b> Touche «&nbsp;Passé&nbsp;» une dernière fois&nbsp;: le chrono s'arrête.</li>
        </ol>
        <p><b>Visé</b> est l'heure de ta stratégie, elle ne bouge pas. <b>Probable</b> ajoute ton avance ou ton retard au dernier point&nbsp;: passé au km 5 avec 1 min de retard, tu as 1 min de plus partout ensuite. Si tu ralentis encore après, ce sera plus tard que prévu.</p>
        <p>Un point oublié&nbsp;? Laisse-le et note le suivant, tout se recale. Touché par erreur&nbsp;? «&nbsp;Annuler&nbsp;», dans la liste.</p>
        <p>Le téléphone ne suit pas ta position&nbsp;: sans «&nbsp;Passé&nbsp;», il ne sait pas où tu es. L'écran reste allumé si le téléphone l'accepte, ce qui use la batterie. Rien n'est envoyé&nbsp;: ta montre enregistre la course comme d'habitude.</p>
      </details>
    </ng-template>
    <header>
      <a class="back" [routerLink]="['/courses', id()]"><app-icon name="back" />Fiche</a>
      <h1>{{ plan()?.name ?? 'Jour de course' }}</h1>
    </header>

    @if (state(); as s) {
      <section class="time">
        <span class="muted">{{ s.finished ? 'Arrivée en' : 'Temps de course' }}</span>
        <b class="huge" role="timer">{{ clock(floor(s.elapsed)) }}</b>
        <span class="delay" role="status" [class.late]="(s.delay ?? 0) >= 5">{{ s.delay === null ? '' : delayText(s.delay) }}</span>
      </section>

      @if (!s.finished && s.next; as n) {
        <section class="next">
          <span class="muted">Prochain point · km {{ num(n.km, 1) }}, {{ n.probable >= s.elapsed ? 'dans' : 'prévu il y a' }}</span>
          <b class="where">{{ n.label }}</b>
          <b class="big">{{ until(n.probable - s.elapsed) }}</b>
          <span class="aim">visé <b>{{ hour(n.sec) }}</b>@if (s.delay !== null) { · probable <b>{{ hour(n.probable) }}</b>}</span>
          <button type="button" class="btn primary huge-btn" (click)="pass(n.i)"><app-icon name="check" />Passé</button>
        </section>
      }

      @if (!s.finished && (s.gel || s.cutoff)) {
        <div class="pair">
          @if (s.gel; as g) {
            <section>
              <span class="muted">{{ g.km === null ? 'Gel ou équivalent' : 'Gel · km ' + num(g.km, 1) }}{{ g.sec > s.elapsed ? ', dans' : '' }}</span>
              <b class="mid" [class.now]="g.sec <= s.elapsed">{{ g.sec <= s.elapsed ? 'Maintenant' : until(g.sec - s.elapsed) }}</b>
              <span class="aim">{{ g.km === null ? 'au plus tard à ' : 'vers ' }}<b>{{ hour(g.sec) }}</b></span>
            </section>
          }
          @if (s.cutoff; as c) {
            <section>
              <span class="muted">Barrière horaire{{ c.left > 0 ? ', dans' : '' }}</span>
              <b class="mid" [class.late]="c.left <= 0">{{ c.left > 0 ? until(c.left) : 'Dépassée' }}</b>
              @if (c.margin !== null) {
                <span class="aim" [class.late]="c.margin < 0">{{ c.margin >= 0 ? 'marge probable ' : 'dépassement probable ' }}<b>{{ clock(abs(c.margin)) }}</b></span>
              }
            </section>
          }
        </div>
      }

      <ol aria-label="Points de passage">
        @for (r of s.rows; track r.i) {
          <li [class.done]="!r.ahead">
            <span class="km">{{ num(r.km, 1) }}</span>
            <span class="what"><b>{{ r.label }}</b>
              <span>{{ r.passed !== null ? clock(r.passed) + ' · ' + delayText(r.passed - r.sec) : r.ahead ? hour(r.probable) + ' · ' + clock(r.probable) : 'pas noté' }}</span></span>
            @if (r.passed !== null) {
              <button type="button" class="btn" (click)="unpass(r.i)" [attr.aria-label]="'Annuler le passage au km ' + num(r.km, 1)">Annuler</button>
            } @else {
              <button type="button" class="btn" (click)="pass(r.i)" [attr.aria-label]="'Passé au km ' + num(r.km, 1)">Passé</button>
            }
          </li>
        }
      </ol>

      <section class="start">
        <label>Départ <input type="time" step="1" [value]="startValue()" (change)="fix($any($event.target))" /></label>
        <button type="button" class="btn danger" (click)="cancel()">Annuler le départ</button>
      </section>
      <ng-container [ngTemplateOutlet]="help" />
    } @else if (plan(); as p) {
      <button type="button" class="btn primary huge-btn" (click)="go()"><app-icon name="flag" />Je pars</button>
      <p class="muted">Touche au moment du départ{{ planned() ? ', prévu à ' + planned() : '' }}. Tu pourras corriger l'heure. Tout reste sur ton téléphone, même sans réseau.</p>
      <ng-container [ngTemplateOutlet]="help" />
      <ol aria-label="Points de passage">
        @for (r of p.points; track $index) {
          <li><span class="km">{{ num(r.km, 1) }}</span><span class="what"><b>{{ r.label }}</b></span><b class="at">{{ clock(r.sec) }}</b></li>
        }
      </ol>
    } @else {
      <p>Cette course est passée, ou n'existe plus dans tes objectifs.</p>
    }
    @if (message(); as m) { <p class="message" role="alert">{{ m }}</p> }
  `,
  styles: `
    :host {
      position: fixed; inset: 0; z-index: 30; overflow-y: auto; display: grid; gap: 1.1rem; align-content: start;
      padding: calc(0.5rem + env(safe-area-inset-top, 0px)) max(1rem, calc(50vw - 18rem)) calc(2rem + env(safe-area-inset-bottom, 0px));
      background: var(--bg); color: var(--text-primary);
    }
    p, h1, ol { margin: 0; }
    header { display: flex; align-items: center; gap: 1rem; }
    h1 { flex: 1; min-width: 0; font-size: var(--fs-xl); overflow-wrap: anywhere; }
    .back { display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    section { display: grid; gap: 0.3rem; min-width: 0; }
    .muted { color: var(--text-secondary); font-size: var(--fs-base); }
    .huge, .big, .mid, .at { font-family: var(--font-mono); font-weight: 700; line-height: 1; letter-spacing: -0.04em; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .huge { font-size: clamp(3.6rem, 21vw, 7rem); }
    .big { font-size: clamp(3rem, 17vw, 5.5rem); color: var(--accent); }
    .mid { font-size: clamp(1.5rem, 8vw, 2.3rem); }
    .where { font-size: var(--fs-2xl); line-height: 1.15; overflow-wrap: anywhere; }
    .delay { min-height: 1.4em; font-size: var(--fs-xl); font-weight: 700; color: var(--good-text); }
    .delay.late, .mid.late, .aim.late b { color: var(--amber); }
    .aim { font-size: var(--fs-l); color: var(--text-secondary); }
    .aim b { color: var(--text-primary); }
    .now { color: var(--accent); }
    .mid.now, .mid.late { font-family: var(--font-display); font-stretch: var(--display-stretch); letter-spacing: 0; }
    .next { padding: 1rem; border-radius: var(--radius-l); background: var(--surface-1); }
    .huge-btn { justify-content: center; min-height: 84px; margin-top: 0.5rem; border-radius: var(--radius-l); font-size: var(--fs-2xl); --icon: 1.8rem; }
    .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.8rem; }
    .pair section { align-content: start; padding: 0.9rem; border-radius: var(--radius); background: var(--surface-1); }
    .pair .aim { font-size: var(--fs-base); }
    ol:not(.steps) { padding: 0; list-style: none; }
    .steps { display: grid; gap: 0.5rem; margin: 0.6rem 0; padding-left: 1.3rem; }
    .method { font-size: var(--fs-base); line-height: 1.5; }
    .method summary { min-height: 44px; font-size: var(--fs-base); }
    .method p { margin-top: 0.6rem; }
    ol:not(.steps) > li { display: flex; align-items: center; gap: 0.8rem; min-height: 64px; border-top: 1px solid var(--border); }
    .km { flex: none; width: 3.6rem; font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: var(--fs-2xl); color: var(--text-secondary); }
    .what { flex: 1; min-width: 0; display: grid; overflow-wrap: anywhere; }
    .what span { color: var(--text-secondary); }
    .done .km, .done .what b { color: var(--text-muted); }
    .at { font-size: var(--fs-xl); }
    li .btn { min-height: 48px; }
    .start { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.8rem; }
    .start label { display: flex; align-items: center; gap: 0.6rem; }
    .start input { min-height: 48px; padding: 0 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-s); background: var(--surface-2); color: inherit; font: 700 var(--fs-l) var(--font-mono); }
    .start .btn { min-height: 48px; }
    .message { color: var(--critical-text); }
  `,
})
export class RaceDayPage {
  private readonly sci = inject(ScienceService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly id = computed(() => this.params()?.get('id') ?? '');
  private readonly ev = computed(() => this.sci.evaluation(this.id())());
  private readonly run = linkedSignal<RaceRun | null>(() => loadRace(this.id()));
  private readonly now = signal(Date.now());
  protected readonly message = signal<string | null>(null);

  /** Partie : le plan du départ ; sinon celui du jour */
  protected readonly plan = computed(() => {
    const e = this.ev();
    return this.run()?.plan ?? (e && !e.result ? raceDayPlan(e) : null);
  });
  protected readonly state = computed(() => {
    const r = this.run();
    return r && raceState(r, this.now());
  });
  protected readonly planned = computed(() => {
    const t = this.ev()?.goal.startTime;
    return t ? hourLabel(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) : null;
  });
  protected readonly startValue = computed(() => {
    const d = new Date(this.run()?.start ?? 0);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  });
  private readonly pageTitle = usePageTitle(() => this.plan()?.name);

  protected readonly clock = clock;
  protected readonly num = num;
  protected readonly delayText = delayText;
  protected readonly floor = Math.floor;
  protected readonly abs = Math.abs;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    const awake = computed(() => this.run() !== null && !this.state()?.finished);
    effect(() => {
      this.awake = awake();
      this.wake();
    });
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.awake = false;
      this.wake();
    });
  }

  protected until = (sec: number) => clock(Math.ceil(Math.abs(sec)));
  protected hour = (sec: number) => {
    const d = new Date(this.run()!.start + sec * 1000);
    return hourLabel(d.getHours() * 60 + d.getMinutes());
  };

  protected go(): void {
    this.save({ start: Date.now(), passed: {}, plan: this.plan()! });
  }

  protected pass(i: number): void {
    const r = this.run()!;
    this.save({ ...r, passed: { ...r.passed, [i]: Date.now() } });
  }

  protected unpass(i: number): void {
    const r = this.run()!;
    const { [i]: _, ...passed } = r.passed;
    this.save({ ...r, passed });
  }

  protected fix(input: HTMLInputElement): void {
    const r = correctStart(this.run()!, input.value, Date.now());
    if (r) return this.save(r);
    input.value = this.startValue();
    this.message.set('Heure de départ illisible ou pas encore arrivée : départ inchangé.');
  }

  protected cancel(): void {
    if (confirm('Annuler le départ ? Les passages notés sont effacés.')) this.save(null);
  }

  private save(run: RaceRun | null): void {
    this.now.set(Date.now());
    this.run.set(run);
    this.message.set(saveRace(this.id(), run) ? null : 'Ton téléphone refuse d’enregistrer : garde cette page ouverte jusqu’à l’arrivée.');
  }

  // --- Écran allumé --------------------------------------------------------

  private awake = false;
  private asking = false;
  private lock: WakeLockSentinel | null = null;

  /** Garde l'écran allumé pendant la course ; le verrou tombe quand l'onglet est caché, donc redemandé au retour */
  protected async wake(): Promise<void> {
    if (document.visibilityState === 'visible') this.now.set(Date.now());
    if (!this.awake) {
      void this.lock?.release();
      this.lock = null;
      return;
    }
    if (this.asking || document.visibilityState !== 'visible' || (this.lock && !this.lock.released)) return;
    this.asking = true;
    try {
      this.lock = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      // refusé (batterie faible) : l'écran s'éteint comme d'habitude
    } finally {
      this.asking = false;
    }
    // Quitté ou arrivé pendant la demande
    if (!this.awake) void this.wake();
  }
}
