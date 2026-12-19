# En-têtes de sécurité du site (zones lan et tailnet), inclus par site.inc au niveau server ET dans chaque location qui a
# ses propres add_header : nginx n'hérite des add_header du niveau supérieur que si la location n'en définit aucun.
# CSP : scripts du site seulement, plus le script de thème en ligne de src/index.html par son empreinte (à recalculer s'il change :
# proxy-guard.test.mjs le vérifie) ; aucune requête hors du NAS depuis le navigateur, tuiles OpenStreetMap en images.
# Pas de styles critiques en ligne (inlineCritical coupé dans angular.json : leur gestionnaire onload serait bloqué).
# Nom en .inc, pas .conf : le dossier est monté sur conf.d, dont nginx charge tous les *.conf au niveau http.
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "DENY" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'sha256-1Ig4Vj/SWUSOYa3I/uIE/XmUgfgi914OMQGQbVz4QBY='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
