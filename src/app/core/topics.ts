/**
 * Comprendre : cinq questions, une réponse chacune (`/comprendre/<question>`), et sous chacune ses analyses, un sous-onglet par
 * sujet (`?section=`). Records, habitudes et carte ne répondent à aucune question : ils gardent leur page, `/comprendre/<sujet>`.
 */
export type QuestionId = 'forme' | 'progres' | 'entrainement' | 'viser' | 'situer';
export type TopicId =
  | 'recuperation' | 'charge' | 'efficacite' | 'endurance' | 'profil'
  | 'seances' | 'qualites' | 'potentiel' | 'classements'
  | 'records' | 'habitudes' | 'carte';

export interface Topic {
  id: TopicId;
  /** Sous-onglet de la question, ou titre de la page pour un souvenir */
  label: string;
  lede: string;
  /** Besoin de données de santé (Google Health, COROS ou Garmin) */
  health?: true;
}

export interface Question {
  id: QuestionId;
  question: string;
  topics: Topic[];
}

export const QUESTIONS: Question[] = [
  {
    id: 'forme',
    question: 'Suis-je en forme ?',
    topics: [
      { id: 'recuperation', label: 'Récupération', lede: 'Préparation du jour, VFC, FC de repos et sommeil.', health: true },
      { id: 'charge', label: 'Charge', lede: 'Frais ou fatigué, et charge qui monte trop vite ou non.' },
    ],
  },
  {
    id: 'progres',
    question: 'Est-ce que je progresse ?',
    topics: [
      { id: 'efficacite', label: 'Efficacité', lede: 'Cours-tu plus vite pour le même effort ? Et l\'effet de la chaleur.' },
      { id: 'endurance', label: 'Endurance', lede: 'Tiens-tu ton allure jusqu\'au bout, et ton cœur s\'emballe-t-il en sortie facile ?' },
      { id: 'profil', label: 'Profil', lede: 'Tes points forts et tes points faibles, sur six axes.' },
    ],
  },
  {
    id: 'entrainement',
    question: 'Est-ce que je m\'entraîne bien ?',
    topics: [
      { id: 'seances', label: 'Séances', lede: 'Types de séances, reconnus automatiquement, et leur intensité.' },
      { id: 'qualites', label: 'Qualités', lede: 'Base, seuil, VO₂max, durabilité… ce que tes séances ont construit, face à ce que demande ta prochaine course.' },
    ],
  },
  {
    id: 'viser',
    question: 'Que puis-je viser ?',
    topics: [
      { id: 'potentiel', label: 'Potentiel', lede: 'Ton chrono possible sur chaque distance, ton allure plafond et ta courbe d\'allure.' },
    ],
  },
  {
    id: 'situer',
    question: 'Où je me situe ?',
    topics: [
      { id: 'classements', label: 'Classements', lede: 'Barème FFA et classements officiels de tes courses.' },
    ],
  },
];

export const SOUVENIRS: Topic[] = [
  { id: 'records', label: 'Quels sont mes records ?', lede: 'Tes meilleures sorties, tes meilleurs passages et tes années.' },
  { id: 'habitudes', label: 'Quelles sont mes habitudes ?', lede: 'Quand et comment tu cours.' },
  { id: 'carte', label: 'Où je cours le plus ?', lede: 'Carte thermique de tes parcours et lieux de départ.' },
];

export const questionById = (id: string | null | undefined): Question | undefined => QUESTIONS.find((q) => q.id === id);
export const souvenirById = (id: string | null | undefined): Topic | undefined => SOUVENIRS.find((t) => t.id === id);

/**
 * Place d'une adresse `/comprendre/<id>` : une question ou un souvenir tel quel ; un ancien sujet (`charge`, `potentiel`…) devient un
 * sous-onglet de sa question. Null : adresse inconnue.
 */
export function topicPlace(id: string): { sujet: string; section: TopicId | null } | null {
  if (questionById(id) || souvenirById(id)) return { sujet: id, section: null };
  const q = QUESTIONS.find((x) => x.topics.some((t) => t.id === id));
  return q ? { sujet: q.id, section: id as TopicId } : null;
}

/**
 * Une analyse de Comprendre. `id` est aussi l'ancre de son titre dans la page (`scripts/sync/comprendre.test.mjs` vérifie que tous les
 * titres sont ici et que toutes les ancres existent).
 */
export interface Analysis {
  id: string;
  label: string;
  topic: TopicId;
  /** Bascule de vue à l'intérieur du sujet (`?onglet=`) */
  onglet?: string;
  /** Cachée par l'affichage Simple, sauf si on y vient par cette liste */
  expert?: true;
  /** Seulement si la source d'activités le fournit (core/sources.ts) */
  needs?: 'corosFitness' | 'trainingEffect';
}

