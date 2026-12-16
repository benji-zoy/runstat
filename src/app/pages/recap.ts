import { Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { IconComponent } from '../ui/icon';
import { CountUpDirective } from '../ui/count-up';
import { DataService } from '../core/data.service';
import { PeriodService } from '../core/period.service';
import { ProfileService } from '../core/profile.service';
import { isoDay, summarize, parseDay } from '../core/stats';
import { activeDays, paceOf, runnerProfile, topN, weekStreaks } from '../core/insights';
import { defaultRecapYear, highlightBadges, rhythm, summaryRecords, weekdayCounts, yearBadges, yearDots, yearRecords } from '../core/recap-stats';
import { headlineHeight, tripFor } from '../core/equivalences';
import { clock, day, duration, km, num, pace, smart } from '../core/format';
import { canShareImage, downloadFile, snapshotPng } from '../ui/snapshot';

const MONTH_SHORT = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];
const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WEEK_LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
/** Couleur de fond de chaque carte (variables de recap.scss), dans l'ordre des diapositives */
const TONES = ['volt', 'blue', 'coral', 'violet', 'teal', 'sky', 'volt', 'amber', 'pink', 'coral', 'violet', 'blue', 'volt'];
const SLIDES = TONES.length;
/** Plein écran (téléphone) : chaque diapositive reste affichée 6 s, comme une story */
const SLIDE_MS = 6000;

/**
 * Récap annuel façon story (Year in Sport de Strava, Wrapped de Spotify) : une carte par diapositive sur un fond de
 * couleur, chacune partageable en image 1080 × 1920 (story) ou en autocollant à fond transparent (à poser sur sa photo).
 */
