# Rapprochement séances prévues ↔ sorties faites

Spec, décembre 2026. Les lots 1 à 5 et 7 sont codés (écarts connus : voir § 16) ; le lot 6 est dans la PR de la structure. Maquettes : vue Semaine (Journal › Plan), fiche d'une séance faite, fiche d'une séance
à venir, fenêtre « Quelle sortie correspond ? ».

## 1. But

L'athlète fait sa semaine, mais pas forcément dans l'ordre ni le jour prévu. On veut :

- associer chaque sortie faite à la séance prévue qu'elle réalise, sans rien demander quand c'est clair ;
- demander à l'athlète quand il y a un vrai doute, et le laisser corriger n'importe quel lien ;
- mesurer la **complétion** de chaque séance (faite comme prévue ?) et l'**assiduité** (le plan est-il suivi ?).

Hors périmètre : le ressenti après séance (porté par la sortie, spec à part), « Déplacer » une séance à venir (§ 12),
l'adaptation automatique du plan.

## 2. Vocabulaire

- **Séance prévue** : une `PlannedSession` (calendrier COROS ou plan importé, fusionnés par `mergeCalendars`), cycles compris.
- **Sortie** : une `Activity` de course (route, tapis, trail, piste).
- **Lien** : séance prévue ↔ une sortie, ou plusieurs sorties (séance coupée en deux). Origine `auto` ou `manual`.
- **Semaine** : lundi → dimanche (`startOfWeek`), comme partout dans l'appli.

## 3. Données d'entrée

### 3.1 Garder les séances passées (prérequis)

Aujourd'hui, `syncCorosPlan` demande le calendrier **à partir d'aujourd'hui** et remplace `planned.json` : une séance COROS
passée disparaît, donc il n'y a plus rien à rapprocher. Le plan importé (`plans/<id>.json`) garde bien ses séances passées.

On ajoute `data-raw/planned-history.json` (même forme que `PlannedFile`, sans `from`/`to`). À chaque synchro du calendrier,
avant de remplacer `planned.json`, les séances de l'ancien fichier dont la date est **antérieure à aujourd'hui** sont versées
dans l'historique (clé § 4 : une séance déjà présente est remplacée). L'historique est gardé un an et sauvegardé. Une séance
d'aujourd'hui reste dans `planned.json` jusqu'au lendemain.

`buildSnapshot` recopie l'historique dans `planned.history` (ou un champ voisin) ; `mergeCalendars` reçoit passé + avenir.
Pour le plan importé, `upcomingPlanned` ne prend aujourd'hui que les objectifs à venir : la vue Plan prend aussi le plan
de l'objectif passé le plus récent (bilan) et les cycles terminés.

### 3.2 Signature d'une séance prévue

| Champ | Source |
|---|---|
| `kind` | `PlanSession.kind` ; COROS : déduit du nom (mêmes motifs que `WORKOUT_NAME` / `classify` : « seuil », « VMA », « 6x1000 », « sortie longue »…), sinon `easy` |
| durée, distance | `durationSec`, `distanceKm` (l'une peut manquer : `sessionSeconds` complète avec l'allure facile) |
| blocs de travail | `parseSteps(steps)` → liste des blocs d'intensité (zone ≥ 3, allure ou FC visées), avec répétitions dépliées : `[durée ou distance, intensité]` |
| séance clé | `quality`, `long`, `race` |

