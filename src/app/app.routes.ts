import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, Router, Routes, UrlTree } from '@angular/router';
import { IconName } from './ui/icon';
import { questionById, souvenirById, topicPlace } from './core/topics';

export interface Tab {
  path: string;
  label: string;
  icon: IconName;
}

/** Quatre espaces au quotidien ; « Moi » (profil, amis, album, réglages) est l'avatar de l'en-tête */
export const TABS: Tab[] = [
  { path: 'aujourdhui', label: "Aujourd'hui", icon: 'today' },
  { path: 'plan', label: 'Plan', icon: 'calendar' },
  { path: 'journal', label: 'Journal', icon: 'list' },
  { path: 'comprendre', label: 'Comprendre', icon: 'chart' },
];

/** Club (social) : fil des amis, amis, défis */
export const CLUB_TABS: Tab[] = [
  { path: 'club', label: 'Fil', icon: 'chat' },
  { path: 'club/amis', label: 'Amis', icon: 'users' },
  { path: 'club/defis', label: 'Défis', icon: 'trophy' },
];

export type SpaceId = 'training' | 'club';
export interface Space {
  id: SpaceId;
  label: string;
  /** Une ligne sous le nom, dans le menu du logo */
  hint: string;
  home: string;
  tabs: Tab[];
}

/** Deux espaces, changés par le menu du logo : seul l'accent change de l'un à l'autre (`data-space`, styles.scss) */
export const SPACES: Space[] = [
  { id: 'training', label: 'Entraînement', hint: 'Tes sorties, tes courses, tes analyses', home: 'aujourdhui', tabs: TABS },
  { id: 'club', label: 'Club', hint: 'Tes amis, vos défis, vos tracés', home: 'club', tabs: CLUB_TABS },
];

