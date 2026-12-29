import { Component, computed, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CustomEquivalence, MAX_EQUIVALENCES } from '../../engine/entries';
import { DataService } from '../core/data.service';
import { Period, Summary } from '../core/models';
import { EIFFEL, FUN, FUN_GROUPS, FunMetric, HEIGHTS, LEGENDS, funValue, headlineHeight, tripFor } from '../core/equivalences';
import { EntriesService } from '../core/entries.service';
import { duration, km, num, smart } from '../core/format';
import { FormDialogComponent, errorList } from '../ui/forms/form-dialog';
import { IconComponent } from '../ui/icon';

const UNITS: Record<FunMetric, string> = { meters: 'mètres', steps: 'pas', calories: 'kcal', minutes: 'minutes' };

/** "× 3,2" quand on dépasse le repère, "45 %" sinon */
function ratioText(ratio: number): string {
  return ratio >= 1 ? `× ${smart(ratio)}` : `${num(ratio * 100, ratio < 0.01 ? 2 : 0)} %`;
}

@Component({
  selector: 'app-equivalences',
  imports: [FormDialogComponent, IconComponent, RouterLink],
  template: `
    <section class="section">
      <h2>C'est l'équivalent de… <small>{{ period().phrase }}</small></h2>

      <div class="layout">
        <!-- Trajet entre villes -->
        <article class="card trip">
          <h3>🗺️ Trajet</h3>
          @if (trip().done; as t) {
            <p class="statement">
              Tu aurais pu aller de <b>{{ t.from }}</b> à <b>{{ t.to }}</b>
            </p>
            <p class="muted">{{ km(t.km) }} à vol d'oiseau</p>
            @if (summary().km / t.km >= 2) {
              <p class="muted">… et même faire {{ smart(summary().km / t.km) }} fois le trajet.</p>
            }
          } @else {
            <p class="statement">Premiers kilomètres au compteur&nbsp;!</p>
          }

          @if (trip().next; as n) {
            <div class="route">
              <div class="route-ends">
                <span>{{ n.from }}</span>
                <span>{{ n.to }}</span>
              </div>
              <div class="route-line">
                <span class="route-fill" [style.width.%]="(summary().km / n.km) * 100"></span>
                <span class="runner" [style.left.%]="(summary().km / n.km) * 100">🏃</span>
              </div>
              <p class="muted small">
                Prochaine étape&nbsp;: <b class="txt">{{ n.from }} → {{ n.to }}</b> ({{ km(n.km) }}),
                plus que <b class="txt">{{ km(n.km - summary().km) }}</b> —
                {{ num((summary().km / n.km) * 100) }} % du chemin.
              </p>
            </div>
          }
        </article>

        <!-- Dénivelé -->
        <article class="card heights">
          <h3>⛰️ Dénivelé</h3>
          @if (summary().elev > 0) {
            <p class="statement">
              <span class="display hl">{{ smart(summary().elev / headline().value) }}</span>
              fois {{ headline().name }} {{ headline().icon }}
            </p>
            @if (headline() !== eiffel && summary().elev >= eiffel.value / 2) {
              <p class="sub">
                ou <b>{{ smart(summary().elev / eiffel.value) }}</b> tours Eiffel {{ eiffel.icon }}
              </p>
            }
            <p class="muted">{{ num(summary().elev) }} m de D+ cumulés</p>
            <ul class="ladder">
              @for (h of heights(); track h.name) {
                <li [class.reached]="h.ratio >= 1">
                  <span class="icon">{{ h.icon }}</span>
                  <span class="name">{{ h.name }} <span class="muted">· {{ num(h.value) }} m</span></span>
                  <span class="ratio">{{ ratioText(h.ratio) }}</span>
                </li>
              }
            </ul>
          } @else {
            <p class="muted">Pas de dénivelé sur cette période.</p>
          }
        </article>

        <!-- Repères mythiques -->
        <article class="card legends">
          <h3>🏆 Repères mythiques</h3>
          <ul class="bars">
            @for (l of legends(); track l.name) {
              <li>
                <div class="bar-head">
                  <span>{{ l.icon }} {{ l.name }} <span class="muted">· {{ km(l.value) }}</span></span>
                  <b>{{ ratioText(l.ratio) }}</b>
                </div>
                <div class="progress"><span [style.width.%]="Math.min(100, l.ratio * 100)"></span></div>
              </li>
            }
          </ul>
        </article>

        <!-- Fun -->
        <article class="card fun">
          <h3>🤪 Pour le fun</h3>
          <p class="muted">
            Chaque chiffre divise un total de la période par la taille d'un repère du quotidien. Par exemple,
            {{ km(summary().km) }} ÷ 65 cm = <b class="txt">{{ smart((summary().km * 1000) / 0.65) }} baguettes</b>
            mises bout à bout.
          </p>
          @if (entries.available()) {
            @if (!store.data()?.athlete) {
              <p class="muted small">Pour ajouter les tiennes, remplis d'abord ton <a routerLink="/moi">profil</a>.</p>
            } @else if (own().length < max) {
              <button type="button" class="btn add" (click)="openForm()"><app-icon name="plus" />Ajouter la mienne</button>
            }
            @if (removeError(); as e) { <p class="small error" role="alert">{{ e }}</p> }
          }
          <div class="fun-groups">
            @for (g of fun(); track g.metric) {
              <section class="fun-group">
                <header class="fun-head">
                  <span class="fun-title">{{ g.icon }} {{ g.title }}</span>
                  <b class="fun-total">{{ g.total }}</b>
                  <span class="muted small">{{ g.how }}</span>
                </header>
                <div class="tiles">
                  @for (t of g.tiles; track $index) {
                    <div class="tile">
                      @if (t.own && entries.available()) {
                        <button type="button" class="icon-btn remove" [disabled]="entries.saving()" [attr.aria-label]="'Retirer : ' + t.label" (click)="remove(t.own)"><app-icon name="close" /></button>
                      }
                      <span class="tile-icon">{{ t.icon }}</span>
                      <span class="display tile-value">{{ t.count }}</span>
                      <span class="tile-label">{{ t.label }}</span>
                      <span class="tile-ref">{{ t.ref }}</span>
                    </div>
                  }
                </div>
              </section>
            }
          </div>
        </article>
      </div>
    </section>

    <app-form-dialog #form heading="Ton équivalence" [errors]="errors()" [busy]="entries.saving()" (save)="add()">
      <div class="fields">
        <label class="field">Nom, au pluriel
          <input maxlength="40" autocomplete="off" placeholder="tours du lac" [value]="name()" (input)="name.set($any($event.target).value)" />
        </label>
        <label class="field">Émoji (facultatif)
          <input maxlength="16" autocomplete="off" [value]="icon()" (input)="icon.set($any($event.target).value)" />
        </label>
        <label class="field">Compter en
          <select [value]="metric()" (change)="metric.set($any($event.target).value)">
            @for (g of metrics(); track g.metric) { <option [value]="g.metric" [selected]="g.metric === metric()">{{ units[g.metric] }}</option> }
          </select>
        </label>
        <label class="field">Une seule fait combien de {{ units[metric()] }} ?
          <input inputmode="decimal" autocomplete="off" placeholder="3200" [value]="value()" (input)="value.set($any($event.target).value)" />
        </label>
      </div>
    </app-form-dialog>
  `,
  styleUrl: './equivalences.scss',
})
export class EquivalencesComponent {
  readonly period = input.required<Period>();
  readonly summary = input.required<Summary>();

