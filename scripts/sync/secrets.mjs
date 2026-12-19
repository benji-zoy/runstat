// Fichiers de secrets (clients OAuth, tokens) : dossier de l'utilisateur du run (RUNSTAT_SECRETS, scripts/paths.mjs),
// ou celui passé explicitement par le service (server.mjs sert plusieurs comptes dans un même processus).
// Les tokens ne sont jamais affichés.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { secretsDir } from '../paths.mjs';

export { secretsDir };
/** Erreur d'autorisation persistante (src/engine/sync/http.ts) : la source doit être reconnectée */
export { ReauthRequired } from '#engine/sync/http.ts';

export function readSecret(name, dir = secretsDir()) {
  const file = join(dir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** Écriture atomique, lisible par le seul propriétaire */
export function writeSecret(name, value, dir = secretsDir()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, name);
  // Nom temporaire propre à chaque écriture : le service (callback OAuth) et un run peuvent écrire en même temps
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
  chmodSync(file, 0o600);
}

/** Magasin de jetons du moteur (TokenStore) sur un dossier de secrets ; savedAt = date de modification du fichier */
export function nodeTokens(dir = secretsDir(), { log = (m) => console.warn(m) } = {}) {
  const mtime = (name) => {
    const file = join(dir, name);
    return existsSync(file) ? statSync(file).mtimeMs : null;
  };
  /** Date du fichier telle que ce run l'a lue ou écrite en dernier */
  const seen = new Map();
  return {
    read: async (name) => {
      seen.set(name, mtime(name));
      return readSecret(name, dir);
    },
    /**
     * Fichier modifié par un autre depuis que ce run l'a lu (reconnexion depuis le site pendant le run : jetons d'un nouveau
     * client) : on ne l'écrase pas, les jetons du run restent en mémoire jusqu'à sa fin.
     */
    write: async (name, value) => {
      if (seen.has(name) && mtime(name) !== seen.get(name)) {
        log(`${name} modifié pendant le run (nouvelle connexion ?) : jetons du run non enregistrés`);
        return;
      }
      writeSecret(name, value, dir);
      seen.set(name, mtime(name));
    },
    savedAt: async (name) => {
      const file = join(dir, name);
      return existsSync(file) ? statSync(file).mtimeMs : null;
    },
  };
}
