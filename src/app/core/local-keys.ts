/** Préférences de l'appareil gardées par « Tout effacer » : elles ne disent rien de la personne */
const KEEP = new Set(['runstat-theme']);

/**
 * « Tout effacer » / suppression du compte : réglages et brouillons gardés dans localStorage (zone masquée d'un tracé, gênes et
 * blessures de l'assistant de plan, choix d'export…), hors sauvegarde chiffrée, effacés avec le reste. Renvoie le nombre de clés.
 */
export function clearLocalKeys(storage: Storage = localStorage): number {
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith('runstat-') && !KEEP.has(k)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    return 0;
  }
  return keys.length;
}