export const ANALYSES: Analysis[] = [
  { id: 'recuperation', label: 'Récupération du jour', topic: 'recuperation' },
  { id: 'vfc', label: 'VFC nocturne', topic: 'recuperation' },
  { id: 'fc-repos', label: 'FC de repos', topic: 'recuperation' },
  { id: 'sommeil', label: 'Sommeil', topic: 'recuperation' },
  { id: 'influences', label: 'Ce qui influence ta forme', topic: 'recuperation' },
  { id: 'poids', label: 'Poids', topic: 'recuperation' },
  { id: 'fraicheur', label: 'Forme, fatigue et fraîcheur', topic: 'charge' },
  { id: 'genes', label: 'Gênes notées', topic: 'charge' },
  { id: 'charge-semaine', label: 'Charge par semaine', topic: 'charge' },
  { id: 'monotonie', label: 'TRIMP, monotonie et contrainte', topic: 'charge', expert: true },
  { id: 'ratio', label: 'Ratio de charge', topic: 'charge' },

  { id: 'efficacite', label: 'Forme et efficacité', topic: 'efficacite' },
  { id: 'vo2max-montre', label: 'VO₂max de la montre', topic: 'efficacite', needs: 'corosFitness' },
  { id: 'indice-forme', label: 'Indice de forme et VDOT des courses', topic: 'efficacite' },
  { id: 'efficacite-sorties', label: 'Efficacité des sorties d\'endurance', topic: 'efficacite' },
  { id: 'fc-haute', label: 'FC anormalement haute', topic: 'efficacite' },
  { id: 'allure-mois', label: 'Allure moyenne par mois', topic: 'efficacite' },
  { id: 'fc-mois', label: 'FC moyenne par mois', topic: 'efficacite' },
  { id: 'cadence-mois', label: 'Cadence moyenne par mois', topic: 'efficacite' },
  { id: 'chaleur', label: 'Chaleur', topic: 'efficacite' },
  { id: 'decouplage', label: 'Découplage cardiaque', topic: 'endurance', expert: true },
  { id: 'durabilite', label: 'Durabilité', topic: 'endurance' },
  { id: 'durabilite-heures', label: 'Courbe de durabilité', topic: 'endurance' },
  { id: 'durabilite-duree', label: 'Perte selon la durée', topic: 'endurance' },
  { id: 'durabilite-profils', label: 'Profils des sorties longues', topic: 'endurance' },
  { id: 'durabilite-trail', label: 'Durabilité en trail', topic: 'endurance' },
  { id: 'runner-matrix', label: 'Runner Matrix', topic: 'profil' },
  { id: 'duree-terrain', label: 'Durée × terrain', topic: 'profil' },

  { id: 'types-seances', label: 'Types de séances', topic: 'seances' },
  { id: 'types-mois', label: 'Types de séances par mois', topic: 'seances' },
  { id: 'intensite', label: 'Répartition de l\'intensité', topic: 'seances' },
  { id: 'focus', label: 'Focus COROS', topic: 'seances', needs: 'trainingEffect' },
  { id: 'qualites', label: 'Qualités travaillées', topic: 'qualites' },
  { id: 'qualites-detail', label: 'Niveau de chaque qualité', topic: 'qualites' },
  { id: 'qualites-evolution', label: 'Évolution des qualités', topic: 'qualites' },

  { id: 'niveau-montre', label: 'Niveau et allure seuil de la montre', topic: 'potentiel', needs: 'corosFitness' },
  { id: 'predictions', label: 'Prédictions comparées', topic: 'potentiel' },
  { id: 'fiabilite', label: 'Quel modèle a raison pour toi', topic: 'potentiel' },
  { id: 'exposant', label: 'Exposant de fatigue', topic: 'potentiel', expert: true },
  { id: 'preparation-marathon', label: 'Préparation marathon', topic: 'potentiel' },
  { id: 'dernier-marathon', label: 'Dernier marathon', topic: 'potentiel' },
  { id: 'vitesse-critique', label: 'Vitesse critique', topic: 'potentiel' },
  { id: 'ajustement', label: 'Qualité de l\'ajustement (R²)', topic: 'potentiel', expert: true },
  { id: 'distance-temps', label: 'Modèle distance-temps', topic: 'potentiel' },
  { id: 'allures', label: 'Allures d\'entraînement', topic: 'potentiel' },
  { id: 'courbe-allure', label: 'Courbe d\'allure', topic: 'potentiel' },

  { id: 'niveau-ffa', label: 'Niveau au barème FFA', topic: 'classements' },
  { id: 'classements-officiels', label: 'Classements officiels', topic: 'classements' },
  { id: 'bareme', label: 'Barème FFA complet', topic: 'classements' },

  { id: 'records', label: 'Records personnels', topic: 'records', onglet: 'sorties' },
  { id: 'segments', label: 'Meilleurs efforts par segment', topic: 'records', onglet: 'segments' },
  { id: 'annees', label: 'Records année par année', topic: 'records', onglet: 'annees' },
  { id: 'profil-habitudes', label: 'Ton profil d\'habitudes', topic: 'habitudes' },
  { id: 'heures', label: 'Heure de départ × jour', topic: 'habitudes' },
  { id: 'jours', label: 'Jours de la semaine', topic: 'habitudes' },
  { id: 'distances', label: 'Distribution des distances', topic: 'habitudes', onglet: 'comment' },
  { id: 'distribution-allures', label: 'Distribution des allures', topic: 'habitudes', onglet: 'comment' },
  { id: 'distance-allure', label: 'Distance × allure', topic: 'habitudes', onglet: 'comment' },
  { id: 'carte-thermique', label: 'Carte thermique', topic: 'carte' },
  { id: 'lieux-depart', label: 'Lieux de départ', topic: 'carte' },
];

/** Adresse d'une analyse : page, sous-onglet, bascule et ancre */
export function analysisLink(a: Analysis): { path: string; queryParams: Record<string, string>; fragment: string } {
  const place = topicPlace(a.topic)!;
  return {
    path: `/comprendre/${place.sujet}`,
    queryParams: { ...(place.section ? { section: place.section } : {}), ...(a.onglet ? { onglet: a.onglet } : {}) },
    fragment: a.id,
  };
}
