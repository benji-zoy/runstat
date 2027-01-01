import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LOCAL_MODE } from '../core/runtime';

/**
 * Confidentialité (RGPD) : ce qui va où selon le mode, tiers contactés, durées de conservation, droits. Publique, dans les deux
 * constructions (appli publique et site du NAS). À tenir à jour avec les flux réels (CLAUDE.md, Comptes et Appli publique).
 */
@Component({
  selector: 'app-privacy',
  imports: [RouterLink],
  template: `
    <article class="card privacy">
      <h1>Confidentialité</h1>
      <p class="lead">RunStat n'a <b>ni traceur, ni publicité, ni cookie de suivi</b>. Il n'y a pas de serveur RunStat central : tes
        données restent sur ton appareil ou sur le NAS de la personne qui t'héberge. Tes données de santé (fréquence cardiaque, sommeil,
        poids…) relèvent de l'article 9 du RGPD : elles ne sont traitées qu'avec ton consentement explicite, donné à l'ouverture de ton
        compte, et que tu retires à tout moment en effaçant tes données.</p>

      <h2>Qui peut lire quoi</h2>
      <ul>
        <li><b>Compte hébergé</b> : toi, et la personne qui héberge le serveur (elle peut tout lire). Tes amis : seulement ce que tu
          coches, et ce que tu ouvres à un coach.</li>
        <li><b>Appli publique</b> : toi. La personne qui héberge ne peut pas lire ta sauvegarde, chiffrée ; elle peut lire ta carte d’ami,
          tes tracés de course partagés et ton suivi ouvert à un coach, et voit passer en clair tes données Garmin et tes jetons Google.</li>
      </ul>

      <h2>Qui est responsable</h2>
      <p>La personne qui t'a invité et héberge ton compte sur son NAS (le « propriétaire ») est responsable de ce qui s'y trouve.
        L'appli publique (GitHub Pages) ne fait que fournir le code : GitHub voit ton adresse IP quand tu la charges, comme pour tout site.</p>

      <h2>Où vont tes données</h2>
      <h3>Appli publique (mode local-first{{ local ? ', celui que tu utilises' : '' }})</h3>
      <ul>
        <li>Tout reste <b>sur ton appareil</b> (stockage du navigateur) : sorties, tracés, santé, objectifs, réglages ; les calculs s'y font.</li>
        <li>Avec un compte, le NAS reçoit une <b>sauvegarde chiffrée de bout en bout</b> (AES-GCM, clé tirée de ta phrase de passe, qui ne
          quitte jamais l'appareil). Le propriétaire ne peut pas la lire ; il voit seulement ton nom de compte, le nom de tes appareils, la
          taille, le nombre et la date des envois. Tes jetons de connexion aux services sont dans cette sauvegarde, chiffrés, ainsi que le suivi de ton plan : séances COROS passées (<code>planned-history.json</code>), plans importés, cycles et associations séances ↔ sorties que tu as faites ou corrigées (<code>plan-links.json</code>, y compris les motifs des séances sautées), et les cartes de coureur que tu as générées (<code>runner-cards.json</code> : des chiffres, ni lieu ni nom de sortie), et ce que tu notes sur tes sorties (<code>run-notes/</code> : effort, jambes, douleur, note libre, type corrigé).</li>
        <li>Google Health passe par un relais du NAS (l'appli Google du propriétaire) : tes jetons Google y <b>transitent en clair</b> à
          chaque renouvellement, sans y être conservés.</li>
        <li>Garmin refuse les appels depuis un navigateur : chaque synchro Garmin passe par un relais du NAS. Ta clé Garmin, le jeton
          qu'elle donne et les <b>données renvoyées par Garmin</b> (sorties, fichiers FIT, santé) y <b>transitent en clair</b>, sans y
          être conservés ni journalisés.</li>
        <li>Sans compte, rien n'est envoyé à un NAS.</li>
        <li>Le GPX d'une course est lu sur l'appareil : seuls son profil d'altitude, ses points de passage nommés et son point de
          départ (arrondi à 0,01°, pour la météo) sont gardés avec l'objectif, pas le tracé.</li>
        <li>Un fichier importé pour « Comparer » des tracés (GPX, TCX, FIT) est lu sur l'appareil, jamais envoyé ; il est oublié en
          quittant la page, sauf si tu choisis « Garder » : il rejoint alors tes données (et leur sauvegarde chiffrée).</li>
      </ul>
      <h3>Tableau de bord hébergé sur le NAS (par Tailscale{{ local ? '' : ', celui que tu utilises' }})</h3>
      <ul>
        <li>Tes données sont <b>en clair</b> dans ton dossier sur le NAS : le propriétaire, administrateur de la machine, peut les lire.</li>
        <li>Tes jetons de connexion (COROS, Strava, Google) et ta clé Garmin y sont gardés, jamais affichés.</li>
        <li>Le suivi de ton plan y est aussi : séances COROS passées gardées un an (<code>planned-history.json</code>), plans importés, cycles, et les associations séances ↔ sorties que tu as faites ou corrigées, avec le motif des séances sautées (<code>plan-links.json</code>), et les cartes de coureur que tu as générées (<code>runner-cards.json</code>).</li>
        <li>Ton ressenti après une sortie (effort, jambes, zone d'une gêne, note libre) et le type que tu corriges y sont aussi (<code>run-notes/</code>), jusqu'à ce que tu les effaces, ainsi que tes paires de chaussures (<code>shoes.json</code>, <code>gear.json</code>) et les arrêts que tu déclares (dates, blessure ou coupure, zone de la gêne : <code>pause.json</code>).</li>
        <li>Par le réseau local de la maison (HTTP, sans identification), l'export de tes données, la connexion des sources et l'import d'archive
          sont refusés : ils ne se font que par l'adresse Tailscale.</li>
      </ul>

      <h2>Services contactés, seulement ceux que tu choisis</h2>
      <ul>
        <li><b>COROS</b> (activités, paire de chaussures choisie sur la montre, fichiers FIT, santé, séances prévues au calendrier, gardées un an une fois passées pour suivre ton plan) et <b>Strava</b> (activités, tracés, nom de la paire de chaussures) : lecture seule, avec ton autorisation. Seule exception, à ta demande : « Envoyer dans COROS » écrit le plan d'entraînement importé (séances de course, sans le renfo) dans ton calendrier COROS, sous le nom « RunStat · &lt;course&gt; ».</li>
        <li><b>Google Health</b> (santé et sommeil) : lecture seule, par le relais du NAS (voir plus haut).</li>
        <li><b>Garmin Connect</b> (activités, fichiers FIT, santé, poids, réglages de fréquence cardiaque) : lecture seule, avec ta clé personnelle ; dans l'appli
          publique, par le relais du NAS (voir plus haut).</li>
        <li><b>Notifications</b>, seulement si tu les actives (Moi › Notifications, comptes hébergés) : le serveur envoie un court texte chiffré (distance et temps de ta sortie, total de ta semaine, synchro en panne ; jamais un nom de sortie, un lieu ni ta santé) par le service de ton navigateur (Apple, Google, Mozilla ou Microsoft). L'adresse de ton appareil est gardée sur le serveur (<code>push.json</code>) jusqu'à ce que tu désactives.</li>
        <li><b>Open-Meteo</b> (météo de tes sorties, de tes courses et de ta semaine d'entraînement, au lieu où tu cours le plus souvent) : coordonnées arrondies à 0,1° (environ 10 km) et dates.</li>
        <li><b>OpenStreetMap</b> (fonds de carte) : ton adresse IP, la zone affichée et l’adresse du site (sans la page consultée).</li>
      </ul>
      <p>Chacun applique sa propre politique de confidentialité. RunStat n'écrit chez eux que si tu le demandes (« Envoyer dans COROS »).</p>

      <h2>Discuter avec une IA</h2>
      <p>
        Les boutons « … avec une IA » (fiche d'une sortie, d'un objectif, Moi) préparent un texte avec tes chiffres, à copier,
        télécharger ou partager toi-même vers l'assistant de ton choix. <b>RunStat n'envoie rien à aucune IA.</b> Le texte ne
        contient ni coordonnées GPS, ni lieu, ni nom de sortie (seul le nom d'une épreuve officielle ou d'un objectif y figure),
        ni nom d'autres coureurs. Avec un plan suivi, il dit ton assiduité des quatre dernières semaines, les séances prévues sans sortie et le bilan du plan (prévu et fait par qualité, constats avec le nom et la date des séances prévues). Il donne aussi les qualités travaillées par la sortie, ce qui est à garder ou à corriger (ou le bilan d'une course : temps, record, prédiction de la veille, niveau) et tes niveaux par qualité face à ta prochaine course, calculés sur ton appareil ou ton NAS comme le reste. Ta santé (sommeil, VFC, FC de repos, poids, ressenti de tes sorties, gênes comprises, avec ta note libre telle que tu l'as écrite, motif des séances que tu as sautées et blessure déclarée) n'y est que si la case est cochée ; sans elle, une pause est dite sans sa raison. Avant de l'envoyer, relis l'aperçu. Une fois transmis, le texte relève de la politique de confidentialité de l'assistant choisi.
      </p>

      <h2>Amis (Club)</h2>
      <p>
        Avec un compte sur un NAS RunStat, tu peux ajouter des amis du même NAS par un code d'ami ou un QR code (le code est
        dans le lien, après #, et n'est jamais envoyé au serveur de l'appli ; il est effacé de l'adresse dès sa lecture). Tu choisis
        ce que tes amis voient, parmi quatre parties : records et chronos (meilleure course par distance, niveau FFA, meilleurs efforts,
        chronos probables), volume et régularité (km, heures et dénivelé par jour sur 90 jours et par semaine sur un an), profil coureur
        (scores de la Runner Matrix), ancienneté (kilomètres, sorties, dénivelé et meilleurs chronos de chaque année de pratique, comptée depuis ta
        première sortie : seulement le rang des années, jamais leurs dates, pour se comparer à ancienneté égale). <b>Cette carte est gardée en clair sur le NAS</b>, contrairement à ta sauvegarde : le
        propriétaire du NAS peut techniquement la lire. Elle ne contient jamais ta santé, ton ressenti, ton poids, tes lieux, tes tracés
        d'entraînement (les tracés de courses se partagent à part, voir ci-dessous), tes heures de sortie, ni le nom ou l'identifiant de tes sorties. Rien n'est partagé tant que tu ne coches
        rien ; décocher une partie l'efface aussitôt du NAS. Retirer un ami ou
        supprimer ton compte efface aussi le lien entre vous, ton code et ta carte.
      </p>
      <p>
        <b>Tracés de courses.</b> Sur la fiche d'une course que tu as déclarée (classement saisi, ou sortie d'un objectif), tu peux
        choisir « Partager avec mes amis » : le tracé <b>entier</b> de la course (positions, temps de passage et altitude, un point
        tous les 10 m ou presque), avec le nom de l'épreuve, la date, la distance et ton temps officiel, <b>sans fréquence cardiaque</b>.
        Avant l'envoi, tu peux <b>cacher le début et la fin</b> : une distance au départ et à l'arrivée, ou tout ce qui est dans un rayon autour
        d'un point (ton domicile, par exemple) ; ce qui est caché est retiré sur ton appareil, avant l'envoi, et le point reste sur l'appareil.
        Sans ce choix, le début et la fin ne sont pas masqués : une course a lieu sur un parcours public. Il est gardé en clair sur le NAS, comme ta
        carte (50 tracés au plus), et lu par tes seuls amis, qui peuvent le comparer à leurs passages ; ton nom n'est pas dans le
        fichier mais ils savent de qui il vient. Jamais une sortie d'entraînement : le serveur refuse un tracé qui n'est pas marqué
        course. « Ne plus partager » (fiche de la course, ou Club › Amis) l'efface aussitôt ; retirer un ami lui en ferme la lecture ;
        supprimer ton compte les efface tous.
      </p>
      <p>
        <b>Défis et encouragements.</b> Un défi que tu lances (titre, mesure, dates, objectif, liste des participants) est gardé en clair sur le
        NAS et vu de tes amis (sauf s'il est « pour toi seul » : il est gardé aussi, mais personne d'autre ne le voit), qui peuvent le rejoindre ; les noms des participants sont visibles de ceux qui voient le défi. Aucun résultat n'y
        est gardé : chacun calcule le classement sur son appareil, d'après les cartes qu'il a le droit de lire (le défi du mois aussi). Un
        encouragement (une des quatre réactions) garde qui l'a envoyé, à qui, sur quel élément (une course, un record, une semaine, un tracé ou un
        défi) et quand ; seul le destinataire le voit. Le classement « à âge égal » partage un pourcentage ramené à ton âge le jour de la course,
        jamais ton âge ni ta date de naissance. Retirer un ami efface vos encouragements et ta participation à ses défis ; supprimer ton compte
        efface tes défis, tes participations et tes réactions.
      </p>
      <p>
        <b>Accès coach.</b> Éteint par défaut. Tu peux l'ouvrir à un ami précis (Moi › Partage avec mes amis, ou sa fiche) et le retirer à
        tout moment. Il lit alors, à part de ta carte : tes kilomètres, ton temps, tes sorties et tes séances prévues, faites ou manquées
        par semaine sur 8 semaines ; les séances des 14 derniers jours (date, type, durée, distance, faite ou non) et des 14 à venir
        (date, type, durée) ; le nom, la date et la confiance de ta prochaine course. Ton <b>ressenti (effort de 1 à 10) et la zone de tes
        gênes</b> sont des données de santé : ils ne partent que si tu coches la case prévue, ami par ami, et sont retirés du NAS dès que
        tu la décoches. Jamais tes lieux, le nom ou l'identifiant de tes sorties, ton poids, ta fréquence cardiaque, ta VFC, ton sommeil,
        tes notes écrites ni tes heures. <b>C'est gardé en clair sur le NAS</b> : la personne qui l'héberge peut le lire. C'est mis à jour
        quand tu ouvres RunStat, et effacé dès qu'il ne reste aucun accès ; retirer un ami ou supprimer ton compte ferme l'accès aussitôt.
      </p>
      <p>Sur la fiche d'un ami, la comparaison avec tes propres chiffres se calcule sur ton appareil : ce que tu ne partages pas
        n'en sort pas.</p>

      <h2>Combien de temps</h2>
      <ul>
        <li>Compte hébergé retiré par la personne qui héberge (et non supprimé par toi) : tu n’as plus accès, ta carte et tes amis sont
          effacés, mais ton dossier (données et jetons) reste sur son serveur jusqu’à ce qu’elle l’efface. Demande-le-lui.</li>
        <li>Sur ton appareil, et dans ton dossier sur le NAS : jusqu'à ce que tu les effaces. Safari peut effacer les données d'un site non
          visité depuis 7 jours, sauf si l'appli est ajoutée à l'écran d'accueil.</li>
        <li>Sauvegarde chiffrée : chaque version est gardée 30 jours, la dernière toujours. Après suppression, elle reste récupérable
          30 jours, puis elle est purgée. Après « Tout effacer », ton nom reste dans la liste de la personne qui t’héberge (sans accès).</li>
        <li>Sessions : 30 jours sans visite (180 au plus) ; invitations : 7 jours ; liens de connexion : 15 minutes.</li>
        <li>Journaux du NAS : méthode, adresse type, résultat et compte, jamais le contenu, les jetons ni les clés ; conservés selon la rotation des
          journaux du NAS. Les copies de sauvegarde du NAS lui-même (par exemple Hyper Backup) suivent la rotation choisie par le propriétaire.</li>
      </ul>

      <h2>Tes droits</h2>
      <ul>
        <li><b>Accès et portabilité</b> : « Exporter mes données » (zip lisible, sans les jetons) dans
          {{ local ? 'Compte et sauvegarde (icône nuage)' : 'Réglages' }}. Le zip contient aussi <code>club/club.json</code> : ta carte telle que tes amis
          la lisent, tes amis et demandes, tes défis, les encouragements donnés et reçus, tes accès coach avec ce qu'ils voient et tes tracés de course partagés. Dans l'appli, « Importer un export » reprend un tel zip (du NAS
          ou d'un autre appareil) : il est lu sur l'appareil, jamais envoyé.</li>
        <li><b>Effacement et retrait du consentement</b> : {{ local ? '« Tout effacer » dans Compte et sauvegarde (compte sur le NAS, puis données de l’appareil)' : '« Supprimer mon compte » dans Réglages' }}.</li>
        <li><b>Rectification</b> : Réglages, objectifs et classements se modifient dans l'appli.</li>
        <li>Pour toute autre demande, adresse-toi à la personne qui t'héberge. Tu peux aussi saisir la CNIL (cnil.fr).</li>
      </ul>

      <h2>Le code</h2>
      <p>Le code de RunStat est ouvert (<a href="https://github.com/benji-zoy/runstat" target="_blank" rel="noopener">github.com/benji-zoy/runstat</a>).
        L'appli publique se met à jour automatiquement : la personne qui la publie pourrait en modifier le code. Si tu préfères garder la
        main, tu peux héberger ta propre copie (docs/auto-hebergement.md du dépôt).</p>
      <a class="btn" routerLink="/aujourdhui">Retour</a>
    </article>
  `,
  styles: `
    .privacy { max-width: 720px; margin: 1.5rem auto; line-height: 1.55; }
    .privacy h1 { margin: 0 0 0.6rem; font-family: var(--font-display); font-stretch: var(--display-stretch); font-size: var(--fs-2xl); }
    .privacy h2 { margin: 1.4rem 0 0.4rem; font-size: var(--fs-base); }
    .privacy h3 { margin: 0.8rem 0 0.2rem; font-size: var(--fs-base); }
    .privacy ul { margin: 0.2rem 0; padding-left: 1.2rem; display: grid; gap: 0.3rem; }
    .privacy p { margin: 0.3rem 0; }
    .privacy a:not(.btn) { color: var(--accent); }
    .privacy .btn { margin-top: 1rem; }
  `,
})
export class PrivacyPage {
  protected readonly local = LOCAL_MODE;
}
