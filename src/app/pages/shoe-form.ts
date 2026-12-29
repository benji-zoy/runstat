import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SHOE_USES, usesOf, type Shoe, type ShoeUse } from '../../engine/journal';
import { DataService } from '../core/data.service';
import { EntriesService } from '../core/entries.service';
import { num } from '../core/format';
import { PeriodService } from '../core/period.service';
import { ScienceService } from '../core/science.service';
import { DEFAULT_LIMIT_KM, SHOE_USE_LABELS, isWorn, newGears, shoeWear } from '../core/shoes';
import { isoDay } from '../core/stats';
import { errorList } from '../ui/forms/form-dialog';
import { goalId } from '../ui/forms/goal-form';
import { IconComponent } from '../ui/icon';

/** « 120 », « 12,5 » ou « 1 200 » → km ; vide → 0 ; illisible → NaN */
const parseKm = (text: string): number => Number(text.replace(/\s/g, '').replace(',', '.'));

/** Ajouter ou modifier une paire (`/chaussures/ajouter`, `?gear=` reçue de la source, `?id=` déjà enregistrée) */
@Component({
  selector: 'app-shoe-form',
  imports: [RouterLink, IconComponent],
  template: `
    <a class="back" routerLink="/chaussures"><app-icon name="back" />Mes chaussures</a>
    <header class="page-head">
      <h1>{{ shoe() ? 'Modifier la paire' : 'Nouvelle paire' }}</h1>
      @if (!shoe() && gear()) { <p class="lede">Reçue de {{ source() }}, à compléter.</p> }
    </header>

    @if (entries.available()) {
      <form (submit)="$event.preventDefault(); save()">
        <label class="field">Nom
          <input name="name" maxlength="80" autocomplete="off" [value]="name()" (input)="name.set($any($event.target).value)" />
        </label>
        <fieldset class="field">
          <legend>Pour quoi ?</legend>
          <div class="uses">
            @for (u of uses; track u) {
              <button type="button" class="btn" [class.on]="picked().includes(u)" [attr.aria-pressed]="picked().includes(u)" (click)="toggle(u)">{{ labels[u] }}</button>
            }
          </div>
          <span class="hint">Plusieurs choix possibles : RunStat te la conseillera pour ces séances.</span>
        </fieldset>
        <div class="two">
          <label class="field">Déjà parcourus (km)
            <input name="start" inputmode="decimal" autocomplete="off" placeholder="0" [value]="start()" (input)="start.set($any($event.target).value)" />
            <span class="hint">{{ coros() ? 'Avant COROS et RunStat' : 'Avant RunStat' }}</span>
          </label>
          <label class="field">À remplacer vers (km)
            <input name="limit" inputmode="numeric" autocomplete="off" [value]="limit()" (input)="limit.set($any($event.target).value)" />
            <span class="hint">Prévenu 50 km avant</span>
          </label>
        </div>

        <section class="card total" aria-live="polite">
          <span class="top"><span class="muted">Total aujourd’hui</span><span class="km"><b>{{ total() === null ? '–' : num(total()!) }}</b> km</span></span>
          <span class="progress" [class.worn]="worn()" aria-hidden="true"><span [style.width.%]="pct()"></span></span>
          <span class="small" [class.warn]="worn()">{{ left() }}</span>
          @if (done().runs) {
            <span class="muted small">Ce total compte aussi {{ done().runs }} sortie{{ done().runs > 1 ? 's' : '' }}{{ shoe() ? '' : ' reçue' + (done().runs > 1 ? 's' : '') + ' de ' + source() }}, {{ num(done().km) }}&nbsp;km.</span>
          }
        </section>

        @if (errors().length) {
          <ul class="form-errors" role="alert">@for (e of errors(); track e) { <li>{{ e }}</li> }</ul>
        }
        <button type="submit" class="btn primary save" [disabled]="entries.saving()">Enregistrer</button>
      </form>

      @if (shoe(); as s) {
        <div class="more">
          @if (confirming()) {
            <p class="small">Supprimer cette paire ? Tes sorties restent, sans paire{{ s.gear ? ' ; elle te sera reproposée tant que tes sorties la portent. Pour ne plus la voir, retire-la plutôt' : '' }}.</p>
            <button type="button" class="btn danger" [disabled]="entries.saving()" (click)="put(null)">Oui, supprimer</button>
            <button type="button" class="btn" (click)="confirming.set(false)">Non</button>
          } @else {
            <button type="button" class="btn" [disabled]="entries.saving()" (click)="put({ ...s, retired: s.retired ? undefined : true, until: s.retired ? undefined : day })">{{ s.retired ? 'Remettre la paire' : 'Retirer la paire' }}</button>
            <button type="button" class="btn danger" (click)="confirming.set(true)">Supprimer</button>
          }
        </div>
      }
    } @else {
      <p class="card muted">La saisie n’est pas disponible ici.</p>
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.2rem; max-width: 560px; }
    .back { justify-self: start; display: inline-flex; align-items: center; gap: 0.25rem; min-height: 44px; margin: 1rem 0 -1rem; color: var(--accent-text); font-weight: 600; text-decoration: none; }
    form { display: grid; gap: 1.2rem; }
    .field { min-width: 0; color: var(--text-primary); }
    .field input { min-height: 48px; font-size: var(--fs-base); }
    .two input { font-family: var(--font-mono); font-weight: 700; }
    fieldset { margin: 0; padding: 0; border: 0; }
    legend { padding: 0; margin-bottom: 0.4rem; }
    .uses, .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.6rem; }
    .btn { justify-content: center; min-height: 46px; }
    .btn.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-text); box-shadow: inset 0 0 0 1px var(--accent); }
    .save { min-height: 52px; font-size: var(--fs-base); }
    .total { display: grid; gap: 0.75rem; }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; font-size: var(--fs-m); }
    .km { color: var(--text-muted); }
    .km b { font-family: var(--font-mono); font-size: var(--fs-2xl); line-height: 1; color: var(--text-primary); }
    .progress { display: block; }
    .progress > span { background: var(--accent-fill); }
    .progress.worn > span { background: var(--amber); }
    .small { font-size: var(--fs-s); }
    .warn { color: var(--warning); }
    .more { display: flex; flex-wrap: wrap; gap: 0.6rem; }
    .more p { flex-basis: 100%; margin: 0; }
  `,
})
export class ShoeFormPage {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly router = inject(Router);
  private readonly today = inject(PeriodService).today;
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  protected readonly entries = inject(EntriesService);
  protected readonly num = num;
  protected readonly day = isoDay(this.today);
  protected readonly uses = SHOE_USES;
  protected readonly labels = SHOE_USE_LABELS;
  protected readonly errors = signal<string[]>([]);
  protected readonly confirming = signal(false);

