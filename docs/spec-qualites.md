# Qualités travaillées : ce que chaque sortie apporte à la course préparée

Spec, 19 déc. 2026. Décisions du 19 déc. intégrées (§ 12). **Tous les lots codés** (`core/qualities.ts`, carte sur la fiche d'une sortie ; D+ et D− par bloc, `FIT_VERSION` 10) ;
règles ajustées sur les vraies sorties, voir § 3. Remplace l'idée d'une charge unique par séance (TRIMP, Tanda) par
un vecteur de **qualités** : chaque sortie en travaille plusieurs, plus ou moins, et chaque course en demande un mélange
différent.

## 1. But

- Dire pour chaque sortie **ce qu'elle a travaillé** (« seuil ++, base aérobie + ») et **ce qu'elle apporte à l'objectif**
  (un seuil compte beaucoup pour un 10 km, peu pour un ultra).
- Projeter, qualité par qualité, ce que le plan construit d'ici l'affûtage face à ce que la course demande.
- Donner des leviers précis : « il te manque du seuil », pas seulement « monte le volume ».

Hors périmètre : la fatigue (déjà portée par la fraîcheur, `pmc`), le ressenti, l'apprentissage automatique (une seule
personne ne fournit pas assez de courses pour apprendre un modèle, cf. Imbach 2022).

## 2. Ce que dit la littérature (résumé)

| Brique | Source | Ce qu'on en garde |
|---|---|---|
| Une charge, deux réponses (forme, fatigue) | Banister 1975-1990 | La mémoire exponentielle, une par qualité |
| Charge par filière | Firstbeat (TE aérobie / anaérobie, Load Focus), Skiba (aTISS / anTISS), modèle 3D (arXiv 2503.14841, 2025) | Plusieurs charges au lieu d'une |
| Intensité jugée face à l'allure de course | Kenneally et al. 2018, 2021 | La qualité « spécifique », propre à chaque objectif |
| Déterminants de la performance | Joyner & Coyle (VO₂max, fraction tenue, économie), Gastin 2001 (part aérobie selon la durée) | Les poids de chaque qualité selon la course |
| Durabilité, « 4ᵉ paramètre » | Maunder 2021, Jones 2023, Hunter 2025 | Une qualité à part, nourrie par les sorties ≥ 75-90 min |
| Ce qui est corrélé au chrono | Casado 2021 (volume facile, tempo, fractions courtes ; fractions longues peu) | Le footing compte (base aérobie), sans rendement infini |

Pas d'essai qui isole la sortie longue finie vite : son bonus de durabilité est une hypothèse d'entraîneur, à garder modeste.

## 3. Les qualités

Huit qualités, calculées depuis le résumé FIT de chaque sortie (`zones3`, `zones5`, `blocks`, `km`, `durability`, `climb`,
`descent`, `terrain`). Calcul côté client, comme `planMatch`. Seule la détection des séances de côte demande d'enrichir
l'analyse (D+ et D− par bloc, § 3.2).

**Repères d'intensité.** L'allure au seuil d'abord : `thresholdPace` de COROS (EvoLab), avec `lt2Hr` pour la FC. Sans COROS
(Strava, Garmin, appli publique sans montre COROS), repli sur la vitesse critique de tes meilleurs efforts (`criticalSpeed`),
proche de l'allure au seuil. LT1 (`lt1Hr`) pour le facile.

