import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { IconComponent, IconName } from '../ui/icon';

type Part = 'fil' | 'amis' | 'defis';

interface Intro {
  title: string;
  icon: IconName;
  lead: string;
  points: { icon: IconName; title: string; text: string }[];
}

const INTRO: Record<Part, Intro> = {
  fil: {
    title: 'Fil',
    icon: 'chat',
    lead: 'Les nouveautés de tes amis : records, courses partagées, défis réussis. Encourage-les d’un geste.',
    points: [
      { icon: 'users', title: 'Ajoute tes amis', text: 'Par un code d’ami ou un QR code, entre comptes du même serveur.' },
      { icon: 'medal', title: 'Leurs records et leurs courses', text: 'Seulement ce que chacun a choisi de partager.' },
      { icon: 'star', title: 'Encouragements', text: 'Quatre réactions, une par personne et par nouveauté.' },
    ],
  },
  amis: {
    title: 'Amis',
    icon: 'users',
    lead: 'Compare-toi à tes amis sur ce que chacun choisit de montrer.',
    points: [
      { icon: 'link', title: 'Code d’ami et QR code', text: 'Ton ami scanne ton QR code, ou saisit ton code ; tu acceptes sa demande.' },
      { icon: 'check', title: 'Tu choisis ce que tu partages', text: 'Records et chronos, volume et régularité, profil coureur : chacun coché à part.' },
      { icon: 'compare', title: 'Vos tracés côte à côte', text: 'Une course partagée (300 m retirés au départ et à l’arrivée) se compare à tes passages sur le même parcours.' },
      { icon: 'shield', title: 'Jamais partagé', text: 'Ta santé, ton poids, tes lieux d’entraînement, tes horaires.' },
    ],
  },
  defis: {
    title: 'Défis',
    icon: 'trophy',
    lead: 'Un peu d’émulation entre amis, sans rien changer à ton entraînement.',
    points: [
      { icon: 'calendar', title: 'Défi du mois', text: 'Kilomètres, dénivelé, heures ou jours courus : le classement se fait tout seul.' },
      { icon: 'flag', title: 'Défis entre amis', text: 'Lance le tien, sur une durée et un objectif, et invite qui tu veux.' },
      { icon: 'trend', title: 'À âge égal', text: 'Vos records ramenés à l’âge et au sexe, pour se mesurer à armes égales.' },
    ],
  },
};

/** Club : espace social (Fil, Amis, Défis). Les amis arrivent avec la prochaine version : chaque page dit ce qu'elle fera. */
@Component({
  selector: 'app-club',
  imports: [RouterLink, IconComponent],
  template: `
    @let i = intro();
    <header class="page-head">
      <h1>{{ i.title }}</h1>
    </header>
    <section class="card hero">
      <span class="badge"><app-icon [name]="i.icon" /></span>
      <div>
        <p class="lead">{{ i.lead }}</p>
        <p class="muted small">Bientôt : le Club ouvre avec les amis, dans la prochaine version de RunStat.</p>
      </div>
    </section>
    <ul class="points">
      @for (p of i.points; track p.title) {
        <li class="card">
          <app-icon [name]="p.icon" />
          <span><b>{{ p.title }}</b><small class="muted">{{ p.text }}</small></span>
        </li>
      }
    </ul>
    <p class="muted small back">
      En attendant, compare tes propres passages sur un même parcours depuis la fiche d’une sortie
      (<a routerLink="/journal">Journal</a> › une sortie › Comparer).
    </p>
  `,
  styles: `
    :host { display: block; }
    .hero { display: flex; gap: 1rem; align-items: flex-start; margin-top: 1rem; }
    .badge {
      flex: none; display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%;
      background: var(--accent-soft); color: var(--accent-text); --icon: 1.4rem;
    }
    .lead { margin: 0.2rem 0 0.4rem; font-size: 1.05rem; color: var(--text-primary); }
    .points { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
    .points li { display: flex; gap: 0.8rem; align-items: flex-start; margin: 0; --icon: 1.2rem; }
    .points app-icon { color: var(--accent-text); margin-top: 0.1rem; }
    .points span { display: flex; flex-direction: column; gap: 0.25rem; }
    .back { margin-top: 1.5rem; }
  `,
})
export class ClubPage {
  private readonly part = toSignal(inject(ActivatedRoute).data.pipe(map((d) => (d['part'] ?? 'fil') as Part)), { initialValue: 'fil' as Part });
  protected readonly intro = computed(() => INTRO[this.part()]);
}