  protected readonly source = computed(() => this.sci.caps().label);
  protected readonly coros = computed(() => this.sci.sources().activities === 'coros');
  private readonly shoes = computed<Shoe[]>(() => this.store.data()?.shoes ?? []);
  protected readonly gear = computed(() => this.params()?.get('gear') ?? null);
  protected readonly shoe = computed(() => {
    const id = this.params()?.get('id');
    return this.shoes().find((s) => (id ? s.id === id : this.gear() !== null && s.gear === this.gear())) ?? null;
  });
  // Valeurs de départ en simples textes : un rechargement des données pendant la saisie ne l'efface pas
  private readonly initName = computed(() => this.shoe()?.name ?? this.gear()?.slice(0, 80) ?? '');
  private readonly initUses = computed<string>(() => { const s = this.shoe(); return (s ? usesOf(s) : ['daily']).join(); });
  private readonly initStart = computed(() => String(this.shoe()?.startKm ?? '').replace('.', ','));
  private readonly initLimit = computed(() => String(this.shoe()?.limitKm ?? DEFAULT_LIMIT_KM).replace('.', ','));
  protected readonly name = linkedSignal(() => this.initName());
  protected readonly picked = linkedSignal(() => this.initUses().split(',') as ShoeUse[]);
  protected readonly start = linkedSignal(() => this.initStart());
  protected readonly limit = linkedSignal(() => this.initLimit());

  protected toggle(u: ShoeUse): void {
    this.picked.update((l) => (l.includes(u) ? l.filter((x) => x !== u) : [...l, u]));
  }

  /** Sorties déjà rattachées à la paire */
  protected readonly done = computed(() => {
    const s = this.shoe();
    const acts = this.store.activities();
    if (!s) return newGears(this.shoes(), acts).find((g) => g.gear === this.gear()) ?? { runs: 0, km: 0 };
    const w = shoeWear(this.shoes(), acts, this.sci.types()).get(s.id)!;
    return { runs: w.runs, km: w.runKm };
  });
  protected readonly total = computed(() => {
    const k = parseKm(this.start());
    return Number.isFinite(k) ? k + this.done().km : null;
  });
  protected readonly worn = computed(() => this.total() !== null && parseKm(this.limit()) > 0 && isWorn(this.total()!, parseKm(this.limit())));
  protected readonly pct = computed(() => Math.max(0, Math.min(100, ((this.total() ?? 0) / parseKm(this.limit())) * 100)) || 0);
  protected readonly left = computed(() => {
    const limit = parseKm(this.limit());
    if (this.total() === null || !(limit > 0)) return 'Indique des kilomètres en chiffres';
    return this.worn() ? 'À remplacer' : `Encore ${num(limit - this.total()!)} km avant de la remplacer`;
  });

  protected save(): Promise<void> | void {
    const startKm = parseKm(this.start());
    const limitKm = parseKm(this.limit());
    const name = this.name().trim();
    const errors: string[] = [];
    if (!name) errors.push('Donne un nom à la paire');
    if (!this.picked().length) errors.push('Pour quoi ? Choisis au moins un usage');
    if (!(startKm >= 0 && startKm <= 20000)) errors.push('Déjà parcourus : un nombre de kilomètres, 20 000 au plus');
    if (!(limitKm >= 50 && limitKm <= 20000)) errors.push('À remplacer vers : entre 50 et 20 000 km');
    if (errors.length) return this.errors.set(errors);
    const s = this.shoe();
    return this.put({
      ...s,
      id: s?.id ?? goalId(name, isoDay(this.today), this.shoes().map((x) => x.id)),
      name,
      uses: this.picked(),
      use: undefined,
      startKm: startKm || undefined,
      limitKm,
      since: s ? s.since : isoDay(this.today),
      gear: s?.gear ?? this.gear() ?? undefined,
    });
  }

  /** Enregistre la paire (null : la supprime) et revient à la liste */
  protected async put(next: Shoe | null): Promise<void> {
    const id = this.shoe()?.id;
    const list = this.shoes();
    try {
      await this.entries.saveShoes(!next ? list.filter((s) => s.id !== id) : id ? list.map((s) => (s.id === id ? next : s)) : [...list, next]);
      await this.router.navigateByUrl('/chaussures');
    } catch (e) {
      this.errors.set(errorList(e));
    }
  }
}