| Qualité | Ce qu'elle représente | Dose d'une sortie (minutes équivalentes) |
|---|---|---|
| **Base aérobie** | Capillaires, mitochondries, endurance à allure facile | Toute minute sous LT2, celles au-delà pour moitié (les footings tournent souvent autour de LT1 : en compter la moitié les sous-estimait) |
| **Seuil** | Allure tenue 45-60 min (10 km - semi) | Blocs de travail entre 92 et 106 % de l'allure au seuil (en vitesse ; l'allure 10 km y tombe), 85-92 % pour moitié ; sortie continue : tours au km ajustés à la pente, mêmes bornes ; trail et côtes : minutes au-delà de LT2 (FC) |
| **VO₂max** | Allures tenues 3-10 min | Blocs au-delà de 106 % de l'allure au seuil, 8 min au plus (× 1,5 par minute) ; plus long : seuil ; en côte, blocs à la FC du seuil ou plus |
| **Durabilité** | Tenir la distance : garder allure et efficacité après des heures | Minutes au-delà de 75 min (× intensité) ; × 1,3 au plus si la fin est plus rapide que le début (km ajustés à la pente) sans dérive de FC (`durability`) |
| **Spécifique** | Temps à l'allure de la course visée | Minutes à ± 6 % de l'allure cible, poids 1 à l'allure, 0 à ± 6 % ; **propre à chaque objectif** |
| **Montée** | Force et rendement en côte | Séance de côte détectée (§ 3.2) : temps de travail en montée ; trail : minutes sur pente ≥ 8 % + 0,4 × 3-8 % ; route hors séance : au rabais (½ et 0,15) |
| **Descente** (trail seulement) | Technique, résistance musculaire à l'excentrique | Séance de descente détectée : temps de travail en descente ; sinon D− et vitesse sur pente ≤ −8 % face au plat (`terrain`) |
| **Économie et foulée** | Coût énergétique de la foulée, à toute allure | Renfo et pliométrie cochés (15 min équivalentes par séance), seuil et intervalles longs pour moitié, courts pour un quart, côtes en répétitions, lignes droites (½ min chacune), éducatifs si nommés (révisé le 19 déc., voir § 11) |

Règles :
- **Vitesse d'abord, FC en dernier recours.** La FC ne juge que les côtes et le trail (la vitesse n'y dit plus l'effort) :
  une FC qui dérive en fin de footing n'est jamais du seuil.
- **Fractionné : la vitesse prime sur la FC.** Sur des répétitions courtes, la FC n'a pas le temps de monter : les blocs
  (`fit.blocks`, vitesse ajustée à la pente) disent l'intensité, la FC sert pour le continu.
- **Une même minute peut nourrir plusieurs qualités** : 20 min au seuil dans une sortie longue nourrissent seuil, base et
  durabilité.
- **Pas de qualité négative.** Une sortie ne retire jamais rien ; l'absence de travail se voit par l'oubli (§ 4).
- **Route : la descente ne compte pas** (ni dose, ni poids) ; trail : montée et descente séparées.
- Le renfo entre enfin dans le calcul, par l'économie et la foulée (aujourd'hui il ne compte pas dans l'indice).
- Sans FIT (Strava sans tracé, saisie) : nom de séance (`inferKind`) + FC moyenne, marqué « estimé ».

### 3.1 Exemples (à valider sur tes vraies sorties au lot 1)

- Footing 45 min à 6:10 : base ≈ 45, le reste ≈ 0.
- Seuil 3 × 8' : seuil ≈ 24, base ≈ 30 (échauffement, récupérations).
- Côte 8 × 120 m : montée ≈ 4 min de travail, économie ≈ 8 répétitions courtes, base ≈ 35.
- Footing + lignes droites : base ≈ 40, économie ≈ 6 lignes droites.
- Sortie longue 1 h 45 finie 15 s/km plus vite : base ≈ 95, durabilité ≈ 30 × 1,3, spécifique si la fin est à l'allure.

### 3.2 Reconnaître une séance de côte (montée ou descente)

Une séance « pour travailler la montée » se reconnaît à sa structure, pas à son dénivelé total (une sortie vallonnée en a
autant) :
- **Blocs répétés sur la même pente** : au moins 4 blocs de travail de durée voisine (± 25 %), chacun avec une pente
  moyenne ≥ 4 % (route) ou ≥ 8 % (trail) dans le même sens, séparés par des récupérations de sens opposé (le retour).
  Montée si les blocs montent, descente s'ils descendent vite (vitesse face à ta courbe vitesse / pente de `terrain`).
