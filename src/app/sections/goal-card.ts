import { Component, computed, input } from '@angular/core';
import { ChartConfiguration } from 'chart.js';
import { GoalEvaluation, Tone, confidenceNote, confidenceText, oddsWords, targetVerdict } from '../core/goals';
import { courseProfile } from '../core/course';
import { clock, fixed, num, pace } from '../core/format';
import { parseDay } from '../core/stats';
import { ChartComponent } from '../ui/chart';
import { IconComponent } from '../ui/icon';
import { C, alpha } from '../ui/palette';

const TONE: Record<string, string> = { good: 'var(--good)', neutral: 'var(--series-1)', warning: 'var(--warning)', serious: 'var(--serious)' };

/** Partie de la fiche d'un objectif (Courses › objectif) */
export type GoalPart = 'chrono' | 'origine' | 'strategie' | 'preparation' | 'leviers';

/**
 * Une partie de la fiche d'un objectif : confiance et niveau projeté au jour J, d'où vient le chrono (niveau d'aujourd'hui,
 * entraînement à venir, ajustements, courses de référence, modèles), stratégie, préparation ou leviers.
 */

@Component({
  selector: 'app-goal-card',
  imports: [ChartComponent, IconComponent],
  template: `
    @let e = ev();
    @let g = e.goal;
    <section class="goal" [class.card]="framed()">
      @if (part() === 'chrono') {
      <div class="top">
        <div class="gauge" [style.--tone]="tone(e)">
          @if (e.probability !== null) {
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" class="track" />
            <circle cx="60" cy="60" r="52" class="value" [attr.stroke-dasharray]="dash(e.index)" />
          </svg>
          <div class="gauge-text">
            <span class="display big"><span>{{ e.index }}</span><small>%</small></span>
            <span class="verdict">{{ e.verdict.label }}</span>
          </div>
          } @else {
            <span class="display word">{{ e.verdict.label }}</span>
            <span class="muted">{{ confidenceNote(e) }}</span>
          }
          <p class="gauge-caption">
            @if (g.targetSec) {
              <b>Confiance</b> : {{ odds(e.probability!) }} de faire <b>{{ clock(g.targetSec) }}</b> ({{ pace(g.targetSec / g.distanceKm) }} /km)
            } @else if (g.cutoffSec) {
              <b>Confiance</b> : {{ odds(e.probability!) }} d'arriver avant la barrière de <b>{{ clock(g.cutoffSec) }}</b>
            } @else {
              Ta <b>préparation</b> pour finir
            }
            <br /><span class="scen">{{ scenario(e) }}</span>
          </p>
          @if (e.withoutPlan; as w) {
            <p class="plan-value">Sans le plan : <b>{{ confidenceText(w) }}</b>&ngsp;
              <span class="muted">· si tu continues comme ces 4 dernières semaines</span></p>
          }
          @if (e.stretchProbability !== null) {
            <p class="target" [style.--tone]="toneOf(targetVerdict(e.stretchProbability).tone)">
              Sous <b>{{ clock(g.stretchSec!) }}</b> · <span class="tv">{{ odds(e.stretchProbability) }}</span>
            </p>
          }
        </div>

        <div class="prediction">
          <span class="label">Ton niveau le jour J</span>
          <span class="display pred">{{ clock(e.predicted) }}</span>
          <span class="muted">{{ pace(e.predicted / g.distanceKm) }} /km · une chance sur deux de faire mieux ·
            aujourd'hui {{ clock(e.base) }}@if (Math.abs(e.projection.factor - 1) >= 0.0005) {, entraînement d'ici l'affûtage {{ signedPct(e.projection.factor - 1) }}}</span>
          <div class="marks">
            <span><b>{{ clock(e.safe) }}</b> 8 chances sur 10</span>
            <span><b>{{ clock(e.bold) }}</b> 1 chance sur 4</span>
          </div>
          <app-chart [config]="chart()" style="--chart-h: 170px" />
        </div>
      </div>
      }

      @if (part() === 'origine') {
      <div class="table-wrap">
        <table class="cascade">
          <tbody>
            <tr>
              <td class="wrap">Ton niveau aujourd'hui <small class="muted note-block">consensus de {{ e.models.length }} modèle{{ e.models.length > 1 ? 's' : '' }}, détail plus bas</small></td>
              <td class="num"></td>
              <td class="num">{{ clock(e.base) }}</td>
            </tr>
            <tr>
              <td class="wrap">Entraînement d'ici l'affûtage <small class="muted note-block">{{ e.projection.note }}</small></td>
              <td class="num" [class.better]="e.projection.factor < 0.9995" [class.slower]="e.projection.factor > 1.0005">{{ Math.abs(e.projection.factor - 1) < 0.0005 ? 'neutre' : signedPct(e.projection.factor - 1) }}</td>
              <td class="num">{{ clock(e.base * e.projection.factor) }}</td>
            </tr>
            @for (a of e.adjustments; track a.label; let i = $index) {
              <tr>
                <td class="wrap">{{ a.label }} <small class="muted note-block">{{ a.note }}</small></td>
                <td class="num" [class.slower]="a.pct > 0.05" [class.better]="a.pct < -0.05">{{ Math.abs(a.pct) > 0.05 ? signedPct(a.pct / 100) : 'neutre' }}</td>
                <td class="num">{{ clock(cumul(e, i)) }}</td>
              </tr>
            }
            <tr class="total">
              <td>Ton niveau le jour J</td>
              <td class="num"></td>
              <td class="num">{{ clock(e.predicted) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      @if (!e.adjustments.length) {
        <p class="muted small">Fraîcheur, récupération et météo comptent dans les 3 semaines précédant la course (météo : 15 jours avant).</p>
      }
      @if (e.raceRefs.length) {
        <h4>{{ g.kind === 'trail' ? 'Tes trails les plus proches' : 'Tes courses sur la distance' }} <small class="muted">· prises en compte dans les modèles</small></h4>
        <div class="table-wrap">
          <table class="refs">
            <thead>
              <tr>
                <th>Course</th>
                <th class="num">Temps</th>
                <th class="num">{{ g.kind === 'trail' ? 'Par km éq. plat' : 'Allure' }}</th>
                <th class="num">FC</th>
                <th class="num">Météo</th>
                @if (g.kind === 'road') {
                  <th class="num">2e moitié</th>
                  @if (g.targetSec) {
                    <th class="num">Objectif</th>
                  }
                }
              </tr>
            </thead>
            <tbody>
              @for (r of e.raceRefs; track r.activity.id) {
                <tr>
                  <td>{{ r.activity.name }} <small class="muted">· {{ shortDate(r.activity.date) }}</small></td>
                  <td class="num">{{ clock(r.activity.durationSec) }}</td>
                  <td class="num">{{ pace(r.pace) }}</td>
                  <td class="num">{{ r.activity.avgHr ?? '–' }}@if (r.hrPct) {<small class="muted"> · {{ round(r.hrPct * 100) }} %</small>}</td>
                  <td class="num">{{ r.activity.weather ? round(r.activity.weather.temp) + ' °C' : '–' }}</td>
                  @if (g.kind === 'road') {
                    <td class="num">{{ r.splitDiff === null ? '–' : (r.splitDiff >= 0 ? '+' : '−') + num(Math.abs(r.splitDiff)) + ' s/km' }}</td>
                    @if (g.targetSec) {
                      @let gap = r.activity.durationSec - g.targetSec;
                      <td class="num" [class.faster]="gap > 0">{{ gap > 0 ? '−' + clock(gap) : 'déjà fait' }}</td>
                    }
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (e.progression; as p) {
        <div class="progression">
          <p class="prog-head">
            <b>Ton niveau projeté depuis {{ p.reference.name }}</b>
            <span class="muted">· la course donne la base, l'entraînement fait depuis la projette à aujourd'hui</span>
          </p>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th></th>
                  <th class="num">8 sem. avant</th>
                  <th class="num">8 dernières sem.</th>
                  <th class="num">Effet sur le temps</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Chrono de base <small class="muted">· sans la chaleur du jour</small></td>
                  <td class="num">{{ clock(p.reference.durationSec) }}</td>
                  <td></td>
                  <td class="num">{{ clock(p.neutral) }}</td>
                </tr>
                @for (r of p.rows; track r.label) {
                  <tr [class.ctx]="r.factor === null">
                    <td class="wrap">{{ r.label }} <small class="muted">· {{ r.note }}</small></td>
                    <td class="num">{{ r.before }}</td>
                    <td class="num">{{ r.now }}</td>
                    <td class="num" [class.better]="r.factor !== null && r.factor < 0.995">{{ r.factor === null ? 'contexte' : signedPct(r.factor - 1) }}</td>
                  </tr>
                }
                <tr class="total">
                  <td class="wrap">Niveau projeté <small class="muted">· volume × moyenne de l'allure et de l'efficacité (deux mesures du même progrès){{ p.factor === 0.9 || p.factor === 1.1 ? ', plafonné à ±10 %' : '' }}</small></td>
                  <td></td>
                  <td class="num">{{ signedPct(p.factor - 1) }}</td>
                  <td class="num">{{ clock(p.projected) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      }

      }

      @if (part() === 'strategie') {
      @if (profileChart(); as pc) {
        <app-chart [config]="pc" style="--chart-h: 150px" />
      }
      <div class="pacing" [class.stack]="g.kind === 'trail' && e.plan.fromGpx">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tronçon</th>
                @if (g.targetSec) {
                  <th class="num">Objectif</th>
                }
                <th class="num">Probable</th>
              </tr>
            </thead>
            <tbody>
              @for (s of e.plan.segments; track s.label) {
                <tr>
                  <td class="wrap">
                    <b>{{ s.label }}</b><small class="muted seg-km">km {{ num(s.from, 1) }} → {{ num(s.to, 1) }}@if (s.gain !== undefined) { · +{{ num(s.gain) }} / −{{ num(s.loss ?? 0) }} m}</small>
                    <small class="muted tip">{{ s.tip }}</small>
                  </td>
                  @if (s.target !== null) {
                    <td class="num">@if (s.targetSec != null) {{{ hm(s.targetSec) }}<br /><small class="muted">{{ pace(s.target) }} /km</small>} @else {{{ pace(s.target) }} /km}</td>
                  }
                  <td class="num">@if (s.realisticSec != null) {{{ hm(s.realisticSec) }}<br /><small class="muted">{{ pace(s.realistic) }} /km</small>} @else {{{ pace(s.realistic) }} /km}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Passage</th>
                @if (g.targetSec) {
                  <th class="num">{{ clock(g.targetSec) }}</th>
                }
                <th class="num">{{ clock(e.predicted) }}</th>
              </tr>
            </thead>
            <tbody>
              @for (c of e.plan.checkpoints; track c.km) {
                <tr>
                  <td class="wrap">{{ $last ? 'Arrivée' : c.name ?? 'km ' + num(c.km) }}@if (c.name && !$last) {<small class="muted"> · km {{ num(c.km, 1) }}</small>}@if (c.cutoffSec) {<small class="muted"> · barrière {{ e.plan.startMin !== null ? hourOf(e.plan.startMin, c.cutoffSec) : clock(c.cutoffSec) }}</small>}</td>
                  @if (c.target !== null) {
                    <td class="num">{{ clock(c.target) }}@if (e.plan.startMin !== null) {<br /><small class="muted">{{ hourOf(e.plan.startMin, c.target) }}</small>}</td>
                  }
                  <td class="num">{{ clock(c.realistic) }}@if (e.plan.startMin !== null) {<br /><small class="muted">{{ hourOf(e.plan.startMin, c.realistic) }}</small>}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
      @if (e.plan.watch; as w) {
        <p class="watch">
          ⌚ Ta montre mesure environ <b>{{ fixed(w.drift * 100, 1) }} %</b> de trop sur la distance ({{ w.from }}). En croisière, l'allure affichée
          doit donc être <b>{{ pace(w.shown) }} /km</b> pour {{ pace(w.actual) }} /km réels.
          Fie-toi plutôt aux panneaux kilométriques.
        </p>
      } @else if (e.plan.fromGpx) {
        <p class="muted small">
          Temps de passage calés sur le profil du tracé : chaque tronçon au coût de sa pente pour toi,
          @if (g.kind === 'trail') {
            avec ton usure, la nuit et les arrêts aux points de passage.
          } @else {
            avec le plan d’allure.
          }
          Compare-les aux barrières horaires.
        </p>
      } @else if (g.kind === 'trail') {
        <p class="muted small">Temps de passage indicatifs, dénivelé réparti uniformément : importe le GPX de la course (Modifier l'objectif) pour les caler sur le vrai profil et ses ravitaillements.</p>
      }

      <div class="blocks">
        @for (b of e.plan.blocks; track b.title) {
          <div class="block">
            <h5>{{ b.title }}</h5>
            <ul>
              @for (i of b.items; track $index) {
                <li>{{ i }}</li>
              }
            </ul>
          </div>
        }
      </div>

      }

      @if (part() === 'origine') {
          <h4>Les modèles <small class="muted">· ton niveau aujourd'hui</small></h4>
          <div class="table-wrap">
            <table>
              <tbody>
                @for (m of e.models; track $index) {
                  <tr>
                    <td>{{ m.label }}@if (m.weight < 1) {<small class="muted"> · poids {{ fixed(m.weight, 2) }}</small>}<small class="muted note-inline">{{ m.note }}</small></td>
                    <td class="num">{{ clock(m.seconds) }}</td>
                    <td class="wrap small muted note">{{ m.note }}</td>
                  </tr>
                }
                <tr class="total">
                  <td>Consensus</td>
                  <td class="num">{{ clock(e.base) }}</td>
                  <td class="wrap small muted note">moyenne géométrique pondérée</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="muted small">
            Incertitude ±{{ fixed(e.sigma * 100, 1) }} % (un écart-type) : modèles {{ fixed(e.uncertainty.models * 100, 1) }} %,
            jour de course {{ fixed(e.uncertainty.day * 100, 1) }} %@if (e.uncertainty.extrapolation > 0.001) {, au-delà de ta plus longue sortie {{ fixed(e.uncertainty.extrapolation * 100, 1) }} %}@if (e.uncertainty.projection > 0.001) {, projection jusqu'à l'affûtage {{ fixed(e.uncertainty.projection * 100, 1) }} %}.
          </p>
          <details class="method">
            <summary>Méthode</summary>
            <p>{{ e.method }}</p>
            @if (g.kind === 'trail' && e.course.terrain.points.length) {
              <p>
                Ta courbe de pente ({{ e.course.terrain.trail ? 'trails' : 'toutes sorties' }}, {{ num(e.course.terrain.hours) }} h de FIT sur un an, à FC égale) :
                @for (pt of e.course.terrain.points; track pt.grade) {
                  {{ signedGrade(pt.grade) }} ×{{ fixed(pt.cost, 2) }}{{ $last ? '.' : ',' }}
                }
                Repère commun : Minetti en montée, GAP révisé de Strava en descente (le gain plafonne vers −9 %).
                @if (e.course.terrain.surface; as sf) {
                  Sur les sentiers, tu es {{ fixed((sf - 1) * 100, 0) }} % plus lent que sur route à FC égale.
                }
              </p>
            }
            <p>Ton niveau le jour J est le chrono médian : une chance sur deux de faire mieux. Il part de ton niveau d'aujourd'hui (les modèles), projeté avec l'entraînement d'ici l'affûtage (ton plan, sinon ce que tu fais ces 4 dernières semaines ; l'allure d'entraînement y vient de la composition des séances, chacune à ton allure habituelle pour sa nature, pour qu'une séance de côtes ou un footing lent ne la fasse pas varier), puis ajusté (profil, fraîcheur, météo, préparation spécifique). La confiance est la probabilité de passer sous le chrono visé : loi log-normale centrée sur ce niveau. Viser pile ce chrono donne donc 50 %, un objectif « à ton niveau » qui demande une bonne journée. 70 % et plus : avec de la marge ; 30 à 70 % : à ton niveau ; 10 à 30 % : au-delà de ton niveau ; moins de 10 % : hors de portée.</p>
            <p>Pour finir avec une barrière horaire, c'est la même loi : tes chances d'arriver avant elle. Ce calcul ignore les abandons (blessure, estomac, chute) et les barrières intermédiaires. Sans barrière, RunStat dit où en est ta préparation, sans pourcentage.</p>
          </details>
      }

      @if (part() === 'preparation') {
      <p class="lead">L'entraînement qu'on attend pour cet objectif{{ e.demand.label ? ' (' + e.demand.label + ')' : '' }}.
        @if (e.projection.scenario === 'taper') {
          Affûtage : tout est mesuré à son début, le {{ dayLabel(e.projection.taperStart) }}.
        } @else if (e.plannedPrep) {
          Ton plan dit où tu en seras au début de l'affûtage.
        } @else {
          Sans plan qui couvre la préparation, la confiance compte ces critères tels qu'aujourd'hui.
        }
      </p>
      <div class="ready">
        @for (r of e.readiness; track r.label) {
          <div class="ready-row">
            <span class="ready-label">{{ r.label }}@if (status(e, r); as st) { <small class="st" [attr.data-tone]="st.tone">{{ st.label }}</small>}</span>
            <div class="bar" [title]="'Objectif : ' + r.target">
              <span class="proj" [style.width.%]="(e.plannedPrep ? r.projected : r.reachable ?? r.projected) * 100"></span>
              <span class="now" [style.width.%]="r.score * 100" [attr.data-tone]="r.score >= 0.95 ? 'good' : r.score >= 0.6 ? 'warning' : 'serious'"></span>
            </div>
            <span class="ready-value">{{ r.value }} <small class="muted">/ {{ r.target }}</small></span>
            @if (r.planned) {
              <small class="planned">au calendrier : {{ r.planned }}</small>
            }
          </div>
        }
        @if (e.projection.scenario !== 'taper' && (e.daysLeft > 21 || e.plannedPrep)) {
          <p class="muted legend"><span class="sw now"></span> aujourd'hui <span class="sw proj"></span>
            @if (e.plannedPrep) { avec les séances prévues, au début de l’affûtage } @else { atteignable avant l’affûtage en suivant les conseils }</p>
        }
      </div>
      <details class="method">
        <summary>Comment la préparation pèse sur la confiance</summary>
        <p>Chaque critère répond à une question : <b>as-tu fait (ou feras-tu d'ici l'affûtage) l'entraînement qu'on attend pour cet objectif ?</b>
          Il est noté de 0 à 100 % de sa cible, plafonné à 100 % : dépasser une cible ne compense pas un critère en retard.</p>
        <p>La préparation ne fait pas une note à part : elle entre dans ton niveau le jour J, donc dans la confiance. Le <b>volume</b> passe
          par le modèle de Tanda (8 semaines avant l'affûtage face aux 8 dernières, ±5 % au plus) ; les autres critères forment la
          <b>préparation spécifique</b>, qui ralentit ton niveau de 4 % × ce qui manque (1 % à 75 %, rien quand tout est fait). Avec un plan qui va jusqu'à
          l'affûtage, c'est ce qu'il prévoit qui compte ; sans plan, ce que tu fais aujourd'hui (« si tu continues comme maintenant »).
          Objectif « finir » sans barrière horaire : le mot affiché vient de la moyenne pondérée des critères, au début de l'affûtage.</p>
        <p>Pendant l'affûtage, les critères sont mesurés à son début : la baisse voulue du volume et de l'intensité ne les fait pas baisser.</p>
        @if (g.targetSec) {
          <p>L'ambition pèse sur les cibles : exigence = (chrono probable ÷ chrono visé)⁵, entre 0,75 et 1,5
            (ici {{ fixed(e.demand.factor, 2) }}). D'après Tanda, doubler le volume ne fait gagner qu'environ 6 % : viser 5 % plus
            vite que son niveau demande donc nettement plus. Le volume et les repères des qualités sont multipliés par l'exigence.
            Expérience, tenue en fin de sortie longue, régularité et récupération ne dépendent pas du chrono visé.</p>
        } @else {
          <p>Objectif « finir » : cibles allégées (exigence 0,97 → × {{ fixed(e.demand.factor, 2) }}).</p>
        }
        <p>Les <b>qualités</b> (seuil, VO₂max, durabilité, spécifique, montée, descente, économie) viennent de ce que chaque sortie a
          travaillé (détail sur sa fiche) : une mémoire qui s'efface, de moitié en 15 à 29 jours selon la qualité, face à un repère par
          semaine propre à la course ; chacune pèse son poids dans la course (Comprendre › Quelles qualités je travaille ?). La base
          aérobie n'y figure pas : le volume la dit déjà.</p>
        <p>Seul ce que ton calendrier dit vraiment est projeté : les volumes et durées, et le travail lu dans les
          étapes d'un plan importé (minutes au seuil, à la VMA, à l'allure visée, lignes droites ; côtes d'après le
          nom). Une séance sans étapes vaut ce que valent d'habitude tes séances de même nature, et le dénivelé, jamais écrit, aussi.
          Sans plan, la barre claire montre ce qui est atteignable en tenant chaque repère d'ici l'affûtage (volume +10 % par semaine au
          plus) : ce sont les leviers.</p>
        <dl class="crit">
          @for (r of e.readiness; track r.label) {
            @if (r.explain) {
              <dt>{{ r.label }} <small class="muted">· poids {{ r.weight }}</small></dt>
              <dd>{{ r.explain }}</dd>
            }
          }
        </dl>
      </details>
      @if (e.calendar?.sessions?.length) {
        <details class="method calendar">
          <summary>Séances prévues d'ici la course ({{ e.calendar!.sessions.length }})</summary>
          <table class="tbl">
            <tbody>
              @for (x of e.calendar!.sessions; track x.date + x.name) {
                <tr>
                  <td class="num">{{ dayLabel(x.date) }}</td>
                  <td>{{ x.name }}</td>
                  <td class="num">{{ x.distanceKm !== null ? fixed(x.distanceKm, 1) + ' km' : '' }}</td>
                  <td class="num">{{ x.durationSec ? hm(x.durationSec) : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
          <p class="muted small">Calendrier de la montre (COROS), relu à chaque synchro. Il sert à projeter ta fraîcheur le jour J
            et ce que ta préparation aura apporté au début de l'affûtage.</p>
        </details>
      }

      }

      @if (part() === 'leviers') {
        @if (e.levers.length) {
          <ul class="levers">
            @for (l of e.levers; track l.label) {
              <li>
                @if (e.probability !== null) { <span class="gain">+{{ l.gain }} pt{{ l.gain > 1 ? "s" : "" }}</span> } @else { <app-icon class="gain" name="trend" /> }
                <div><b>{{ l.label }}</b><p class="muted">{{ l.detail }}</p></div>
              </li>
            }
          </ul>
          <p class="muted small">{{ e.probability !== null ? 'Gain de confiance simulé' : 'Effet simulé, du plus utile au moins utile,' }} pour chaque piste prise seule, d'ici le début de l'affûtage ({{ dayLabel(e.projection.taperStart) }}).</p>
        } @else if (e.projection.scenario === 'taper' || e.daysLeft <= 0) {
          <p class="muted">Affûtage : l'entraînement est fait. Ce qui compte maintenant : sommeil, fraîcheur, et la stratégie de course.</p>
        } @else {
          <p class="muted">Aucune piste ne fait gagner un point de confiance d'ici l'affûtage : tes critères sont déjà couverts{{ e.plannedPrep ? ' par ton plan' : '' }}.</p>
        }
        @if (e.advice.length) {
          <h4>Conseils</h4>
          <ul class="advice">
            @for (a of e.advice; track a) {
              <li>{{ a }}</li>
            }
          </ul>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .goal { display: grid; gap: 1.1rem; }
    h4 { margin: 0; font-size: var(--fs-s); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
    .top { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 1.5rem; align-items: center; }
    @media (max-width: 700px) { .top { grid-template-columns: minmax(0, 1fr); } }
    .gauge { position: relative; display: grid; justify-items: center; gap: 0.4rem; }
    .gauge svg { width: 170px; height: 170px; transform: rotate(-90deg); }
    .gauge circle { fill: none; stroke-width: 10; }
    .gauge .track { stroke: var(--surface-3); }
    /* L'anneau se remplit en décélérant, le verdict se pose quand il s'arrête ; ensuite, d'une valeur à l'autre */
    .gauge .value {
      stroke: var(--tone); stroke-linecap: round; transition: stroke-dasharray 0.6s var(--ease-arrivee);
      animation: gauge-fill 1.1s var(--ease-arrivee) 0.15s backwards;
    }
    @keyframes gauge-fill { from { stroke-dasharray: 0 400; } }
    .gauge-text .verdict { animation: arrive var(--dur-long) var(--ease-arrivee) 1s backwards; }
    @media (prefers-reduced-motion: reduce) { .gauge .value { animation: none; } }
    .gauge-text { position: absolute; top: 0; height: 170px; display: grid; place-content: center; text-align: center; }
    .big { font-size: var(--fs-4xl); }
    .word { font-size: var(--fs-3xl); color: var(--tone); }
    .big small { font-size: var(--fs-l); margin-left: 2px; }
    .verdict { font-weight: 600; color: var(--tone); }
    .gauge-caption { margin: 0; text-align: center; font-size: var(--fs-m); color: var(--text-secondary); }
    .target { margin: 0.2rem 0 0; text-align: center; font-size: var(--fs-m); color: var(--text-secondary); }
    .target b { color: var(--text-primary); }
    .target .tv { font-weight: 600; color: var(--tone); }
    .prediction { display: grid; gap: 0.25rem; min-width: 0; }
    .label { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
    .pred { font-size: var(--fs-3xl); }
    td { padding: 0.4rem 0.5rem; }
    tr.total td { font-weight: 700; border-bottom: none; }
    .note-inline { display: none; }
    @media (max-width: 600px) {
      td.note { display: none; }
      td:first-child { white-space: normal; }
      .note-inline { display: block; font-size: var(--fs-s); margin-top: 0.1rem; }
    }
    .adj { display: grid; grid-template-columns: 1fr auto auto; gap: 0 0.6rem; align-items: baseline; padding: 0.45rem 0; border-bottom: 1px solid var(--border); }
    .adj p { grid-column: 1 / -1; margin: 0.15rem 0 0; font-size: var(--fs-s); }
    .adj .slower { color: var(--serious); }
    .ready { display: grid; gap: 0.55rem; }
    .ready-row { display: grid; grid-template-columns: 13rem minmax(0, 1fr) 15rem; gap: 0 0.8rem; align-items: center; font-size: var(--fs-m); }
    /* « au calendrier » sous la valeur, dans sa propre ligne : un texte long n'élargit plus la colonne des valeurs */
    .ready-row .planned { grid-column: 3; color: var(--text-muted); }
    @media (max-width: 700px) {
      .ready-row { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0.3rem; }
      .ready-row .bar { grid-column: 1 / -1; grid-row: 2; }
      .ready-row .planned { grid-column: 1 / -1; grid-row: 3; }
      .ready-value { text-align: right; }
    }
    .ready-value { font-variant-numeric: tabular-nums; }
    .calendar { margin-top: 0.8rem; }
    .calendar td { white-space: normal; }
    .calendar td.num { white-space: nowrap; }
    .bar { position: relative; height: 10px; border-radius: 5px; background: var(--surface-3); overflow: hidden; }
    .bar span { position: absolute; inset: 0 auto 0 0; border-radius: 5px; }
    .bar .proj { background: color-mix(in srgb, var(--good) 45%, var(--surface-3)); }
    .bar .now[data-tone='good'] { background: var(--good); }
    .bar .now[data-tone='warning'] { background: var(--warning); }
    .bar .now[data-tone='serious'] { background: var(--serious); }
    .legend { margin: 0; font-size: var(--fs-s); display: flex; align-items: center; gap: 0.4rem; }
    .crit { margin: 0.6rem 0 0; display: grid; gap: 0.15rem; }
    .crit dt { font-weight: 600; margin-top: 0.5rem; }
    .crit dd { margin: 0; color: var(--text-muted); }
    .sw { display: inline-block; width: 12px; height: 8px; border-radius: 3px; background: var(--warning); }
    .sw.proj { background: color-mix(in srgb, var(--good) 45%, var(--surface-3)); margin-left: 0.6rem; }
    .scen { color: var(--text-muted); }
    .plan-value { margin: 0.1rem 0 0; text-align: center; font-size: var(--fs-m); color: var(--text-secondary); }
    .plan-value b { color: var(--text-primary); }
    .marks { display: flex; flex-wrap: wrap; gap: 0.3rem 1.2rem; margin-top: 0.3rem; font-size: var(--fs-m); color: var(--text-secondary); }
    .marks b { font-family: var(--font-mono); color: var(--text-primary); margin-right: 0.3rem; }
    .lead { margin: 0; color: var(--text-secondary); }
    .st { margin-left: 0.4rem; font-size: var(--fs-xs); font-weight: 600; color: var(--text-muted); white-space: nowrap; }
    .st[data-tone='good'] { color: var(--good-text, var(--good)); }
    .st[data-tone='warning'] { color: var(--warning); }
    .cascade td.wrap { white-space: normal; }
    .cascade .note-block { display: block; margin-top: 0.15rem; font-size: var(--fs-s); line-height: 1.35; }
    .cascade .better, .better { color: var(--good-text, var(--good)); }
    .cascade .slower { color: var(--serious); }
    .levers { margin: 0; padding: 0; list-style: none; display: grid; gap: 0.6rem; }
    .levers li { display: grid; grid-template-columns: 4.2rem minmax(0, 1fr); gap: 0.8rem; align-items: start; padding: 0.7rem 0.9rem; border-radius: 10px; background: var(--surface-2); }
    .levers p { margin: 0.2rem 0 0; font-size: var(--fs-m); }
    .gain { font-family: var(--font-mono); font-weight: 700; color: var(--good-text, var(--good)); font-size: var(--fs-base); }
    .advice { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.4rem; color: var(--text-secondary); }
    .refs .faster { color: var(--warning); }
    .progression { display: grid; gap: 0.4rem; padding: 0.8rem 1rem; border-radius: 10px; background: var(--surface-2); }
    .prog-head { margin: 0; font-size: var(--fs-m); }
    .progression td.wrap { white-space: normal; }
    .progression tr.ctx td { color: var(--text-muted); }
    .progression .better { color: var(--good); }
    .pacing { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 1.5rem; align-items: start; }
    @media (max-width: 900px) { .pacing { grid-template-columns: minmax(0, 1fr); } }
    .pacing.stack { grid-template-columns: minmax(0, 1fr); }
    .pacing td.wrap { white-space: normal; }
    .seg-km { margin-left: 0.45rem; white-space: nowrap; }
    @media (max-width: 600px) {
      .pacing td.wrap { min-width: 0; }
      .seg-km { display: block; margin-left: 0; white-space: normal; }
    }
    .tip { display: block; margin-top: 0.15rem; font-size: var(--fs-s); line-height: 1.35; }
    .watch { margin: 0; padding: 0.6rem 0.8rem; border-radius: 8px; background: var(--surface-2); font-size: var(--fs-m); color: var(--text-secondary); }
    .watch b { color: var(--text-primary); }
    .blocks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 0.8rem; }
    .block { padding: 0.9rem 1rem; border-radius: 10px; background: var(--surface-2); display: grid; gap: 0.5rem; align-content: start; }
    .block h5 { margin: 0; font-size: var(--fs-base); color: var(--text-primary); }
    .block ul { margin: 0; padding-left: 1.1rem; display: grid; gap: 0.35rem; font-size: var(--fs-m); color: var(--text-secondary); line-height: 1.4; }
  `,
})
export class GoalCardComponent {
  readonly ev = input.required<GoalEvaluation>();
  readonly part = input.required<GoalPart>();
  /** Dans une carte à part (sinon : à l'intérieur d'une carte de la page) */
  readonly framed = input(false);