@Component({
  selector: 'app-recap',
  imports: [IconComponent, CountUpDirective, NgTemplateOutlet],
  template: `
    <div class="years">
      @for (y of years(); track y) {
        <button type="button" class="chip" [class.active]="year() === y" (click)="pick(y)">{{ y }}</button>
      }
    </div>

    @if (r(); as r) {
      @if (phone() && !full()) {
        <!-- Téléphone : le récap s'ouvre en plein écran, comme une story -->
        <button type="button" class="launch" data-tone="volt" (click)="open()">
          <span class="tag"><span>RUN<b>STAT</b></span><span>Récap {{ year() }}</span></span>
          <span class="launch-year display">{{ year() }}</span>
          <span class="launch-lead">{{ num(r.s.km) }} km · {{ r.s.count }} sorties · {{ r.days }} jours</span>
          <span class="play"><app-icon name="arrow" /> Voir mon récap</span>
        </button>
      } @else {
      <div #stage class="stage" [class.full]="full()" [attr.data-tone]="tones[index()]" [attr.role]="full() ? 'dialog' : null"
        [attr.aria-modal]="full() ? 'true' : null" [attr.aria-label]="'Récap ' + year()"
        (touchstart)="touchStart($event)" (touchend)="touchEnd($event)">
        <svg class="lanes" viewBox="0 0 400 400" aria-hidden="true">
          @for (l of lanes; track l) {
            <rect [attr.x]="l" [attr.y]="l" [attr.width]="400 - 2 * l" [attr.height]="400 - 2 * l" [attr.rx]="200 - l" />
          }
        </svg>
        <div class="bars" data-noexport>
          @for (s of slides; track s) {
            <span [class.done]="s < index() || (!full() && s === index())" [class.current]="full() && !paused() && s === index()"></span>
          }
        </div>
        @if (full()) {
          <button type="button" class="close" data-noexport (click)="close()" aria-label="Fermer le récap">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        }
        <button type="button" class="zone prev" data-noexport (click)="go(-1)" aria-label="Précédent"></button>
        <button type="button" class="zone next" data-noexport (click)="go(1)" aria-label="Suivant"></button>

        <article #card class="card" [attr.data-slide]="index()">
          <header class="tag"><span>RUN<b>STAT</b></span><span>Récap {{ year() }}</span></header>
          <div class="body">
          @switch (index()) {
            @case (0) {
              <p class="eyebrow">{{ name() ? name() + ', voici' : 'Voici' }} ton année en course</p>
              <p class="year display" aria-hidden="true"><span>{{ year() }}</span><span>{{ year() }}</span><span>{{ year() }}</span></p>
              <p class="cover-lead display">{{ num(r.s.km) }} km <i>·</i> {{ r.s.count }} sorties</p>
              @if (r.partial) {
                <p class="note">Arrêté au {{ fmt(r.today) }}</p>
              }
            }
            @case (1) {
              <h2 class="headline display">Tu as couru<br><em [appCountUp]="num(r.days)"></em> jours</h2>
              <p class="lead">Soit 1 jour sur {{ smart(r.ratio) }}{{ r.partial ? ' depuis le 1er janvier' : '' }}.</p>
              <div class="dots" aria-hidden="true">
                @for (m of r.dots; track $index) {
                  <span class="dlab">{{ monthLetters[$index] }}</span>
                  @for (d of m; track d.date) {
                    <span class="dot" [attr.data-l]="d.level" [class.future]="d.future"></span>
                  }
                  @for (x of pad(m.length); track x) {
                    <span></span>
                  }
                }
              </div>
              <div class="tiles three">
                <div class="tile"><b class="display">{{ r.s.count }}</b><span>sorties</span></div>
                <div class="tile"><b class="display">{{ r.rhythm.dayStreak }}</b><span>jours d'affilée max</span></div>
                <div class="tile"><b class="display">{{ r.weeks }}</b><span>semaines d'affilée</span></div>
              </div>
            }
            @case (2) {
              <h2 class="headline display">Distance<br>parcourue</h2>
              <p class="mega display"><span [appCountUp]="num(r.s.km)"></span><small>km</small></p>
              @if (r.trip.done; as t) {
                <p class="lead">De quoi relier <b>{{ t.from }}</b> à <b>{{ t.to }}</b> à vol d'oiseau{{ r.s.km / t.km >= 2 ? ', ' + smart(r.s.km / t.km) + ' fois' : '' }}.</p>
              }
              @if (r.kmDelta !== null) {
                <p class="pill" [class.up]="r.kmDelta >= 0">{{ r.kmDelta >= 0 ? '+' : '−' }}{{ num(Math.abs(r.kmDelta)) }} % par rapport à {{ r.prevYear }}</p>
              }
              <div class="tiles">
                <div class="tile"><b class="display">{{ duration(r.s.sec) }}</b><span>de course</span></div>
                <div class="tile"><b class="display">{{ num(r.s.km / Math.max(1, r.s.count), 1) }}</b><span>km par sortie</span></div>
              </div>
            }
            @case (3) {
              <h2 class="headline display"><span class="nw"><em>{{ monthNames[r.bestMonth] }}</em>,</span><br>ton mois en feu</h2>
              <div class="hbars">
                @for (m of r.months; track $index) {
                  <div class="hrow" [class.best]="$index === r.bestMonth">
                    <span class="hlab">{{ monthShort[$index] }}</span>
                    <span class="htrack"><span class="hbar" [style.width.%]="(m / r.maxMonth) * 100"></span></span>
                    <span class="hval">{{ m ? num(m) : '·' }}</span>
                  </div>
                }
              </div>
              <p class="note">km par mois · {{ km(r.months[r.bestMonth]) }} en {{ monthNames[r.bestMonth] }}</p>
            }
            @case (4) {
              <h2 class="headline display">Ta plus<br>longue sortie</h2>
              @if (r.longest; as l) {
                <p class="mega display"><span [appCountUp]="num(l.distanceKm, 1)"></span><small>km</small></p>
                <p class="lead">{{ l.name }}<br><span class="dim">{{ fmt(l.date) }} · {{ clock(l.durationSec) }}</span></p>
              }
              <div class="tiles">
                @if (r.hilliest; as h) {
                  <div class="tile"><b class="display">{{ num(h.elevGain ?? 0) }} m</b><span>la plus vallonnée : {{ h.name }}</span></div>
                }
                @if (r.rhythm.bestDay; as d) {
                  <div class="tile"><b class="display">{{ num(d.km) }} km</b><span>ta plus grosse journée, le {{ fmt(d.date) }}</span></div>
                }
              </div>
            }
            @case (5) {
              <h2 class="headline display">Tu as grimpé</h2>
              <p class="mega display"><span [appCountUp]="num(r.s.elev)"></span><small>m D+</small></p>
              <p class="lead">{{ smart(r.s.elev / r.height.value) }} fois {{ r.height.name }} {{ r.height.icon }}</p>
              <div class="tiles">
                <div class="tile"><b class="display">{{ num(r.s.elev / 330) }}</b><span>tours Eiffel 🗼</span></div>
                @if (r.height.value >= 8000) {
                  <div class="tile"><b class="display">{{ num(r.s.elev / 4806, 1) }}</b><span>fois le Mont Blanc 🏔️</span></div>
                } @else {
                  <div class="tile"><b class="display">{{ num(r.s.elev / 8849, 1) }}</b><span>Everest 🏔️</span></div>
                }
              </div>
            }
            @case (6) {
              <h2 class="headline display">Côté<br>vitesse</h2>
              <p class="mega display">{{ pace(r.s.avgPaceSec) }}<small>/km</small></p>
              <p class="lead">d'allure moyenne sur l'année</p>
              <div class="tiles">
                @if (r.fast10; as f) {
                  <div class="tile"><b class="display">{{ pace(paceOf(f)) }}</b><span>meilleure allure sur 10 km et plus</span></div>
                }
                @if (r.bestKm; as b) {
                  <div class="tile"><b class="display">{{ pace(b.bestKmSec) }}</b><span>ton kilomètre le plus rapide</span></div>
                }
                @if (r.s.avgHr) {
                  <div class="tile"><b class="display">{{ num(r.s.avgHr) }}</b><span>bpm de FC moyenne</span></div>
                }
                @if (r.rhythm.bestWeek; as w) {
                  <div class="tile"><b class="display">{{ num(w.km) }} km</b><span>ta plus grosse semaine</span></div>
                }
              </div>
            }
            @case (7) {
              @if (r.records.length) {
                @if (r.prCount) {
                  <h2 class="headline display"><em [appCountUp]="num(r.prCount)"></em> record{{ r.prCount > 1 ? 's' : '' }}<br>personnel{{ r.prCount > 1 ? 's' : '' }} battu{{ r.prCount > 1 ? 's' : '' }}</h2>
                } @else {
                  <h2 class="headline display">Tes meilleurs<br>chronos</h2>
                }
                <div class="recs">
                  @for (rec of r.records; track rec.key) {
                    <div class="rec" [class.pr]="rec.pr">
                      <span class="rec-dist display">{{ rec.label }}</span>
                      <span class="rec-time display">{{ clock(rec.time) }}</span>
                      @if (rec.pr) {
                        <span class="rec-flag">PR</span>
                      } @else {
                        <span class="rec-prev">record {{ clock(rec.previous!) }}</span>
                      }
                    </div>
                  }
                </div>
                <p class="note">Meilleurs passages de l'année · PR = record personnel battu en {{ year() }}</p>
              } @else {
                <h2 class="headline display">Pas de<br>chrono mesuré</h2>
                <p class="lead">Les records viennent des fichiers FIT de tes sorties.</p>
              }
            }
            @case (8) {
              @if (r.rhythm.favDay; as d) {
                <h2 class="headline display"><span class="nw">Le <em>{{ d.name.toLowerCase() }}</em>,</span><br>c'est sacré</h2>
                <p class="lead">{{ d.count }} sorties ce jour-là{{ r.rhythm.slot ? ', surtout ' + r.rhythm.slot.label : '' }}.</p>
              }
              <div class="vbars" aria-hidden="true">
                @for (c of r.weekdays; track $index) {
                  <div class="vcol" [class.best]="c === r.maxWeekday">
                    <span class="vval">{{ c }}</span>
                    <span class="vbar" [style.height.%]="(c / r.maxWeekday) * 100"></span>
                    <span class="vlab">{{ weekLetters[$index] }}</span>
                  </div>
                }
              </div>
            }
            @case (9) {
              <h2 class="headline display">En calories,<br>ça donne…</h2>
              <p class="mega display"><span [appCountUp]="num(r.s.calories / 850)"></span> <span class="emoji">🍕</span></p>
              <p class="lead">pizzas margherita entières</p>
              <div class="tiles three">
                <div class="tile"><b class="display">{{ big(r.s.calories / 280) }}</b><span>chocolatines 🥐</span></div>
                <div class="tile"><b class="display">{{ big(r.s.km / 0.00065) }}</b><span>baguettes bout à bout 🥖</span></div>
                <div class="tile"><b class="display">{{ num(r.s.sec / 60 / 194) }}</b><span>fois Titanic 🎬</span></div>
              </div>
            }
            @case (10) {
              <p class="eyebrow">Cette année, tu étais</p>
              <svg class="persona" viewBox="0 0 200 200" aria-hidden="true">
                <path class="p1" d="M100 100 L100 10 A90 90 0 0 0 10 100 Z" />
                <path class="p2" d="M110 100 L200 100 A90 90 0 0 0 110 10 Z" />
                <path class="p3" d="M100 110 L10 110 A90 90 0 0 0 100 200 Z" />
                <circle class="p4" cx="150" cy="155" r="42" />
              </svg>
              <h2 class="headline display persona-title"><em>{{ r.profile.title }}</em></h2>
              <ul class="traits">
                @for (t of r.profile.traits; track t) {
                  <li>{{ t }}</li>
                }
              </ul>
            }
            @case (11) {
              @if (r.badges.length) {
                <h2 class="headline display"><em [appCountUp]="num(r.badges.length)"></em> badge{{ r.badges.length > 1 ? 's' : '' }}<br>remporté{{ r.badges.length > 1 ? 's' : '' }}</h2>
                @if (r.newBadges) {
                  <p class="lead">dont <b>{{ r.newBadges }} pour la première fois</b>.</p>
                }
                <div class="medals">
                  @for (b of r.topBadges; track b.badge.id) {
                    <div class="medal" [class.new]="b.isNew">
                      <ng-container *ngTemplateOutlet="medal; context: { $implicit: b }" />
                      <span class="m-name">{{ b.badge.name }}</span>
                      <span class="m-desc">{{ b.badge.description }}</span>
                      @if (b.isNew) {
                        <span class="m-new">Nouveau</span>
                      }
                    </div>
                  }
                </div>
                @if (r.badges.length > r.topBadges.length) {
                  <p class="note">Et {{ r.badges.length - r.topBadges.length }} autre{{ r.badges.length - r.topBadges.length > 1 ? 's' : '' }} cette année</p>
                }
              } @else {
                <h2 class="headline display">Pas de<br>badge</h2>
                <p class="lead">L'an prochain, ils sont pour toi.</p>
              }
            }
            @case (12) {
              <div class="who">
                <span class="avatar display">{{ initial() }}</span>
                <span><b>{{ name() || 'Mon année ' + year() }}</b><span class="dim">{{ name() ? 'Mon année ' + year() : 'En course à pied' }}{{ r.partial ? ' · au ' + fmt(r.today) : '' }}</span></span>
              </div>
              <div class="tiles summary">
                <div class="tile"><b class="display">{{ num(r.s.km) }}</b><span>km</span></div>
                <div class="tile"><b class="display">{{ r.s.count }}</b><span>sorties</span></div>
                <div class="tile"><b class="display">{{ num(r.s.sec / 3600) }}</b><span>heures</span></div>
                <div class="tile"><b class="display">{{ num(r.s.elev) }}</b><span>m D+</span></div>
                <div class="tile"><b class="display">{{ r.days }}</b><span>jours</span></div>
                <div class="tile"><b class="display">{{ r.longest ? num(r.longest.distanceKm, 1) : '–' }}</b><span>km au plus long</span></div>
              </div>
              @if (r.sumRecords.length) {
                <p class="eyebrow">Record{{ r.sumRecords.length > 1 ? 's' : '' }} personnel{{ r.sumRecords.length > 1 ? 's' : '' }} battu{{ r.sumRecords.length > 1 ? 's' : '' }}</p>
                <div class="sum-recs">
                  @for (rec of r.sumRecords; track rec.key) {
                    <span class="sum-rec"><b>{{ rec.label }}</b> {{ clock(rec.time) }}</span>
                  }
                </div>
              }
              @if (r.badges.length) {
                <p class="eyebrow">{{ r.badges.length }} badge{{ r.badges.length > 1 ? 's' : '' }}{{ r.newBadges ? ' · ' + r.newBadges + ' nouveau' + (r.newBadges > 1 ? 'x' : '') : '' }}</p>
                <div class="sum-badges">
                  @for (b of r.topBadges.slice(0, 4); track b.badge.id) {
                    <span class="sum-badge"><ng-container *ngTemplateOutlet="medal; context: { $implicit: b }" />{{ b.badge.name }}</span>
                  }
                </div>
              }
            }
          }
          </div>
          @if (index() === 5) {
            <svg class="ridge" viewBox="0 0 300 90" preserveAspectRatio="none" aria-hidden="true">
              <path class="far" d="M0 90 L0 60 L40 38 L70 52 L115 18 L150 44 L190 26 L230 50 L265 34 L300 48 L300 90 Z" />
              <path class="near" d="M0 90 L0 74 L50 58 L85 70 L130 44 L175 66 L215 52 L260 70 L300 60 L300 90 Z" />
            </svg>
          }
          <footer class="foot"><span>{{ index() + 1 }}/{{ slides.length }}</span><span>runstat</span></footer>
        </article>

        <div class="share" data-noexport>
          <button type="button" class="btn-share" (click)="share('story')" [disabled]="busy()">
            <app-icon name="share" /> {{ busy() === 'story' ? 'Préparation…' : 'Partager' }}
          </button>
          <button type="button" class="btn-share ghost" (click)="share('sticker')" [disabled]="busy()"
            title="Carte seule, fond transparent : à poser sur ta photo en story">
            {{ busy() === 'sticker' ? 'Préparation…' : 'Autocollant' }}
          </button>
        </div>
      </div>
      @if (message(); as m) {
        <p class="msg" role="status">{{ m }}</p>
      }
      @if (!full()) {
        <p class="hint">← → ou clic à gauche / à droite pour naviguer · « Partager » enregistre la carte en image</p>
      }
      }
    }

    <!-- Badge façon écusson : hexagone à double bord, deux rubans, icône au centre ; plein si obtenu pour la première fois -->
    <ng-template #medal let-b>
        <span class="m-badge" [class.new]="b.isNew">
          <svg viewBox="0 0 100 118" aria-hidden="true">
            <path class="m-tail" d="M30 70 L19 116 L34 108 L43 118 L51 84 Z" />
            <path class="m-tail" d="M70 70 L81 116 L66 108 L57 118 L49 84 Z" />
            <polygon class="m-rim" points="50,2 93,27 93,77 50,102 7,77 7,27" />
            <polygon class="m-face" points="50,11 85,31.5 85,72.5 50,93 15,72.5 15,31.5" />
          </svg>
          <span class="m-glyph"><app-icon [name]="b.badge.icon" /></span>
          @if (b.times > 1) {
            <i class="m-times">×{{ b.times }}</i>
          }
        </span>
    </ng-template>
  `,
  styleUrls: ['./recap.scss', './recap-card.scss'],
})
export class RecapPage {
  private readonly store = inject(DataService);
  private readonly ps = inject(PeriodService);
  private readonly profile = inject(ProfileService);