  protected readonly Math = Math;
  protected readonly km = km;
  protected readonly num = num;
  protected readonly smart = smart;
  protected readonly ratioText = ratioText;
  protected readonly eiffel = EIFFEL;

  protected readonly store = inject(DataService);
  protected readonly entries = inject(EntriesService);
  private readonly form = viewChild.required<FormDialogComponent>('form');
  protected readonly units = UNITS;
  protected readonly max = MAX_EQUIVALENCES;
  protected readonly own = computed(() => this.store.data()?.athlete?.equivalences ?? []);
  /** Seulement ce qui se compte sur la période : une équivalence en calories sans calories ne s'afficherait pas */
  protected readonly metrics = computed(() => FUN_GROUPS.filter((g) => funValue(g.metric, this.summary())));
  protected readonly name = signal('');
  protected readonly icon = signal('');
  protected readonly metric = signal<FunMetric>('meters');
  protected readonly value = signal('');
  protected readonly errors = signal<string[]>([]);
  protected readonly removeError = signal('');
  protected readonly trip = computed(() => tripFor(this.summary().km, this.store.data()?.athlete?.homeCity));
  protected readonly headline = computed(() => headlineHeight(this.summary().elev));

  /** Les repères de hauteur autour du dénivelé réalisé (2 sous, 3 au-dessus). */
  protected readonly heights = computed(() => {
    const elev = this.summary().elev;
    const all = HEIGHTS.map((h) => ({ ...h, ratio: elev / h.value }));
    const firstAbove = all.findIndex((h) => h.ratio < 1);
    const pivot = firstAbove === -1 ? all.length : firstAbove;
    return all.slice(Math.max(0, pivot - 2), pivot + 3);
  });

