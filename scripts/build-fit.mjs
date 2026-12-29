// Analyse les fichiers FIT (data-raw/fit/*.fit) et les tracés sans FIT (data-raw/tracks/) et met en cache un résumé
// par sortie dans data-raw/fit-derived/<id>.json. Calcul : src/engine/pipeline/build-fit.ts et src/engine/fit/analyse.ts.
// Usage : node scripts/build-fit.mjs [--force]
import { buildFit, buildFitSummary } from '#engine/pipeline/build-fit.ts';
import { nodeStorage } from './node-storage.mjs';

const { raw } = nodeStorage();
// Nouveau compte, profil pas encore saisi : pas de zones, donc pas d'analyse ; build-data liste quand même les sorties
// (même règle que sur l'appareil, pipeline/rebuild.ts)
if (!(await raw.readText('athlete.json'))) {
  console.log("Tracés : profil à remplir d'abord (FC max et de repos)");
  process.exit(0);
}
const r = await buildFit(raw, { force: process.argv.includes('--force') });
for (const w of r.warnings) console.warn(w);
console.log(buildFitSummary(r));
