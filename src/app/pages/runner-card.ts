import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { DataService } from '../core/data.service';
import { PeriodService } from '../core/period.service';
import { ProfileService } from '../core/profile.service';
import { ScienceService } from '../core/science.service';
import { defaultRecapYear } from '../core/recap-stats';
import { runnerCard } from '../core/runner-card';
import { LEVELS } from '../core/badges';
import { EntriesService } from '../core/entries.service';
import type { CardAttack, CardForm, CardStamp, CardTrait, CardTraitScore, CardType, RunnerCard } from '../../engine/runner-card';
import { clock, km, num } from '../core/format';
import { CardArtComponent } from '../ui/card-art';
import { IconComponent, IconName } from '../ui/icon';
import { prefersReducedMotion } from '../ui/motion';
import { shareImage, snapshotPng } from '../ui/snapshot';

const TYPES: Record<CardType, { label: string; icon: IconName; animal: string; texts: string[] }> = {
  route: { label: 'Route', icon: 'road', animal: 'Pigeon', texts: ['Connaît chaque trottoir par son prénom. Se nourrit de kilomètres et de miettes de barre.', 'Ne s’arrête qu’aux feux rouges. Et encore, il trottine sur place.'] },
  trail: { label: 'Trail', icon: 'altitude', animal: 'Chamois', texts: ['Trouve toujours un détour par le sommet. Appelle ça « un petit faux plat ».', 'Rentre avec plus de boue que de chaussures. Dit que c’était roulant.'] },
  ultra: { label: 'Ultra', icon: 'moon', animal: 'Hibou', texts: ['Court encore quand tout le monde dort. Confond le ravitaillement et le dîner.', 'Compte en nuits plutôt qu’en kilomètres. A déjà parlé à un sapin.'] },
  fond: { label: 'Fond', icon: 'sun', animal: 'Dromadaire', texts: ['Au trentième kilomètre, dit qu’il commence à s’échauffer. Personne ne le croit.', 'Boit peu, parle peu, court longtemps. Très longtemps.'] },
  tapis: { label: 'Tapis', icon: 'repeat', animal: 'Hamster', texts: ['A parcouru des centaines de kilomètres sans quitter le salon.', 'Ne craint ni la pluie ni le vent, seulement les coupures de courant.'] },
  vitesse: { label: 'Vitesse', icon: 'bolt', animal: 'Guépard', texts: ['Très rapide, sur de très courtes distances, entre de très longues récupérations.', 'Déjà parti. La carte est encore en train de charger.'] },
  regulier: { label: 'Régulier', icon: 'calendar', animal: 'Fourmi', texts: ['Une sortie, puis une autre, puis une autre. À la fin, ça fait une montagne.', 'Courait hier. Court aujourd’hui. Devine pour demain.'] },
  voyageur: { label: 'Voyageur', icon: 'compass', animal: 'Cigogne', texts: ['Ses chaussures ont vu plus de pays que sa valise.', 'Part en vacances avec trois paires de baskets et un short de bain.'] },
};

/** Adjectif d'après la résistance et la forme ; tous épicènes, pour ne pas supposer le genre de la personne */
const ADJECTIVES: Record<CardTrait | 'none', Record<CardForm, string>> = {
  heat: { up: 'volcanique', steady: 'solaire', rest: 'ignifuge' },
  climb: { up: 'insatiable', steady: 'tenace', rest: 'placide' },
  descent: { up: 'intrépide', steady: 'agile', rest: 'espiègle' },
  finish: { up: 'infatigable', steady: 'increvable', rest: 'stoïque' },
  pace: { up: 'imperturbable', steady: 'méthodique', rest: 'tranquille' },
  none: { up: 'téméraire', steady: 'volontaire', rest: 'paisible' },
};

