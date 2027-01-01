import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { PAIN_LABELS } from '../core/feeling';
import { day } from '../core/format';
import { daysBetween } from '../core/freshness';
import { Activity } from '../core/models';
import { painLog } from '../core/pains';
import { parseDay } from '../core/stats';

/** Marges du tracé (px) partagées avec les courbes de charge au-dessus : même abscisse pour un même jour */
export const PAIN_AXIS = { left: 56, right: 28 };

/** Frise des gênes sous la courbe de charge : une ligne par zone, un repère par sortie ; la liste repliée dit la même chose en texte */
@Component({
  selector: 'app-pain-strip',
  imports: [RouterLink],
  template: `
    @if (log(); as l) {
      @if (l.text) {
        <p>{{ l.text }}</p>
        <div class="strip" aria-hidden="true">
          @for (z of l.zones; track z.pain) {
            <span class="zone">{{ labels[z.pain] }}</span>
            <div class="track">
              @for (a of z.runs; track a.id) {
                <a [routerLink]="['/sortie', a.id]" tabindex="-1" [style.left.%]="at(a)" [title]="labels[z.pain] + ', ' + date(a)"></a>
              }
            </div>
          }
        </div>
        <details class="method">
          <summary>{{ l.runs.length > 1 ? 'Les ' + l.runs.length + ' sorties concernées' : 'La sortie concernée' }}</summary>
          <ul>
            @for (a of l.runs; track a.id) {
              <li><a [routerLink]="['/sortie', a.id]">{{ date(a) }} · {{ labels[a.journal!.pain!] }}</a></li>
            }
          </ul>
        </details>
        <p class="muted small">Un constat, pas un diagnostic. Une gêne qui dure ou qui s'aggrave se montre à un professionnel de santé.</p>
      } @else {
        <p class="muted small">
          Aucune gêne notée sur cette période.
          @if (entries.available() && last(); as a) { <a [routerLink]="['/sortie', a.id, 'ressenti']">Noter le ressenti de ta dernière sortie</a> }
        </p>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 0.75rem; min-width: 0; }
    p { margin: 0; }
    .small { font-size: var(--fs-s); }
    .strip { display: grid; }
    .zone { font-size: var(--fs-s); color: var(--text-secondary); }
    .track { position: relative; height: 28px; margin: 0 ${PAIN_AXIS.right}px 0 ${PAIN_AXIS.left}px; background: linear-gradient(var(--border), var(--border)) center / 100% 2px no-repeat; }
    .track a { position: absolute; top: 0; width: 24px; height: 28px; margin-left: -12px; display: grid; place-items: center; }
    .track a::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: var(--amber); box-shadow: 0 0 0 2px var(--surface-1); }
    ul { list-style: none; margin: 0; padding: 0; }
    li a { display: flex; align-items: center; min-height: 44px; }
  `,
})
export class PainStripComponent {
  /** Jours affichés par la courbe de charge, dans l'ordre */
  readonly days = input.required<Date[]>();
  protected readonly entries = inject(EntriesService);
  private readonly acts = inject(DataService).activities;
  protected readonly labels = PAIN_LABELS;
  protected readonly log = computed(() => (this.days().length ? painLog(this.acts(), this.days()[0], this.days().at(-1)!) : null));
  protected readonly last = computed(() => this.acts().at(-1) ?? null);
  protected readonly date = (a: Activity) => day(parseDay(a.date));
  protected at(a: Activity): number {
    return (100 * daysBetween(this.days()[0], parseDay(a.date))) / Math.max(1, this.days().length - 1);
  }
}
