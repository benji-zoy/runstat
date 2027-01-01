/** Nom à montrer d'un serveur : l'hôte, et jamais « localhost:8789 » seul (serveur d'essai) */
export function serverName(url: string): string {
  try {
    const u = new URL(url);
    return ['localhost', '127.0.0.1'].includes(u.hostname) ? `un serveur d’essai sur cet appareil (${u.host})` : u.host;
  } catch {
    return url;
  }
}