/** Libellé de chaque attaque et ses noms drôles (tirés d'après l'année et le type) */
const ATTACKS: Record<CardAttack['id'], { label: string; fun: string[] }> = {
  long: { label: 'Plus longue sortie', fun: ['Ça va être long', 'Encore un petit tour', 'On rentre quand ?'] },
  climb: { label: 'Montée en une heure', fun: ['Mollets d’acier', 'Ascenseur en panne', 'Tout droit, tout en haut'] },
  '400': { label: '400 m', fun: ['Fusée de poche', 'Tour de magie', 'Poumons en feu'] },
  '800': { label: '800 m', fun: ['Double tour infernal', 'Deux fois tout à fond', 'Apnée roulante'] },
  '1000': { label: '1 km', fun: ['Démarrage éclair', 'Kilomètre canon', 'Vite fait, bien fait'] },
  '1609': { label: '1 mile', fun: ['Mile et une foulées', 'So british', 'Mile feuille'] },
  '3000': { label: '3 km', fun: ['Trois petits tours', 'Triple ration', 'Trois sans respirer'] },
  '5000': { label: '5 km', fun: ['Cinq bornes chrono', 'Cinq sur cinq', 'Quinte flush'] },
  '10000': { label: '10 km', fun: ['Dix sur dix', 'Dix de der', 'Décamètre géant'] },
  '15000': { label: '15 km', fun: ['Quinze sans quinte', 'Mêlée ouverte', 'Quart d’heure élastique'] },
  '21097': { label: 'Semi', fun: ['Semi-enragé', 'Moitié prix, plein tarif', 'Vingt et un, gagné'] },
  '30000': { label: '30 km', fun: ['Trente glorieuses', 'Avant-goût du mur', 'Sur son trente et un, moins un'] },
  '42195': { label: 'Marathon', fun: ['Briseur de mur', 'Philippidès express', 'Et 195 mètres'] },
};

/** Résistances et faiblesses ; `sub` dit la mesure, dans les deux tons */
const TRAITS: Record<CardTrait, { strong: string; weak: string; plain: string; icon: IconName; sub: (v: number) => string }> = {
  heat: { strong: 'Ignifuge', weak: 'Fond au soleil', plain: 'Chaleur', icon: 'heat', sub: (v) => `−${num(v * 10, 1)} % à 22 °C` },
  climb: { strong: 'Aime ça raide', weak: 'Cherche l’ascenseur', plain: 'Montée', icon: 'elevation', sub: (v) => `rendement ${num(v * 100)} %` },
  descent: { strong: 'Tout schuss', weak: 'Freine au talon', plain: 'Descente', icon: 'altitude', sub: (v) => `rendement ${num(v * 100)} %` },
  finish: { strong: 'Finit en sifflotant', weak: 'Finit au mental', plain: 'Fin de course', icon: 'flag', sub: (v) => `${v > 0 ? '−' : '+'}${num(Math.abs(v), 1)} % à la fin` },
  pace: { strong: 'Métronome', weak: 'Accordéon', plain: 'Garder le rythme', icon: 'clock', sub: (v) => `± ${num(v, 1)} % par km` },
};

const RARITY = ['Commune', 'Peu commune', 'Rare', 'Épique', 'Légendaire'];
const STAMPS: Record<CardStamp, string> = { ultra: '1er ultra', marathon: '1er marathon', first: '1re année', record: 'Année record' };

const OPENED_KEY = 'runstat-carte-ouvertes';
const TONE_KEY = 'runstat-carte-ton';

/** Carte de coureur à collectionner : une édition par année, à générer (dos de carte qui se retourne) puis à partager. */
@Component({
  selector: 'app-runner-card',
  imports: [CardArtComponent, IconComponent],
  templateUrl: './runner-card.html',
  styleUrl: './runner-card.scss',
})
export class RunnerCardPage {
  private readonly store = inject(DataService);
  private readonly sci = inject(ScienceService);
  private readonly entries = inject(EntriesService);
  private readonly today = inject(PeriodService).today;
  private readonly front = viewChild<ElementRef<HTMLElement>>('front');
  protected readonly num = num;
  protected readonly name = inject(ProfileService).name;

  protected readonly years = computed(() =>
    [...new Set(this.store.activities().map((a) => Number(a.date.slice(0, 4))))].sort((a, b) => b - a),
  );
  private readonly picked = signal<number | null>(null);
  protected readonly year = computed(() => this.picked() ?? defaultRecapYear(this.years(), this.today));
  /** Calcul sur l'appareil, à partir des sorties de l'année (quelques millisecondes) */
  private readonly computedCard = computed(() => {
    const year = this.year();
    return year === undefined ? null : runnerCard(
      {
        acts: this.store.activities(), types: this.sci.types(), sex: this.sci.athlete().sex === 'F' ? 'F' : 'M', chip: this.sci.chip(), today: this.today,
        ctx: { goals: this.store.data()?.goals ?? [] },
      },
      year,
    );
  });
  /** Carte générée pendant cette visite */
  private readonly made = signal<RunnerCard | null>(null);
  private readonly saved = computed(() => this.store.data()?.runnerCards?.find((c) => c.year === this.year()) ?? null);
  /** Une année finie et enregistrée fait foi, même si les calculs changent ensuite ; « Regénérer » la refait */
  protected readonly card = computed(() => {
    const made = this.made(), saved = this.saved();
    if (made && made.year === this.year()) return made;
    return saved && !saved.partial ? saved : this.computedCard();
  });