  protected readonly Math = Math;
  protected readonly num = num;
  protected readonly km = km;
  protected readonly pace = pace;
  protected readonly clock = clock;
  protected readonly smart = smart;
  protected readonly duration = duration;
  protected readonly paceOf = paceOf;
  protected readonly monthLetters = MONTH_LETTERS;
  protected readonly monthShort = MONTH_SHORT;
  protected readonly monthNames = MONTH_NAMES;
  protected readonly weekLetters = WEEK_LETTERS;
  protected readonly tones = TONES;
  protected readonly slides = Array.from({ length: SLIDES }, (_, i) => i);
  protected readonly lanes = [8, 40, 72, 104, 136];
  protected readonly name = computed(() => this.profile.name().split(' ')[0]);
  protected readonly initial = this.profile.initial;
  protected fmt = (iso: string) => day(parseDay(iso));
  /** Grand nombre en court : « 3,3 M » plutôt que « 3 283 800 » */
  protected big = (n: number) => (n >= 1e6 ? `${num(n / 1e6, 1)} M` : num(n));
  /** Cases vides en fin de ligne du calendrier en points (mois de moins de 31 jours) */
  protected pad = (n: number) => Array.from({ length: 31 - n }, (_, i) => i);

  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');

  protected readonly years = computed(() =>
    [...new Set(this.store.activities().map((a) => Number(a.date.slice(0, 4))))].sort((a, b) => b - a),
  );
  private readonly picked = signal<number | null>(null);
  /** Par défaut : l'année en cours en décembre, sinon la dernière année complète (`defaultRecapYear`) */
  protected readonly year = computed(() => this.picked() ?? defaultRecapYear(this.years(), this.ps.today));
  protected readonly index = signal(0);

