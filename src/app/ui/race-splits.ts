import { Component, computed, input } from '@angular/core';
import { clock, num } from '../core/format';
import { delayText, loadRace, raceSplits } from '../core/race-day';

/** Passages relevés le jour de course, face au plan figé au départ (gardés sur l'appareil seulement) */
@Component({
  selector: 'app-race-splits',
  template: `
    @if (rows().length) {
      <h3>Tes passages du jour J</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Tronçon</th><th class="num">Temps</th><th class="num">Prévu</th><th class="num">Total</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.km) {
              <tr>
                <td class="wrap">km {{ num(r.from, 1) }} → {{ num(r.km, 1) }}</td>
                <td class="num">{{ clock(r.split) }}</td>
                <td class="num">{{ clock(r.planned) }}</td>
                <td class="num">{{ clock(r.total) }}<br /><small class="muted">{{ delayText(r.gap) }}</small></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="muted small">Notés avec « Passé », gardés sur cet appareil seulement.</p>
    }
  `,
  styles: `:host { display: grid; gap: 0.5rem; } :host:empty { display: none; } h3, p { margin: 0; font-size: 1rem; } p { font-size: var(--fs-s); }`,
})
export class RaceSplitsComponent {
  readonly goalId = input.required<string>();
  protected readonly rows = computed(() => {
    const r = loadRace(this.goalId());
    return r ? raceSplits(r) : [];
  });
  protected readonly clock = clock;
  protected readonly num = num;
  protected readonly delayText = delayText;
}