  /** Années générées sur cet appareil : repli quand la saisie est indisponible (réseau local, `ng serve`) */
  private readonly opened = signal<number[]>(read(OPENED_KEY, []));
  protected readonly fun = signal(read(TONE_KEY, 'fun') === 'fun');
  protected readonly charging = signal(false);
  /** Vient d'être générée : joue l'arrivée */
  protected readonly fresh = signal(false);
  protected readonly shown = computed(() => !this.charging() && (!!this.saved() || this.opened().includes(this.year() ?? 0)));
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);

  protected readonly view = computed(() => {
    const c = this.card();
    if (!c) return null;
    const fun = this.fun();
    const type = TYPES[c.type];
    // Même carte, mêmes textes : tirage fixe d'après l'année et le type
    const draw = (list: string[], salt = 0) => list[(c.year + c.type.length + salt) % list.length];
    const trait = (t: CardTraitScore | null, strong: boolean) =>
      t && { icon: TRAITS[t.id].icon, label: fun ? (strong ? TRAITS[t.id].strong : TRAITS[t.id].weak) : TRAITS[t.id].plain, sub: TRAITS[t.id].sub(t.value) };
    const adjective = ADJECTIVES[c.strength?.id ?? 'none'][c.form];
    return {
      type,
      level: LEVELS[Math.min(c.level, LEVELS.length - 1)],
      species: fun ? `${type.animal} ${adjective}` : `Profil ${type.label.toLowerCase()}, ${adjective}`,
      attacks: c.attacks.map((a, i) => {
        const { label, fun: names } = ATTACKS[a.id];
        const detail = a.id === 'long' ? `en ${clock(a.value)}` : a.id === 'climb' ? 'de D+ en 60 min' : `${num(a.pct ?? 0)} % du niveau mondial${a.pr ? ' · record' : ''}`;
        return {
          id: a.id,
          value: a.id === 'long' ? km(a.km ?? 0) : a.id === 'climb' ? `${num(a.value)} m` : clock(a.value),
          name: fun ? draw(names, i) : label,
          detail: fun ? `${label} · ${detail}` : detail,
        };
      }),
      strength: trait(c.strength, true),
      weakness: trait(c.weakness, false),
      text: fun ? draw(type.texts) : `${num(c.km)} km, ${num(c.runs)} sorties et ${num(c.dplus)} m de D+ en ${c.year}.`,
      rarity: RARITY[c.stars - 1],
      stars: Array.from({ length: c.stars }, (_, i) => i),
      stamp: c.stamp && STAMPS[c.stamp],
    };
  });

  protected pick(y: number): void {
    this.picked.set(y);
    this.charging.set(false);
    this.fresh.set(false);
    this.message.set(null);
  }

  protected setTone(fun: boolean): void {
    this.fun.set(fun);
    this.message.set(null);
    write(TONE_KEY, fun ? 'fun' : 'plain');
  }

  /** Le dos de la carte s'agite puis se retourne ; `reveal` suit à la fin de l'animation */
  protected generate(): void {
    this.message.set(null);
    this.fresh.set(false);
    this.charging.set(true);
    if (prefersReducedMotion()) this.reveal();
  }

  protected reveal(): void {
    const y = this.year();
    if (!this.charging() || y === undefined) return;
    const card = this.computedCard();
    this.made.set(card);
    this.opened.update((l) => (l.includes(y) ? l : [...l, y]));
    if (!this.store.demo()) write(OPENED_KEY, this.opened());
    if (card && this.entries.available()) void this.save(card);
    this.fresh.set(true);
    this.charging.set(false);
    // Le bouton « Générer » a disparu : le clavier et le lecteur d'écran reprennent sur la carte
    setTimeout(() => this.front()?.nativeElement.focus({ preventScroll: true }));
  }

  private async save(card: RunnerCard): Promise<void> {
    try {
      await this.entries.saveRunnerCard(card);
    } catch (e) {
      this.message.set(`Carte générée, mais pas enregistrée : ${(e as Error).message}`);
    }
  }

  protected async share(): Promise<void> {
    const el = this.front()?.nativeElement;
    if (!el || this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    let file: File;
    try {
      file = new File([await snapshotPng(el)], `runstat-carte-${this.year()}.png`, { type: 'image/png' });
    } catch {
      this.message.set('Image impossible sur cet appareil : fais une capture d’écran de la carte.');
      return;
    } finally {
      this.busy.set(false);
    }
    this.message.set(await shareImage(file));
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage refusé : le choix vaut pour cette visite
  }
}