  protected readonly clock = clock;
  protected readonly pace = pace;
  protected readonly num = num;
  protected readonly fixed = fixed;
  protected readonly round = Math.round;
  protected readonly Math = Math;
  protected signedPct = (x: number) => `${x > 0 ? '+' : '−'}${fixed(Math.abs(x * 100), 1)} %`;
  protected shortDate = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  protected tone = (e: GoalEvaluation) => TONE[e.verdict.tone];
  protected dayLabel = (iso: string) => parseDay(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  protected readonly targetVerdict = targetVerdict;
  protected readonly odds = oddsWords;
  protected readonly confidenceText = confidenceText;
  protected readonly confidenceNote = confidenceNote;
  protected toneOf = (t: Tone) => TONE[t];
  protected lower = (s: string) => s.toLowerCase();
  protected signedGrade = (g: number) => `${g >= 0 ? '+' : '−'}${Math.abs(Math.round(g * 100))} %`;
  protected hm = (sec: number) => {
    const m = Math.round(sec / 60);
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  };
  /** Heure de passage : départ + temps écoulé */
  protected hourOf = (startMin: number, sec: number) => {
    const m = ((Math.round(startMin + sec / 60) % 1440) + 1440) % 1440;
    return `vers ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  };
  /** D'où vient la projection, en quelques mots */
  protected scenario = (e: GoalEvaluation): string => {
    const p = e.projection;
    if (e.daysLeft < 0) return 'la veille de la course';
    if (p.scenario === 'taper') return `affûtage : entraînement mesuré au ${this.dayLabel(p.taperStart)}`;
    if (p.scenario === 'plan') return `avec ton plan d'ici l'affûtage${p.follow < 1 ? `, compté à ${Math.round(p.follow * 100)} % (assiduité)` : ''}`;
    return 'si tu continues comme ces 4 dernières semaines';
  };
  /** Temps après l'entraînement et les ajustements jusqu'au i-ème inclus (cascade) */
  protected cumul = (e: GoalEvaluation, i: number) =>
    e.adjustments.slice(0, i + 1).reduce((t, a) => t * (1 + a.pct / 100), e.base * e.projection.factor);
  /** État d'un critère au début de l'affûtage */
  protected status = (e: GoalEvaluation, r: GoalEvaluation['readiness'][number]): { label: string; tone: string } | null => {
    if (r.score >= 0.95) return { label: 'acquis', tone: 'good' };
    if (e.plannedPrep && r.projected >= 0.95) return { label: 'couvert par le plan', tone: 'good' };
    if (e.projection.scenario === 'taper' || e.daysLeft < 0) return null;
    return { label: 'à renforcer', tone: 'warning' };
  };
  /** Arc de la jauge : circonférence 2π·52 ≈ 326,7 */
  protected dash = (pct: number) => `${(Math.max(0, Math.min(100, pct)) / 100) * 326.7} 326.7`;

  protected readonly chart = computed(() => this.buildChart(this.ev()));
  protected readonly profileChart = computed(() => this.buildProfile(this.ev()));

  /** Profil du tracé GPX, points de passage marqués */
  private buildProfile(e: GoalEvaluation): ChartConfiguration | null {
    const pts = courseProfile(e.goal);
    if (pts.length < 2) return null;
    const eleAt = (km: number) => pts[Math.min(pts.length - 1, Math.round((km / e.goal.distanceKm) * (pts.length - 1)))].ele;
    return {
      type: 'line',
      data: {
        datasets: [
          {
            label: 'Altitude',
            data: pts.map((p) => ({ x: p.km, y: p.ele })),
            borderColor: C.accent,
            backgroundColor: alpha(C.accent, 0.18),
            fill: 'start',
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0.2,
          },
          {
            type: 'scatter' as const,
            label: 'Passages',
            data: e.course.waypoints.map((w) => ({ x: w.km, y: eleAt(w.km), name: w.name })),
            backgroundColor: C.s1,
            borderColor: C.surface,
            borderWidth: 2,
            pointRadius: 5,
          },
        ],
      },
      options: {
        animation: false,
        interaction: { mode: 'nearest', intersect: false },
        scales: {
          x: { type: 'linear', min: 0, max: e.goal.distanceKm, ticks: { callback: (v) => `${v} km`, maxTicksLimit: 9 }, grid: { display: false } },
          y: { ticks: { callback: (v) => `${v} m`, maxTicksLimit: 4 } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: () => '',
              label: (c) => {
                const raw = c.raw as { x: number; y: number; name?: string };
                return ` ${raw.name ? raw.name + ' · ' : ''}km ${num(raw.x, 1)} · ${Math.round(raw.y)} m`;
              },
            },
          },
        },
      },
    };
  }

  /** Densité log-normale du temps final, zone sous l'objectif colorée, modèles en points */
  private buildChart(e: GoalEvaluation): ChartConfiguration {
    const target = e.goal.targetSec ?? e.goal.cutoffSec ?? null;
    const limit = e.goal.targetSec ? 'Objectif' : 'Barrière';
    const lo = Math.min(e.low * 0.94, ...(target ? [target * 0.98] : []), ...e.models.map((m) => m.seconds * 0.98));
    const hi = Math.max(e.high * 1.06, ...(target ? [target * 1.02] : []), ...e.models.map((m) => m.seconds * 1.02));
    const pdf = (t: number) => Math.exp(-((Math.log(t / e.predicted) / e.sigma) ** 2) / 2) / (t * e.sigma * Math.sqrt(2 * Math.PI));
    const xs = Array.from({ length: 121 }, (_, i) => lo + ((hi - lo) * i) / 120);
    const peak = pdf(e.predicted);
    const pts = xs.map((x) => ({ x, y: pdf(x) / peak }));
    return {
      type: 'line',
      data: {
        datasets: [
          {
            label: target ? 'À temps' : 'Temps probable',
            data: pts.map((p) => ({ x: p.x, y: !target || p.x <= target ? p.y : null })),
            borderColor: C.accent,
            backgroundColor: alpha(C.accent, 0.35),
            fill: 'origin',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.3,
          },
          ...(target
            ? [{
                label: 'Au-delà',
                data: pts.map((p) => ({ x: p.x, y: p.x >= target ? p.y : null })),
                borderColor: C.muted,
                backgroundColor: alpha(C.muted, 0.18),
                fill: 'origin' as const,
                borderWidth: 2,
                pointRadius: 0,
                tension: 0.3,
              }, {
                label: limit,
                data: [{ x: target, y: 0 }, { x: target, y: 1.08 }],
                borderColor: C.text,
                borderDash: [4, 4],
                borderWidth: 1.5,
                pointRadius: 0,
              }]
            : []),
          {
            type: 'scatter' as const,
            label: 'Modèles',
            data: e.models.map((m) => ({ x: m.seconds, y: 0.04, name: m.label })),
            backgroundColor: C.s1,
            borderColor: C.surface,
            borderWidth: 2,
            pointRadius: 6,
            pointHoverRadius: 8,
          },
        ],
      },
      options: {
        animation: false,
        interaction: { mode: 'nearest', intersect: false },
        scales: {
          x: { type: 'linear', min: lo, max: hi, ticks: { callback: (v) => clock(Number(v)).replace(/:\d\d$/, ''), maxTicksLimit: 8 }, grid: { display: false } },
          y: { display: false, min: 0, max: 1.1 },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: (i) => i.dataset.label === 'Modèles' || i.dataset.label === limit,
            callbacks: {
              title: () => '',
              label: (c) => {
                const raw = c.raw as { x: number; name?: string };
                return raw.name ? ` ${raw.name} : ${clock(raw.x)}` : ` ${limit} : ${clock(raw.x)}`;
              },
            },
          },
        },
      },
    };
  }
}