- **Ou un long bloc continu en montée** (≥ 6 min à ≥ 5 %) : montée longue, seuil en côte (compte aussi pour le seuil
  à l'effort, par la FC).
- **Le nom aide** : « côte », « montée », « endurance de force », « descente » divisent par deux la pente demandée et
  tolèrent des durées plus inégales (± 40 % : pyramides de côtes courtes).
- **Tels que codés (lot 2)** : les blocs de côte font 6 blocs de travail sur 10, ou la moitié du temps de travail (une séance
  côtes + fartlek, un long échauffement compté comme bloc) ; descente en trail seulement, sans critère de vitesse (le
  D− du bloc suffit, les blocs sont déjà les passages rapides) ; pas de critère sur les récupérations.
- Il faut pour cela **le D+ et le D− de chaque bloc** : `analyse()` les ajoute à `fit.blocks` (deux valeurs de plus,
  `FIT_VERSION` 10 ; reconstruction à l'ouverture en local-first comme pour la version 9).

## 4. De la dose à la qualité acquise

Pour chaque qualité, mémoire exponentielle (la partie « forme » de Banister, sans la fatigue) :

`acquis_q(t) = Σ dose_q(i) × exp(−(t − tᵢ) / τ_q)`

En clair : une séance compte entièrement le jour où elle est faite, puis de moins en moins. La constante de temps τ dit à
quelle vitesse : une séance de seuil (τ = 28 j) compte encore pour moitié au bout de 19 jours (τ × ln 2), pour un quart au
bout de 39 jours. Valeurs fixes, tirées des études de désentraînement (la VO₂max se perd plus vite que la base) :

| Base | Seuil | VO₂max | Durabilité | Spécifique | Montée | Descente | Économie |
|---|---|---|---|---|---|---|---|
| 42 j | 28 j | 21 j | 35 j | 21 j | 28 j | 21 j | 21 j |

Rendements décroissants : `niveau_q = 1 − exp(−acquis_q / K_q)`, où `K_q` est la **cible** de la course (§ 5). Doubler les
footings ne double pas la base.

## 5. Ce que demande une course

Poids `w_q` de chaque qualité (somme 1), **fixes, d'après la littérature**, interpolés selon la durée de course prévue
(log du temps) ; en trail, montée et descente proportionnelles au D+ et au D− par km. Valeurs de départ :

| Course | Base | Seuil | VO₂max | Durabilité | Spécifique | Montée | Descente | Économie |
|---|---|---|---|---|---|---|---|---|
| 5 km | .20 | .20 | .30 | .00 | .15 | .05 | — | .10 |
| 10 km | .25 | .30 | .15 | .05 | .10 | .05 | — | .10 |
| Semi | .30 | .30 | .05 | .10 | .10 | .05 | — | .10 |
| Marathon | .30 | .20 | .05 | .25 | .10 | .00 | — | .10 |
| Trail 25-40 km | .25 | .15 | .05 | .15 | .05 | .20 | .10 | .05 |
| Ultra | .30 | .05 | .00 | .30 | .00 | .20 | .10 | .05 |

Cibles `K_q` (acquis attendu au début de l'affûtage) : reprises des repères actuels de la préparation (volume, sortie longue,
km à l'allure, bloc à l'allure, D+ de `readiness`), et proportionnées à l'ambition par `goalDemand` comme aujourd'hui.

## 6. Place dans la confiance

Recommandation : **compléter Tanda, pas le remplacer.**
- Tanda reste le modèle du **niveau** projeté par le volume (le mieux validé).
- **Les qualités remplacent les critères actuels de la préparation** (décidé) (volume, sortie longue, km à l'allure, bloc, D+), qui
  deviennent des cas particuliers d'une seule grille : `prep = Σ w_q × niveau_q`, toujours ajustement « Préparation »
  = 4 % × (1 − prep).
- **Avec le plan** : la dose des séances à venir vient de leurs **étapes** (« 3 × 8' @ 4:25 » = 24 min de seuil) ; ici
  les étapes sont fiables, puisqu'il s'agit de minutes à une intensité et non d'allure moyenne. Sans étapes : dose type
  de la nature de la séance, d'après tes séances faites de même nature.
- **Leviers** : la qualité la plus « rentable » (`w_q` × manque atteignable), dite en clair (« 2 séances de seuil de plus
  par quinzaine : +3 points »).
- Affûtage : acquis mesuré au début de l'affûtage (`trainingRef`), comme aujourd'hui.

## 7. Écrans

- **Fiche d'une sortie** : « Ce que cette sortie a travaillé » (une barre par qualité) et « Pour le 10 km de Blagnac : apport
  ★★☆ » (Σ w_q × dose, rapporté à une séance type de la préparation).
- **Journal › Volume** : semaines empilées par qualité.
- **Fiche d'un objectif, partie Préparation** : les qualités, acquis aujourd'hui → projeté avec le plan → cible.
- **Export IA** : les qualités et leurs manques (pas de nom de sortie).

## 8. Validation

- Lot 1 seul, sans effet sur la confiance : afficher les doses sur tes sorties, vérifier qu'elles disent ce que tu as fait.
- Rejeu de l'historique (`confidenceHistory`) sur tes courses passées : contrôle de cohérence (une course bien préparée
  doit sortir mieux notée), pas un ajustement des poids sur une dizaine de courses.
- Tests sur les fixtures du moteur, et sur des cas types (footing, seuil, côtes, sortie longue progressive).

## 9. Bilan du plan : prévu, fait, et ce qu'on en retient

Avec le rapprochement (`planMatch` : faite, adaptée, manquée, sautée, complétion, structure), les doses par qualité et le
suivi des cycles, on peut écrire un **mini bilan** : par semaine (Journal › Plan), à la fin d'un cycle (sa fiche a déjà un
bilan) et dans le bilan d'une course (préparation vue après coup).

Contenu :
- **Verdict** en une phrase et un chiffre (« Plan suivi à 86 %, seuil et sortie longue au rendez-vous, côtes en retrait »).
- **Prévu / fait par qualité** : dose des séances prévues (d'après leurs étapes) face à la dose des sorties faites
  (« seuil : 72 min sur 80 prévues ; montée : 10 sur 25 »).
- **À garder** et **à corriger** : trois de chaque au plus, tirés d'une liste fixe de constats, chacun avec le chiffre qui le
  prouve. Jamais de jugement sans donnée.
- **Effet mesuré** : efficacité des footings comparables avant / après, chronos probables, confiance au début et à la fin.

Constats prévus (déjà calculables, sauf mention) :

| Constat | Source | Sens |
|---|---|---|
| Séances clés faites | `adherence.keyLast4` | à garder / à corriger |
| Footings trop rapides (temps au-dessus de LT1 dans les séances faciles) | `zones3` des sorties liées à une séance facile | à corriger (erreur classique) |
| Fractions plus rapides que prévu (> 5 s/km sur les blocs) | complétion bloc par bloc (`structure.ts`) | à corriger (fatigue, séance suivante ratée) |
| Fractions tenues jusqu'au bout / qui s'effondrent | vitesse des blocs dans l'ordre | à garder / à corriger |
| Sortie longue tenue, finie vite sans dérive | durabilité (§ 3) | à garder |
| Deux séances dures d'affilée | `hardNeighbour` | à corriger |
| Hausse de volume trop brutale (> 10 %/sem, ratio aigu/chronique > 1,5) | `pmc`, ACWR | à corriger |
| Séance manquée après une semaine chargée (motif « fatigue ») | `missed` / `skipped` + `reason` | à corriger : alléger la semaine d'avant |
| Renfo fait / prévu | `adherence.strength` | à garder / à corriger |
| Qualité très en dessous du prévu | doses (§ 3) | à corriger, avec le levier correspondant |

Faisable : c'est surtout de l'assemblage de calculs existants ; le travail est de choisir des seuils fiables et des phrases
justes. Repris dans l'export IA (« Ajuster mon plan ») pour que l'IA parte du même constat.

## 10. Validation

- Lot 1 seul, sans effet sur la confiance : afficher les doses sur tes sorties, vérifier qu'elles disent ce que tu as fait.
- Rejeu de l'historique (`confidenceHistory`) sur tes courses passées : contrôle de cohérence (une course bien préparée
  doit sortir mieux notée), pas un ajustement des poids sur une dizaine de courses.
- Tests sur les fixtures du moteur, et sur des cas types (footing, seuil, côtes, lignes droites, sortie longue progressive,
  descente en trail).

## 11. Lots

1. `core/qualities.ts` (pur) : dose par sortie, repères (allure au seuil, vitesse critique), tests ; barres sur la fiche
   d'une sortie.
2. D+ / D− par bloc dans `analyse()` (`FIT_VERSION` 10), détection des séances de côte et de descente. **Fait** : sur 620 sorties,
   21 séances de côte reconnues (dont « Qualité réduite », sans nom de côte, et « Côtes + fartlek », mixte), 14 faux positifs
   de l'ancienne règle écartés (sorties avec accélérations, trails de course) ; tolérance ± 40 % avec un nom (pyramides) ; vitesse
   des blocs ramenée au plat.
3. Mémoire, poids des courses, niveau par qualité ; carte dans Comprendre. **Fait** (`core/quality-load.ts`,
   `sections/qualities.ts`). Ajouts en codant : dose d'une seule séance plafonnée (au-delà, un quart : une SaintéLyon mettait
   base et durabilité à 100 % pour des semaines) ; repères hebdomadaires hors base (seuil, VO₂max, durabilité, spécifique, montée,
   économie) d'après les séances type des plans de Daniels et Pfitzinger, base = volume conseillé × allure des footings ; trail :
   montée = D+ / 25 min par semaine (20 à 120), descente = D− / 40 (10 à 80) ; niveau ramené à 100 % au repère tenu chaque
   semaine (la moitié du repère vaut 61 %).
4. Doses des séances prévues (étapes) ; les qualités remplacent les critères de la préparation dans `evaluateGoal` ; leviers. **Fait**
   (`plannedQualities`, `typicalRates`, `qualityItems`). Choix en codant : la base reste dans le volume (Tanda), pas de critère à
   part ; « Durabilité » mesurée (perte d'efficacité) gardée, renommée « Tenue en fin de sortie longue » (elle dit le résultat, la
   qualité dit la dose) ; sans plan, `projected` = le repère tenu chaque semaine (leviers). Sur tes données (après la révision de l'économie ci-dessous) : 10 km de Blagnac
   27 → 26 % (avec le plan : seuil, VO₂max, spécifique couverts ; économie 17 % aujourd'hui, aucun renfo coché, 81 % au début
   de l'affûtage avec le renfo des jambes et le seuil du plan) ; trail de Quillan 22 → 19 % (montée 49 %, descente 32 %, seuil 52 % en décembre).
   **Économie revue** (19 déc., remarque : « ce n'est pas que des lignes droites, c'est surtout le seuil et garder une bonne
   foulée à toute allure ») : d'après la littérature, renfo lourd et pliométrie 2 à 3 fois par semaine ont l'effet le plus net
   (méta-analyses Balsalobre-Fernández 2016, Llanos-Lagos 2024 ; 2 à 8 % selon la revue de Barnes et Kilding 2015) ; la course
   intensive continue et les intervalles longs, +3 % en 6 semaines, les intervalles courts presque rien (Franch 1998) ; les côtes
   intenses, +2,4 % (Barnes 2013) ; les lignes droites n'ont qu'une preuve indirecte (neuromusculaire). Garder son économie dans la
   fatigue relève de la durabilité (sorties longues et volume : économie mieux tenue). Dose en minutes équivalentes : renfo coché
   15, seuil × ½, tempo × ¼, intervalles ≥ 2 min × ½, plus courts × ¼, côtes en répétitions × 1, lignes droites ½ min, éducatifs 5 ;
   repère 50 min par semaine (5 et 10 km), 45 (semi), 40 (marathon, trail), 30 (ultra) ; plafond d'une séance 30.
5. Bilan du plan (semaine, cycle, course) ; export IA. **Fait** (`core/plan-review.ts`, `ui/plan-review.ts`,
   `ScienceService.planReview` / `goalPlanReview`) : Journal › Plan (« Semaine » / « Tout le plan »), fiche d'un cycle (« Ce qu'on
   en retient »), bilan d'une course (« La préparation vue après coup », du début de son plan à la veille, sinon les 12 semaines
   d'avant ; avec l'efficacité des footings), export IA (« Bilan : prévu, fait… » dans le suivi des 4 dernières semaines). Choix en
   codant : sur route, la montée « prévue » d'une séance sans côte nommée vient des habitudes de terrain (doses types), pas du plan :
   écartée, comme la descente ; une course (SaintéLyon) faisait bondir le ratio aigu / chronique : les 7 jours qui suivent une course
   ne comptent pas ; le prévu s'arrête au dernier jour jugé (semaine en cours : à ce jour). Effet mesuré : efficacité des footings
   seulement (le cycle montre déjà son VDOT ; les chronos et la confiance au début et à la fin restent à faire, par l'historique).
   Sur tes données (plan du 10 km de Blagnac, 30 nov. → 19 déc.) : plan suivi à 89 %, seuil au rendez-vous (24 min sur 24),
   économie en retrait (15 sur 49, renfo non coché) ; à corriger : footings au-dessus de LT1 (3 sur 5, 42 % du temps).
6. Journal, glossaire, CLAUDE.md, page Confidentialité si besoin (aucun nouveau flux prévu). **Fait** : apport d'une sortie pour
   la course qu'elle prépare sur sa fiche (`raceContribution` de `quality-load.ts`, `ScienceService.contribution` : Σ poids × min(1,
   dose / repère de la semaine), « couvre ≈ 25 % de ce que la course demande en une semaine, surtout le seuil », une étoile dès 4 %,
   deux dès 12 %, trois dès 25 % ; course à venir dans les 26 semaines, pas la course elle-même) ; Journal › Volume, « Qualités
   travaillées » : 26 semaines empilées par qualité, hors base aérobie (elle écraserait le reste), renfo coché en économie ; export IA :
   « Ce que cette sortie a travaillé » (export d'une sortie) et « Qualités acquises » avec les manques (profil), glossaire `qualites` ;
   page Confidentialité : ce que l'export dit en plus (bilan, qualités), aucun nouveau flux.
7. Retours du 19 déc. sur la fiche d'une sortie. **Fait** : étoiles et « couvre ≈ 32 % … » remplacés par un mot (Séance clé, Utile,
   Entretien) et une phrase reliée au niveau de la qualité pour la course (« Elle fait avancer le seuil, encore en retard pour cette
   course (39 % du niveau visé) : 24 min, les deux tiers de ce qu'il te faut par semaine ») ; « À garder / À corriger » sur chaque
   sortie (`core/run-review.ts`) ; une course compte à part : pas d'apport, un bilan de la course (temps, record ou même parcours en
   trail, prédiction de la veille, niveau, gestion des deux moitiés selon la durée, effort, récupération), série « Course » dans
   Journal › Volume ; son effort reste dans la mémoire des qualités (une course est une grosse séance).

## 12. Décisions (19 déc. 2026)

- Les six qualités proposées, plus **descente** (trail seulement) et **économie et foulée** (route et trail) : huit.
- Repère d'intensité : **allure au seuil** (COROS), vitesse critique en repli.
- Séances de côte reconnues par leur structure ; route : montée seulement.
- **Les qualités remplacent les critères actuels de la préparation.**
- Poids des courses : **fixes, d'après la littérature**.
- Sortie longue finie vite : bonus de durabilité × 1,3 au plus (« tenir la distance »).
- Mémoire : constantes fixes tirées de la littérature (§ 4) ; à confirmer.
- Bilan du plan : oui, lot 5.