COROS sans étapes (séance créée dans l'appli COROS) : pas de blocs, sauf si on lit `queryScheduledWorkoutDetails`
(lecture seule, à ajouter à `READ_TOOLS` : § 13).

### 3.3 Signature d'une sortie

- `classify` (`SessionType`) : déjà calculé.
- Durée, distance, FC moyenne, `trainingLoad`.
- **Blocs de travail détectés** : nouveau champ `fit.blocks` calculé par `analyse()` (`FIT_VERSION` 7) :
  1. si la montre a des **tours** qui ressemblent à une séance structurée (au moins 3 tours, `lapCv` > 0,12) : chaque tour
     plus rapide que la médiane des tours + 8 % est un bloc. Une séance lancée depuis la montre COROS ou Garmin découpe ses
     tours sur les étapes : c'est le cas le plus fiable ;
  2. sinon, sur la vitesse ajustée à la pente lissée sur 30 s : deux groupes (k-means à 2 centres), un bloc = au moins
     45 s ou 150 m au-dessus du seuil entre les deux, trous de moins de 15 s recollés ;
  3. au plus 40 blocs : `[début m, distance m, durée s, vitesse m/s, FC]`. Aucun bloc si la sortie est régulière.
- Sans FIT ni tracé : tours au km (`km`) si présents (même algorithme sur des blocs de 1 km, peu précis), sinon rien.

## 4. Identité d'une séance prévue

Les séances n'ont pas d'identifiant stable (COROS n'en renvoie pas dans le calendrier, l'import réécrit les jours couverts).
Clé : `<date>|<nom normalisé>` (minuscules, espaces réduits, comme `mergeCalendars`). Elle sert aux liens manuels (§ 7).

Si la clé d'un lien manuel ne correspond plus à aucune séance (renommée, plan réimporté) : on cherche une séance du même jour
et de même `kind` ; si elle est unique, le lien la suit, sinon il devient orphelin. Un lien orphelin est ignoré, gardé 60 jours,
puis supprimé au prochain enregistrement.

## 5. Ressemblance d'un couple (séance, sortie)

Un score `s` entre 0 et 1, puis une pénalité de décalage.

### 5.1 Nature (`n`)

| prévu \ fait | interval | tempo | long | easy / recovery | trail | race |
|---|---|---|---|---|---|---|
| quality | 1 | 1 | 0,2 | 0,15 | 0,4 | 0,7 |
| long | 0,1 | 0,3 | 1 | 0,6 | 0,8 | 0,6 |
| easy | 0,2 | 0,3 | 0,6 | 1 | 0,8 | 0,2 |
| race | 0,5 | 0,6 | 0,4 | 0,1 | 0,6 | 1 |

`strength` et `other` ne se rapprochent jamais d'une sortie de course (§ 10 : à part).

### 5.2 Volume (`v`)

`r` = durée faite / durée prévue (distance si la durée prévue manque). `v = max(0, 1 − |ln r| / ln 2)` : 1 à l'identique,
0 à moitié ou au double.

### 5.3 Structure (`b`), seulement si la séance a des blocs et la sortie est analysée

- `b_n` = 1 − |blocs faits − blocs prévus| / max(les deux) ;
- `b_d` = ressemblance des durées (ou distances) des blocs, appariés dans l'ordre, même formule que `v`, moyenne ;
- `b = 0,6 b_n + 0,4 b_d`.

Une séance facile sans bloc face à une sortie sans bloc : `b = 1`. Une séance facile face à une sortie à 6 blocs : `b = 0,2`.

### 5.4 Score

- Avec structure : `s = 0,4 n + 0,3 v + 0,3 b`.
- Sans structure : `s = 0,55 n + 0,45 v`.

### 5.5 Décalage

| écart (jours) | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| pénalité | 0 | 0,05 | 0,12 | 0,25 | 0,3 | 0,35 | 0,4 |

Seulement dans la **même semaine**, plus un jour par-delà la limite (dimanche ↔ lundi) jusqu'à 3 jours d'écart ; de 4 à 6 jours,
la même semaine seulement (deux séances échangées : le seuil du samedi fait le mardi). Un lien dont le score de structure est
sous 0,5 est toujours un doute : la question « C'était laquelle ? » propose l'autre séance. Une sortie **avant** la date prévue
compte comme une sortie après (séance faite en avance).

Score final `S = s − pénalité`. Couple candidat si `S ≥ 0,35`.

## 6. Affectation

### 6.1 Par semaine

Pour chaque semaine qui a au moins une séance prévue jusqu'à aujourd'hui :

1. Retirer les séances et sorties déjà liées à la main (§ 7).
2. **Regrouper** les sorties du même jour séparées de moins de 3 h quand leur somme ressemble mieux à une séance que chacune
   seule (échauffement arrêté, montre relancée) : candidat « groupe » en plus des sorties seules.
3. Chercher l'affectation (une sortie au plus par séance, une séance au plus par sortie) qui maximise
   `Σ poids × S`, avec poids 1,5 pour une séance clé et 1 sinon. Couple non candidat = non associé (0).
   Matrice de 7 × 10 au plus : algorithme hongrois, ou recherche exhaustive avec élagage.
4. Égalités départagées par le plus petit décalage, puis la date la plus ancienne : le résultat ne dépend que des données.

Une séance d'aujourd'hui ou d'un jour futur peut recevoir une sortie (faite en avance) ; sans sortie, elle reste « à venir ».

### 6.2 Confiance

Pour chaque lien automatique `ℓ`, on refait l'affectation en interdisant `ℓ` : `Δ` = total avec `ℓ` − meilleur total sans.

- **sûr** : `Δ ≥ 0,15` et `S ≥ 0,5` ;
- **doute** sinon. La sortie reste liée (meilleure hypothèse), mais la séance affiche « C'était laquelle ? » avec les deux
  meilleures hypothèses (la sienne et celle qui gagne sans elle).

On ne pose la question que pour les **14 derniers jours** et une fois par lien : au-delà, ou après « Plus tard », le lien
reste automatique sans bandeau (une pastille discrète sur la fiche).

## 7. Liens manuels

### 7.1 Fichier

`data-raw/plan-links.json` :

```json
{
  "v": 1,
  "links": [
    { "session": "2026-12-09|6 × 1000 m", "activities": ["482913"], "at": "2026-12-12T08:10:00Z" },
    { "session": "2026-12-11|footing 40 min", "activities": [], "missed": true, "at": "…" },
    { "activity": "482777", "unplanned": true, "at": "…" }
  ]
}
```

- `session` + `activities` (1 à 3) : lien imposé. `activities: []` + `missed: true` : séance déclarée manquée.
  Une sortie peut aussi être déclarée `unplanned` : jamais rapprochée.
- `skipped: true` (avec `reason` facultative, 120 caractères) : séance sautée volontairement (« Je la saute », feu rouge).
  Elle compte comme manquée pour l'assiduité, avec une mention à part (§ 9).
- Une séance ou une sortie n'apparaît que dans un lien ; un nouvel enregistrement remplace l'ancien.
- Validation dans `src/engine/entries.ts` (`validatePlanLinks` : champs connus seulement, 2 000 liens au plus, identifiants
  au format des sorties, dates valides), comme les autres saisies.

### 7.2 Routes et stockage

- NAS : `GET|PUT /api/plan-links` (garde `X-RunStat`, ≤ 64 Ko, écriture atomique), **sans** reconstruction : le
  rapprochement est calculé côté client (§ 11), le site recharge seulement le fichier.
- Local-first : zone raw, suit la sauvegarde chiffrée comme le reste de `data-raw/`.
- Recopié dans le snapshot (`planLinks`) par `buildSnapshot` pour que le site le lise avec le reste.

### 7.3 Effets d'un changement (fenêtre « Quelle sortie correspond ? »)

Calculés et dits **avant** d'enregistrer :

- sortie déjà liée à une autre séance → proposer l'échange (l'autre séance reçoit l'ancienne sortie si elle est candidate,
  sinon passe en manquée) ;
