// « Toutes les analyses » ne perd rien : chaque titre des sections de Comprendre est une analyse de la liste (ou un simple conteneur
// connu), et chaque analyse de la liste a son ancre dans la section de son sujet. Lit les gabarits, donc côté Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ANALYSES } from '../../src/app/core/topics.ts';

const read = (file) => readFileSync(new URL(`../../src/app/${file}`, import.meta.url), 'utf8');

/** Vues d'analysis.html, un `@case` chacune */
const analysis = read('sections/analysis.html');
const view = (name) => {
  const from = analysis.indexOf(`@case ('${name}')`);
  assert.notEqual(from, -1, `vue ${name}`);
  const next = analysis.indexOf("@case ('", from + 1);
  return analysis.slice(from, next < 0 ? undefined : next);
};
const SOURCES = {
  recuperation: read('sections/recovery.ts'), charge: view('charge'), efficacite: view('efficacite'), endurance: view('durabilite'),
  profil: read('sections/runner-matrix.ts'), seances: view('seances'), qualites: read('sections/qualities.ts'), potentiel: view('predictions'),
  classements: read('sections/race-standing.ts'), records: read('pages/records.ts'), habitudes: read('pages/habits.ts'), carte: read('sections/places.ts'),
};
/** Titres qui regroupent des analyses listées, ou qui sont une ligne d'une analyse listée */
const CONTAINERS = [
  'Charge', 'Allure, FC &amp; cadence', 'Endurance', 'Quand cours-tu ?', 'Comment cours-tu ?', '{{ b.label }}', '{{ c.label }}', '{{ p.label }}',
  'Efficacité selon la nuit précédente', 'Efficacité selon la VFC du matin', 'VFC du lendemain selon la charge',
];

test('chaque titre des sections de Comprendre est listé', () => {
  for (const [topic, src] of Object.entries(SOURCES)) {
    const headings = [...src.matchAll(/<h[2-4]([^>]*)>\s*(.*?)\s*(?:<|$)/gm)];
    for (const [, attrs, text] of headings) {
      if (CONTAINERS.includes(text)) continue;
      const id = /id="([^"]+)"/.exec(attrs)?.[1];
      assert.ok(ANALYSES.some((a) => a.id === id && a.topic === topic), `${topic} : « ${text} » manque dans ANALYSES (core/topics.ts)`);
    }
  }
});

test('chaque analyse listée a son ancre dans son sujet', () => {
  for (const a of ANALYSES) assert.ok(SOURCES[a.topic].includes(`id="${a.id}"`), `${a.topic} : ancre ${a.id} absente`);
});

test('chaque graphique est sous une ancre : aucun avant le premier titre de sa vue', () => {
  for (const [topic, src] of Object.entries(SOURCES)) {
    const chart = src.indexOf('<app-chart'), first = src.search(/ id="/);
    if (chart >= 0) assert.ok(first >= 0 && first < chart, topic);
  }
});