/** Pages propres à l'Entraînement ; les autres (Moi, Album, Confidentialité…) gardent l'espace courant */
const TRAINING_PATHS = /^\/(aujourdhui|plan|chaussures|parcours|journal|courses|cycles|comprendre|sortie|seance|comparer)(\/|$|\?|#)/;

/** Espace d'une adresse, ou null pour une page commune aux deux */
export function spaceOfUrl(url: string): SpaceId | null {
  if (/^\/club(\/|$|\?|#)/.test(url)) return 'club';
  return TRAINING_PATHS.test(url) ? 'training' : null;
}

/** Dernier espace ouvert sur cet appareil (adresse `/` et pages communes), gardé par `SpaceService` */
export const SPACE_KEY = 'runstat-espace';
export function lastSpace(): SpaceId {
  try {
    return localStorage.getItem(SPACE_KEY) === 'club' ? 'club' : 'training';
  } catch {
    return 'training';
  }
}

/** Paramètres d'URL propres à un onglet, retirés quand on change d'onglet principal */
export const TAB_PARAMS = { section: null, onglet: null, course: null, partie: null };

/**
 * Anciennes adresses (10 puis 6 espaces) → nouvelle place : les liens et favoris continuent de fonctionner.
 * Clé : `ancien-onglet` ou `ancien-onglet?section`. Valeur : [chemin, section, onglet].
 */
const LEGACY: Record<string, [string, string | null, string | null]> = {
  apercu: ['aujourdhui', null, null],
  objectifs: ['plan', 'courses', null],
  sorties: ['journal', null, null],
  records: ['comprendre/records', null, null],
  'records?efforts': ['comprendre/records', null, 'segments'],
  'records?annees': ['comprendre/records', null, 'annees'],
  'records?situer': ['comprendre/classements', null, null],
  'records?regularite': ['journal', 'volume', null],
  progression: ['journal', 'volume', null],
  'progression?tendances': ['comprendre/progres', null, null],
  habitudes: ['comprendre/habitudes', null, null],
  'habitudes?comment': ['comprendre/habitudes', null, 'comment'],
  'habitudes?ou': ['comprendre/carte', null, null],
  labo: ['comprendre/potentiel', null, null],
  'labo?matrice': ['comprendre/profil', null, null],
  'labo?forme': ['comprendre/progres', null, null],
  'labo?durabilite': ['comprendre/endurance', null, null],
  'labo?charge': ['comprendre/charge', null, null],
  'labo?chaleur': ['comprendre/progres', null, null],
  'labo?seances': ['comprendre/seances', null, null],
  badges: ['album', 'badges', null],
  'badges?jalons': ['album', 'jalons', null],
  recap: ['album', null, null],
  // Six espaces (2026) : Entraînement, Forme, Performance rangés dans Journal et Comprendre
  entrainement: ['journal', null, null],
  'entrainement?volume': ['journal', 'volume', null],
  'entrainement?habitudes': ['comprendre/habitudes', null, null],
  'entrainement?seances': ['comprendre/seances', null, null],
  forme: ['comprendre', null, null],
  'forme?recuperation': ['comprendre/recuperation', null, null],
  'forme?charge': ['comprendre/charge', null, null],
  'forme?efficacite': ['comprendre/progres', null, null],
  performance: ['comprendre/records', null, null],
  'performance?potentiel': ['comprendre/potentiel', null, null],
  'performance?durabilite': ['comprendre/endurance', null, null],
  'performance?profil': ['comprendre/profil', null, null],
};

/** Courses a laissé la place à Plan (à venir) et Journal (passées) : `?section=` = une course, Archives ou Classements */
function coursesUrl({ queryParams }: { queryParams: Record<string, string> }): UrlTree {
  const { section, ...rest } = queryParams;
  const router = inject(Router);
  if (section === 'classements') return router.createUrlTree(['/comprendre/classements']);
  if (section === 'archives') return router.createUrlTree(['/journal'], { queryParams: { ...rest, section: 'courses' } });
  if (section) return router.createUrlTree(['/courses', section], { queryParams: rest });
  return router.createUrlTree(['/plan'], { queryParams: { ...rest, section: 'courses' } });
}

/** Les anciens sujets de Comprendre sont des sous-onglets de leur question (`/comprendre/charge` → `/comprendre/forme?section=charge`) */
function topicGuard({ params, queryParams, fragment }: ActivatedRouteSnapshot): true | UrlTree {
  const place = topicPlace(params['sujet']);
  const router = inject(Router);
  if (!place) return router.createUrlTree(['/comprendre']);
  if (place.sujet === params['sujet']) return true;
  return router.createUrlTree(['/comprendre', place.sujet], { queryParams: { ...queryParams, section: place.section }, fragment: fragment ?? undefined });
}

function legacy(old: string) {
  return (route: { queryParams: Record<string, string> }): UrlTree => {
    const { section, ...rest } = route.queryParams;
    const exact = LEGACY[`${old}?${section}`];
    const [path, mapped, onglet] = exact ?? LEGACY[old];
    // Objectifs : un sous-onglet par course, devenu sa fiche
    if (old === 'objectifs' && section) return coursesUrl(route);
    const newSection = mapped;
    return inject(Router).createUrlTree(['/' + path], {
      queryParams: { ...rest, ...(newSection ? { section: newSection } : {}), ...(onglet ? { onglet } : {}) },
    });
  };
}

const OLD_TABS = [
  'apercu', 'objectifs', 'sorties', 'records', 'progression', 'habitudes', 'labo', 'badges', 'recap', 'entrainement', 'forme', 'performance',
];

export const routes: Routes = [
  // Adresse nue : le dernier espace ouvert sur cet appareil
  { path: '', pathMatch: 'full', redirectTo: () => (lastSpace() === 'club' ? 'club' : 'aujourdhui') },
  { path: 'aujourdhui', title: "Aujourd'hui · RunStat", loadComponent: () => import('./pages/today').then((m) => m.TodayPage) },
  { path: 'plan', title: 'Plan · RunStat', loadComponent: () => import('./pages/plan-space').then((m) => m.PlanSpacePage) },
  {
    path: 'journal',
    title: 'Journal · RunStat',
    // Le plan était un sous-onglet du Journal
    canActivate: [(r: ActivatedRouteSnapshot) => r.queryParamMap.get('section') !== 'plan' || inject(Router).createUrlTree(['/plan'])],
    loadComponent: () => import('./pages/journal').then((m) => m.JournalPage),
  },
  { path: 'courses', pathMatch: 'full', redirectTo: coursesUrl },
  { path: 'courses/:id/et-si', title: 'Et si… ? · RunStat', loadComponent: () => import('./pages/what-if').then((m) => m.WhatIfPage) },
  { path: 'courses/:id/jour-j', title: 'Jour de course · RunStat', loadComponent: () => import('./pages/race-day').then((m) => m.RaceDayPage) },
  { path: 'courses/:id', title: 'Course · RunStat', loadComponent: () => import('./pages/goal').then((m) => m.GoalPage) },
  { path: 'cycles/:id', title: 'Cycle · RunStat', loadComponent: () => import('./pages/cycle').then((m) => m.CyclePage) },
  { path: 'comprendre', title: 'Comprendre · RunStat', loadComponent: () => import('./pages/understand').then((m) => m.UnderstandPage) },
  { path: 'comprendre/analyses', title: 'Toutes les analyses · RunStat', loadComponent: () => import('./pages/analyses').then((m) => m.AnalysesPage) },
  {
    path: 'comprendre/:sujet',
    title: ({ params }) => `${questionById(params['sujet'])?.question ?? souvenirById(params['sujet'])?.label} · RunStat`,
    canActivate: [topicGuard],
    loadComponent: () => import('./pages/topic').then((m) => m.TopicPage),
  },
  { path: 'sortie/:id', title: 'Sortie · RunStat', loadComponent: () => import('./pages/run').then((m) => m.RunPage) },
  { path: 'sortie/:id/ressenti', title: 'Ressenti · RunStat', loadComponent: () => import('./pages/run-feeling').then((m) => m.RunFeelingPage) },
  { path: 'sortie/:id/type', title: 'Type de séance · RunStat', loadComponent: () => import('./pages/run-type').then((m) => m.RunTypePage) },
  { path: 'chaussures', title: 'Mes chaussures · RunStat', loadComponent: () => import('./pages/shoes').then((m) => m.ShoesPage) },
  { path: 'chaussures/ajouter', title: 'Paire de chaussures · RunStat', loadComponent: () => import('./pages/shoe-form').then((m) => m.ShoeFormPage) },
  { path: 'parcours', title: 'Mes parcours · RunStat', loadComponent: () => import('./pages/my-courses').then((m) => m.MyCoursesPage) },
  { path: 'parcours/:id', title: 'Parcours · RunStat', loadComponent: () => import('./pages/my-course').then((m) => m.MyCoursePage) },
  { path: 'seance/:date/:n', title: 'Séance · RunStat', loadComponent: () => import('./pages/session').then((m) => m.SessionPage) },
  { path: 'seance/:date/:n/ajuster', title: 'Ajuster une séance · RunStat', loadComponent: () => import('./pages/adjust').then((m) => m.AdjustPage) },
  { path: 'comparer/:id', title: 'Comparer · RunStat', loadComponent: () => import('./pages/compare').then((m) => m.ComparePage) },
  { path: 'club', title: 'Club · RunStat', data: { part: 'fil' }, loadComponent: () => import('./pages/club').then((m) => m.ClubPage) },
  { path: 'club/amis', title: 'Amis · RunStat', loadComponent: () => import('./pages/friends').then((m) => m.FriendsPage) },
  { path: 'club/amis/:id', title: 'Ami · RunStat', loadComponent: () => import('./pages/friend').then((m) => m.FriendPage) },
  { path: 'club/ajouter', title: 'Ajouter un ami · RunStat', loadComponent: () => import('./pages/club-add').then((m) => m.ClubAddPage) },
  { path: 'club/defis', title: 'Défis · RunStat', loadComponent: () => import('./pages/challenges').then((m) => m.ChallengesPage) },
  { path: 'moi/notifications', title: 'Notifications · RunStat', loadComponent: () => import('./pages/notifications').then((m) => m.NotificationsPage) },
  { path: 'moi/partage', title: 'Partage avec mes amis · RunStat', loadComponent: () => import('./pages/sharing').then((m) => m.SharingPage) },
  { path: 'moi', title: 'Moi · RunStat', loadComponent: () => import('./pages/me').then((m) => m.MePage) },
  { path: 'album', title: 'Album · RunStat', loadComponent: () => import('./pages/memories').then((m) => m.MemoriesPage) },
  { path: 'souvenirs', redirectTo: 'album' },
  // Appli publique (local-first) : invitation et connexion d'un autre appareil, hors des espaces
  { path: 'rejoindre', title: 'Rejoindre · RunStat', data: { mode: 'rejoindre' }, loadComponent: () => import('./pages/join').then((m) => m.JoinPage) },
  { path: 'connexion', title: 'Connexion · RunStat', data: { mode: 'connexion' }, loadComponent: () => import('./pages/join').then((m) => m.JoinPage) },
  { path: 'confidentialite', title: 'Confidentialité · RunStat', loadComponent: () => import('./pages/privacy').then((m) => m.PrivacyPage) },
  // Retour d'une autorisation COROS, Strava ou Google lancée depuis Réglages (synchro sur l'appareil)
  { path: 'connexion/:source', title: 'Connexion · RunStat', loadComponent: () => import('./pages/oauth-return').then((m) => m.OAuthReturnPage) },
  ...OLD_TABS.map((old) => ({ path: old, redirectTo: legacy(old) })),
  { path: '**', redirectTo: 'aujourdhui' },
];
