import { Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { clock } from '../core/format';
import { RaceResultInput, raceResult } from '../core/race-result';
import { IconComponent } from '../ui/icon';
import { shareImage, snapshotPng } from '../ui/snapshot';

/** Résultat d'une course passée : l'accompli en grand (carte à partager), ce qui l'explique, puis l'écart à l'objectif */
@Component({
  selector: 'app-race-result',
  imports: [IconComponent],
  template: `
    @let r = view();
    <div class="grid">
      <div class="hero vt-hero" #card>
        <div class="head">
          <h1>{{ of().goal.name }}</h1>
          @if (r.record) { <span class="badge"><app-icon name="trophy" />Record battu</span> }
        </div>
        <span class="time">{{ clock(of().debrief.official) }}</span>
        <p>{{ r.won }}</p>
      </div>

      <div class="card stats">
        @for (s of r.stats; track s.label) {
          <div><b [class.good]="s.good">{{ s.value }}</b><span class="muted">{{ s.label }}</span></div>
        }
      </div>

      @if (r.points.length) {
        <section class="card why">
          <h2>Ce qui a fait la différence</h2>
          <ul>
            @for (p of r.points; track p.text) {
              <li [attr.data-tone]="p.tone"><span class="dot"><app-icon [name]="p.icon" /></span><span><b>{{ p.text }}</b><small class="muted">{{ p.detail }}</small></span></li>
            }
          </ul>
        </section>
      }

      <section class="card goal">
        <div><b>{{ r.goal.title }}</b><span class="muted">{{ r.goal.text }}</span></div>
        @if (r.goal.gap) { <b class="gap">{{ r.goal.gap }}</b> }
      </section>

      <div class="actions">
        <button type="button" class="btn primary" [disabled]="busy()" (click)="share()"><app-icon name="share" />Partager la carte</button>
        <button type="button" class="btn" (click)="details.emit()">Bilan complet</button>
        @if (message()) { <p class="muted" role="status">{{ message() }}</p> }
      </div>
    </div>
  `,
  styles: `
    .grid { display: grid; gap: 0.9rem; }
    .hero { display: grid; gap: 0.6rem; padding: 1.25rem; border-radius: var(--radius-l); background: var(--accent-fill); color: var(--on-accent); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; }
    h1 { margin: 0; font: 700 var(--fs-base) var(--font-body); text-transform: none; letter-spacing: 0; color: inherit; }
    .badge { display: inline-flex; align-items: center; gap: 0.35rem; font-weight: 700; font-size: var(--fs-m); white-space: nowrap; --icon: 1.05rem; }
    .time { font-family: var(--font-mono); font-weight: 800; font-size: clamp(3rem, 17vw, 5.5rem); line-height: 1; letter-spacing: -0.04em; }
    .hero p { margin: 0; font-size: var(--fs-l); font-weight: 600; color: inherit; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(5rem, 1fr)); gap: 0.6rem; }
    .stats div { display: grid; gap: 0.15rem; }
    .stats b, .gap { font-family: var(--font-mono); font-size: var(--fs-xl); white-space: nowrap; }
    .stats span { font-size: var(--fs-s); }
    .good { color: var(--good-text); }
    .why h2 { margin: 0 0 0.8rem; font: 700 var(--fs-s) var(--font-body); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-secondary); }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.85rem; }
    li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.75rem; }
    li small { display: block; font-size: var(--fs-s); }
    .dot { display: grid; place-items: center; width: 1.9rem; height: 1.9rem; border-radius: 50%; background: var(--surface-2); color: var(--good-text); --icon: 1rem; }
    [data-tone='info'] .dot { color: var(--series-1); }
    [data-tone='fix'] .dot { color: var(--amber); }
    .goal { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
    .goal div { display: grid; gap: 0.2rem; }
    .goal .muted { font-size: var(--fs-m); }
    .gap { font-size: var(--fs-l); }
    .actions { display: grid; gap: 0.6rem; }
    .actions .btn { justify-content: center; min-height: 46px; }
    .actions p { margin: 0; }
    @media (min-width: 1024px) {
      .grid { grid-template-columns: 1fr 1fr; align-items: start; }
      .hero, .stats, .goal, .actions { grid-column: 1; }
      .why { grid-column: 2; grid-row: 1 / span 4; }
      .actions { grid-template-columns: 1fr 1fr; }
      .actions p { grid-column: 1 / -1; }
      .time { font-size: 5.5rem; }
    }
  `,
})
export class RaceResultComponent {
  readonly of = input.required<RaceResultInput>();
  /** « Bilan complet » : la fiche ouvre le détail, en dessous */
  readonly details = output<void>();
  protected readonly view = computed(() => raceResult(this.of()));
  protected readonly clock = clock;
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);
  private readonly card = viewChild.required<ElementRef<HTMLElement>>('card');

  protected async share(): Promise<void> {
    this.busy.set(true);
    this.message.set(null);
    try {
      const file = new File([await snapshotPng(this.card().nativeElement)], `runstat-${this.of().goal.id}.png`, { type: 'image/png' });
      this.message.set(await shareImage(file));
    } catch {
      this.message.set('Image impossible sur cet appareil : fais une capture d’écran.');
    } finally {
      this.busy.set(false);
    }
  }
}
