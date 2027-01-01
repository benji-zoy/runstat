import { Component, ElementRef, computed, input, signal, viewChild } from '@angular/core';
import { GoalEvaluation } from '../core/goals';
import { paceBand, takeaway } from '../core/race-day';
import { IconComponent } from './icon';
import { shareImage, snapshotPng } from './snapshot';

/** Bracelet d'allures : image au format d'un écran verrouillé (l'horloge du téléphone tient au-dessus), à partager ou télécharger */
@Component({
  selector: 'app-pace-band',
  imports: [IconComponent],
  template: `
    @let b = band();
    <h3>À emporter</h3>
    <dl class="take">
      @for (t of summary(); track t.title) { <div><dt>{{ t.title }}</dt><dd>{{ t.text }}</dd></div> }
    </dl>
    <h3>Bracelet d'allures</h3>
    <p class="muted">Une image à mettre en fond d'écran verrouillé : tes passages sans déverrouiller le téléphone.</p>
    <div class="frame">
      <div class="band always-dark" #image role="img" [attr.aria-label]="label()" [style.--h.cqw]="rowHeight()">
        <b class="name">{{ b.name }}</b>
        <span class="facts">{{ b.facts }}</span>
        @for (r of b.rows; track $index) {
          <div class="row">
            <span class="km"><small>km</small>{{ r.km }}</span>
            <span class="what">@if (r.barrier) {<b>barrière {{ r.barrier }}</b> }{{ r.label }}@if (r.gain !== null) { +{{ r.gain }} m}</span>
            <b class="time">{{ r.time }}</b>
          </div>
        }
      </div>
    </div>
    @if (b.hidden) { <p class="muted">{{ b.hidden }} point{{ b.hidden > 1 ? 's' : '' }} de passage en moins sur l'image, pour rester lisible.</p> }
    <button type="button" class="btn primary" [disabled]="busy()" (click)="share()"><app-icon name="share" />Partager l'image</button>
    <details class="method">
      <summary>Comment l'utiliser</summary>
      <p>Chaque ligne donne le kilomètre, le repère et {{ ev().plan.startMin === null ? 'le temps de course visé à cet endroit' : 'l’heure de passage visée' }}{{ ev().goal.targetSec ? '' : ' (chrono probable, faute d’objectif chiffré)' }}.</p>
      <p>Touche «&nbsp;Partager l'image&nbsp;» et enregistre-la dans tes photos. Ouvre-la ensuite dans ton appli Photos et choisis-la comme fond d'écran verrouillé. Le haut reste vide pour l'horloge.</p>
      <p>L'image est figée&nbsp;: refais-la si tu changes d'objectif. Pour des heures qui se recalent pendant la course, utilise plutôt le bouton «&nbsp;Jour de course&nbsp;», en haut de cette fiche.</p>
    </details>
    @if (message(); as m) { <p class="muted" role="status">{{ m }}</p> }
  `,
  styles: `
    :host { display: grid; gap: 0.7rem; justify-items: start; }
    h3, p { margin: 0; }
    .take { display: grid; gap: 0.35rem; margin: 0; font-size: var(--fs-base); }
    .take div { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.5rem; }
    .take dt { color: var(--text-secondary); }
    .take dd { margin: 0; font-weight: 600; }
    p { font-size: var(--fs-m); }
    .method p { margin-top: 0.5rem; }
    .frame { width: min(260px, 100%); container-type: inline-size; }
    /* Maquette de 390 × 844 : 1 px = 0,2564 cqw */
    .band {
      box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-end; aspect-ratio: 390 / 844; overflow: hidden;
      padding: 0 5.6cqw 14.4cqw; background: var(--bg); color: var(--text-primary); font-family: var(--font-body);
    }
    .name {
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; flex: none;
      font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: 9.7cqw; line-height: 1.05; color: var(--accent);
    }
    .facts { flex: none; padding: 1.5cqw 0 4cqw; font-size: 4.3cqw; line-height: 1.35; color: var(--text-secondary); }
    .row { flex: none; box-sizing: border-box; height: var(--h); display: flex; align-items: center; gap: 3cqw; border-top: 0.5cqw solid var(--border); line-height: 1; }
    .km small { margin-right: 0.8cqw; font-size: 3.4cqw; font-weight: 600; }
    .what b { color: var(--amber); }
    .km { flex: none; width: 22cqw; white-space: nowrap; font-family: var(--font-display); font-stretch: var(--display-stretch); font-weight: 800; font-size: min(9.2cqw, calc(var(--h) * 0.72)); color: var(--text-secondary); }
    .what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: min(3.9cqw, calc(var(--h) * 0.55)); line-height: 1.3; color: var(--text-secondary); }
    .time { flex: none; font-family: var(--font-mono); font-weight: 700; font-size: min(7.7cqw, calc(var(--h) * 0.65)); letter-spacing: -0.03em; white-space: nowrap; }
  `,
})
export class PaceBandComponent {
  readonly ev = input.required<GoalEvaluation>();
  protected readonly band = computed(() => paceBand(this.ev()));
  protected readonly summary = computed(() => takeaway(this.ev()));
  /** Les lignes se partagent le bas de l'image, 30 % en haut restant à l'horloge */
  protected readonly rowHeight = computed(() => Math.min(17.9, 110 / this.band().rows.length));
  protected readonly label = computed(() => {
    const b = this.band();
    return `${b.name}, ${b.facts}. ${b.rows.map((r) => `km ${r.km} ${r.time}${r.barrier ? `, barrière ${r.barrier}` : ''}`).join(', ')}`;
  });
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);
  private readonly image = viewChild.required<ElementRef<HTMLElement>>('image');

  protected async share(): Promise<void> {
    this.busy.set(true);
    this.message.set(null);
    try {
      const file = new File([await snapshotPng(this.image().nativeElement)], `runstat-bracelet-${this.ev().goal.id}.png`, { type: 'image/png' });
      this.message.set(await shareImage(file));
    } catch {
      this.message.set('Image impossible sur cet appareil : fais une capture d’écran.');
    } finally {
      this.busy.set(false);
    }
  }
}