- sortie libérée → « non prévue » ;
- « Détection auto » → supprime les liens manuels de cette séance et de ses sorties, l'affectation est recalculée.

Accès : fiche d'une séance (« Changer l'association »), fiche d'une sortie (« Associer à une séance prévue », séances de la
semaine et des jours voisins), carte de doute de la vue Semaine.

## 8. Complétion d'une séance

Trois parties, chacune sur 100 :

- **Volume** : `r` du § 5.2 affiché tel quel (« 102 % ») ; note = `100 × min(r, 1/r)`.
- **Intensité** :
  - blocs avec allure visée : part des blocs dont l'allure tombe dans la fourchette ± 5 s/km (± 3 % en FC si la cible est
    une FC) ; un bloc trop rapide de plus de 10 s/km compte pour moitié ;
  - séance facile ou longue : 100 − pénalité si plus de 10 % du temps au-dessus de la zone 2 (`zones5`), pour ne pas
    récompenser un footing couru trop vite ;
  - zones seules : temps dans la zone visée / temps prévu dans cette zone.
- **Structure** : blocs faits appariés / blocs prévus (§ 5.3).

Note globale selon la nature :

| kind | volume | intensité | structure |
|---|---|---|---|
| quality | 0,3 | 0,4 | 0,3 |
| easy, long | 0,6 | 0,4 | — |
| race | — | — | — (temps de course face à l'objectif, déjà dans le bilan) |

Sans FIT ni tracé : volume seul, plus l'intensité estimée par la FC moyenne ; la note porte « estimée ».

Couleurs (repères de TrainingPeaks, d'après `r`) : vert 80-120 %, jaune 50-80 ou 120-150 %, orange au-delà, rouge = manquée.
La note globale décide de l'anneau ; la couleur de volume reste visible sur la liste de la semaine.

## 9. États et assiduité

### 9.1 États d'une séance prévue

| état | quand |
|---|---|
| faite | liée, note ≥ 80 |
| adaptée | liée, note < 80 |
| déplacée | faite, mais pas le jour prévu (s'ajoute à faite / adaptée) |
| à venir | date ≥ aujourd'hui, non liée |
| à rattraper | date passée, non liée, la semaine n'est pas finie |
| manquée | non liée, semaine finie ; ou `missed` |
| sautée | `skipped` |

Une sortie non liée à la fin de sa semaine : **non prévue** (jamais une pénalité).

### 9.2 Assiduité

- **Assiduité** = séances faites ou adaptées / séances prévues et échues (hors renfo), sur 4 semaines glissantes et sur
  tout le plan. Une séance adaptée compte pour 1 (elle a été faite) : la qualité se lit dans la complétion.
- **Séances clés** : même calcul sur `quality`, `long`, `race`. C'est le chiffre qui pèse sur la préparation.
- **Série** : semaines complètes d'affilée (toutes les séances clés faites, au moins 80 % des autres).
- Les séances sautées sont comptées comme manquées, mais listées à part (« 2 sautées sur avis du feu ») : sauter sur un
  feu rouge est une bonne décision, on ne la cache pas.

### 9.3 Effets ailleurs

- **Indice de préparation** : aujourd'hui, la projection suppose que tout le calendrier est fait. Avec l'assiduité des
  séances clés du plan en cours (au moins 3 semaines de recul), les volumes projetés sont multipliés par elle (bornée
  à [0,6 ; 1]). Dit dans `explain` du critère.
- **Aujourd'hui** : la séance du jour sait si elle est déjà faite (lien, et non plus « une sortie le même jour »).
- **Cycles** : `cycleTracking` remplace sa règle « même jour » par le rapprochement.
- **Export IA** : le plan suivi, les séances manquées et les notes de complétion des 4 dernières semaines.

## 10. Renfo et autres

Les séances `strength` et `other` n'entrent pas dans le rapprochement automatique (pas de sortie de course qui leur
corresponde). L'athlète peut les cocher « faite » (lien sans sortie, `done: true`). Elles s'affichent dans la semaine,
mais pas dans l'assiduité (question ouverte § 14).

## 11. Où vit le calcul

- `src/engine/plan/match.ts` (pur, sans Angular) : signatures, scores, affectation, confiance, complétion, états,
  assiduité. Entrées : séances prévues, sorties, liens manuels, date du jour. Sortie : liens avec origine et confiance,
  états, notes, doutes à poser.
- Appelé côté client par `ScienceService` (comme `evaluateGoal`), mis en cache tant que les données ne changent pas.
  Pas dans `buildSnapshot` : un lien manuel s'applique sans reconstruction.
- `fit.blocks` : dans `analyse()` (moteur), donc `FIT_VERSION` 7 et une reconstruction (déjà prévue par `needsUpgrade` sur
  l'appareil ; `build-fit` sur le NAS).

## 12. Plus tard

- **Apprentissage** : si l'athlète corrige souvent dans le même sens (footing du jeudi fait le vendredi), baisser la
  pénalité de décalage pour ce jour et ce type de séance (comptée dans `plan-links.json`, jamais ailleurs).
- **Déplacer** une séance à venir : réécrire sa date dans le plan importé (ou dans COROS par `updateTrainingPlan`), avec
  contrôle des jours durs d'affilée.
- **Lien COROS natif** : si le MCP indique qu'une activité a été faite depuis une séance programmée, l'utiliser comme lien
  sûr (à vérifier dans `getActivityDetail` ou la réponse du calendrier).

## 13. Lots

1. **Historique du calendrier** (§ 3.1) et vue Semaine simple : rapprochement sans structure (§ 5.4 seconde formule),
   liens manuels, états, assiduité. Utile tout de suite.
2. **`fit.blocks`** (`FIT_VERSION` 7), score de structure, complétion bloc par bloc, graphique prévu / réalisé.
3. **Fiche séance à venir** : feu (VFC, FC de repos, sommeil, fraîcheur), plan B, déroulé.
4. **Étapes COROS** : `queryScheduledWorkoutDetails` en lecture (liste blanche, parseur, test), pour les séances créées
   dans l'appli COROS.
5. Effets sur l'indice, l'export IA et les cycles (§ 9.3).

## 14. Tests à écrire (`match.spec.ts`)

- semaine dans l'ordre : chaque sortie sur sa séance, tout « sûr » ;
- fractionné et footing inversés (mardi ↔ mercredi) : échange reconnu par la structure, sans doute ;
- deux footings identiques, une seule sortie : doute posé, la sortie prend le plus proche en jours ;
- séance coupée en deux (échauffement + séance) : groupe préféré aux sorties seules ;
- sortie trop courte (40 %) : non associée, séance à rattraper puis manquée ;
- sortie en plus : non prévue ;
- dimanche ↔ lundi par-delà la semaine ;
- lien manuel prioritaire, échange annoncé, « Détection auto » ;
- lien orphelin après réimport du plan (même jour, même kind : suit ; sinon ignoré) ;
- séance COROS passée conservée par l'historique ;
- complétion : 6 × 1000 m avec la dernière hors cible = 5/6 en intensité ; footing couru trop vite pénalisé ;
- `fit.blocks` : tours de la montre, puis détection sur la vitesse (fixture `make-fit.mjs` avec 6 blocs).

## 15. Questions ouvertes

- Le renfo compte-t-il dans l'assiduité, ou à part ?
- Seuil de « faite » à 80 % de note globale : trop sévère pour un footing raccourci de 10 min ?
- Poser la question d'un doute dans une notification (PWA) ou seulement à l'ouverture ?
- `queryScheduledWorkoutDetails` : à ajouter à `READ_TOOLS` ?

## 16. Écarts connus avec ce qui est codé

- **Footing raccourci** (§ 15, seuil de 80) : il reste lié à sa séance avec l'état « adaptée » (note < 80), il n'est pas déclaré manqué.
  Le seuil n'a pas été changé.
- **Réglages de `fit.blocks`** (seuils, regroupements) : ils ont évolué au lot 5 ; la description à jour est dans la PR #49, pas au § 3.3.
- **Étapes COROS** (§ 3.2, lot 4) : non lues. `queryScheduledWorkoutDetails` ne sert que les séances **isolées** (date + `idInPlan`),
  pas celles d'un plan COROS (`queryTrainingPlanDetails`, hors liste blanche), et la forme exacte de sa réponse n'a pas pu être vérifiée
  sur un exemple réel. Une séance COROS sans étapes n'a donc pas de blocs prévus.
- **Indice de préparation** (§ 9.3) : l'assiduité multiplie ce que le calendrier ajoute (volume, sortie longue, bloc et km à l'allure),
  pas le D+ ni les sorties de nuit ; le recul de 3 semaines est compté depuis la première séance prévue.
- **Cycles** (§ 9.3) : `cycleTracking` utilise les états du rapprochement ; seule une séance inconnue de celui-ci retombe sur « une sortie le même jour ».
