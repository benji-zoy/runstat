# RunStat

Dashboard Angular 21 (standalone + signals, Chart.js) alimenté par un snapshot JSON (`public/data/coros.json`, nom historique)
des données COROS ou Strava (voir Sources).
Interface en français. Node : 24.24 dans les conteneurs et la CI, 24.14 sur le poste → rester sur Angular 21 (le CLI 22 exige Node ≥ 24.15).
`overrides` de `package.json` : vite 7.3.8, undici ≥ 7.30.5, semver 7 ≥ 7.8.6 (failles de l'outillage d'Angular 21, audit du 17 déc.) ;
à retirer au passage à Angular 22, qui corrige aussi le reste de `npm audit` (tar, glob, minimatch, css-what : outillage seulement,
`npm audit --omit=dev` = 0).

## Synchronisation automatique (NAS, `scripts/sync/`)

Le conteneur `runstat-sync` (NAS, `scripts/sync/server.mjs`) lance `scripts/sync/run.mjs` pour chaque compte hébergé (voir Comptes),
un run à la fois (`queue.mjs`), au démarrage, toutes les 3 h
et à la demande (bouton de l'en-tête, `core/sync.service.ts` → `/api/sync`, proxy nginx ; masqué sans ce service ; `POST /api/fit?id=` →
`run.mjs --fit <id>` : le FIT d'une seule sortie puis build-fit + build-data, sans toucher à la fenêtre de synchro ; `POST /api/fit?days=14` → `--refit` : retélécharge en écrasant les FIT, tracés Strava et détails COROS (dénivelé) des derniers jours, efface leur `fit-derived/`, puis reconstruit ; bouton « Relancer les FIT récents » de Réglages › Sources, `refetchRecent` du moteur, aussi sur l'appareil) : COROS (activités des derniers jours
fusionnées dans `records.txt`, détails, forme, charge cumulée dans `load.txt`, calendrier, FIT jusqu'au quota) et Google Health API
(santé quotidienne + sommeil → `data-raw/health-api.json`, prioritaire sur `health.json` de Takeout), recouvrement de
3 jours, puis build-fit, build-data, fit-queue, météo. **Le NAS fait foi pour `data-raw/`** : `npm run nas -- pull` avant
de travailler sur les données. Les objectifs, bilans, classements et réglages se saisissent dans le site (voir Saisie) ; à la main,
`npm run nas -- push goals.json athlete.json results` (pris en compte au run suivant). FC max/repos ou seuils modifiés dans
`athlete.json` → `build-fit --force` (empreinte `athleteFit` dans l'état ; poids, taille, `raceWeights` ne recalculent pas les FIT). État : `data-raw/sync-state.json` (dernier succès,
dernière erreur, ré-autorisation) ; réponses brutes : `data-raw/raw/<source>/<type>/`. Logs : Container Manager.
- Clients et synchro dans le moteur (`src/engine/sync/`, les mêmes que sur l'appareil, voir Appli publique) : `coros.ts` (MCP HTTP sans
  session, **liste blanche `READ_TOOLS`** pour `callTool` ; seules écritures : `WRITE_TOOLS` = `createTrainingPlan`, `updateTrainingPlan`
  par `callWriteTool`, sans nouvel essai, et seulement pour « Envoyer dans COROS » d'un plan importé, voir Plan d'entraînement ; outils
  renommés par COROS le 17 déc. 2026 : `queryActivitySummary` (ex-`getActivityDetail`), `queryEvoLab` section `overview` / `trainingLoad`
  (ex-`queryFitnessAssessmentOverview` / `queryTrainingLoadAssessment`), même texte ; `queryRestingHeartRate` retiré). Détails, forme et
  charge sont des étapes **non bloquantes** (`optionalStep` : un outil retiré ou une réponse illisible est noté « … indisponible » dans le
  résumé, le calendrier et les FIT continuent ; seules une ré-autorisation ou une limite de débit arrêtent la synchro). **Historique EvoLab**
  (`syncEvoLab`) : `queryEvoLab` section `overview` avec `startDate`/`endDate` (366 jours au plus par appel, plus ancien accepté) → une ligne
  par jour (VO2max, niveau, allure et FC seuil les jours d'évaluation, charge sinon) fusionnée dans `data-raw/evolab.txt` (`mergeEvoLab`) ;
  premier passage jusqu'à la première sortie de `records.txt` par tranches (12 par synchro, `evolabDone` dans l'état), ensuite les
  derniers jours ; `parseEvoLab` → `evolab` du snapshot (jours avec VO2max, absent sans fichier), courbe « VO2max montre » de
  Comprendre › Est-ce que je progresse ? et évolution sur 12 mois, `strava.ts` (GET sur `READ_PATHS`), `garmin.ts` (Personal API,
  GET sur `READ_PATHS` + `READ_PARAMS`), `google.ts` (API v4 ; filtres en
  snake_case `daily_resting_heart_rate.date`, contrairement à la doc ; jeton par un point injecté), `run-sources.ts` (`sourceSync` : une
  synchro par source, `syncOne` pour « Affiner »), `http.ts` (`fetchRetry`, `ReauthRequired`, `RateLimited`, magasin de jetons `TokenStore`
  avec `savedAt` et `refresh` facultatif ; `guardedRefresh(…, rejected)` : un 401 avant l'expiration force un renouvellement, une fois, avant
  la pause « ré-autorisation » de COROS ou Strava). Fenêtre de chaque synchro : `windowStart` (jamais plus de 30 jours avant la dernière
  donnée connue, même si la dernière réussite est ancienne). `coros.mjs`, `strava.mjs`, `garmin.mjs`, `google-health.mjs` et `run.mjs` n'en sont que des enveloppes Node
  (jetons dans un dossier de secrets : `nodeTokens` de `secrets.mjs`, `savedAt` = date du fichier ; zone raw = `NodeStore`).
  Pas de score de préparation, de score de sommeil ni de FC intraday par l'API.
- **Calendrier COROS** (séances prévues : plans d'entraînement et séances isolées) : `queryTrainingSchedule` sur 120 jours
  (`PLAN_DAYS`) à chaque synchro COROS, activités ou santé (`syncCorosPlan`, jamais bloquant), `parseSchedule` (blocs sans champ de séance ignorés :
  notes et consignes de la réponse MCP) →
  `data-raw/planned.json` (`{ source, fetchedAt, from, to, sessions: [{ date, name, distanceKm, durationSec, load, fromPlan? }] }`,
  remplacé à chaque fois), recopié dans `planned` du snapshot quelle que soit la source d'activités. **Garmin : impossible**,
  la Personal API n'a aucun point d'accès calendrier ni séance planifiée (Swagger vérifié le 8 nov. 2026).
- Tokens dans `secrets/` (poste) ou `users/<id>/secrets/` (NAS), jamais affichés. Connexion depuis le site, pour chaque compte :
  Réglages › « Connecter COROS » / « Connecter Google » (`oauth-connect.mjs`, `GET /api/coros|google/connect` puis `/callback`, mêmes
  gardes que Strava : state aléatoire lié au compte, 10 min, usage unique, `redirect_uri` = origine ts.net de `SYNC_PUBLIC_ORIGINS`, retour
  `/aujourdhui?coros|google=ok|refus&raison=…`). COROS : client public enregistré dynamiquement pour cette adresse, PKCE ; client et jetons
  écrits ensemble au retour seulement (jamais un client neuf à côté d'anciens jetons). Google : client OAuth « Web » du propriétaire
  (`users/<propriétaire>/secrets/google-client.json`, transmis aux runs des proches par `RUNSTAT_GOOGLE_CLIENT`, jamais recopié) ; y
  déclarer l'URI `https://<hôte ts.net>/api/google/callback` dans la console Google Cloud et, en mode test, ajouter chaque proche comme
  testeur (jetons de 7 jours). Secours sur le poste : `npm run auth -- coros | google` (navigateur + loopback), puis copier les fichiers
  de jetons dans `users/<id>/secrets/` du NAS. Le refresh token COROS change à chaque renouvellement : un seul détenteur (le NAS),
  sinon l'autre est révoqué.
- `npm run test:sync` (parseurs, fusions idempotentes, liste blanche, validation de la saisie ; `strava.test.mjs` : archive Strava,
  tracés, santé COROS sur les fixtures fictives de `scripts/sync/fixtures/` ; `strava-connect.test.mjs` : connexion Strava, fetch bouchonné ;
  `accounts.test.mjs` : identité par zone, cloisonnement A/B, administration, invitations, file, migration ; `oauth-connect.test.mjs` :
  connexion COROS et Google, fetch bouchonné ; `public-api.test.mjs` : CORS, passkeys ES256/RS256, sessions et ré-authentification,
  sauvegarde cloisonnée et versionnée, relais, limites, aller-retour chiffré du client du moteur contre le vrai serveur), `npm run spike -- coros | google` (dumps bruts).

## Sources au choix (`data-raw/sources.json`, `scripts/sync/sources.mjs`, `core/sources.ts`)

`{ "activities": "coros" | "strava" | "garmin", "health": "google" | "coros" | "garmin" | "none" }`, absent = COROS + Google Health ; modifiable dans
Réglages (`GET|PUT /api/sources`, reconstruction complète). Une seule source d'activités par instance, sans dédoublonnage.
`run.mjs` ne synchronise que les sources choisies ; `build-data` les recopie dans `sources` et chaque sortie porte `source`.
Assistant « Que choisir ? » dans Réglages › Sources (`ui/forms/source-guide.ts`, logique pure `core/sources-advice.ts` : montre × abonnement Strava × Google Health → source, marche à suivre, limites ; « Appliquer » ne remplit que les sélecteurs) : à tenir à jour si une source change.
L'interface lit `ScienceService.caps()` (`CAPABILITIES`) pour masquer ce que la source ne fournit pas (charge, TE et focus,
VO₂max et prédictions de la montre, ratio de charge, quota FIT) ; sans santé, la carte Récupération de Comprendre disparaît.
- **Strava** : identifiants `strava:<id>`, fichiers `strava-<id>` (`fileKey`, pas de « : » sur le partage SMB), `sportType` au code
  COROS (100 route, 101 tapis/virtuel, 102 trail). Sorties dans `data-raw/strava/activities.json` (`src/engine/parsers/strava.ts`).
  Replis dans `build-data` : charge = TRIMP (`fit.trimp`, sinon FC moyenne), meilleur km = effort FIT de 1 000 m, départ = premier
  point du tracé ; `fitness: null`, `load: []` ; le modèle Coros sort seul du consensus de prédiction ; `workout_type` course → `race`.
- **Archive Strava** (historique, conforme : ses propres données) : `npm run strava -- <export.zip>` sur le poste, ou Réglages ›
  « Importer l'archive » (`POST /api/strava/archive`, flux vers `data-raw/import/`, 2 Gio au plus, puis `run.mjs --import-strava`,
  zip supprimé). `activities.csv` (en-têtes anglais ou français, colonnes en double, dates UTC → Europe/Paris), FIT décompressés
  dans `fit/`, GPX/TCX dans `tracks/*.gz` lus par `src/engine/fit/track.ts` (même structure que `fit-file-parser`, puis `analyse()` du moteur).
  Lecteur zip maison (`zip.mjs`, zip64, sans dépendance). Le numéro du fichier de l'archive n'est pas l'id de l'activité.
  Bornes contre une archive piégée : une entrée du zip ne sert qu'une fois (même pointée par plusieurs lignes du CSV), 256 Mio par
  entrée, `MAX_IMPORT_BYTES` (8 Gio décompressés par import, ramenés à l'espace restant du compte : `RUNSTAT_IMPORT_MAX_BYTES` posé par
  `server.mjs`), `MAX_CENTRAL_DIR` (64 Mio) ; envoi refusé si la taille annoncée dépasse l'espace restant ; `mem_limit: 1g` sur
  runstat-sync. Run tué (signal) : `server.mjs` retire le verrou et l'archive et le compte comme un échec ; au démarrage, archives en
  attente (`data-raw/import/`, file en mémoire perdue) et verrous effacés. Verrou `.sync.lock` créé en `wx`, repris si son processus
  n'existe plus. Jetons (`nodeTokens`) : un fichier réécrit par un autre depuis la lecture du run (reconnexion depuis le site) n'est
  pas écrasé ; « Envoyer dans COROS » ne reporte que le statut sur la version actuelle du plan (modifié entre-temps → `editedAt`).
- **API REST Strava** (`strava.mjs`, GET sur la liste blanche `READ_PATHS`) : le MCP officiel `mcp.strava.com` est réservé à Claude et aux
  abonnés, et la politique API interdit de le relayer. Pas d'appli commune : chacun crée la sienne sur strava.com/settings/api
  (abonnement Strava requis pour la créer ; sinon, l'archive), avec pour **Authorization Callback Domain l'hôte ts.net du site**
  (`<nas>.<tailnet>.ts.net`, première adresse HTTPS de `SYNC_PUBLIC_ORIGINS` ; localhost est toujours accepté). Réglages › Synchro Strava : Client ID + Client Secret
  (`PUT /api/strava/client` → `secrets/strava-client.json`, jamais relu par le site ; changer d'appli efface les jetons), puis
  « Connecter Strava » (`strava-connect.mjs`) : `GET /api/strava/connect` (state aléatoire en mémoire, 10 min, usage unique ; 302 vers
  l'autorisation Strava, scope `read,activity:read_all`, `redirect_uri` = origine du site lue dans X-Forwarded-Host / Host et
  X-Forwarded-Proto, transmis par nginx, acceptée seulement si elle est dans `SYNC_PUBLIC_ORIGINS` de `docker-compose.yml`, sinon
  localhost seul), `GET /api/strava/callback` (state vérifié, sans en-tête X-RunStat puisque c'est une navigation : rien n'est écrit
  sans state valide ; échange du code, `strava-tokens.json` avec le scope accordé, `reauthSince` levé, synchro lancée) puis
  `/aujourdhui?strava=ok|refus&raison=…` (message sous le bouton de synchro, paramètres retirés). `GET /api/sync` ajoute
  `stravaClient`, `stravaConnected`, `stravaAthlete` (prénom et n° d'athlète, jamais les jetons) et `stravaOrigin` (première adresse HTTPS
  de la liste : Réglages y envoie le bouton et l'affiche comme domaine de rappel dans le guide pas à pas). En secours : `npm run auth -- strava`
  sur le poste, puis copier `strava-tokens.json` sur le NAS. Un seul athlète par instance pour l'instant. Synchro : activités depuis la dernière date − 3 jours,
  streams et tours de la montre (`/activities/<id>/laps`, bornés par `start_index` / `end_index`, ramenés au chrono par `lapsFromIndices` de
  `track.ts`) de 40 sorties par run → `tracks/strava-<id>.json.gz` ; tours en échec : streams gardés, tours redemandés ensuite ; tracés déjà
  là sans tours (`laps` absent d'`activities.json`) complétés avec ce qui reste du run, puis réanalysés ; arrêt à 90 % du quota des 15 min. `STRAVA_API_URL` pour la nouvelle
  adresse obligatoire au 1er juin 2027. Politique Strava : cache de 7 jours au plus (§ 6.2), assumé pour l'historique personnel ;
  accès révoqué → supprimer `data-raw/strava` et les fichiers `strava-*` sous 30 jours.
- **Santé COROS** (`src/engine/parsers/coros-health.ts`, source `corosHealth` de l'état, jetons COROS) : `queryDailyHealthData` (sommeil, score,
  FC de repos du jour « Test RHR » ; la FC de repos « current » de l'en-tête n'a pas de date), `querySleepHrv` (VFC, 7 jours par appel)
  → `data-raw/health-coros.json` (un an au premier passage).
  Pas de poids, de préparation ni de température.
- **Garmin** (Personal API, pour les Garmin sans abonnement Strava ; `src/engine/sync/garmin.ts`, `parsers/garmin.ts`, champs d'après le
  Swagger officiel : developer.garmin.com/gc-developer-program/personal/swagger-docs) : chacun crée sa **clé personnelle** sur
  connect.garmin.com/app/settings/personalApiToken (30 jours à un an, gratuite, sans validation, usage personnel seulement) et la colle
  dans Réglages › Synchro Garmin (`PUT|DELETE /api/garmin/key`, essayée auprès de Garmin avant d'être gardée : `secrets/garmin-key.json`
  = `{ apiKey, days, savedOn }`, expiration affichée). Clé → jeton Bearer de 24 h (JWT en texte brut), **sans refresh token** : gardé en
  mémoire, pas d'appareil principal nécessaire pour lui ; une nouvelle clé lève la pause « ré-autorisation » (`TOKEN_FILE`). Identifiants
  `garmin:<id>`, fichiers `garmin-<id>`, sorties dans `data-raw/garmin/activities.json` (même forme que Strava, mêmes replis dans
  `build-data`), FIT tirés du zip d'origine (`/download-service/files/activity/<id>`) dans `fit/garmin-<id>.fit` (`fitPerRun`, arrêt
  propre sur 429), tout l'historique au premier passage. Santé (`garminHealth` dans l'état) : sommeil (31 jours par appel), VFC, FC de
  repos (résumés quotidiens), poids → `data-raw/health-garmin.json` (un an au premier passage). FC max, de repos et au seuil réglées dans
  Garmin Connect (`heartRateZones/v2`, `generateDefaults=false`, une fois par synchro, jamais bloquant : `syncWatchHr`) →
  `data-raw/garmin/heart-rate.json` → `watchHr` du snapshot. L'effet d'entraînement et la VO₂max de
  la liste ne sont pas repris. **Garmin refuse le CORS** (toutes origines) : dans l'appli publique, tout passe par le relais du NAS
  (voir Accès public), donc seulement avec un compte.

## Moteur portable (`src/engine/`)

Tout ce qui transforme les données brutes en snapshot (`coros.json`, `routes.json`) est du TypeScript sans API Node ni Angular,
pour tourner aussi dans le navigateur (local-first, phase 4) : `fit/` (`analyse()`, tracés GPX/TCX/streams, lecture FIT par
`fit-file-parser` + polyfill `buffer`, gunzip par `DecompressionStream`), `parsers/` (COROS, Google Health, Strava, santé COROS),
`snapshot/` (`buildSnapshot` = ex-build-data, textes COROS), `pipeline/build-fit.ts` (cache `fit-derived/` par `FIT_VERSION`),
`fit-queue.ts`, `sources.ts`. Cache d'analyse : fichier illisible noté `{ v, empty: true, error }` (pas relu à chaque build) ;
`replaceSource` (archive Strava) oublie l'analyse d'un FIT ou d'un tracé qui a changé. Entrées-sorties par `storage/` : `FileStore` (`list`, `read`, `readText`, `write`, `remove`), deux zones
`raw` (data-raw) et `snapshot` (public/data) ; `MemoryStore`, `IndexedDbStore` (base `runstat-engine`, un magasin par zone), et
`NodeStore` côté Node (`scripts/node-storage.mjs`, écriture atomique). Aussi dans le moteur : `weather.ts` (Open-Meteo, `fetch`
injecté ; `fetch-weather.mjs` n'est plus qu'une enveloppe ; cache `weather/<case>.json` = `{ utc: true, hourly }`, heures en UTC
(`timezone=GMT`), jours de sortie, leur veille et leur lendemain seulement ; ancien cache en heure locale converti pour les cases d'Europe de
l'Ouest et centrale, oublié ailleurs ; lu par `buildSnapshot` selon `utc` ; 30 s par requête ; une case en échec n'arrête ni les
autres, ni l'altitude, ni les prévisions, qui restent en heure locale du lieu), `archive/` (lecteur zip sur une source à accès direct, `Blob` du navigateur ou
`fs.openAsBlob` de Node, `DecompressionStream` borné ; import de l'archive Strava, enveloppé par `strava-archive.mjs`), `entries.ts`
(validation de la saisie, réexportée par `entries.mjs`), `pipeline/rebuild.ts` (reconstruction complète sur l'appareil). Aussi `sync/` (clients des sources et
synchro, voir Synchronisation). Restent en Node : `server.mjs`, `import-health.mjs`, les enveloppes (`run.mjs`, `*.mjs` des clients). Pas de `Blob.stream()` dans le moteur (absent de jsdom) : flux construits à la main.
- Node exécute les `.ts` directement (**type stripping** de Node 24, sans build) : les scripts importent `#engine/…` (champ `imports`
  de `package.json`), le moteur importe avec l'extension `.ts` (`rewriteRelativeImportExtensions` côté Angular) et reste en syntaxe
  effaçable (pas d'enum, de namespace ni de propriété de paramètre ; types importés avec `type` : `npm run check:engine`). `src/engine/package.json` le déclare en ESM.
- `npm run deploy` copie le moteur dans `app/scripts/engine/` et y réécrit `#engine/*` : le YAML de Container Manager ne change pas.
- Tests : `src/engine/**/*.spec.ts` (`ng test`), sur les données fictives de `scripts/sync/fixtures/engine/` (`sortie.fit` généré par
  `make-fit.mjs`, instances `raw/` COROS + Google et `raw-strava/`, sorties attendues `expected/` produites par l'ancien pipeline Node),
  chargées par l'option `loader` d'angular.json. Le moteur doit redonner ces sorties à l'identique, y compris avec IndexedDB (fake-indexeddb).
  Dans Vitest, les paquets npm restent externes (`buffer` natif de Node) : le polyfill n'est éprouvé que dans un vrai bundle navigateur.
- Changement du moteur : `npm run data` avant / après sur la même copie de `data-raw/`, puis
  `node scripts/compare-snapshot.mjs <avant> <après>` (coros.json hors generatedAt, routes.json, fit-derived/, missing-details.txt) :
  zéro écart attendu, sauf changement voulu (alors incrémenter `FIT_VERSION` si l'analyse FIT change).
- **Chronologies** (`fit/timeline.ts`, `FIT_VERSION` 12 depuis les tours de la montre `fit.watchLaps`, voir Suivi du plan et Qualités) : `analyse()` produit aussi `timeline`, un point tous les 10 m
  `[dist m, t s, lat, lon, alt lissée, FC]` (positions et FC comblées par interpolation ; null sans GPS : tapis). `buildFit` la met à part
  dans `fit-derived/<clé>.timeline.json.gz` (le résumé n'en garde que l'empreinte `timeline` = `version-points-octets`), `buildSnapshot` la
  retire du snapshot (`timelines` du résultat : empreinte par sortie) et `writeSnapshot` recopie dans la zone snapshot
  `timelines/<clé>.json.gz` seulement celles dont l'empreinte a changé (`timelines/index.json`), en effaçant celles des sorties
  disparues. ≈ 12 Ko gz pour 6 km. Servies par `GET /api/data/timelines/<clé>.json.gz` (`app.mjs`, compte de la requête, gzip tel quel
  sans Content-Encoding ; nginx renvoie 404 sur `/data/timelines/`, l'appli appelle donc `/api/` directement), lues dans IndexedDB en
  local-first (`LocalService.snapshotFile`). Version d'analyse du dernier calcul de l'appareil dans `local-state.json` (`fitVersion`) :
  plus ancienne que `FIT_VERSION` → une reconstruction à l'ouverture (`LocalService.upgrade`, `needsUpgrade` de `pipeline/local-state.ts`),
  puis rechargement ; Comparer affiche « calcul en cours » pendant ce temps. `ng serve` les sert depuis `public/data/timelines/` décompressées au vol (JSON accepté).
- **Comparaison de tracés** (`compare/`, pur) : `geo.ts` (repère local, `projectMonotone` : chaque point projeté près de la position
  précédente, fenêtre de −20 à +250 m, détour rattrapé jusqu'à 3 km plus loin ; aller-retour et boucles suivis dans l'ordre ; index en grille),
  `course.ts` (`sameCourse` : départs à moins de 300 m (10 m par km au-delà de 30 km : `startRadius`), distance ± 5 % (8 % dès 40 km), distance moyenne au tracé sous 100 m dans les deux sens, 90 %
  du tracé suivi, donc le sens compte ; `findSameCourse` : toutes les sorties qui ont un tracé, toutes dates, triées par distance moyenne,
  option `portions` : `commonPortion`, plus longue portion continue à moins de 40 m dans le même sens, 3 km au moins ; bornes mesurées le long des tracés, que
  `portionRange` d'`align.ts` ramène aux distances de la montre : jusqu'à 2 % d'écart sur un ultra), `align.ts` (`align` :
  temps de passage de l'autre sortie à chaque point de la référence, portion facultative ; `gapCurve` Δ(d) ; `atTime`, `refDistanceAt`
  pour le fantôme), `segments.ts` (`segments` : montées et descentes ≥ 12 m et 3 % par hystérésis de 8 m, replats à part, plats découpés
  vers 2 km au-delà de 3 km ; sans relief, points de passage, sinon km (5 km au-delà de 25 km) ; `compareSegments` : temps, allure
  ajustée Minetti, FC moyenne, écart et `verdict` « à effort égal » ; `biggest` : trois plus gros gains et pertes). Tests : `compare.spec.ts`
  (chronologies fictives : décalage, aller-retour, boucle en deux tours, portion, tronçons), `timeline.test.mjs` (route du NAS, cloisonnement).

## Appli publique et mode local-first (`core/runtime.ts`, `core/local.service.ts`, `core/engine.worker.ts`)

Une seule base de code, deux constructions : site du NAS (`ng build`, défaut) et appli publique sans données (`ng build -c pages`, GitHub
Pages sous `/runstat/`, `RUNSTAT_LOCAL` posé par `define`). En local-first, tout reste sur l'appareil : IndexedDB `runstat-engine` (zones
`raw` et `snapshot`), calculs par le moteur dans un Web Worker (`engine.worker.ts` : `rebuild`, import de l'archive Strava lue par
morceaux, jamais envoyée), un calcul à la fois, reconstructions regroupées. `DataService` lit le snapshot local (aucun = écran
« Bienvenue »), `EntriesService` valide avec `src/engine/entries.ts` (mêmes règles que le NAS) puis recalcule ; `available` (saisie) est
vrai en local, `SyncService.available` (bouton de synchro) dès qu'une source est connectée sur l'appareil (voir Synchro sur
l'appareil). Météo Open-Meteo depuis le navigateur (hors ligne : snapshot quand même, erreur
dans `local-state.json`). `navigator.storage.persist()` à la première saisie ; bandeau « écran d'accueil » sur iPhone (Safari efface
les données après 7 jours sans visite, sauf appli installée). `fit-file-parser` et `buffer` sont des dépendances de l'appli (polyfill
éprouvé dans le vrai bundle du worker ; versions verrouillées : un changement de version change l'analyse FIT).
- Build Pages : `baseHref /runstat/`, `data/` exclu des fichiers copiés, `inlineCritical` coupé (gestionnaire `onload` en ligne),
  puis `scripts/pages-postbuild.mjs` : CSP en balise meta (scripts `'self'` + empreinte du script de thème, `connect-src` limité aux services
  appelés et aux NAS de `RUNSTAT_NAS_ORIGINS`), `referrer no-referrer`, `404.html` = `index.html` (routes Angular). Vérifier en local :
  `npx ng build -c pages && node scripts/pages-postbuild.mjs && node scripts/serve-pages.mjs` (config `runstat-pages`, http://localhost:4320/runstat/).
- `.github/workflows/pages.yml` (main seulement, actions épinglées par SHA, `npm ci`, droits minimaux) : tests, build avec
  `--define RUNSTAT_NAS_ORIGINS=…` (variable du dépôt, liste d'adresses Funnel → `KNOWN_NAS`), CSP, publication. Mise en service (avec
  l'accord du propriétaire) : variable `RUNSTAT_NAS_ORIGINS`, Settings › Pages › Source « GitHub Actions », puis variable
  `RUNSTAT_PAGES=true` (sans elle, le workflow ne publie pas : `main` ne casse pas tant que Pages n'est pas activé). La valeur de
  `--define` est une expression JS : une chaîne JSON encodée deux fois (`'RUNSTAT_NAS_ORIGINS="[\"http://localhost:8789\"]"'`) ; un tableau
  nu donne `KNOWN_NAS` vide (écran « Serveur inconnu »).

### Synchro des sources sur l'appareil (`core/device-sync.service.ts`, `pages/oauth-return.ts`)
Le moteur de `src/engine/sync/` dans le navigateur (thread principal ; COROS, Strava, Google Health et l'hôte des FIT acceptent le CORS ;
Garmin non : `garminRelayFetch` le fait passer par le relais du NAS) :
`sourceSync(raw, clients, { stage: false })` (pas de réponses brutes : sauvegarde plus légère), puis `rebuild` dans le worker, `fit-queue.txt`
(COROS), rechargement. À l'ouverture si la dernière tentative date de plus d'une heure, et au bouton de l'en-tête (`SyncService` en local
lit l'état de l'appareil : `sync-state.json`, présence des jetons). « Affiner avec le tracé » : `syncOne`.
- Jetons dans la zone raw, `secrets/<nom>.json` (`fileTokenStore`, avec `savedAt`) : chiffrés dans la sauvegarde, donc suivent le compte.
  Appli Strava de la personne (Client ID + Secret, `validateStravaApp` comme sur le NAS) gardée sur l'appareil, jamais envoyée au NAS ;
  clé Garmin (`saveGarminKey`, essayée par le relais) aussi, mais elle transite par le NAS à chaque demande de jeton.
- **Appareil principal** (`sync-primary.json` : appareil, nom, époque, fusionné par la sauvegarde) : seul à renouveler les jetons (le
  refresh token COROS et Strava change à chaque renouvellement). Renouvellement sous `navigator.locks` (`runstat-jeton-<nom>`, relecture des
  jetons une fois le verrou pris) : avant, `account.sync()` (jetons et appareil principal les plus récents) puis vérification (sans
  appareil principal, il le devient ; un autre → `NotPrimary`, rien n'est envoyé au serveur de jetons) ; après, sauvegarde aussitôt.
  Sauvegarde verrouillée (phrase non saisie) ou session expirée : pas de renouvellement. Sans compte : appareil seul, direct. Synchros
  sous le verrou `runstat-sources` (un onglet à la fois). Réglages › « Devenir l'appareil principal » : époque suivante, sauvegarde.
  Se connecter à une source depuis un appareil en fait l'appareil principal. Tout appareil relit la sauvegarde à l'ouverture et au
  retour sur l'onglet (2 min au plus, `DeviceSyncService.refresh`) ; un secondaire dont la synchro (bouton ou automatique) trouve le
  principal inactif depuis plus d'une heure (`lastAttempt` de `sync-state.json`, qui suit la sauvegarde) devient le principal (`claim`).
- OAuth depuis le navigateur, adresse de retour `<appli>connexion/<source>` (Réglages › « Connecter … », state + vérificateur PKCE dans
  `sessionStorage`, usage unique, code retiré de l'adresse) : COROS par enregistrement dynamique (client « RunStat (appli) ») et PKCE,
  échange direct ; Strava par l'appli de la personne (domaine de rappel : hôte de l'appli publique, `benji-zoy.github.io`), échange
  direct (secret depuis l'appareil) ; Google seulement avec un compte : identifiant du client et adresses de retour par
  `GET /relay/google/client`, échange et renouvellement par le relais (le propriétaire déclare `<appli>connexion/google` dans la console
  Google Cloud). Retour vers `/aujourdhui?<source>=ok|refus&raison=…`, puis synchro.
  Au retour, `clients()` attend `AccountService.loaded` (compte relu dans IndexedDB), sinon Google échouait sans rien envoyer au relais ; refus Google
  affiché tel quel par la page de retour.
- Tests : `src/engine/sync/sync.spec.ts` (fetch bouchonné : COROS complet, quota FIT, listes blanches, rotation du jeton avec deux appels
  simultanés, renouvellement refusé, pause « ré-autorisation » puis reprise, Strava et limite de débit, Google par le relais, Garmin : FIT
  du zip, santé, clé refusée puis remplacée, jeton redemandé une fois, « Affiner »), `parsers/garmin.spec.ts`, snapshot Garmin = celui de
  Strava aux identifiants près (`build.spec.ts`), `core/device-sync.service.spec.ts` (appareil principal, sauvegarde verrouillée, appli
  Strava, clé Garmin, retour de connexion), `garmin.test.mjs` (clé sur le NAS), `sync.test.mjs`
  (`run.mjs` réel contre un MCP simulé : `COROS_MCP_URL`).

### Sauvegarde chiffrée et multi-appareils (`src/engine/backup/`, `core/account.service.ts`, `pages/join.ts`)
Compte d'un proche local-first sur le NAS qui l'a invité (API publique, voir Comptes › Accès public). Le serveur ne voit que des
identifiants opaques, des tailles et des versions ; tout est chiffré sur l'appareil.
- `crypto.ts` (WebCrypto) : clé de données aléatoire (32 octets) enveloppée en AES-GCM par une clé PBKDF2-SHA256 de la phrase de passe
  (sel 16 octets, **600 000 itérations au moins, imposé côté client** quoi que dise l'en-tête), et par le code de secours facultatif
  (Crockford base32, 24 caractères, tirets et casse ignorés). Changer de phrase de passe ou de code = réenvelopper la même clé. Clés de travail
  (HKDF) non extractibles : `enc` (AES-GCM) et `mac` (HMAC). Objet : identifiant = HMAC du clair (vérifié après déchiffrement),
  IV ‖ chiffré, données associées `rs-obj-v1|id` ; manifeste : `rs-manifest-v1|compte|version` (ni rejouable sous une autre version,
  ni d'un autre compte). `WrongPassphrase`, `TamperedData`.
- `sync.ts`, `syncBackup` : envoie les fichiers de `raw` modifiés, télécharge ceux des autres appareils, fusionne, puis `PUT` du manifeste
  avec `If-Match` (412 → relecture et nouvelle fusion, 4 essais). Fusion par fichier : horloge de Lamport, appareil pour départager,
  suppression = pierre tombale (pas d'horloge murale ; même fichier modifié sur deux appareils : le dernier écrit gagne). Fichiers de
  moins de 256 Kio regroupés en paquets de 4 Mio au plus, relus, chiffrés et envoyés par lots de 32 Mio (jamais toute la zone en mémoire), reçus un objet déchiffré à la fois ; sauvegarde absente du serveur alors que l'appareil a déjà vu une version → `Rollback`. Anti-retour : plus haute version vue gardée dans `backup-index.json`, un manifeste
  plus ancien est refusé (`Rollback`) ; manifeste le plus récent illisible → dernier lisible, jamais plus ancien qu'une version déjà
  déchiffrée. Fichiers reçus notés dans l'index avant l'envoi du manifeste (un envoi raté ne les renvoie pas comme locaux) ; une passe à la
  fois (verrou `runstat-sauvegarde`). Première synchro d'un appareil (index vide) face à une sauvegarde existante = restauration : la
  sauvegarde l'emporte sur ses fichiers ; l'index est effacé à la déconnexion. Quota : sauvegardes supprimées comprises, envois réservés. Non sauvegardé : `fit-derived/`,
  `local-state.json`, `backup-index.json`, `missing-details.txt` (reconstruits). Restaurer = synchroniser un stockage vide, puis `rebuild`.
- `account.service.ts` (IndexedDB `runstat-account` : NAS, jeton de session, appareil, clés de travail ; jamais la phrase de passe ni la
  clé de données) : `join` (invitation + passkey), `login` (passkey), `redeemLink` (lien de connexion), `create`, `unlock` (phrase ou code
  de secours), `changePassphrase`, `newRecoveryCode`, `deviceLink` (ré-authentification par passkey), `logout` (session révoquée, données
  gardées sur l'appareil). Sauvegarde automatique 5 s après chaque reconstruction (`LocalService.onRebuilt`).
- Parcours : `/rejoindre#nas=…&code=…` (NAS hors `KNOWN_NAS` → écran « Serveur inconnu » qui affiche l'hôte ; consentement santé,
  RGPD art. 9.2.a ; passkey ; phrase de passe proposée par `core/passphrase.ts`, 6 mots parmi 256 ; code de secours affiché une fois),
  `/connexion` (passkey + adresse du NAS) ou `/connexion#nas=…&lien=…` (lien de 15 min créé dans « Compte et sauvegarde » ; **jamais
  consommé d'office** : écran « Lien de connexion » à confirmer, qui dit si un compte est déjà ouvert, car un lien vers le compte d'un
  autre y enverrait les données de l'appareil), puis phrase de passe et restauration. Fragment effacé de l'adresse dès sa lecture. Bouton nuage de l'en-tête : `ui/forms/account-form.ts`.
- Vérifier le parcours en local : `users/users.json` de test (un propriétaire hébergé, un compte `local`), `server.mjs --no-schedule` avec
  `RUNSTAT_APP_URL=http://localhost:4320/runstat/`, `RUNSTAT_PUBLIC_URL=http://localhost:8789`, `RUNSTAT_APP_ORIGINS=http://localhost:4320` ;
  invitation par `POST http://localhost:8788/api/admin/invitations` (en-têtes `Tailscale-User-Login` du propriétaire et `X-RunStat: sync`) ;
  build Pages servi sur 4320 ; passkey simulée en remplaçant `navigator.credentials` par du JS (clé ECDSA P-256, attestation `none`) ;
  « second appareil » = bases IndexedDB effacées. Supprimer `users/` ensuite. Le test `public-api.test.mjs` fait le même aller-retour
  (client du moteur contre le vrai serveur) sans navigateur.

## Saisie depuis le site (`scripts/sync/entries.mjs`, `core/entries.service.ts`, `ui/forms/`)

`GET|PUT /api/goals`, `GET|PUT /api/athlete`, `GET|PUT /api/sources`, `GET|PUT|DELETE /api/results/<id>[?replaces=date-….json]` (même garde
`X-RunStat` que `/api/sync`, corps ≤ 64 Ko) : validation stricte (champs connus seulement, aucun nom de tiers), écriture atomique
dans `data-raw/`, puis `run.mjs --rebuild` (reconstruction sans les sources ; une saisie pendant un run en relance une à la fin).
Le site applique le changement tout de suite (objectifs et bilans sont évalués côté client) puis recharge après la reconstruction.
Formulaires dans un `<dialog>` commun (`ui/forms/form-dialog.ts`, Reactive Forms, styles `.fields`, `.field`, `.btn` de `styles.scss`) :
objectif (Courses : « Objectif », « Modifier l'objectif »), bilan (fiche d'une course passée), course officielle + classement + poids
(`ui/forms/result-form.ts` : « Déclarer la course » / « Saisir le résultat » sur la fiche d'une sortie, « Course passée » dans Courses avec choix
de la sortie, « Saisir » dans Comprendre › classements ; distance officielle dans une liste 5 km → marathon ou « Autre », pré-choisie à ± 4 %
de la montre, et temps officiel à côté des valeurs de la montre ; tout facultatif sauf l'épreuve, `source` comprise ; une sortie qui a un
classement, même `pending`, est une course pour `ScienceService.types` ; la distance saisie prime partout sur la montre : `raceDistance`
de `science.ts` (références, exposant, VDOT) et barème FFA),
réglages et sources (Moi). Masqués sans service de synchro (`ng serve` ; avec le service local
`node scripts/sync/server.mjs --no-schedule`, config `runstat-sync`, la config `runstat-api` de `.claude/launch.json` relaie `/api` par `proxy.conf.json`). Durées lues par `parseDuration` (`core/format.ts`).
Chaque saisie ne touche que le compte de la requête (voir Comptes). Sans `users.json` (mono-utilisateur, `ng serve`, poste),
pas d'authentification : quiconque atteint le service peut écrire.

## Comptes et autorisation (`scripts/sync/accounts.mjs`, `app.mjs`, `queue.mjs`, `core/me.service.ts`)

`RUNSTAT_USERS/users.json` (NAS : `/docker/runstat/users`, volume `/app/users`) : `[{ id, name, role: owner|member, mode: hosted|local,
logins: [login Tailscale] }]`, un seul propriétaire, logins uniques sans casse ; données de chaque compte dans `users/<id>/data-raw`,
`snapshot` (coros.json, routes.json) et `secrets`. Sans ce fichier : instance mono-utilisateur historique (`data-raw/`, `public/data/`,
`secrets/`), comme avant. **La confiance vient du port, jamais d'un en-tête** : `server.mjs` écoute une zone par port, et chaque bloc
`server` de nginx (`deploy/nginx/default.conf`) ne relaie que vers le sien :
- `:80` → 8787, zone `lan` : port 8080 du NAS lié à son adresse locale (pas 0.0.0.0, sinon joignable par l'adresse Tailscale du NAS
  qu'ont les proches) → compte du propriétaire, sans administration ; en-têtes `Tailscale-User-*` effacés (`proxy.inc`).
- `:81` → 8788, zone `tailnet` : `127.0.0.1:8090` du NAS, cible de Tailscale Serve (qui retire les `Tailscale-User-*` du client et pose
  les siens) ; seule la passerelle du réseau Docker (172.28.0.1, sous-réseau fixé dans le compose) est admise. Login vide, inconnu ou
  compte `local` → 403.
- **Secret du relais** (`RUNSTAT_PROXY_SECRET`, même valeur dans les deux services du YAML, `openssl rand -hex 32`, 32 caractères au moins
  en `[A-Za-z0-9_-]`, sinon `server.mjs` refuse de démarrer) : nginx le pose en `X-RunStat-Proxy` sur chaque requête relayée (`proxy.inc` ;
  valeur écrite au démarrage dans `/etc/nginx/proxy-secret.inc` par l'envsubst de l'image depuis `deploy/nginx/templates/`,
  `NGINX_ENVSUBST_TEMPLATE_DIR` / `NGINX_ENVSUBST_OUTPUT_DIR`), `proxyGuard` d'`http-safe.mjs` refuse (403) toute requête des trois ports
  qui ne le porte pas : l'hôte du NAS ou un autre conteneur qui joindrait directement 8787-8789 n'a ni le compte du port, ni
  `Tailscale-User-Login`. Secret absent : pas de garde (poste, ancien YAML ; avertissement au démarrage sur une instance à comptes).
- **Actions sensibles réservées au tailnet** (`lanLocked` de `app.mjs`, 403 « possible seulement par l'adresse Tailscale ») : la zone `lan`
  n'a aucune authentification (HTTP clair, tout appareil du Wi-Fi agit en propriétaire), donc elle est **en lecture seule** (choix du
  propriétaire, 19 déc. 2026) : toute méthode autre que GET/HEAD est refusée (saisie, suppressions, synchro, envoi dans COROS…), ainsi
  que `GET /api/export`, `GET /api/strava|coros|google/connect` et **tout `/api/social/`** (le Club, lecture comprise :
  `FriendsService.mode` vaut null en lan, écran expliqué par `ClubUnavailableComponent`). Côté site, `SyncService.writable` (faux en
  lan) masque le bouton de synchro et la saisie (`EntriesService.available`). Les callbacks OAuth restent ouverts mais n'écrivent rien sans `state` valide (créé par un
  connect, donc en tailnet ; `StateStore` : 20 en attente par compte, 200 au total, les plus anciens jetés). Sans `users.json`
  (mono-utilisateur : poste, `ng serve`), pas de verrou : la zone n'y distingue rien et le poste passe par `lan`. `GET /api/me` renvoie
  `zone`, `MeService.lanLocked` désactive les boutons correspondants dans Réglages.
Toutes les routes (`/api/sync`, `/api/fit`, saisie, `/api/strava/*`, `/api/data/<coros|routes>.json`) résolvent d'abord le compte puis
ne touchent qu'à ses dossiers (`userPaths`) ; nginx renvoie `/data/` vers `/api/data/` (plus d'instantané dans la racine web).
`GET|PUT /api/me` (PUT `{ name }` seul : nom affiché de son propre compte, `renameUser`/`cleanName` d'`accounts.mjs`, 1 à 60 caractères
sans `<>`, jamais le nom d'un autre compte à la casse, aux accents et à la ponctuation près, `nameKey` ; local-first : `PUT /auth/profile`, session) ; `GET|PUT /api/admin/users` (propriétaire par le tailnet seulement ; le PUT exige en `If-Match` l'`ETag` du GET, 412 sinon : une liste périmée ferait revenir un compte supprimé entre-temps ; il garde son compte, son rôle et le login de sa
requête ; dossiers créés à l'ajout, données gardées au retrait) : bouton « Proches » de l'en-tête (`ui/forms/users-form.ts`). Ajouter un
proche hébergé : son login Tailscale dans Proches, puis partager le nœud du NAS dans la console Tailscale (Machines › Partager). Nouveau
compte : écran « Bienvenue » (404 sur `data/coros.json`), puis Réglages et sources. Le `state` OAuth de Strava est lié au compte.
- Runs : un seul à la fois pour tout le NAS, ordre d'arrivée, au plus une tâche de chaque sorte en attente par compte (une synchro
  complète remplace une reconstruction ; un seul tracé ; deux archives) ; `POST /api/sync` → 202 même en file (`queued`), 429 seulement
  dans les 20 s suivant une synchro complète. Chaque run reçoit un environnement en liste blanche (`runEnv`) avec `RUNSTAT_RAW`,
  `RUNSTAT_SNAPSHOT`, `RUNSTAT_SECRETS` ; tous les scripts lisent leurs dossiers par `scripts/paths.mjs`, qui **échoue** si l'une
  manque alors que `users.json` existe (jamais de repli sur les données du propriétaire). Secrets : `readSecret(nom, dossier)` et
  `writeSecret(nom, valeur, dossier)` ; le service passe le dossier du compte (connexion Strava faite dans son processus).
- Droits explicites sur tout ce que le service et la migration créent (dossiers 755, `secrets` 700, JSON 644) : sur le NAS, les ACL
  héritées de DSM ouvrent sinon les nouveaux dossiers et fichiers en écriture à tous (`rwxrwxrwx+`).
- Quota par compte hébergé : `RUNSTAT_USER_QUOTA_MB` (2 Go), 507 au-delà (saisie, archive). Au démarrage, `server.mjs` refuse de
  tourner si `users/` existe sans `users.json` (nouveau YAML monté avant la migration).

### Accès public des proches local-first (Tailscale Funnel, `public-api.mjs`)
Troisième zone : nginx `:82` (`127.0.0.1:8091`, cible de `tailscale funnel --bg --https=8443`) → port 8789, routeur `public-api.mjs`
seul : `/auth/`, `/backup/`, `/relay/`, `/social/` (tailles refusées par nginx avant toute authentification, IP du client = valeur la plus à droite
de `X-Forwarded-For`, posée en `X-Real-IP` par un `map`, pas par `realip` qui passerait avant `allow/deny`). Variables :
`RUNSTAT_APP_URL` (appli publique, liens d'invitation `…/rejoindre#nas=<RUNSTAT_PUBLIC_URL>&code=…`), `RUNSTAT_PUBLIC_URL` (adresse
Funnel ; les deux lues par `envUrl` : espaces retirés, « / » final pour l'appli), `RUNSTAT_APP_ORIGINS` (CORS et origines WebAuthn ; défaut : origine de l'appli), `RUNSTAT_GOOGLE_REDIRECTS`
(défaut `<appli>connexion/google`), `RUNSTAT_BACKUP_QUOTA_MB` (1 Go). CORS = filtre (403 hors liste) ; la sécurité vient de
l'invitation, de la passkey et du jeton de session (Bearer, sans cookie).
- Comptes `mode: local` (sans login Tailscale, pas d'accès au tableau de bord). « Proches » › « Créer le lien d'invitation »
  (`POST /api/admin/invitations`, compte créé au besoin), « Nouveau lien », « Réinitialiser l'accès » (`POST /api/admin/users/<id>/reset` :
  passkeys, sessions, codes et identifiant WebAuthn révoqués). Retirer un compte local révoque aussi tout et met sa sauvegarde
  en suppression douce (penser à « Enregistrer » dans Proches : retirer la ligne seule n'envoie rien).
- `auth-store.mjs` (`users/auth/`, 700/600, empreintes seulement) : codes d'invitation (7 jours) et liens de connexion (15 min, 3 valides
  par compte au plus, `MAX_LINKS` : un nouveau retire le plus ancien) à usage unique ; passkeys ; sessions (30 jours glissants, 180 au plus, 20 par compte). `webauthn.mjs` : CBOR maison, ES256 et RS256
  seulement, UP + UV exigés, `crossOrigin` refusé, rpId = hôte de l'origine, compteur refusé seulement s'il recule (iCloud et Google
  renvoient 0). Le challenge d'enregistrement n'est émis que contre un code valide et lié à lui ; code consommé et passkey enregistrée
  sans `await` entre les deux. Ré-authentification par passkey (5 min) exigée pour un lien de connexion, ajouter ou retirer une
  passkey, supprimer la sauvegarde ; une session ouverte par un lien n'en vaut pas une.
- `backup-store.mjs` (`users/<id>/backup/`) : objets chiffrés immuables nommés par un HMAC (64 hex, 32 Mio au plus), manifestes
  versionnés (`If-Match: "v<n>"` / `If-None-Match: *`, 412 si périmé, 409 si des objets manquent) avec en-tête clair (dérivation,
  clé enveloppée) et blob chiffré, plus un résumé `<v>.meta.json` (version, date, taille : `list()` et le ménage ne reparsent pas les
  manifestes) ; taille occupée gardée en mémoire et ajustée à chaque écriture ; ménage opportuniste au plus une fois par heure et par
  compte ; quota atteint → historique ramené à 24 h (`SHORT_RETENTION_MS`) avant le 507 ; manifestes et objets gardés 30 jours quel que soit leur nombre (le dernier toujours), ménage toutes
  les 6 h (`gcAllBackups` : aussi les dossiers des comptes retirés, dont la sauvegarde restante passe en suppression douce, purgée
  après 30 jours, dossier effacé une fois vide ; données d'un hébergé retiré gardées) ; `DELETE /backup` = suppression douce (30 jours).
- Relais : `POST /relay/google/token` et `GET /relay/google/client` (identifiant public du client et adresses de retour) seulement (secret du client Google du propriétaire ajouté côté serveur ; `authorization_code`
  avec PKCE et adresse de retour en liste blanche, ou `refresh_token` ; réponse filtrée ; 30 par heure et par compte), et
  `POST /relay/garmin/token` + `GET /relay/garmin/api/<chemin>` (Garmin Personal API relayée telle quelle : clé ou jeton de la personne
  en `X-Garmin-Authorization`, `Authorization` gardant la session ; chemin et paramètres contrôlés par `allowedRequest` du moteur avant
  tout appel ; réponse JSON ou zip, 32 Mio au plus, rien gardé ; refus de Garmin marqués `garmin: true` pour ne pas les confondre avec
  une session expirée ; 600 par heure et par compte ; journal `/relay/garmin/api/:route` sans le chemin ; nginx `location /relay/garmin/`
  sans tampon, 90 s ; testé par le client du moteur contre le vrai serveur dans `public-api.test.mjs`). Le reste se fait
  depuis le navigateur : COROS (MCP, OAuth, enregistrement dynamique), Strava, Google Health, Open-Meteo et l'hôte des FIT COROS
  (`s3eu.coros.com`, demandés en `…%2Efit` par `corosFetch` de `device-sync.service.ts` : le CDN sert sinon une copie sans en-tête CORS
  dès qu'un client hors navigateur, le NAS par exemple, a lu le fichier avant ; seules les adresses https de `coros.com` et de ses sous-domaines sont suivies, `fitUrls`, 32 Mio au plus,
  `MAX_FIT_BYTES`) acceptent le CORS. Les jetons Google des proches transitent donc en clair par le NAS à chaque renouvellement, et
  la clé, le jeton et les données Garmin à chaque synchro Garmin.
- Limites : `/auth` 30/min par adresse (`ipKey` : le /64 en IPv6), plus 300/min au total pour les seules demandes de challenge
  anonymes (`/auth/login/options`, `/auth/invitation/options`) : les saturer ne bloque ni les vérifications ni les sessions ouvertes ;
  challenges anonymes : 500 en attente au plus, ceux d'une session (ré-authentification, ajout de passkey) : 5 par session, jamais
  évincés par les anonymes ; sauvegarde 1 200 requêtes / 10 min par compte.
  En amont, `limit_req` de nginx sur `:82` par adresse du client (`$client_ip`) : `/auth/` 60/min (rafale 30), `/backup/` 10/s
  (rafale 300), `/relay/` 5/s (rafale 100), 429 au-delà ; zones lan et tailnet non limitées. Journal : méthode, route type,
  statut, compte ; jamais de corps, jeton, code ni URL relayée.
- Mise en service (avec l'accord du propriétaire) : variables ci-dessus et port `127.0.0.1:8091:82` dans le YAML de Container Manager,
  Nettoyer › Construire ; attribut `funnel` dans la politique du tailnet ; `sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8091` ;
  vérifier depuis l’extérieur (4G) que seuls `/auth`, `/backup`, `/relay`, `/social` répondent (le reste : 404).

### Amis (Club, `scripts/sync/social.mjs`, `social-store.mjs`, `src/engine/social/card.ts`, `core/friends.service.ts`)
Entre comptes du même NAS, hébergés comme local-first : mêmes routes par le site (`/api/social/…`, compte de la zone ; zone `lan` =
propriétaire ; instance sans comptes : 404) et par l'API publique (`/social/…`, session ; `location /social/` de nginx `:82`, 5/s, rafale
60, 300 Kio). Magasin `users/social/` (700/600, `social` réservé dans les identifiants, sauté par `gcAllBackups`) : `codes.json` (code
d'ami de 8 caractères Crockford par compte, `normalizeFriendCode` tolère tirets, casse, I/L/O ; « Nouveau code » révoque l'ancien),
`links.json` (demande → `pending` → acceptée ; demande croisée = amis tout de suite ; retrait d'un côté = fin pour les deux ; 100 amis,
30 demandes en attente, 20 demandes par heure), `share.json` (parties cochées), `cards/<id>.json`, `traces/<compte>/` (tracés de courses, voir plus bas). Un non-ami ne lit rien (404).
Compte supprimé (`DELETE /api/account`, `DELETE /auth/account`) ou retiré (Proches) : `forget` ; ménage des 6 h : `prune`.
- Carte d'ami (`buildFriendCard`, `core/friend-card.ts`) : quatre parties cochées (`SHARE_PARTS` : records, volume, matrix, **career**). Parties `records` (meilleure course par distance FFA, niveau acquis, % du
  niveau mondial, meilleurs efforts FIT non ajustés, chronos probables `predictionPoint`), `volume` (jours sur 90 jours, 52 semaines,
  série), `matrix` (scores des branches), `career` (une entrée par année de pratique : rang `n` depuis la première sortie connue, km, minutes, D+, sorties, meilleurs efforts FIT et meilleures courses de l'année, `partial` pour l'année en cours ; **jamais une date** ; `career()` de `friend-card.ts`). Jamais : santé, poids, lieux, noms ou identifiants de sortie, heures. `validateCard` (serveur)
  en refait une copie champ par champ (256 Kio au plus) et le serveur ne garde que les parties cochées (une partie décochée est
  retirée aussitôt). Publiée par `FriendsService` quand son empreinte change (`runstat-carte-<compte>`, calcul 1,5 s après le chargement).
  **En clair sur le NAS** (dit dans Confidentialité) ; pas dans l'export (à faire).
- **Accès coach** (`src/engine/social/coach.ts`, `core/coach.ts`, `ui/coach-access.ts`, `ui/coach-follow.ts`) : éteint par défaut, accordé
  ami par ami (`/moi/partage`, fiche de l'ami), case séparée pour ressenti et gênes. `PUT|DELETE /coach/<id> { health }`, `PUT /coach-data`
  (409 sans accord), `GET /athletes`, `GET /friends/<id>/coach` (404 sans accord). Magasin `users/social/coach.json` + `coach/<compte>.json`,
  distinct de la carte ; fichier effacé sans accord, ressenti retiré sans accord santé ; `unlink`, `forget`, `prune` ferment l'accès ; export
  `coach` de `club.json`. `validateCoachCard` : copie stricte (8 semaines, 14 jours passés et à venir, prochaine course ; jamais lieu, nom ni
  identifiant de sortie, FC, VFC, sommeil, poids, texte libre, heure). Publié par `FriendsService` quand il change (au plus tard le lendemain).
  Lecture seule ; Club › Amis › « Mes athlètes » trié par `athleteStatus` (gêne récente, puis séances non faites). Tests : `core/coach.spec.ts`.
- Pages : Club › Amis (`pages/friends.ts` : code, QR code `ui/qr.ts` maison, versions 1 à 10, correction M, sombre sur clair `--qr-dark`
  / `--qr-light` ; lien `<appli ou adresse ts.net>club/ajouter#ami=<code>`, `pages/club-add.ts`, fragment effacé, demande au bouton),
  fiche d'un ami `/club/amis/:id` (`pages/friend.ts` : sa carte face à toutes mes données, calculées sur l'appareil, `fullCard` ; « À ancienneté égale » : l'année de pratique n de chacun côte à côte, `core/career.ts`), `Moi › Partage avec mes amis` `/moi/partage` (`pages/sharing.ts` : parties cochées et « Mes courses partagées », qui ne sont plus dans Amis ; Amis = code, ajout, demandes, une carte par ami avec ses actions : fiche, défier, retirer),
  Fil (`feedOf` de `pages/club.ts` : courses et efforts de moins de 120 jours, semaine écoulée, nouvelles amitiés). Sans compte :
  `ClubUnavailableComponent`. Tests : `social.test.mjs`, `core/friend-card.spec.ts`, `ui/qr.spec.ts`.
- **Tracés de course partagés** (`src/engine/social/trace.ts`, `core/shared-trace.ts`, `core/friend-traces.ts`, `ui/share-trace.ts`) :
  seulement une **course déclarée** (`declaredRace` : classement saisi, même `pending`, ou sortie d'un objectif passé via `goalResult` ;
  jamais une sortie classée course par son seul nom ni le `race` de Strava). `PUT|DELETE /traces/<id>`, `GET /traces` (mon index),
  `GET /friends/<id>/traces` (index d'un ami : id, épreuve, date, distance, temps officiel, point de départ) et
  `GET /friends/<id>/traces/<tracé>` (404 si pas amis). `<id>` = empreinte SHA-256 de l'identifiant de la sortie (`traceIdOf`), jamais
  l'identifiant. Magasin `users/social/traces/<compte>/<tracé>.json` + `index.json` (700/600), 50 par compte (409 au-delà), 300 Kio
  au plus par tracé (`MAX_TRACE_BYTES` ; `SOCIAL_BODY_LIMIT` et `client_max_body_size` de `location /social/` en tiennent compte).
  `validateTrace` (moteur, aussi côté serveur) : `{ v, event, date, distanceKm, officialSec?, race: true, timeline }`, `race !== true` → 400,
  chronologie `[dist, t, lat, lon, alt]` **sans FC** (la sixième valeur est écartée à la validation, jamais gardée), position à chaque
  point. Le client (`shareableTimeline`) retire la FC et allège d'un point sur deux, trois… sous la limite (un ultra à 10 m dépasse 300 Kio).
  Tracé entier par défaut ; **masquage facultatif avant l'envoi** (`maskTimeline` de `engine/social/trace.ts`, `TraceMask` : `ends` = N mètres au départ et à l'arrivée, `zone` = rayon de 50 m à 2 km autour d'un point, retiré au début et à la fin seulement ; la distance et le temps repartent de zéro ; null si tout est caché ; choix et point gardés dans `localStorage` `runstat-masque-trace`, jamais envoyés ; formulaire dans `ui/share-trace.ts`, plus le tracé est court moins la comparaison suit « 90 % du parcours »). `forget` et `prune` effacent
  le dossier ; retirer un ami lui ferme la lecture. Bouton « Partager avec mes amis » / « Ne plus partager » sur la fiche d'une course
  déclarée avec tracé ; Club › Amis › « Mes courses partagées » les liste et les retire.
  Comparer : `ComparePage.loadFriendTracks` télécharge (24 au plus, mis en cache) les tracés d'amis dont le départ est à moins de la somme
  des deux distances, les traite comme des fichiers importés (`importMatches`) et ne propose que ceux qui suivent le parcours ou en
  partagent une portion, étiquetés du nom de l'ami ; filtres « Les miennes » / « Mes amis ». Fiche d'un ami : « Ses courses
  partagées », « Comparer avec moi » (`myRunsOnCourse` sur `routes.json`, puis `/comparer/<ma sortie>?ami=…&trace=…`, tracé déjà coché).
  Tests : `social.test.mjs`, `engine/social/trace.spec.ts`, `core/shared-trace.spec.ts`.
- **Défis, âge égal, encouragements** (`src/engine/social/challenge.ts`, `core/challenges.ts`, `pages/challenges.ts`, `ui/reaction-bar.ts`) :
  le serveur ne garde que des définitions, jamais un résultat. `challenges.json` : `{ id, owner, title, metric: km|dplus|hours|days|best:<m>,
  start, end, target?, members, createdAt }` (`validateChallenge` : 90 jours au plus, 10 par créateur, objectif sans objet pour un chrono),
  `GET|POST /challenges`, `DELETE /challenges/<id>` (créateur), `POST|DELETE /challenges/<id>/join` (amis du créateur seulement) ; visibles du
  créateur et de ses amis, participants nommés seulement s'ils sont moi, le créateur ou mes amis, les autres comptés (`others`) (`solo: true` : **pour soi seul**, jamais vu des amis, rejoignable par personne ; progression sur sa propre carte complète) ; fin d'amitié = participation retirée ; effacés 30 jours après la fin. La progression est calculée par chaque
  client depuis les cartes qu'il lit (`progressOf` : volume par jour sur 90 jours, ou meilleure course de la distance dans la fenêtre ; `rank` ;
  sans la partie partagée : pas de rang). Club › Défis : défi du mois automatique (km, D+, heures, jours courus), défis lancés, records à âge
  égal ; vignette « Défi du mois » sur le Fil, défis réussis (objectif atteint) et tracés partagés dans le Fil.
  `reactions.json` : `{ from, to, item, kind, at }`, quatre réactions (`REACTIONS` : heart, flame, bolt, trophy, icônes de `ui/icon.ts`), une par
  personne et par élément, oubliées après 180 jours (`PUT /reactions { to, item, kind|null }`, amis seulement, `ITEM` : `race:<m>:<date>`, `effort:…`, `trace:<id>`,
  `week:<lundi>`, `challenge:<id>`), `GET /reactions` (données et reçues) ; pastille sur le sélecteur d'espace tant que des encouragements
  reçus n'ont pas été vus (Fil ouvert, `runstat-encouragements-vus`). Âge égal : `CardRace.aged` = % du niveau mondial ÷ `ageFactor`
  (`ageFactor` de `matrix.ts`, table WMA route 2020 exacte de `wma-road.ts`, par âge entier et par distance : 5, 10, 15 km, semi, marathon ; interpolation entre les deux ; source Lytton Jones / USATF), calculé chez le propriétaire d'après sa date de naissance
  (jamais envoyée). Tests : `social.test.mjs`, `engine/social/challenge.spec.ts`, `core/challenges.spec.ts`, `core/friend-card.spec.ts`.

### Confidentialité, export, suppression (RGPD)
- Altitude (Open-Meteo) : rien n'est demandé pour une sortie à `fit.altMean` ; sinon case de 0,1° (anciennes clés à 0,01° d'`elevation.json` encore lues). Sans santé cochée : ni FC de repos ni VFC, y compris dans le score Physiologie (`withoutHealth` de `matrix.ts`, aussi pour la carte d'ami). Tracé masqué : distance publiée = partie visible (`sharedDistanceKm`).
- Proche hébergé (`member`) : écran d'accord à la première ouverture (`pages/consent.ts`, « le propriétaire peut lire tes données »), daté dans `users/<id>/consent.json` (`POST /api/me/consent`, `consent` de `GET /api/me`) ; export, suppression et Confidentialité restent accessibles. Après suppression, les caches du service worker sont vidés.
- Compte d'un proche : inscription coupée après la passkey → `AccountService.needsSetup` (session, pas de clé, aucune sauvegarde) ramène à la phrase de passe ; phrase oubliée → code de secours puis nouvelle phrase (`changePassphrase(…, 'recovery')`) ; plus rien → `resetBackup` (`DELETE /backup`, passkey redemandée, index local oublié ; les autres appareils doivent se déconnecter puis reconnecter). Phrase retapée sans majuscules ni accents acceptée (`unwrapKey`). `ui/lost-access.ts`, `ui/server-name.ts`.
- Page publique `/confidentialite` (`pages/privacy.ts`, les deux constructions ; liens dans le pied de page, l'accord de `/rejoindre` et
  « Mes données ») : ce qui va où selon le mode, tiers contactés, durées, droits. **À tenir à jour** quand un flux change.
- Export (portabilité) : zip « stocké » du moteur (`src/engine/archive/zip-writer.ts`, `zipStream`, sans zip64 : 4 Gio et 65 535 fichiers
  au plus), `data-raw/` sans `secrets/` ni fichiers techniques (`EXPORT_EXCLUDED`), `snapshot/`, `LISEZMOI.txt`. Sur une instance à comptes (et sur l'appareil, avec un compte), aussi `club/club.json` (`exportOf` de `social.mjs`, `GET /api/social/export` ou `/social/export` : carte telle que les amis la lisent, parties cochées, amis et demandes, défis créés ou rejoints, encouragements donnés et reçus, tracés partagés en entier ; rien des autres comptes que leur nom) ; l'import sur l'appareil l'ignore (seul `data-raw/` est repris). Import sur l'appareil
  (passage du NAS à l'appli publique) : Compte et sauvegarde › « Importer un export… » (`importRunstatExport` de
  `src/engine/archive/export-import.ts`, worker `import-export`) : `LISEZMOI.txt` exigé, `data-raw/` seul, chemins vérifiés,
  état de synchro, `raw/` et fichiers du poste ignorés (`SKIPPED`), même chemin remplacé, jetons de l'appareil gardés, puis `rebuild`
  et sauvegarde. Hébergé :
  `GET /api/export` (en flux, Réglages › Mes données ; refusé en zone `lan` d'une instance à comptes : adresse Tailscale seulement) ; appareil : `LocalService.exportZip()` (Compte et sauvegarde › Mes données).
- Suppression : proche hébergé, `DELETE /api/account { confirm: <id> }` (tailnet seulement, jamais le propriétaire ; dossier
  `users/<id>/` effacé, compte retiré de `users.json`, accès public révoqué, tâches en attente abandonnées, 409 pendant un run) ;
  local-first, « Tout effacer » : `DELETE /auth/account` (ré-authentification par passkey : sauvegarde en suppression douce 30 jours,
  passkeys, sessions et codes révoqués ; le compte reste listé chez le propriétaire, sans accès), puis zones IndexedDB vidées
  (`IndexedDbStore.clear`). Les deux effacent aussi les clés `runstat-*` de `localStorage` sauf le thème (`clearLocalKeys`,
  `core/local-keys.ts` : zone masquée d'un tracé, brouillons de l'assistant de plan…). Sans compte : données de l'appareil seulement.

### Migration d'une instance mono-utilisateur (une fois, avec l'accord du propriétaire)
1. `npm run nas -- pull` (copie locale), puis `npm run deploy` (scripts, `deploy/nginx/`).
2. Container Manager : Projet › runstat › Arrêter.
3. Par SSH sur le NAS, à blanc puis pour de bon :
   `sh /volume1/docker/runstat/app/scripts/migrate-users.sh /volume1/docker/runstat --owner <id> --login <login Tailscale> --name <Prénom>`,
   puis la même commande avec `--apply` (et `--chown 1026:100` si lancée en root) : copie dans `migration-<date>/`, déplacement vers
   `users/<id>/`, empreintes comparées, `users.json` écrit en dernier ; idempotente.
4. Projet › runstat › YAML : coller `deploy/docker-compose.yml` avec les vraies valeurs (adresse locale du NAS sur le port 8080,
   `SYNC_PUBLIC_ORIGINS`), puis Nettoyer › Construire.
5. `tailscale serve --bg --https=443 http://127.0.0.1:8090` (au lieu de l'ancien port 8080).
6. Vérifier : tableau de bord par l'adresse ts.net et par le réseau local, `GET /api/me`, 403 pour un login inconnu, `:8090` injoignable
   depuis une autre machine du réseau local. 2e ligne de `data-raw/nas.txt` = identifiant du compte (pour `npm run nas`).
   `migration-<date>/` supprimable après vérification. Retour arrière : arrêter, remettre les dossiers de `migration-<date>/`, ancien YAML.

## Rafraîchissement manuel (secours, par le connecteur Coros de Claude)

Seulement si la synchro du NAS est en panne : `npm run nas -- pull`, la procédure ci-dessous, puis
`npm run nas -- push records.txt details fitness.txt load.txt fit`. Inutile de télécharger tout l'historique FIT :
la file est triée par utilité.

1. Liste complète des courses : `mcp__coros__querySportRecords` avec `startDate: "20100101"`, `endDate` = aujourd'hui,
   `sportTypeCodes: [100, 101, 102, 103]`, `limit: 1000`, filtres numériques à 0 / grandes valeurs, chaînes vides.
   La sortie dépasse la limite et est sauvegardée dans un fichier : le copier tel quel dans `data-raw/records.txt`.
2. `npm run data` → écrit `data-raw/missing-details.txt` (activités sans détail, format `<labelId> <sportType> <date>`).
3. Pour chaque ligne manquante, `mcp__coros__queryActivitySummary` (`labelId` + `sportType`) puis ajouter une ligne à
   `data-raw/details/part-AAAAMMJJ.jsonl` :
   `{"id":"…","elevGain":25,"elevLoss":20,"cadence":171,"stride":1.04,"power":223,"trainingLoad":93,"aerobicTE":2.6,"anaerobicTE":1.2,"focus":"Base","bestKm":"4:59"}`
   (null si absent). Au-delà d'une cinquantaine, répartir entre sous-agents.
4. `mcp__coros__queryEvoLab` avec `section: "overview"` (sans dates) → texte brut dans `data-raw/fitness.txt`.
   `mcp__coros__queryEvoLab` avec `section: "trainingLoad"`, `days: 365` (pas de dates ; Coros ne renvoie que ~31 jours) → fusionner dans
   `data-raw/load.txt` par date (`mergeLoad` de `src/engine/parsers/coros.ts`), sans écraser l'historique accumulé.
5. Fichiers FIT (seconde par seconde) : `npm run fit-queue` régénère `data-raw/fit-queue.txt` (courses → sorties
   longues → fractionné/tempo → reste).
   Pour chacune, `mcp__coros__queryActivityFitFileDownloadUrls` avec **uniquement** `labelId` + `sportType`
   (les requêtes par plage de dates déclenchent une protection anti-abus), puis `sh scripts/fetch-fit.sh <URL…>`.
   **Limite Coros : 50 fichiers FIT par jour.** S'arrêter au premier message d'erreur ou de quota.
6. `npm run weather` (météo Open-Meteo, coordonnées arrondies à 0,1°, avec cache) puis `npm run data`
   (analyse des FIT avec cache dans `data-raw/fit-derived/`, puis fusion) : doit annoncer 0 activité sans détail.

Splits au km : calculés depuis les FIT ; pour une course sans FIT, `mcp__coros__queryActivityLapData` (ne compte pas
dans le quota FIT) → tours de 1 km recopiés dans `data-raw/splits/<id>.json` (`{"km": [...], "rest": {...}}`, vérifier
que la somme = durée). Ils servent à détecter le mur (`wallAnalysis`).

Tours au km (durabilité, `src/app/core/durability.ts`) : pour les sorties longues (≥ 75 min, trail ≥ 60 min) sans FIT,
`mcp__coros__queryActivityLapData` (hors quota) → `data-raw/laps/<id>.json` au format
`{"km":[[distance m, temps s, FC, D+, D−, allure ajustée s/km, puissance, cadence],...]}`. Prendre le groupe dont
`lapDistance` = 100000 qui contient vraiment des tours de ~1 km (souvent `type:10` sur route, `type:2` en trail ;
l'autre peut être découpé par étapes de séance). Répartir entre sous-agents, puis `node scripts/check-laps.mjs`
(somme des temps et distance ≈ sortie). Les FIT produisent le même format (« Effort Pace » Coros comme allure ajustée).

Réglages de l'athlète (FC max, FC repos, seuils `lt1Hr`/`lt2Hr`, sexe, poids…) : `data-raw/athlete.json`, modifiable par le bouton
Réglages de l'en-tête. `raceWeights: { "<id>": 0.5 }` force le poids d'une course dans l'exposant de fatigue (0 = ignorée), réglable
sur la course dans Comprendre › classements. Modifié à la main : `node scripts/build-fit.mjs --force` en local puis `npm run nas -- push athlete.json`.
FC max, FC de repos et seuil 2 **proposés, jamais appliqués d'office** (`core/measured-hr.ts`, « D'après tes données » dans Réglages, un bouton
« Utiliser … » par valeur, puis Enregistrer) : FC max atteinte sur 3 sorties en deux ans (un pic isolé ne compte pas ; jamais plus bas que le réglage,
sauf réglage Garmin), moyenne des 30 dernières FC de repos (60 jours, écart ≥ 3), seuil de Garmin ou d'EvoLab (COROS). Strava : FC max des sorties seulement.

## Santé & sommeil (Google Health)

Export Google Takeout (« Google Health », ex-Fitbit), laissé dans le dossier de l'utilisateur (≈ 2 Go, données
sensibles) : `npm run health -- "<chemin vers Takeout/Google Health>"` (chemin mémorisé dans `data-raw/health-source.txt`),
puis `npm run data`. Ne lit que FC de repos, VFC, préparation, respiration, température, SpO2, sommeil, poids.
Attention : le nom du dossier contient une espace insécable, et chaque nuit existe en `sleep_session_v1` et `v2`
(on garde la plus récente). Depuis, l'API complète automatiquement (`health-api.json`, voir Synchronisation) ; le Takeout reste
utile pour l'historique et le score de préparation. Affiché dans Comprendre › Suis-je en forme ? (`src/app/core/health.ts`, `sections/recovery.ts`) et en résumé sur Aujourd'hui.

## Objectifs (onglet Courses, `src/app/core/goals.ts`)

Saisis dans Courses (bouton « Objectif », « Modifier l'objectif ») ou dans `data-raw/goals.json` (non versionné) : `[{ "id", "name", "date": "AAAA-MM-JJ", "startTime": "HH:MM", "distanceKm",
"elevGain"?, "elevLoss"? (D−, absent = D+), "targetSec"? (absent = objectif « finir »), "stretchSec"? (bas d'une fourchette, ex. 10 h 30 pour « 10 h 30 / 11 h »), "kind": "road" | "trail", "lat"?, "lon"?,
"course"? }]`. `course` = profil d'un GPX importé dans le formulaire (`core/course.ts`, lu sur l'appareil) : `{ stepKm, ele: [m…] (≤ 1 000 points,
≈ 4 Ko pour 80 km : la saisie est limitée à 64 Ko), waypoints?: [{ name, km }] (les `<wpt>` à moins de 250 m du tracé), file? }`, jamais les
coordonnées (seul le départ, arrondi, remplit lat/lon). À l'évaluation, le profil est recalé sur la distance, le D+ et le D− saisis ; sans GPX,
profil synthétique (D+ et D− répartis par km, montées à la pente typique : 27 m/km → 9 %).
`npm run weather` télécharge la prévision des objectifs à moins de 15 jours (lieu indiqué, sinon lieu de sortie habituel)
dans `data-raw/weather/forecast-<id>.json`, puis `npm run data`.
Une méthode par catégorie (`raceCategory` : ultra dès 60 km-effort ou 45 km, sinon `kind`) :
- Route : consensus géométrique (Coros, course de référence = dernière course sur la même distance à poids 1,5, projetée à aujourd'hui par
  `progressionSince` : volume Tanda × moyenne(allure d'entraînement, ½ gain d'EF), 8 sem. avant / 8 dernières, VDOT, Riegel pondéré,
  VDOT actualisé par l'EF, vitesse critique à poids 0,5, Tanda et Vickers au marathon), ajustement « Profil du parcours » (GPX ou D+).
- Trail : distance **équivalent plat** avec ta courbe vitesse / pente (`core/terrain.ts` : base Minetti en montée, GAP révisé de Strava en
  descente, corrigée par tranche de pente de `fit.terrain` sur 12 mois, vitesse ramenée à la FC du plat, rapprochée de la base sous 30 min
  de données ; remplace le km-effort, qui surestime les parcours roulants). Modèles : chaque trail récent extrapolé (`trailTime` : Riegel dont l'exposant suit la durée, 1,10 jusqu'à 6 h puis jusqu'à 1,20 à 20 h, d'après
  les meilleures vitesses 40 km-effort → SaintéLyon → UTMB ; aussi pour le plat au-delà du marathon du coefficient trail ; ½ gain
  d'EF depuis, poids = fraîcheur × proximité × ressemblance du dénivelé par km × course), et « Niveau route × coefficient trail » (VDOT
  actuel sur le plat × rapport mesuré sur ces trails).
- Ultra : les mêmes, plus `ultraModel` = simulation tronçon par tronçon (`simulate`) à la vitesse sur le plat tenue à la FC LT1 (tours plats des
  sorties longues, ralentie de l'écart route / trail à FC égale au prorata du dénivelé), usure par heure (`fadeEstimate`), 5 % d'arrêts,
  recalée (±10 %) sur tes trails de plus de 2 h.
Séances prévues (`planned`, calendrier de moins de 14 jours, `goalCalendar`) : la fraîcheur du jour J est projetée sur leur charge
(jours sans séance = repos ; au-delà de la dernière séance, repos si elle tombe dans les 4 derniers jours, sinon ½ de la forme de fond) ;
si le calendrier va jusqu'au début de l'affûtage (à 7 jours près), la préparation projetée (volume des 6 semaines avant l'affûtage,
sortie la plus longue, sorties de nuit d'après le nom) remplace l'hypothèse « tu suis les conseils » et sert à l'ajustement « Préparation »
même à moins de 3 semaines (`plannedPrep`). Liste et « au calendrier : … » dans la partie Préparation de la fiche.
Critères de préparation : volume (projection de Tanda, hors ajustement), **qualités travaillées** (`qualityItems`, voir Qualités
travaillées : seuil, VO₂max, durabilité, spécifique, montée, descente en trail, économie ; elles remplacent depuis le lot 4 la sortie
longue, le D+, les km et le bloc à l'allure), expérience et sorties de nuit (trail), tenue en fin de sortie longue, régularité,
récupération. Repères proportionnés à l'objectif face au niveau (`goalDemand` : ambition = chrono probable / chrono visé, « finir » =
0,97 ; facteur ambition⁵ borné à [0,75 ; 1,5], d'après Tanda), dits en tête de la partie Préparation.
« Finir » un 5 ou un 10 km sur route (`justFinish`) : ni volume ni qualités, mais « Courir assez longtemps » (plus longue sortie hors marche,
80 % du temps de course, ou ce que le plan amène), régularité à 2 sorties par semaine et récupération.
Projection sur le calendrier : seul ce qu'il dit est projeté (volumes, durées, nuit d'après le nom ; travail lu dans les étapes d'un
plan importé, `plannedQualities`) ; une séance sans étapes (calendrier COROS) vaut la dose type de tes séances de même nature
(`typicalRates`), le dénivelé aussi. Chaque critère porte `explain` (ce qu'il mesure, d'où vient sa cible), affiché dans « Comment la préparation pèse sur la
confiance » (partie Préparation de `sections/goal-card.ts`).
**Confiance** (`index`, seule note affichée ; spec de la refonte du 16 déc. 2026) : chances de faire le chrono visé **avec le niveau projeté au
jour J** (`probability`, en %), ou pour « finir » la préparation projetée sur 100 (`readinessVerdict`). Niveau le jour J = niveau
d'aujourd'hui (`base`, consensus des modèles) × entraînement d'ici l'affûtage (`trainingProjection`, `projection`) × ajustements :
- `trainingProjection` : modèle de Tanda, volume et allure des 8 semaines avant l'affûtage (sorties déjà faites dans la fenêtre + semaines à
  venir) face aux 8 dernières ; semaines à venir = séances du plan × assiduité (`plan`, quand le calendrier couvre la préparation) ou rythme des
  4 dernières semaines (`trend`, « si tu continues comme maintenant ») ; allure à venir **par composition** (`core/training-mix.ts`) : chaque
  séance, faite ou prévue, comptée à ton allure habituelle pour sa nature (footing, sortie longue, qualité, course : médianes des 8 dernières
  semaines ; nature d'après `classify` et le nom de la séance, `inferKind`), rapport à celle de tes 8 semaines appliqué à l'allure de Tanda :
  seule la part de qualité ou de sorties longues fait bouger l'allure, pas une séance de côtes lente en moyenne ni une sortie qui quitte la
  fenêtre (jamais l'allure des étapes du plan, sans ses vraies récupérations) ; en `trend`, même composition qu'aujourd'hui ; effet atténué sous le
  marathon (½ sur 5 km), ±5 % au plus ; incertitude de projection 0,6 % × √semaines jusqu'à l'affûtage (2,5 % au plus).
- **Affûtage** (`taperDays` : 14 jours en trail et au-delà de 30 km, sinon 10) : `ctx.trainingRef` = début de l'affûtage au plus tard ;
  volume, allure, sortie longue, régularité (`readiness`, `progressionSince`, Tanda et Vickers) y sont mesurés, et la projection vaut 1
  (`taper`) : la baisse voulue du volume et de l'intensité ne fait jamais baisser la confiance, la fraîcheur qui revient la fait monter.
- Critères de préparation : `score` aujourd'hui, `projected` au début de l'affûtage avec le plan (sans plan : comme aujourd'hui), `reachable`
  en suivant le conseil. Le volume passe par la projection ; les autres (préparation spécifique) par l'ajustement « Préparation » = 4 % × ce
  qui manque (sans seuil, pour que chaque critère compte).
- `withoutPlan` : la même évaluation en `trend` (« Sans le plan : … », ce que vaut le plan) ; `safe` / `bold` : chronos à 8 chances sur 10 et
  1 sur 4 ; `levers` : chaque piste simulée seule (volume atteignable à +10 %/sem, toutes les séances clés du plan, chaque critère porté à ce
  qui est atteignable), gardée dès 1 point de confiance, 4 au plus ; leurs conseils ne sont pas répétés dans `advice`.
  « Monter vers… » est simulé par `evaluateWhatIf` (même gain que « Et si… ? » au même volume moyen). Petit volume (< 15 km/sem) ou « finir » : ni VMA ni sauts, sortie
  longue allongée de 15 min au plus ; gêne récente : renfo sans sauts. `planGap` : phrase quand le plan n'apporte rien, avec ce qui lui manque.
Ajustements : fraîcheur projetée, VFC/FC repos, Hadley, nuit **simulée sur le profil** (crépuscule civil `nightWindow`, `nightCost` : +3 % roulant,
+8 % descente raide, +2 % de 2 h à 6 h), préparation spécifique. Incertitude log-normale : dispersion des modèles ⊕ jour de course (`daySd` : 2 % sur 5 km
→ 4 % au marathon, 6 % trail, 8 % ultra) ⊕ extrapolation en ultra (4 % × ln(durée / plus longue sortie de l'année)) ⊕ projection → probabilité.
Le chrono prédit est le **niveau le jour J** (médian : une chance sur deux de faire mieux ; viser pile ce chrono donne 50 %, « À ton
niveau »). Lecture de la confiance (`targetVerdict`, aussi pour le chrono ambitieux d'une fourchette) : ≥ 70 % Avec de la marge, ≥ 30 % À
ton niveau (± ½ écart-type autour du médian), ≥ 10 % Au-delà de ton niveau, sinon Hors de portée ; `oddsWords` la dit en mots (« 1 chance
sur 2 ») ; `confidenceText` l'écrit (« 41 % », « 72/100 » pour finir).
Fiabilité des modèles (`core/model-accuracy.ts`, Comprendre › Que puis-je viser ?, ancre `fiabilite`) : chaque modèle rejoué la veille de chaque course passée
(`raceCheck`, sans la prédiction COROS) face au temps officiel > puce > montre, route et trail à part ; rien sous 3 courses, pas de premier sous 1 point d'écart.
Écartées (`countsAsTest`) : `raceWeights` < 1, ressenti ≤ 6, tapis ; sur route, FC moyenne < 80 % de FC max ou hors 5-50 km. Tout nouveau modèle reçoit une
`Model.key` et son nom dans `MODEL_LABELS`. Pondérer le consensus par ces erreurs : essayé le 1er janv. 2027, sans gain, non livré.
Stratégie de course (`src/app/core/race-plan.ts`) : allures par tronçon et temps de passage, allure montre corrigée de
l'écart GPS mesuré sur les courses de référence, cardio, ravitaillement, derniers jours, échauffement, tenue, leçons. En trail (et sur route
avec un GPX), temps de passage par `fitTimeline` : la simulation (pente, usure, nuit, arrêts aux points de passage, plan d'allure sur route)
recalée sur le chrono visé et sur le probable ; tronçons entre les points de passage du GPX (sinon quarts), heure de passage en trail.
Une course n'est « référence » que si elle est classée `race` (`RACE_NAME` dans `science.ts` : nom d'épreuve ou millésime ;
la sortie d'un objectif passé l'est toujours, quel que soit son nom).

## Plan d'entraînement (`src/engine/plan/`, `core/plan.ts`, `core/plan-checks.ts`, `ui/forms/plan-wizard.ts`, `ui/forms/plan-import.ts`, `sections/training-plan.ts`)

Partie Préparation de la fiche d'un objectif à venir (« Préparer mon plan »).
- **Plan simple, sans IA** (`core/simple-plan.ts`, pur ; `simpleCovers`) : cycle « Reprendre » (toujours), cycle « Endurance », course sur route de 5 ou 10 km (ni préparation
  d'une autre, ni avec des courses de préparation), sous 25 km/sem sur 4 semaines ; ailleurs, `SIMPLE_REFUSAL` en une phrase. Choix principal de l'assistant (`choix` → `jours` → `apercu`),
  l'IA en second. En minutes, Z2 : départ du volume des 4 dernières semaines (40 min au moins), +10 %/sem (`reachableVolume`), 4e semaine allégée, 2 ou 3 séances, 7 derniers jours à moitié ;
  course et marche (`LEVELS`, « 8×(2' Z2 / 1' Z1) ») sans sortie de 25 min d'affilée récente ou après un arrêt ; gêne = départ plus bas, sans lignes droites. Date trop proche : dit dans `notes`, jamais
  forcé. Testé contre `loadChecks` sur une grille de profils. Enregistré comme un import (`savePlan`) ; remplace l'ancien plan à partir de sa première séance. Répétition toute en Z1-Z2 = course et
  marche, pas du fractionné (`isEasy` : `plannedWork` rend null, « de marche » dans `stepsInWords`).
- Course sans chrono probable (trop peu de sorties, `ScienceService.unratedGoals`) : listée dans Courses, fiche réduite au plan ; `planTargets` = tout ce qui porte un plan.

« Avec une IA » : assistant en six écrans (courses de
préparation, volume au plus fort par tranches de 20 km, séances par semaine : un nombre ou deux qui se suivent + jours possibles + un
ou deux jours de sortie longue, le week-end par défaut, terrain : la plus longue côte près de chez soi (aucune, courte, moyenne, longue ;
pente facultative ; longueur et dénivelé exacts facultatifs, `hillLengthM` / `hillGainM`, pente moyenne calculée, dits à l'IA par `hillText` ; une côte sert aussi aux répétitions plus courtes, dit `terrainPrompt`), et pour un trail l'accès au vallonné et à
la montagne, gardés une fois pour toutes sur l'appareil (`runstat-plan-terrain`), mode normal / ambitieux, renfo par jour et zone du corps, récapitulatif avec
vision, gênes et blessures), conseils de `core/plan.ts` (`recommendedVolume` = repère de l'indice borné par `reachableVolume` : +10 %/semaine, le double du
volume réel au plus ; `recommendedSessions` : une séance de plus qu'aujourd'hui au maximum, deux au moins ; ambitieux conseillé seulement pour un cycle
« vitesse », dès 30 km/sem et sans gêne depuis 60 jours ; sous 50 % de chances, un chrono plus réaliste est proposé ; gênes récentes préremplies par `painSummary`), choix gardés par objectif dans `localStorage` (`runstat-plan-<id>`),
puis `planExport` (`PlanRequest`). L'export impose à l'IA un bloc final ```` ```runstat-plan ```` (`PLAN_FORMAT`, une ligne par séance :
`date | type | nom | durée | distance | étapes | phase` ; étapes « 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1 », FC « @ FC 140-150 ») :
**à garder en phase avec `parsePlanMarkdown`** (le test d'export relit son propre exemple).
- Objectifs secondaires : `parent` de l'objectif (= id de l'objectif principal, avant lui, pas de chaîne), cochés dans l'assistant
  ou choisis dans le formulaire d'objectif ; supprimer l'objectif principal les détache. Alertes `secondaryChecks` (pendant l'affûtage,
  récupération ≈ `recoveryDays` qui mord sur la préparation, trop rapprochés, aussi longs que l'objectif, chrono < 25 %, plus de deux
  courses ≥ 21 km en 12 semaines), affichées dans l'assistant et écrites dans l'export.
- **Surcharge** (`loadChecks` de `core/plan-checks.ts`, `ScienceService.planAlerts`, `ui/plan-alerts.ts`) : volume d'une semaine face aux quatre d'avant, jours durs
  rapprochés, sortie longue face aux 30 jours d'avant, affûtage, séance dure avant la fin de la récupération d'une course (`raceRecovery`, même date que son bilan), allures des
  étapes. Séances à venir seulement ; affichées dans l'aperçu d'import, Plan › Semaine et Préparation. Une alerte `serious` cache l'effet sur la confiance et demande
  une confirmation à l'import, sans l'interdire.
- Import : fichier .md / .txt ou texte collé, lu sur l'appareil, aperçu (séances, lignes ignorées, effet sur l'indice par
  `ScienceService.evaluate(goal, plan)`), `mergePlan` (les jours couverts par le nouveau plan remplacent l'ancien, le reste est gardé),
  `data-raw/plans/<goalId>.json` (`validatePlan`, 400 séances au plus ; `PUT|DELETE /api/plans/<id>` ou zone raw en local-first),
  recopié dans `plan` de l'objectif par `buildSnapshot`. Un objectif secondaire suit le plan de son objectif principal (`planOf`).
- Indice, séance du jour et Plan › Semaine : `mergeCalendars` — **le plan importé est prioritaire semaine par semaine** (une semaine
  où il a une séance de course ne prend que lui, renfo et étapes compris, même si COROS a une version renommée ou modifiée), le
  calendrier COROS complète les autres (plan fait dans l'appli COROS, semaines d'avant le plan) ; charge estimée par `loadRates` (charge par minute de tes
  séances des 120 derniers jours, facile / qualité / course) ; le renfo ne compte pas dans l'indice. Aujourd'hui › « Séance du jour »
  (`ScienceService.upcomingPlanned`) : séance prévue, ou résumé de la sortie déjà faite, et celle de demain.
- « Envoyer dans COROS » (avec confirmation) : `pushPlanToCoros` (`coros-plan.ts`) → plan COROS « RunStat · <course> », semaines
  naturelles, 4 à 16, début dans les 14 jours, séances de course seulement (`corosSections` : étapes lues, sinon une section sur la
  durée ou la distance, zone selon la nature ; phases d'après la colonne phase). Renvoi : `updateTrainingPlan` du plan en cours de même
  nom, chaque jour d'aujourd'hui à la fin réécrit (repos pour effacer) ; un plan RunStat déjà au calendrier mais que COROS ne laisse
  plus modifier (« Editable via MCP: no » : séance déplacée ou supprimée dans l'appli COROS, ou pas commencé), ou plusieurs, bloque l'envoi
  (à supprimer dans l'appli COROS, aucun outil ne le fait), jamais un second plan à côté ; idem dans les 5 min après un envoi que la
  bibliothèque ne montre pas encore. La séance du jour déjà courue (`querySportRecords`) n'est pas renvoyée. NAS : tâche `coros-plan` de la file (`run.mjs --coros-plan <id>`, jamais en parallèle d'une synchro : un seul
  détenteur du refresh token), appareil : `DeviceSyncService.pushPlan` sous le verrou des synchros. Réussite ou erreur gardées dans
  `plan.coros`. Les séances envoyées reviennent par le calendrier COROS à la synchro suivante.
- Tests : `src/engine/plan/plan.spec.ts`, `core/plan.spec.ts`, `core/ai/exports.spec.ts` (aller-retour du format), `accounts.test.mjs`
  (routes du NAS).

## Suivi du plan (séances prévues ↔ faites, `src/engine/plan/match.ts`, `core/plan-view.ts`, `pages/plan.ts`, `pages/session.ts`)

Spec : `docs/spec-rapprochement-plan.md`. Le calendrier fusionné (`planCalendar` : plan importé prioritaire semaine par semaine, COROS pour les autres, cycles) est rapproché des
sorties **côté client** (`ScienceService.planMatch`, jamais dans `buildSnapshot` : un lien manuel s'applique sans reconstruction).
- **Données** : `data-raw/planned-history.json` (séances COROS passées, versées à chaque synchro du calendrier avant de remplacer `planned.json`, un an,
  recopié dans `planned.history` du snapshot ; sauvegardé) et `data-raw/plan-links.json` (`{ v: 1, links }` : `session` = clé `<date>|<nom normalisé>` (`sessionKey`, `links.ts` ; homonymes du même jour numérotés « Footing (2) » par `uniqueNames`, dans `parseSchedule` et `parsePlanMarkdown`) + `activities` (1 à 3) et `blocks` (blocs corrigés à la main, voir Structure)
  ou `missed` / `skipped` (+ `reason`) / `done` (renfo), `activity` + `unplanned` ; `validatePlanLinks` dans `entries.ts`, 2 000 liens ; `remapPlanLinks` suit une séance renommée).
  `GET|PUT /api/plan-links` (garde `X-RunStat`, ≤ 64 Ko) **sans reconstruction** ; en local-first, zone raw (sauvegardée) ; recopié dans `planLinks` du snapshot ; `EntriesService.savePlanLinks`.
- **`match.ts`** (pur) : score d'un couple `S` = 0,55 nature + 0,45 volume (0,4 / 0,3 / 0,3 avec la structure, voir plus bas), nature = 1 si la sortie porte le nom de la séance (au numéro d'homonyme près ; la montre nomme ainsi une séance suivie, et ce couple compte double dans l'affectation), moins une pénalité de décalage (**ordre libre dans la semaine** : 0,02 par jour d'écart, simple départage ; d'une semaine à l'autre, 0,05 / 0,12 / 0,25 jusqu'à 3 jours), candidat dès 0,35. Doute aussi si la structure est sous 0,5 ; jamais entre deux séances interchangeables (même nature hors qualité : deux footings). Affectation **par semaine** maximisant Σ poids × S
  (séance clé ×1,5), sorties du même jour regroupées si leur somme ressemble mieux ; égalités départagées par le décalage puis la date. **Doutes** : lien dont la perte coûte moins de 0,15 ou S < 0,5, posé
  seulement sur les 14 derniers jours. **Liens manuels prioritaires** (retirés de l'affectation avant le calcul). États : `done`, `adapted` (note < 80), `upcoming`, `late` (semaine pas finie), `missed`, `skipped` ;
  sortie sans séance = « non prévue », jamais une pénalité. **Complétion** (volume, intensité par zones, `estimated` sans FIT) notée sur 100, couleurs vert / jaune / orange. **Assiduité** : `adherence` (4 semaines et tout le plan,
  `keyLast4` = qualité + longue + course, série de semaines complètes, sautées comptées à part comme manquées). Renfo et autres : hors rapprochement, cochés à la main (jours passés compris), `adherence.strength` à part ; « + Renfo fait » sur un jour passé sans renfo prévu l'ajoute au plan de la semaine et le coche (sans marquer le plan COROS « à renvoyer » : COROS ne reçoit pas le renfo).
  Un footing raccourci reste lié (état « adapté ») au lieu d'être déclaré manqué. Footing avec lignes droites : leur temps et une minute après chacune sont permis en zones 4-5 (`STRIDE_HR_SEC`).
- **Écrans** : Plan › Semaine (`pages/plan.ts` : semaines, une séance faite rangée au jour de la sortie (« prévue sam. »), doutes avec pastille sur l'onglet, assiduité ; c'est la seule vue du plan : la fiche d'une course ou d'un cycle n'y renvoie que par un bouton), fiche séance `/seance/:date/:n` (`pages/session.ts`) tant qu'elle n'est pas courue (déroulé, paire et météo par `ui/session-hints.ts`) ; **une fois courue, une seule fiche : celle de la sortie** (`sessionLink` y mène, l'ancienne adresse y redirige), dont seul l'essentiel est visible (chiffres, carte, verdict ou bilan de course), tout le reste replié en `details.fold-row` ; elle porte la partie plan (`ui/plan-result.ts` : note, graphique prévu / réalisé (`ui/plan-blocks.ts` ; cases de `core/plan-slots.ts`, `alignSteps` : une case par étape prévue, large comme le plus long du prévu et du fait, répétitions calées par `compareStructure`, le reste versé dans les étapes faciles ; prévu en clair, fait en plein, dépassement en teinte soutenue et écart écrit dès 30 s, étape en distance comparée en mètres, bloc en trop dans sa propre case, point = hors cible ; tours de la montre `fit.watchLaps` `[début s, durée s, distance m]`, gardés quand les blocs en viennent : relances regroupées, tours de moins de 20 s et 20 m ignorés (`isStrayLap`), dits par `lapNotes` ; `suggestLinks` propose un bloc en trop pour une répétition manquante ou coupée en deux), `plannedBlocks` = étapes ou un bloc sur la durée, sortie sans `fit.blocks` = un bloc `estimated` à l'allure moyenne ; « Décaler » vers un autre jour de la semaine, plan importé seulement, alerte `hardNeighbour`), fenêtre « Quelle sortie correspond ? »
  (`ui/forms/link-dialog.ts`, effets dits avant d'enregistrer, « Détection auto »), anneaux de complétion (`ui/ring.ts`) sur Aujourd'hui, blocs prévus (`ui/plan-blocks.ts`), séance liée et « Associer à une séance prévue » sur la fiche d'une sortie.
- Sans COROS : tout marche avec le plan importé seul ; les mentions de COROS (limite de 16 semaines, envoi, renfo non reçu) ne s'affichent que si COROS est connecté.
- **Édition dans l'appli** (`ui/forms/session-form.ts`, `editSession` / `addSession` / `removeSession` de `engine/plan/plan.ts`) : modifier, ajouter ou supprimer une séance du plan importé ; un plan déjà envoyé dans COROS passe « à renvoyer » (`coros.editedAt`) ; les liens suivent (`remapPlanLinks`).
- **`runstat-plan-update`** (`PLAN_UPDATE_FORMAT`, export « Ajuster mon plan », `parsePlanMarkdown` → `update`, `restDays`, `mergePlanDays`) : l'IA ne rend que les jours modifiés, qui remplacent ceux du plan ; le futur seulement.
- **`fit.blocks`** (`analyse()`, `FIT_VERSION` 12) : blocs de travail `[début m, distance m, durée s, vitesse m/s, FC, début s, D+ m, D− m, pic de FC jusqu'à 20 s après, FC sans la première minute]` (D+ et D− : altitude lissée, hystérésis de 1 m, null sans altitude ; 40 au plus ; le chrono de départ cale le réalisé du graphique sur les vrais temps, récupérations comprises), d'abord depuis les tours de la montre (dès 60 m et 15 s, lignes droites comprises, sauf un dernier tour court) s'ils ressemblent à une séance structurée, sinon par la vitesse ajustée à la pente (deux groupes) ; aucun bloc si la sortie est régulière. Réglages : PR #49.
- **Structure (lot 6)** : structure des séances (`src/engine/plan/structure.ts` : blocs de travail prévus d'après les étapes face à `fit.blocks`, score 0,4 nature + 0,3 volume + 0,3 structure, complétion bloc par bloc ± 5 s/km, plus ±1,5 s sur le bloc pour les blocs courts (15 s/km sur 100 m) ; cible en FC ou en zone (`ZONE_HR` × FC max, Z3 à Z5, comme le graphique) jugée sur le pic jusqu'à 2 min, sans la première minute jusqu'à 4 min, sur la moyenne au-delà, pas sous 20 s ; FC jusqu'à 8 % sous la cible = demi-point ; blocs non appariés 10 % plus lents que les répétitions ignorés ; structure ≥ 0,8 face à une autre séance sous 0,5 = pas de doute ; appariement dans l'ordre par alignement pondéré : un bloc en trop, échauffement vif ou retour au calme, est écarté sans décaler les répétitions ; **correction à la main** (`ui/forms/blocks-dialog.ts`, « Corriger les blocs ») : `blocks: { "<sortie>": [[départ s, répétition]] }` du lien, 0 = ignoré, bloc absent = aucune répétition, remplace tout l'appariement (`DoneBlock.rep`, `merge` additionne), le graphique suit par `regroup` ; volume et qualités inchangés), graphique prévu / réalisé et feu sur la fiche d'une séance à venir.
- **Bilan du plan** (`core/plan-review.ts`, pur ; `ui/plan-review.ts` ; `ScienceService.planReview(from, to, effect)` et `goalPlanReview`) :
  verdict (« Plan suivi à 89 % : seuil au rendez-vous, économie en retrait »), séances et km, doses prévues (`plannedQualities`, jusqu'au
  dernier jour jugé, séance du jour comptée seulement une fois faite ; sur route, montée des seules séances de côte nommées, pas de descente) face aux doses faites (toutes les sorties,
  renfo coché), au rendez-vous à 90 %, en retrait sous 60 % ; trois constats au plus de chaque côté, chacun avec son chiffre : séances
  clés, footings au-dessus de LT1 plus d'un quart du temps (`zones3`), blocs hors cible (`completion.checks`), dernière fraction 4 %
  plus lente (`fadeOf`), sortie longue finie vite (`fastFinish`), deux séances dures d'affilée hors du plan, ACWR > 1,5 (hors 7 jours
  après une course), séance manquée après une semaine chargée (> 120 % du prévu), ou pour fatigue ou douleur (le motif seul si la semaine ne l'était pas), renfo coché ; effet (cycle, course) :
  EF des footings comparables. Affiché dans Plan › Semaine (Semaine / Tout le plan), la fiche d'un cycle, le bilan d'une course (du
  début de son plan à la veille, sinon 12 semaines) ; dans l'export IA (`review` de `PlanFollowDoc`, 4 dernières semaines, glossaire
  `bilan`). Tests : `core/plan-review.spec.ts`.
- **Effets** : *confiance* (`planFollow` de `goals.ts`) : plan suivi depuis 3 semaines au moins, ce que le calendrier ajoute (volume, y compris dans le niveau projeté, doses des qualités des séances prévues) est multiplié par
  l'assiduité des séances clés des 4 dernières semaines (`adherence.keyLast4`, bornée à [0,6 ; 1] ; une absence isolée coûte 1 %, une séance passée exprès compte moitié moins), dit dans `explain` ; *export IA* (`followOf` / `followSection` de `core/ai/context.ts`, dans les exports plan, « Ajuster mon plan » et profil) :
  plan suivi, assiduité sur 4 semaines, séances manquées ou sautées avec la raison, complétion moyenne, jamais un nom de sortie ; *cycles* (`cycleTracking` prend les états du rapprochement ; seule une séance inconnue du rapprochement
  retombe sur « une sortie le même jour ») ; *Aujourd'hui* (séance du jour faite d'après le lien).
- **Étapes COROS** : non lues. `queryScheduledWorkoutDetails` ne répond que pour une séance **isolée** (date + `idInPlan`), pas pour celles d'un plan (`queryTrainingPlanDetails`), qui sont le cas courant, et la forme de sa réponse n'est pas vérifiée : l'outil n'est pas dans `READ_TOOLS`.
- Tests : `engine/plan/match.spec.ts`, `core/goals.spec.ts` (assiduité), `core/ai/exports.spec.ts`, `core/plan.spec.ts`, `accounts.test.mjs`.

## Qualités travaillées (`core/qualities.ts`, `ui/session-qualities.ts`, spec `docs/spec-qualites.md`)

Tous les lots codés : pour chaque sortie, huit doses en minutes équivalentes, avec le détail qui les justifie,
affichées sur la fiche d'une sortie (« Ce que cette sortie a travaillé ») ; cumulées par une mémoire (lot 3), elles forment la préparation
de la confiance (lot 4) et le bilan du plan (lot 5, voir Suivi du plan). `ScienceService.qualities(a)` :
repères = allure au seuil COROS (`fitness.thresholdPace`), sinon vitesse critique si des efforts intenses la font (`intenseEfforts`), sinon la FC ; un travail continu sous LT1 ne compte jamais en seuil ; `lt1Hr` / `lt2Hr` ; spécifique face au premier objectif
  à venir à la date de la sortie (chrono visé, sinon probable ; trail ramené au km-effort), absente sans course (Comprendre : allure
  probable d'un 10 km). En tête du bloc, plan ou course ou non : séance devinée et à quoi elle sert (`sessionPurpose` de `core/run-review.ts`).
- Base aérobie : minutes sous LT2, au-delà pour moitié. Seuil : blocs (`fit.blocks`) à 92-106 % de la vitesse au seuil (85-92 % pour moitié),
  sortie continue par les tours au km ajustés à la pente ; VO₂max : blocs au-delà, 8 min au plus, × 1,5. Côtes et trail jugés à la FC
  (au-delà de 8 min : seuil). Durabilité : minutes au-delà de 75 min, × 1,3 au plus si le dernier quart est plus rapide que la
  première moitié sans perte d'efficacité (`fastFinish`). Spécifique : tours à ± 6 % de l'allure visée (noyau triangulaire). Montée :
  séance de côte reconnue au D+ de chaque bloc (`hillOf` : 4 blocs ≤ 8 min de durée voisine, ± 25 %, à ≥ 4 % de pente sur route, 8 % en trail,
  6 blocs de travail sur 10 ou la moitié du temps ; un nom de côte, « endurance de force » compris, divise la pente par deux et tolère ± 40 % ;
  long bloc ≥ 6 min à ≥ 5 % sur route ; analyse sans D+ par bloc : temps de travail face au temps en montée), sinon terrain (plein en trail,
  au rabais sur route), temps des blocs retiré. Descente : répétitions en descente (trail, ≥ 8 %), sinon pentes ≤ −8 %, affichée en trail
  seulement. Hors côte, la vitesse d'un bloc est ramenée au plat (Minetti, pente nette du bloc) avant d'être comparée au seuil.
  Économie et foulée (minutes équivalentes, `ECON`, d'après la littérature) : renfo et pliométrie cochés dans le suivi du plan
  (`strengthDone` du service, `strengthDose` d’après le nom : bas du corps et pliométrie 15, gainage seul 5, haut du corps et mobilité 0 ; Balsalobre-Fernández 2016, Llanos-Lagos 2024 : l'effet le plus net),
  seuil et intervalles longs ≥ 2 min pour moitié, courts pour un quart (Franch 1998), côtes en répétitions entièrement, long bloc en
  côte pour moitié (Barnes 2013), lignes droites ½ min chacune, éducatifs nommés 5 ; repère de 50 min par semaine (10 km) à 30 (ultra).
  Sans FIT : FC moyenne et nom, « estimé ». Tests : `core/qualities.spec.ts`.
- Affichages (lot 6) : apport d'une sortie pour la course à venir (26 semaines au plus) sur sa fiche (`raceContribution` de
  `quality-load.ts`, `ScienceService.contribution` : Σ poids × min(1, dose / repère de la semaine), étoiles dès 4, 12, 25 %) ;
  Journal › Volume « Qualités travaillées » (`qualityChart` de `sections/volume.ts` : 26 semaines empilées, hors base, renfo coché en
  économie) ; export IA (`runQualitiesSection`, `qualityLevelsSection` de `core/ai/context.ts`, `qualitiesOf` / `qualityLevels` d'`AiInput`,
  glossaire `qualites`). Tests : `core/quality-load.spec.ts`, `core/ai/qualities-export.spec.ts`.
- Fiche d'une sortie (retours du 19 déc.) : apport en un mot (« Séance clé » dès 20 % de la semaine de la course, « Utile » dès 8 %,
  « Entretien ») et une phrase reliée au niveau de la qualité (`KEY_SHARE`, `USEFUL_SHARE` d'`ui/session-qualities.ts`) ; « À garder / À
  corriger » (`runReview` de `core/run-review.ts`, `ScienceService.runReview`, `ui/findings.ts` : note face à la séance prévue, blocs dans la
  cible, footing sous LT1, dernier bloc, fin et dérive d'une sortie longue (pas en trail), séance dure au lendemain d'une autre hors du plan).
  **Une course compte à part** : sa fiche montre « Bilan de la course » (`raceReview`, `ui/race-review.ts`, `ScienceService.raceReview` : temps
  officiel > puce > montre, record sur la distance (trail : dernière fois sur le même parcours, départ à 2 km, distance 5 %, D+ 15 %), chrono
  prédit la veille (route, 5 à 50 km, `predictedBefore`), niveau FFA et % mondial, deux moitiés (`splitLimit` : 3 % route, trail 8 / 15 / 20 %
  jusqu'à 3 h / 8 h / au-delà), écart excusé si les conditions l'expliquent, effort, récupération `recoveryDays`, lien vers le bilan complet
  d'un objectif), pas d'apport ; son effort reste dans la mémoire des qualités (confiance) mais forme la série « Course » du graphique de
  Volume. Export IA : `runReviewSection`. Tests : `core/run-review.spec.ts`.
- Lot 3 (`core/quality-load.ts`, `sections/qualities.ts`, Comprendre › Quelles qualités je travaille ?) : mémoire exponentielle par qualité
  (`TAU` : base 42 j … VO₂max 21 j), dose d'une séance plafonnée (`SESSION_CAP`, un quart au-delà : base 150 min, durabilité 120…) ;
  `raceDemand` : poids fixes (somme 1) interpolés sur le log de la distance (5 km → marathon), trail et ultra avec montée et descente
  selon le D+ et le D− par km, repères en dose par semaine (base = volume conseillé de la préparation × allure des footings de
  `paceTable`) × ambition (`goalDemand`) ; niveau = 1 − exp(−acquis / repère), ramené à 100 % au repère tenu chaque semaine ;
  `ScienceService.qualityLoad` face à la prochaine course (repères d'un 10 km sans course). Tests : `core/quality-load.spec.ts`.
- Lot 4 (`qualityItems` de `goals.ts`) : un critère de préparation par qualité de poids non nul, hors base (le volume la dit déjà),
  poids = poids de la qualité × 100 ; `score` = niveau au début de l'affûtage au plus tard ; `projected` avec le plan = séances prévues
  d'ici l'affûtage (`plannedQualities` de `qualities.ts` : étapes classées comme des blocs, allure face au seuil, sinon zone ou FC,
  lignes droites sous 30 s, côtes d'après le nom, spécifique à ± 6 % ; sans étapes, `typicalRates` : dose par minute de tes sorties de
  même nature sur 120 jours ; montée et descente toujours ainsi ; durabilité au-delà de 1 h 15) × assiduité ; sans plan, le repère
  tenu chaque semaine d'ici l'affûtage (`acquiredHolding`), qui sert aux leviers (`leverLabel` : « Plus de seuil : ≈ 35 min par
  semaine »). Allure au seuil COROS passée à `goalContext` (dernier paramètre, aussi pour l'historique de la confiance) ; doses des
  sorties gardées par sortie et par repères (`dosesOf`). Critère « Durabilité » mesurée renommé « Tenue en fin de sortie longue ».
  Renfo prévu au plan : `STRENGTH_DOSE` en économie (mobilité seule : rien) ; renfo coché passé à `goalContext` (`strength`, aussi
  pour l'historique). Tests : `core/qualities.spec.ts` (séances prévues), `core/goals.spec.ts`.

## Cycles sans course (`core/cycle.ts`, `pages/cycle.ts`, `/cycles/:id`)

Même système que le plan d'une course, pour qui n'a pas d'objectif précis. `data-raw/cycles.json` (`validateCycles` : `{ id, name,
focus, start, weeks, previous? }`, 4 à 16 semaines comme un plan COROS, identifiants distincts de ceux des objectifs ; `GET|PUT
/api/cycles` ou zone raw), plan dans `plans/<cycleId>.json` comme un objectif (mêmes routes, même envoi COROS sous le nom du cycle :
`run.mjs` et `pushPlan` cherchent aussi dans `cycles.json`), recopiés dans `cycles` du snapshot.
- Buts (`FOCUS`) : reprendre, endurance, vitesse, entretenir, trail ; chacun donne une durée et un test conseillés, une consigne à
  l'IA et le volume conseillé (`cycleVolume`). Assistant : `PlanWizardComponent.openCycle(cycle | null, { previous })`, premier écran
  « Ton but » (but, durée, début, test 3 / 5 / 10 km, aucun conseillé pour « Reprendre »), enregistré en passant à l'écran suivant ; puis le plan simple ou les écrans communs ; export
  `cycleExport` (`CycleRequest`, bilan du cycle précédent).
- Test de fin de cycle = un objectif ordinaire rattaché par `cycle` (le dernier jour) : chrono probable, bilan ; il suit le plan
  du cycle (`planOf`), n'apparaît pas comme « Prochaine course » sur l'accueil.
- Un cycle « Reprendre » n'est jamais coupé : il passe **avant** le plan de course, dont les séances tombées dedans sont ignorées partout (`withRestart`, `corosOutside` de
  `core/plan.ts`, séances COROS `fromPlan` comprises), et l'accueil montre sa carte à la place de la course. Pour les autres buts, une course prend le relais (`cycleRelay`) : la première séance du plan d'une course pendant le cycle en marque la fin (veille) ;
  les séances du cycle à partir de ce jour sont ignorées (séance du jour, suivi). Sans plan propre, un objectif prend les séances
  des cycles pour l'indice.
- Suivi (`cycleTracking`) : séances de course prévues jusqu'à hier et faites (une sortie le même jour), volume semaine par semaine,
  ratio de charge aigu/chronique, EF des sorties faciles comparables (4 semaines avant / 4 dernières), VDOT de la meilleure référence.
  Fiche : suivi ou bilan, test, plan ; « Préparer le cycle suivant » une fois terminé. Plan › Cycles ; accueil :
  sans course à venir, carte du cycle en cours ou « Préparer un cycle ». Tests : `core/cycle.spec.ts`.

## Discuter avec une IA (`src/app/core/ai/`, `core/ai-export.service.ts`, `ui/forms/ai-export-dialog.ts`)

Export Markdown à donner à n'importe quel assistant (aucun appel à une IA, aucun envoi : copier, télécharger `.md`, partager par la
feuille du téléphone : fichier `.txt`, car Chrome sur Android refuse les `.md` après les avoir annoncés partageables, sinon texte). Cinq points d'entrée : sortie (`/sortie/:id`), objectif à venir et plan
d'entraînement (`/courses/:id`, assistant à part, voir Plan d'entraînement), bilan d'une course passée (avec un
`RaceDebrief`), profil (Moi). Fenêtre : question facultative, détail résumé / complet (≈ 3-8 k / 6-20 k jetons), santé cochée par défaut
(réglage et détail mémorisés dans `localStorage`, `runstat-ai-sante`, `runstat-ai-detail`), aperçu et taille estimée.
- Fonctions pures (`md.ts` assembleur, `glossary.ts`, `context.ts` parties communes, `exports.ts`), sans Angular : réutilisables par un
  futur MCP local. Ordre : titre et présentation, glossaire (seulement les notions employées, `MdDoc.use`), contenu, consigne, question.
  Elles reçoivent les calculs de l'interface (`GoalEvaluation`, `RaceDebrief`, `RunnerMatrix`, `ConditionsReport`).
- Confidentialité : ni coordonnées, ni lieu, ni nom de sortie (type de séance à la place ; seul le nom d'une épreuve ou d'un objectif),
  ni nom de tiers ; sans la santé : ni poids, ni taille, ni VFC / FC de repos / sommeil (critère et ajustement « Récupération » masqués,
  métriques `rhr` / `hrv` de la Runner Matrix retirées). Pause et reprise dites dans tous les exports, avec une consigne de reprise progressive
  (`stopNote` ; la blessure et sa zone seulement avec la santé). Texte saisi ramené à une ligne (`inline`). Page Confidentialité à jour.
- Glossaire à tenir à jour si un calcul change. Tests : `core/ai/exports.spec.ts` (snapshot fictif des fixtures du moteur).

## Coût des conditions (fiche d'une sortie et Aujourd'hui, `src/app/core/conditions.ts`, `ui/conditions-card.ts`)

Façon « rapport Enduraw » : altitude, dénivelé, température, vent en % (négatif = coût ; icônes au trait `altitude` / `elevation` / `heat` / `wind` de `ui/icon.ts` à l'écran, émojis 🗻 🚠 🔥 💨 gardés seulement dans le texte de « Copier le rapport », qui part vers Strava / COROS) face à des conditions standard
(plat, niveau de la mer, 12 °C, sans vent) ; temps standard = durée × Π(1 + %). Calculé pour toutes les sorties (hors tapis).
Altitude : Wehrlin & Hallén (−6,3 % VO₂max/1000 m au-dessus de 300 m) × 0,55 (Mexico 1968) moins le gain d'air, `fit.altMean` sinon
`startAlt` (API elevation d'Open-Meteo, `data-raw/weather/elevation.json`). Dénivelé : `gapDistance` Minetti, sinon D+/D− Coros
avec le coefficient de boucle perso. Chaleur : pente perso de l'EF au-delà de 12 °C (≥ 15 sorties), sinon Hadley, selon la durée.
Vent : traînée de Pugh par secteur de cap (`fit.headings`, 16 × [s, m]) avec `weather.dir` ; sans FIT, caps uniformes (« estimé »).
Sortie sans FIT : bouton « Affiner avec le tracé » (`SyncService.refineFit`, quota de 50 FIT/jour). « Copier le rapport » : texte
à coller dans Strava / COROS (aucune écriture externe).

## Courses passées (`src/app/core/debrief.ts`)

Un objectif passe dans Courses › Passées dès que sa sortie est synchronisée (même jour ou lendemain, distance à ±15 %) ; sa fiche
(`/courses/:id`) s'ouvre alors sur la partie Bilan.
Bilan : temps officiel vs objectif et prédiction de la veille, km par km ramenés à la distance officielle face au plan,
allure, cardio (décrochages du capteur exclus), foulée, gels, conditions, modèles, leçons ; puis l'indice de la veille
(`sections/goal-card.ts`, partagé avec les objectifs à venir). Après la course, l'utilisateur saisit temps puce, gels, ressenti
sur la fiche de la course (« Temps puce, gels, ressenti ») ; à la main : `"debrief": { "chipSec": 6510, "gelsKm": [6, 12], "notes": ["…"] }` dans l'objectif.

## Algorithmes

`src/app/core/science.ts` (affichés par `sections/analysis.ts`, cartes de Comprendre) : Daniels/VDOT, Riegel (+ exposant perso mesuré sur les
courses), Tanda, Vickers, vitesse critique (Smyth & Muniz-Pumares), indice de forme Runalyze, marathon shape,
TRIMP (une seule définition, `src/engine/fit/trimp.ts` : coefficients féminins pour `sex: 'F'`, aussi dans l'analyse FIT ; `athleteFitKey` = empreinte `athleteFit`, le sexe n'y entre que pour « F »), Foster, ACWR, classification des séances, EF + anomalies (z-score MAD), Theil-Sen, chaleur (règle de Hadley),
km-effort (ITRA D+/100, plus D−/300 ; D− absent = D+), index de polarisation. `src/engine/fit/analyse.ts` (lancé par `scripts/build-fit.mjs`) : meilleurs efforts, courbe d'allure, GAP (Minetti),
zones, découplage Pa:HR, durabilité, tours au km, TRIMP seconde par seconde, tracé GPS, blocs de travail (`blocks`, voir Suivi du plan).
Les meilleurs efforts FIT (meilleur passage sur 400 m … marathon dans n'importe quelle sortie) alimentent Comprendre › Records › Segments (bascule « Ajusté à la pente » : GAP, 16 semaines / tous les FIT)
(`effortIn` dans `insights.ts` : sans FIT, meilleur km Coros ou allure moyenne d'une sortie de la distance à +5 %).
`src/app/core/durability.ts` : perte d'efficacité 1er/dernier tiers, dérive de FC à allure égale, début de dégradation,
montées/descentes en trail, courbe de durabilité heure par heure (sorties régulières seulement).

## Runner Matrix (Comprendre › Quel coureur suis-je ?, `src/app/core/matrix.ts`, `sections/runner-matrix.ts`)

Inspirée d'Enduraw (méthode non publiée : construction propre). Six branches (Endurance, Montée, Descente, Vitesse,
Résilience, Physiologie), chacune = moyenne de rangs 0-100 de ses métriques par rapport à l'historique de l'athlète
(fenêtres hebdomadaires ; performance = meilleure valeur sur 120 j, état = médiane), radar aujourd'hui / il y a 26 semaines.
Résilience, EF et VO₂max FC corrigées de la chaleur (pente Theil-Sen personnelle, ramenées à 12 °C). Grille durée × terrain
(5 min → 3 h) : `curveGap`, `climb`, `descent` de `analyse()` (`src/engine/fit/analyse.ts`) (D+/D− cumulés avec hystérésis de 1 m, sauts > 1 m/s ignorés) ;
`terrain` = temps, distances et FC par tranche de pente (rendement en côte ≥ 8 %, vitesse ajustée en descente ≤ −8 % face au plat).
Lecture absolue à côté (bascule du radar) : % du niveau mondial, barème du classement par âge (60 % locale … 90 % mondiale),
pour Vitesse et Endurance (loi puissance entre les records du 1 500 m et du marathon, `WORLD_RECORDS` à mettre à jour si un
record tombe) et Physiologie (VO₂max Coros, historique par l'estimation FC recalée, face au VDOT du record du marathon).
Montée, Descente, Résilience : pas d'étalon mondial fiable, volontairement.

## Se situer (Comprendre › Où je me situe face aux autres ?, `src/app/core/ffa.ts`, `sections/race-standing.ts`)

Barème FFA route (athle.fr htmlid=125 hommes / 122 femmes, au 1er janvier 2010, IA → D7, recopié dans `ffa.ts`) : niveau de
chaque course à 5 / 10 / 15 / 20 km, semi, marathon (temps officiel > temps puce du bilan > montre), niveau acquis = 2 perfs
sur 12 mois. Classements : `data-raw/results/<activityId>.json` (ou `date-AAAA-MM-JJ-<km>.json`, rattaché par date et
distance), relevés sur la page de résultats officielle de l'organisateur / du chronométreur, **jamais bases.athle.fr**
(`robots.txt` : `Disallow: /`) ni MyDataRun (compte) ; vérifier le `robots.txt` du site, ne garder que les effectifs
(aucun nom d'autre coureur) : `{ event, course, distanceKm, elevGain?, officialSec, gunSec?, rank, finishers, sex, sexRank,
sexCount, category, catRank, catCount, label?, source?, timing?, fetchedAt, note? }`. Saisie par « Saisir » sur la course
(remplace un éventuel `date-….json`, signalé par `result.file`). Après une nouvelle course, à la demande : retrouver la ligne
de l'athlète (son nom, jamais écrit dans le dépôt), écrire le fichier, puis `npm run data`.

## Au quotidien : sans course, sans plan, sans COROS, tout doit marcher

Chaque écran se vérifie dans trois cas : tout rempli ; ni course, ni plan, ni santé (Strava) ; une course sans plan (Garmin). Un texte ne cite COROS que si
la source le fournit (`ScienceService.caps()`).
- **Sans plan** (`core/free-week.ts`, `sections/free-week.ts`) : semaine courue face à la moyenne des 4 dernières, météo des jours à venir, idée du jour,
  calendrier des sorties faites. « Ajouter une séance » n'existe pas : une séance appartient au plan d'une course ou d'un cycle.
- **Feu du jour** (`core/light.ts`) : santé, fraîcheur et ressenti → vert, orange, rouge, avec sa raison. `ScienceService.lightFor(nature)` sert
  l'accueil, la fiche d'une séance et « Ajuster ». Une gêne suivie d'un arrêt reste active jusqu'à une sortie notée sans gêne ou la fin de la pause ; une gêne qui
  revient = rouge à elle seule (`stop`). La préparation estimée par RunStat ne freine pas un footing si VFC et cœur au repos sont normaux.
- **Blessure, coupure, reprise** (`core/pause.ts` pur, `ui/pause-card.ts`) : `data-raw/pause.json` (`{ v: 1, pauses: [{ kind: injury|break, since, until?, zone? }] }`,
  sans `until` = en cours ; `GET|PUT /api/pause` ; `pauses` du snapshot). Blessure : séances `paused` dans le rapprochement (ni manquées, ni dues), ni séance, ni feu, ni
  confiance, chances ou leviers nulle part (`ScienceService.pauseText` à la place ; Jour J et Stratégie restent). « Je reprends » ouvre l'assistant sur « Reprendre ». 14 jours sans sortie, données à jour : « coupure, blessure ? »
  (`unexplainedStop`, redemandé 14 jours après la réponse ; une coupure ne rend pas les séances neutres). Reprise (`comeback` : moitié de l'arrêt, 14 jours au plus) :
  footing de 30 min à la place d'une séance dure ou longue (`softened`), feu orange au mieux ; « Ajuster » propose d'abord « Passer », « Alléger » en fait un footing.
- **Données en retard** (`core/freshness.ts`, `ui/stale-banner.ts`) : plus de 3 jours sans synchro réussie → calculs figés à `ScienceService.asOf()` (jamais
  « aujourd'hui » dans un calcul de forme ou de confiance), raison réelle et bouton qui répare ; archive importée = une invitation, pas une panne.
- **Ressenti et type** (`src/engine/journal.ts`, `/sortie/:id/ressenti`, `/sortie/:id/type`) : `data-raw/run-notes/<clé>.json` (`GET|PUT /api/run-notes/<id>`),
  recopié dans `journal` de la sortie ; le type corrigé prime partout sur `classify`.
- **Gênes** (`PAINS` de `src/engine/journal.ts` : huit zones, du pied au dos, une par sortie ; libellés `PAIN_LABELS` / `PAIN_AT` de `core/feeling.ts`) :
  frise « Gênes notées » sous la courbe de charge (`core/pains.ts`, `sections/pain-strip.ts`, ancre `genes`), même axe de temps (`PAIN_AXIS`). Un constat,
  jamais un diagnostic ni une cause : rien à conclure sous 3 sorties ; « revient » = deux fois en 10 jours (`PAIN_BACK_DAYS`, comme le feu). Export IA : le
  motif d'une séance sautée est une donnée de santé, seulement si la case est cochée (`followSection(…, health)`, `proofNoReason`).
- **Mes parcours** (`/parcours`, `/parcours/:id`, lien dans Journal ; `core/my-courses.ts` pur, `core/my-courses.service.ts`) : sorties au même tracé dans
  le même sens (`sameCourse`), 3 passages au moins, hors tapis, chacune comparée à la première sortie du parcours (jamais de proche en proche). Identifiant =
  première sortie, mais toute sortie du parcours ouvre la fiche. Calcul par tranches de 25 ms, gardé en mémoire. Jamais un nom de lieu. Tendance
  (`courseTrend`) : endurance et trail avec cardio et météo, allure standard (`conditions.ts`) ramenée à la même FC ; verdict dès 6 passages sur 42 jours,
  au-delà de 2 % et du bruit.
- **Jour de course** (`core/race-day.ts` pur, `pages/race-day.ts`, `/courses/:id/jour-j`) : plein écran sombre (`.always-dark` de `styles.scss` ; bouton soleil : `.always-light`, mémorisé `runstat-ecran-jour-j`), sans réseau
  ni position. « Je pars », puis « Passé » à chaque point : l'écart constaté est reporté tel quel sur les suivants (`raceState`). Départ, passages et **plan figé
  au départ** dans `localStorage` `runstat-jour-j-<id>`. Tous les temps viennent de `racePlan` (`checkpoints`, `gels`, `gelEverySec`), jamais d'un second calcul.
  Barrières : `cutoffSec` (arrivée, chrono visé ou non ; la confiance reste celle du chrono) et `course.waypoints[].cutoffSec`, en temps depuis le départ ; la prochaine et sa marge
  en gros. Un point attendu et pas validé compte en retard (pas pour les gels au km). Passage à moins de 60 % du temps prévu et arrivée : confirmation (`doubtfulPass`).
  Gel affiché jusqu'à « Gel pris » (vibration) ; « J'arrête la course » garde les passages ; ils s'affichent dans Bilan (`ui/race-splits.ts`, plan figé, sur l'appareil seulement).
  Points GPX à moins de 200 m fusionnés (`courseWaypoints`) ; 10 km et moins : un point par km. « À emporter » (`takeaway`) au-dessus du bracelet.
  Bracelet d'allures (`paceBand`, `ui/pace-band.ts`, fiche › Stratégie) : image pour l'écran verrouillé, 30 % libres en haut, 16 lignes au plus.
  Mode d'emploi dans l'écran (« Comment ça marche ») et sous le bracelet (« Comment l'utiliser ») : à tenir à jour avec le comportement.
- **Mots courants** (`core/plain-words.ts`) : l'accueil dit la conséquence d'abord, le terme technique ensuite. `stepsInWords` / `nameInWords` lisent les
  étapes en clair (forme inconnue = texte inchangé) ; la notation compacte reste sur la fiche de la séance. Terme expliqué au toucher :
  `<app-term [term]="TERMS.hrv">` (`ui/term.ts`, popover native), jamais un `title` seul ni dans un lien. Un libellé ajouté à `freshnessState` ou `hrvStatus`
  reçoit ses mots dans `plain-words.ts`.
- **Ajuster une séance** (`/seance/:date/:n/ajuster`, `core/adjust.ts`) : décaler, alléger, passer, chacun avec la confiance qui suivrait ; séance venue du seul
  calendrier COROS : passer seulement. **« Et si… ? »** (`/courses/:id/et-si`, `ScienceService.goalInputs`) : chrono, volume, assiduité ; seul le chrono s'enregistre (bouton visible une fois bougé), un volume essayé mène au plan (`?partie=preparation#plan`).
- **Barrière horaire** (`cutoffSec` d'un objectif, facultative) : sans chrono visé, la confiance devient la probabilité de finir avant, par la même loi. « Finir » sans barrière :
  un mot (`confidenceText`), jamais un nombre ; tester `probability !== null` avant d'afficher un %.
- **Météo de la semaine** (`src/engine/week-forecast.ts`, `weather/week.json`) : prévision au lieu de sortie habituel, plus affichée après 24 h.
- **Chaussures** (`core/shoes.ts`, `/chaussures`, `ui/run-shoe.ts`) : `shoes.json` (`PUT /api/shoes`) et `gear.json` (paire de la montre COROS ou de Strava,
  étape non bloquante ; Garmin n'en donne pas). Paire d'une sortie : choix à la main (`NO_SHOE` = aucune) > source > seule paire de cet usage depuis son
  ajout (`since`), jamais entre deux. Plusieurs usages par paire (`uses`, `usesOf` relit l'ancien `use`). Conseil : footing → Tous les jours ; récupération → Récupération sinon Tous les jours ; longue → Sortie longue sinon Tous les jours ;
  seuil, fractionné → Vitesse ; côte (d'après le nom) → Côte sinon Vitesse ; course → Course sinon Vitesse ; trail → Trail ; paire retirée (`retired`, « Remettre ») : jamais ; la moins portée récemment ; plus conseillée 50 km avant sa limite, sauf si c'est la seule ; aucune paire adaptée : rien.
- **Début d'année** : tant que l'année en cours est vide, périodes (`openingDay`, sans `?vue` ni `?date`) et cartes d'Aujourd'hui montrent la dernière
  année remplie ; projection de fin d'année = rythme de l'année pondéré par son avancement, reste sur les 12 derniers mois.
- **Synchro en échec** : `ui/sync-alert.ts` sur Aujourd'hui dit tout de suite la cause et le geste (aussi clé Garmin à moins de 14 jours, `garminKeyWarning`).
  Désentraînement seulement au-delà d'une fraîcheur de +25. `planReview` ne juge rien après le dernier jour synchronisé.
- **Pour le plaisir** (Moi, `DisplayService.pleasure`, `localStorage` `runstat-plaisir` : `oui` / `non`, absent = jamais choisi) : plus d'invitation à préparer une course ou un cycle (accueil, reprise comprise ; Plan › Semaine : un seul lien discret), accueil sans « Forme du jour » mais avec la météo, Comprendre sans verdict (`entrainementAnswer` / `viserAnswer`, « En bref » séances et chronos, sous-onglet Qualités seulement sur demande). Courses et plans inscrits restent. Proposé une fois sur l'accueil (ni course, ni plan, ni cycle, 20 sorties). Pour tous : « Il y a un an » (`yearAgo`, ± 3 jours, jamais le lieu).
- **Nom d'une boucle** : `course-names.json` (`{ v: 1, names }` par identifiant de sortie, `GET|PUT /api/course-names`, `courseNames` du snapshot) ; `courseName` cherche sur toutes les sorties du parcours. Jamais dans l'export IA ni la carte d'ami.
- **Recopier sur la montre** (`core/watch.ts`, `ui/watch-sheet.ts`, fiche d'une séance à venir, source autre que COROS) : étapes dans l'ordre de Garmin Connect, copier / partager, `.ics` (RFC 5545) produit sur l'appareil. Aucun envoi.
- **Accueil** (`pages/welcome.ts`) : montre, connexion, résultats, aucune montre choisie d'avance ; données d'exemple inventées (`src/engine/demo.ts`).
- **Défi « tous ensemble »** (`together`, `teamProgress` de `core/challenges.ts`) : un total, sans rang ; parts non partagées dites, jamais comptées zéro.
- **Notifications** (`scripts/sync/push.mjs`, `/moi/notifications`, `GET|PUT|DELETE /api/push`) : comptes hébergés, éteintes par défaut ; sortie analysée, bilan
  du dimanche 19 h, synchro en panne depuis 3 jours (une fois par panne, jamais pour une archive). Après chaque run et toutes les 10 min, rien de 22 h à 8 h.
  Web Push maison (aes128gcm RFC 8291, VAPID), clés, appareils (10 au plus) et envois dans `secrets/push.json` du compte ; seuls les services d'Apple, Google,
  Mozilla et Microsoft sont appelés ; ni nom de sortie, ni lieu, ni santé dans le texte. iPhone : appli installée seulement.
  Tests : `push.test.mjs` (vecteur de la RFC).

## Interface

Pas d'émoji dans l'interface : icônes au trait de `ui/icon.ts` (badges, jalons, moments forts, fiches). Exceptions voulues : `core/equivalences.ts` et le récap (les aliments, monuments et films y sont le contenu ; celles de la personne, « Pour le fun » › « Ajouter la mienne » : `equivalences` d'`athlete.json`, 30 au plus), textes copiés ou exportés (rapport de conditions, export IA).

Deux espaces, **Entraînement** et **Club** (`SPACES` dans `app.routes.ts`), changés par le menu du logo (`ui/space-switch.ts`, partout ;
pastille « Nouveau » jusqu'à la première visite du Club, `runstat-club-vu`). L'espace se déduit de l'adresse (`spaceOfUrl` : `/club…` → Club,
pages d'entraînement → Entraînement ; Moi, Album, Confidentialité gardent le courant), le dernier est retenu pour `/` (`runstat-espace`) ;
`SpaceService` pose `data-space` sur `<html>`. Charte commune, **seul l'accent change** : violet électrique dans le Club (`styles.scss`,
`:root[data-space='club']`, sombre et clair, contrastes AA ; jamais d'orange, trop Strava), qui glisse d'une couleur à l'autre (`@property`) ;
la série 2, violette, y prend le volt. Club : Fil `/club`, Amis `/club/amis`, Défis `/club/defis` (`CLUB_TABS`, voir Amis).
Entraînement : quatre onglets (`TABS`, icônes au trait `ui/icon.ts`) et l'avatar « Moi », commun aux deux ; barre latérale sur ordinateur (≥ 1024 px),
barre du haut sur tablette, barre du bas au pouce sur téléphone (`app.html`, `app.scss`) :
- **Aujourd'hui** (`pages/today.ts`, `core/today-view.ts`) : un écran selon le moment (`momentOf` : avant la séance avec le feu du jour, après avec le
  verdict et le ressenti, bilan du dimanche, données en retard), semaine en bande, prochaine course ou cycle, forme du jour, année, dernières sorties.
- **Plan** (`pages/plan-space.ts` : Semaine `pages/plan.ts`, Calendrier `pages/plan-calendar.ts`, Courses `pages/goals.ts`, Cycles) : ce qui vient.
- **Journal** (`pages/journal.ts` : Sorties, Volume, Courses passées, Records ; « Mes parcours », « Mes chaussures ») : ce qui est fait. Fiche d'une sortie : `/sortie/:id` (`pages/run.ts`).
- **Comparer** (`/comparer/:id`, `pages/compare.ts`, `core/compare.service.ts`) : depuis la fiche d'une sortie avec FIT ou tracé (hors tapis)
  et le bilan d'une course passée (`?objectif=` : points de passage du GPX pour les tronçons). « Tracés identiques » (`findSameCourse` sur
  `routes.json`, préfiltre distance et départ à 30 km ; filtres « Courses seulement », « Portions communes », proposées d'office quand aucune sortie ne suit tout le parcours ; GPX de
  parcours sans heures refusé avec un message), avec température et temps en
  conditions standard (`conditions.ts`) ; jusqu'à 3 passages cochés, plus « Importer un fichier » (GPX, TCX, FIT, .gz : `parseTrack` /
  `parseFit` puis `analyse()` sur l'appareil, jamais envoyé ; « Garder » en local-first : zone raw `compare/<n>.json.gz`, sauvegardé).
  Fantôme : tous les coureurs sur une seule carte (`ui/route-map.ts` : `lines` colorées, `dots` déplacés sans recadrer), couleurs
  `C.s1` (cette sortie), `C.s2`… dans l'ordre de la sélection, mêmes points sur le profil d'altitude (SVG), temps commun, ×10 / ×60, écart
  en direct ; `prefersReducedMotion()` : curseur seul. Courbe d'écart (`ui/chart.ts`), carte des tronçons gagnés / perdus face au premier
  passage coché (`C.good` / `C.bad`), tableau des tronçons. Partie comparée = bout commun à tous (portion commune s'il y en a une).
- **Courses** (Plan › Courses, `pages/goals.ts`) : petites cartes À venir et Passées, courbe des chronos estimés (`sections/prediction-history.ts` : 5 km →
  marathon, période 3 mois → tout) ; anciennes adresses `?section=<objectif>` → `/courses/<id>`, `?section=classements` → Comprendre.
  Fiche d'un objectif `/courses/:id` (`pages/goal.ts`) : l'essentiel en tête (confiance, « sans le plan », niveau projeté au jour J et
  chronos repères), puis une petite carte par partie : évolution de la confiance (`sections/confidence-history.ts`), stratégie, préparation
  (critères acquis / couverts par le plan / à renforcer, sans note sur 100), « D'où vient le chrono » (`origine` : cascade niveau
  d'aujourd'hui → entraînement → ajustements → jour J, courses de référence, modèles), leviers (gain simulé, puis conseils) ; bilan pour une
  course passée. La partie ouverte en dessous (`?partie=`, rendue par `sections/goal-card.ts` `[part]` ; anciennes `references`,
  `modeles`, `ajustements` → `origine`, `conseils` → `leviers`).
  Historiques (`core/history.ts`, `core/history.service.ts`) : chaque point rejoue `roadModels` / `evaluateGoal` avec les sorties connues ce
  jour-là, sans la prédiction Coros (instantané du jour), et pour la confiance le plan importé (le sien, celui de l'objectif principal ou
  d'un cycle) dès le jour de son import (assiduité non rejouée) ; calculés par tranches de 25 ms et gardés en cache tant que les données ne changent pas.
- **Comprendre** (`pages/understand.ts`, `core/answers.ts`) : cinq questions (forme, progrès, entraînement, objectif, niveau), chacune une réponse en
  quelques mots, sa raison et ses chiffres ; le détail dans `/comprendre/<id>` (`pages/topic.ts`). « Toutes les analyses » (`/comprendre/analyses`) :
  inventaire `ANALYSES` de `core/topics.ts`, dont un test vérifie que chaque ancre existe : **toute nouvelle analyse s'y déclare**. Moi › Affichage
  Simple / Expert (`core/display.service.ts`) : Simple s'arrête à la réponse et ses chiffres (« Voir l'analyse complète » ouvre la suite) et cache les analyses `expert`, toujours accessibles par l'inventaire. Simple par défaut (choix gardé sur l'appareil).
- **Nom affiché** (`core/profile.service.ts`, au lieu de « Moi » dans l'en-tête et Moi) : nom du compte (`users.json`, hébergé ou
  local-first, relu à l'ouverture par `GET /auth/session`), sinon `name` d'`athlete.json` (sans compte), sinon prénom Strava ; modifiable
  par le crayon de Moi, vu du propriétaire dans Proches (et des amis, à venir).
- **Moi** (`pages/me.ts`, `/moi`) : niveau et distance, lien vers les amis (Club), profil pour une IA, Album (`pages/memories.ts`, `/album`, ancienne adresse `/souvenirs` redirigée : Récap, Carte, Badges, Jalons, Équivalences ; carte de coureur, voir ci-dessous ; badges dans `core/badges.ts`, filtre Tous / Obtenus / À gagner, ceux d'une sortie sur sa fiche (`runBadges`, `ui/run-badges.ts` : premières fois, et regagnés jusqu'à la 10e fois), contexte facultatif `BadgeContext` : objectifs pour les courses déclarées (Dossard, Negative split) et « Objectif tenu », `routes.json` pour « Tourniquet » : tours de piste de n'importe quelle longueur repérés sur le tracé par `core/track-laps.ts`, boucles fermées de 150 à 450 m, de même longueur à ± 20 %, rondes (pas un aller-retour en côte), dans le même sens ; récap `pages/recap.ts` façon story, une carte graphite par diapositive sur un fond de couleur, tailles en `cqw`/`cqh`, ouvert en décembre sur l'année en cours, sinon sur la dernière année complète, `defaultRecapYear` de `core/recap-stats.ts` ; records de l'année (`yearRecords` : meilleurs passages, sans le 3 km, passage dans un ultra compris, « PR » s'ils battent les années d'avant), badges remportés dans l'année (`yearBadges` : évalués sur les seules sorties de l'année, « nouveau » si jamais obtenus) dont une sélection nommée en écussons (`highlightBadges` : un par famille, premières fois d'abord) ; carte bilan = chiffres, quatre records (`summaryRecords` : les PR de l'année parmi 1 km, 5 km, 10 km, semi, marathon, les quatre plus longs) et badges ; « Partager » = image 1080 px de large ou autocollant à fond transparent, faite sur l'appareil par `ui/snapshot.ts` (`shareImage`, aussi pour la carte de coureur) : clone aux styles calculés dans un SVG `foreignObject`, polices latines embarquées, `data-noexport` retiré, valeur finale des chiffres qui défilent, jamais de pseudo-éléments dans une carte),
  réglages : athlète et sources, compte et sauvegarde, proches, apparence, confidentialité. Les fenêtres de saisie restent dans `app.html`
  et s'ouvrent par `ShellService.open('athlete' | 'users' | 'account')`.

**Carte de coureur** (`pages/runner-card.ts`, calcul pur `core/runner-card.ts`, dessin `ui/card-art.ts`, types `src/engine/runner-card.ts`) : une
édition par année, calculée sur l'appareil (quelques ms) d'après les sorties connues au 31 décembre, jamais un nom de sortie, un lieu ni la santé.
Enregistrée à la génération dans `data-raw/runner-cards.json` (`{ v: 1, cards }`, une par année, des chiffres et des choix de calques, pas l'image ;
`validateRunnerCards`, `GET|PUT /api/runner-cards` puis reconstruction, ou zone raw ; recopiée dans `runnerCards` du snapshot,
`EntriesService.saveRunnerCard`) : une année finie enregistrée fait foi, l'année en cours est recalculée, « Regénérer » refait et remplace. Saisie
indisponible (réseau local, `ng serve`) : `localStorage` `runstat-carte-ouvertes` retient seulement les années générées ; ton Drôle / Sérieux dans `runstat-carte-ton`.
Huit types (premier rempli : ultra, trail, fond, tapis, vitesse, voyageur, régulier, route), chacun son décor et sa mascotte ; calques : saison,
moment, météo, stade (niveau de distance), forme (km face à l'année d'avant), accessoire (badges, `GEAR`), tampon, finition du cadre (rareté = niveau FFA).
Résistance / faiblesse = meilleure et moins bonne de cinq mesures (`cardTraits` : chaleur, montée, descente, fin, rythme) en écarts à un repère
(`TRAIT_REF`, calé sur un seul coureur : à revoir) ; deux mesures au moins, sinon « Mystère ». Nom = animal + adjectif épicène (résistance × forme).
Attaques = distances les plus proches du niveau mondial, jamais les scores de la Runner Matrix (relatifs à soi). Un nouveau calque se déclare dans
les listes du moteur (validation) et se dessine en aplats.

Graphiques (`ui/chart.ts`) : bouton « Agrandir » (fenêtre `<dialog>`) sur chacun ; `[mini]="true"` donne une vignette sans axes (`miniConfig`,
hauteur `--mini-h`). Les analyses scientifiques sont dans `sections/analysis.ts` (`<app-analysis view="predictions | matrice | efficacite |
durabilite | charge | seances">`), chaque vue ouvre sur un « En bref » (`ui/brief.ts`). Les anciennes adresses (`/entrainement`, `/forme`,
`/performance`, `/labo`, `/apercu`…) sont redirigées (`LEGACY` dans `app.routes.ts`).

Sous-onglets avec `ui/subtabs.ts` (`<app-subtabs #st [tabs]="…" />` puis `@switch (st.current())`) : onglets soulignés (`?section=`), ou bascule
`variant="segment"` pour un second niveau (`param="onglet"` ou `course`) ; ces paramètres sont retirés quand on change d'espace (`TAB_PARAMS`).
Changer de sous-onglet ne remonte pas la page (`scroll: 'manual'`). Ne jamais lire `#st` avant sa déclaration dans le gabarit. Trois contrôles, trois apparences : onglets soulignés (navigation), `.seg` (bascule de vue, période),
`.chip` (filtres). Explications méthodologiques repliées dans `<details class="method"><summary>Méthode</summary>…</details>`.

Identité « Piste » : fonds graphite, un seul accent jaune-vert (volt, `--accent`), olive en thème clair pour les traits et les liens, volt gardé
pour les aplats (`--accent-fill`, texte `--on-accent`) ; titres en Archivo condensé (`--font-display` + `font-stretch: var(--display-stretch)` à
chaque usage), corps en Inter, chiffres en JetBrains Mono (`--font-mono`). Thème Sombre / Clair / Système (défaut : celui de l'appareil, suivi en direct ; Moi › Apparence,
`core/theme.service.ts`, `data-theme` sur `<html>` ; même règle dans le script de `src/index.html`, dont l'empreinte est dans la CSP).
Tailles de texte : seulement l'échelle `--fs-xs` … `--fs-4xl` de `styles.scss` (neuf tailles, 12 px au moins) ; em, cqw ou clamp pour les chiffres géants et le récap. Toutes les couleurs sont des variables CSS
(`styles.scss`) ; dans les graphiques Chart.js et les cartes Leaflet, utiliser les jetons de `ui/palette.ts` (`C.s1`, `alpha(C.accent, 0.3)`…), résolus au dessin
(`resolveColors` dans `ui/chart.ts`), jamais de couleur hexadécimale en dur. Interface en tutoiement.

Mouvement (`src/motion.scss`, `ui/motion.ts`, `ui/count-up.ts`) : ce qui arrive décélère et se pose (`--ease-arrivee`, `--dur-long`), ce
qui part accélère et sort à vitesse de croisière sans freiner (`--ease-depart`, ≈ ⅔ de la durée) ; « Réduire les animations » met `--move` à 0
(fondus gardés, déplacements supprimés ; `prefersReducedMotion()` côté JS). Transitions de page par `withViewTransitions` (pas pour un simple
changement de `?…`), carte → en-tête de fiche par `[appMorph]="'run:' + id"` et `.vt-hero` (un seul nom `hero` à la fois), cartes en cascade,
`<dialog>` par `@starting-style`, `details` par `::details-content`, indicateur qui glisse (`installSlidingIndicators` : `.seg`, sous-onglets,
barres de navigation), chiffres clés `[appCountUp]` (quantités cumulées seulement : km, sorties, D+, temps ; jamais une confiance, une note sur 100 ni une valeur de santé, qui mentiraient en défilant ; texte déjà formaté ; nombres simples qui défilent depuis zéro à la première apparition, mais durées, chronos et allures, texte avec « : », affichés tels quels, sans défilement, et seulement transformés d'un chrono à l'autre), graphiques animés à leur première apparition
à l'écran puis transformés d'une donnée à l'autre, sorties nouvelles après une synchro `.fresh` (`MotionService.fresh`), moment signature
`[appSignature]` (une fois par clé et par appareil). Profondeur : `--edge`, `--shadow`, `--shadow-lift` ; rayons `--radius-s` / `--radius` / `--radius-l`.

Appli installable (PWA) : `@angular/service-worker` (`ngsw-config.json` : coquille en cache, `data/` en `freshness` 4 s puis cache,
`/api/` jamais), `public/manifest.webmanifest`, icônes `public/icons/*-piste.png` et `favicon-piste.svg` (tracé de `ui/icon.ts`, volt sur graphite ; nom suffixé par l'identité : à
changer avec le logo, sinon nginx (7 jours) et les téléphones gardent l'ancien),
icônes PNG régénérées depuis des SVG par `qlmanage -t` puis `sips`, polices auto-hébergées (`@fontsource`, `angular.json`), bandeaux « Nouvelle version » et « Hors ligne » (`core/pwa.service.ts`).
Le service worker n'est actif qu'en HTTPS (adresse Tailscale Serve) ou sur localhost, et seulement en build de production.

## Auto-hébergement (`deploy/Dockerfile`, `deploy/compose.selfhost.yml`, `docs/auto-hebergement.md`)

Images `ghcr.io/benji-zoy/runstat-web` (nginx + site du NAS + `deploy/nginx/`) et `runstat-sync` (scripts + moteur + `fit-file-parser`,
même assemblage que `scripts/deploy.sh`), cibles `web` et `sync` d'un seul Dockerfile, publiées pour amd64 et arm64 par
`.github/workflows/images.yml` à chaque étiquette `v*` (tests d'abord, actions épinglées par SHA). Aucune donnée dans les images
(`.dockerignore` : data-raw, secrets, users, public/data). `compose.selfhost.yml` : mêmes zones et ports que le NAS, volume `./users`
(créer `users/users.json` avec le propriétaire avant le premier démarrage). Pas de Docker sur le poste : images non construites en
local, assemblage du service vérifié à la main (dossier temporaire, `server.mjs` démarré, `/api/me` et `/api/export`).

## Déploiement (NAS Synology)

Projet Container Manager dans `/docker/runstat` (`deploy/docker-compose.yml`) : `runstat` (nginx, ports 8080 réseau local et
127.0.0.1:8090 Tailscale Serve, dossier `deploy/nginx/` monté sur `conf.d` : `default.conf` (un bloc par zone, voir Comptes), `site.inc`
(fallback vers `index.html` pour les routes Angular, `index.html`, `ngsw-worker.js`, `ngsw.json` et le manifeste en no-cache, `/data/` et
`/api/` vers runstat-sync, `/api/strava/archive` sans tampon jusqu'à 2 Go), `proxy.inc` (en-têtes relayés, dans chaque location),
`security.inc` (nosniff, `Referrer-Policy: strict-origin-when-cross-origin` (OpenStreetMap exige un Referer ; l'hôte ts.net est de toute façon
public par les journaux de certificats), `X-Frame-Options: DENY`, CSP complète : scripts `'self'` + empreinte du script de thème de
`src/index.html` (à recalculer s'il change, vérifié par `proxy-guard.test.mjs`), `connect-src 'self'`, tuiles OSM en images ; `inlineCritical`
coupé en production comme pour Pages ; inclus au
niveau server et **répété dans chaque location qui a ses propres `add_header`**, sinon nginx ne les hérite pas ; inclusions en `.inc`,
car nginx charge tout `*.conf` de conf.d au niveau http)) et
`runstat-sync` (node:24.24-alpine, uid 1026:100, volume `./users`, voir Synchronisation et Comptes). Images à version fixée
(`nginx:1.30-alpine`), `cap_drop: [ALL]` (nginx garde CHOWN, SETUID, SETGID, NET_BIND_SERVICE), `no-new-privileges`, `pids_limit`,
`mem_limit` (256 Mo nginx, 1 Go sync), `server_tokens off`. `npm run deploy` (`scripts/deploy.sh`) : `ng build`, puis rsync de la config, de
`dist/runstat/browser/` vers `<destination>/html/` (**sauf `data/`**, produit sur le NAS) et des scripts + `fit-file-parser`
vers `<destination>/app/` (relus à chaque synchro, sans redémarrage). Destination dans `data-raw/nas.txt` (SSH
`user@nas:/volume1/docker/runstat` ou partage monté `/Volumes/docker/runstat`). Mise en place initiale : `npm run nas -- init`
(copie `data-raw/`, les données du site et `secrets/`, refuse si le NAS a déjà des données), puis recréer le projet dans
Container Manager, puis la migration vers les comptes (voir Comptes). `server.mjs`, `app.mjs` ou `deploy/nginx/` modifié : Projet › runstat › Arrêter puis Construire. `docker-compose.yml` modifié :
c'est un modèle, **jamais copié par le déploiement** : Container Manager lit et écrit le `docker-compose.yml` du NAS, seul à porter les
vraies adresses et le secret (écrasé par le modèle le 29 déc. 2026, site arrêté) → reporter le changement, sans toucher à ces valeurs, dans
Projet › runstat › YAML, puis Arrêter › Nettoyer › Construire (un simple Construire redémarre sans recréer : nouvelles variables
d'environnement ignorées ; vérifier `stravaOrigin` dans `GET /api/sync`). Port du réseau local : hôte limité à une IP, un nom court ou .local/.lan/.home.arpa (DNS rebinding : 421, nginx et
`lanHostAllowed`). Accès hors du réseau
local via Tailscale uniquement : données personnelles, ne pas ouvrir de port.

## Vérifier

- `npx ng test --watch=false` (tests de `src/app/core` et du moteur `src/engine`)
- `npm run check:engine` (syntaxe compatible avec le type stripping de Node)
- `npx ng build` (et `npx ng build -c pages` pour l'appli publique)
- `npm run test:sync` (synchro, `node:test`)
- CI des pull requests (`.github/workflows/ci.yml`, vers main) : `npm ci`, `ng test`, `check:engine`, `test:sync`, `ng build` et `ng build -c pages`, mêmes actions épinglées que `pages.yml`.
- Doublons iCloud / Finder (« fichier 2.ts », « Dockerfile 3 ») : ignorés par `.gitignore` et `.dockerignore`, exclus de la compilation (`* ?.ts` dans les `tsconfig`) et des rsync de `scripts/deploy.sh` (tout chiffre isolé). Ils reviennent : supprimer `find . -name '* [0-9]*' -not -path './node_modules/*'` avant `ng build` ou un déploiement.
