# En-têtes transmis à runstat-sync, dans CHAQUE location relayée (nginx n'hérite des proxy_set_header du niveau server
# que si la location n'en définit aucun : on ne s'y fie pas). L'identité vient de $ts_login, posé par le bloc server :
# le login de Tailscale Serve sur le port tailnet, une chaîne vide ailleurs (en-tête du client écrasé).
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $public_host;
proxy_set_header X-Forwarded-Proto $public_proto;
proxy_set_header Tailscale-User-Login $ts_login;
proxy_set_header Tailscale-User-Name "";
proxy_set_header Tailscale-User-Profile-Pic "";
# Secret partagé avec runstat-sync (templates/proxy-secret.inc.template) : sans lui, le service refuse la requête. Un appelant
# qui joint directement runstat-sync:8787-8789 (hôte du NAS, autre conteneur) n'a donc ni le compte du port, ni Tailscale-User-Login.
proxy_set_header X-RunStat-Proxy $runstat_proxy;