  protected readonly r = computed(() => {
    const y = this.year();
    if (!y) return null;
    const all = this.store.activities();
    const acts = all.filter((a) => a.date.startsWith(String(y)));
    if (!acts.length) return null;
    const today = this.ps.today;
    const s = summarize(acts);
    const months = new Array(12).fill(0);
    for (const a of acts) months[Number(a.date.slice(5, 7)) - 1] += a.distanceKm;
    const prevKm = all.filter((a) => a.date.startsWith(String(y - 1))).reduce((t, a) => t + a.distanceKm, 0);
    const records = yearRecords(all, y);
    // Contexte des badges : objectifs (courses déclarées), tracés (Tourniquet, chargés par le constructeur)
    const badges = yearBadges(all, y, { goals: this.store.data()?.goals ?? [], routes: this.store.routes() });
    const partial = y === today.getFullYear();
    const yearStart = new Date(y, 0, 1);
    const elapsed = partial
      ? Math.round((today.getTime() - yearStart.getTime()) / 86_400_000) + 1
      : Math.round((new Date(y + 1, 0, 1).getTime() - yearStart.getTime()) / 86_400_000);
    const days = activeDays(acts);
    const weekdays = weekdayCounts(acts);
    return {
      s,
      prevYear: y - 1,
      partial,
      today: isoDay(today),
      days,
      ratio: elapsed / Math.max(1, days),
      weeks: weekStreaks(acts, new Date(y, 11, 31)).longest,
      trip: tripFor(s.km, this.store.data()?.athlete?.homeCity),
      kmDelta: prevKm > 0 ? ((s.km - prevKm) / prevKm) * 100 : null,
      rhythm: rhythm(acts),
      weekdays,
      maxWeekday: Math.max(1, ...weekdays),
      dots: yearDots(acts, y, today),
      months,
      maxMonth: Math.max(1, ...months),
      bestMonth: months.indexOf(Math.max(...months)),
      longest: topN(acts, (a) => a.distanceKm, 1)[0] ?? null,
      hilliest: topN(acts, (a) => a.elevGain ?? null, 1)[0] ?? null,
      height: headlineHeight(s.elev),
      profile: runnerProfile(acts),
      fast10: topN(acts, (a) => (a.distanceKm >= 10 && a.kind !== 'indoor' ? -paceOf(a) : null), 1)[0] ?? null,
      bestKm: topN(acts, (a) => (a.bestKmSec ? -a.bestKmSec : null), 1)[0] ?? null,
      records,
      prCount: records.filter((x) => x.pr).length,
      sumRecords: summaryRecords(records),
      badges,
      newBadges: badges.filter((b) => b.isNew).length,
      topBadges: highlightBadges(badges),
    };
  });