  /** Les repères mythiques pertinents : le marathon, puis jusqu'aux deux premiers non atteints. */
  protected readonly legends = computed(() => {
    const d = this.summary().km;
    const all = LEGENDS.map((l) => ({ ...l, ratio: d / l.value }));
    const firstAbove = all.findIndex((l) => l.ratio < 1);
    const pivot = firstAbove === -1 ? all.length : firstAbove;
    const shown = all.slice(Math.max(0, pivot - 4), pivot + 2);
    // Le marathon reste toujours affiché : « × 117 marathons » parle à tout le monde
    return shown[0] === all[0] ? shown : [all[0], ...shown];
  });

  /** Les comparaisons absurdes, regroupées par total divisé (distance, pas, calories, temps). */
  protected readonly fun = computed(() => {
    const s = this.summary();
    const totals: Record<FunMetric, (v: number) => string> = {
      meters: () => km(s.km),
      steps: (v) => `${num(v)} pas`,
      calories: (v) => `${num(v)} kcal`,
      minutes: () => duration(s.sec),
    };
    return FUN_GROUPS.map((g) => {
      const v = funValue(g.metric, s);
      const tiles = v
        ? FUN.filter((f) => f.metric === g.metric && v / f.value >= 0.1).map((f) => ({
            icon: f.icon,
            name: f.name,
            count: smart(v / f.value),
            label: f.plural ?? f.name,
            ref: f.ref,
            own: null as CustomEquivalence | null,
          }))
        : [];
      // Les siennes d'abord, même toutes petites
      if (v) tiles.unshift(...this.own().filter((o) => o.metric === g.metric).map((o) => ({
        icon: o.icon ?? '⭐', name: o.name, count: smart(v / o.value), label: o.name, ref: `${smart(o.value)} ${UNITS[o.metric]} l'unité`, own: o,
      })));
      return { ...g, total: v ? totals[g.metric](v) : '', tiles };
    }).filter((g) => g.tiles.length > 0);
  });

  protected openForm(): void {
    for (const s of [this.name, this.icon, this.value]) s.set('');
    this.metric.set(this.metrics()[0]?.metric ?? 'meters');
    this.errors.set([]);
    this.form().open();
  }

  protected async add(): Promise<void> {
    const name = this.name().trim();
    const value = Number(this.value().replace(/\s/g, '').replace(',', '.'));
    if (!name || !(value > 0)) return this.errors.set(['Donne un nom et une valeur plus grande que zéro']);
    try {
      await this.saveOwn([...this.own(), { name, icon: this.icon().trim() || undefined, metric: this.metric(), value }]);
      this.form().close();
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }

  protected async remove(o: CustomEquivalence): Promise<void> {
    this.removeError.set('');
    try {
      await this.saveOwn(this.own().filter((x) => x !== o));
    } catch (e) {
      this.removeError.set(errorList(e)[0]);
    }
  }

  private saveOwn(equivalences: CustomEquivalence[]): Promise<void> {
    return this.entries.saveAthlete({ ...this.store.data()!.athlete!, equivalences });
  }
}