  /** Téléphone : récap en plein écran */
  protected readonly phone = signal(matchMedia('(max-width: 600px)').matches);
  protected readonly full = signal(false);
  /** Avance automatique suspendue (partage en cours ou fait) */
  protected readonly paused = signal(false);
  protected readonly busy = signal<'story' | 'sticker' | null>(null);
  protected readonly message = signal<string | null>(null);
  /** Image déjà prête : si le téléphone refuse le partage après la préparation, le toucher suivant la partage aussitôt */
  private ready: { key: string; file: File } | null = null;
  private touch: { x: number; y: number } | null = null;

  constructor() {
    // Traces GPS : badge Tourniquet (tours de piste) parmi les badges de l'année
    this.store.loadRoutes();
    const media = matchMedia('(max-width: 600px)');
    const onMedia = (e: MediaQueryListEvent) => this.phone.set(e.matches);
    media.addEventListener('change', onMedia);
    // Avance automatique en plein écran ; un toucher relance le minuteur de la diapositive affichée
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      clearTimeout(timer);
      const i = this.index();
      if (this.full() && !this.paused() && i < SLIDES - 1) timer = setTimeout(() => this.index.set(i + 1), SLIDE_MS);
    });
    // Message de partage effacé en changeant de carte
    effect(() => {
      this.index();
      this.year();
      this.message.set(null);
    });
    // Pas de défilement de la page derrière la story
    effect(() => {
      document.body.style.overflow = this.full() ? 'hidden' : '';
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      media.removeEventListener('change', onMedia);
      document.body.style.overflow = '';
    });
  }

  protected pick(y: number): void {
    this.picked.set(y);
    this.index.set(0);
  }

  protected go(step: number): void {
    this.index.set(Math.min(SLIDES - 1, Math.max(0, this.index() + step)));
  }

  protected open(): void {
    this.index.set(0);
    this.paused.set(false);
    this.full.set(true);
  }

  protected close(): void {
    this.full.set(false);
  }

  /**
   * Carte en image : `story` = fond et carte (1080 px de large, format story), `sticker` = carte seule à fond
   * transparent. Feuille de partage du téléphone s'il sait partager une image, sinon téléchargement.
   */
  protected async share(kind: 'story' | 'sticker'): Promise<void> {
    const el = (kind === 'story' ? this.stage() : this.card())?.nativeElement;
    if (!el || this.busy()) return;
    this.paused.set(true);
    const key = `${this.year()}-${this.index()}-${kind}`;
    const name = `runstat-${this.year()}-${String(this.index() + 1).padStart(2, '0')}${kind === 'sticker' ? '-autocollant' : ''}.png`;
    let file = this.ready?.key === key ? this.ready.file : null;
    if (!file) {
      this.busy.set(kind);
      try {
        // Laisse finir les chiffres qui défilent et les entrées animées avant la copie
        await new Promise((r) => setTimeout(r, 50));
        file = new File([await snapshotPng(el, kind === 'story' ? 1080 : 900)], name, { type: 'image/png' });
        this.ready = { key, file };
      } catch {
        this.message.set('Image impossible sur cet appareil : fais une capture d\'écran de la carte.');
        return;
      } finally {
        this.busy.set(null);
      }
    }
    if (canShareImage(file)) {
      try {
        await navigator.share({ files: [file] });
        this.message.set(null);
      } catch (e) {
        const err = e as Error;
        if (err?.name === 'NotAllowedError') this.message.set('Image prête : touche encore « Partager ».');
        else if (err?.name !== 'AbortError') this.message.set('Partage refusé par le téléphone : l\'image est téléchargée.');
        if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') downloadFile(file);
      }
    } else {
      downloadFile(file);
      this.message.set(`${name} téléchargée${kind === 'sticker' ? ' : pose-la sur ta photo en story' : ''}.`);
    }
  }

  /** Glisser vers le bas : fermer ; vers la gauche ou la droite : diapositive suivante ou précédente */
  protected touchStart(e: TouchEvent): void {
    const t = e.changedTouches[0];
    this.touch = { x: t.clientX, y: t.clientY };
  }

  protected touchEnd(e: TouchEvent): void {
    if (!this.touch || !this.full()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - this.touch.x, dy = t.clientY - this.touch.y;
    this.touch = null;
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
      this.close();
      e.preventDefault();
    } else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      this.go(dx < 0 ? 1 : -1);
      e.preventDefault();
    }
  }

  @HostListener('document:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight') this.go(1);
    if (e.key === 'ArrowLeft') this.go(-1);
    if (e.key === 'Escape' && this.full()) this.close();
  }
}
