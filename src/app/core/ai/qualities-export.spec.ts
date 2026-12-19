import { describe, expect, it } from 'vitest';
import { Activity } from '../models';
import { AiInput, qualityLevelsSection, runQualitiesSection, runReviewSection } from './context';
import { MdDoc } from './md';

describe('qualités dans les exports IA', () => {
  const a = { id: 'r', date: '2026-12-15', name: 'Seuil 3 × 8', distanceKm: 10, durationSec: 3000 } as Activity;
  const input = {
    qualitiesOf: () => [
      { label: 'Seuil', dose: 24, detail: '24 min au seuil' },
      { label: 'Économie et foulée', dose: 0.4, detail: '' },
    ],
    qualityLevels: {
      race: '10 km de Blagnac',
      items: [
        { label: 'Seuil', weight: 0.3, level: 0.39, levelBefore: 0.2, weeklyNow: 10, weekly: 35 },
        { label: 'Montée', weight: 0.05, level: 1, levelBefore: 1, weeklyNow: 27, weekly: 7 },
      ],
    },
  } as unknown as AiInput;

  it('sortie : doses d\'au moins une minute, avec leur justification, sans le nom de la sortie', () => {
    const doc = new MdDoc();
    runQualitiesSection(doc, a, input);
    const md = doc.body();
    expect(md).toContain('| Seuil | 24 | 24 min au seuil |');
    expect(md).not.toContain('Économie');
    expect(md).not.toContain('Seuil 3 × 8');
    expect(doc.glossary()).toContain('Qualités travaillées');
  });

  it('bilan : à garder et à corriger d\'une sortie, faits d\'une course', () => {
    const run = new MdDoc();
    runReviewSection(run, a, { reviewOf: () => ({ race: false, facts: [], keep: [{ text: 'Fractions dans la cible', proof: '3 blocs sur 3' }], fix: [] }) } as unknown as AiInput);
    expect(run.body()).toContain('### À garder, à corriger');
    expect(run.body()).toContain('À garder : Fractions dans la cible (3 blocs sur 3).');
    const race = new MdDoc();
    runReviewSection(race, a, { reviewOf: () => ({ race: true, facts: ['10 km en 43:26'], keep: [], fix: [{ text: 'Départ trop rapide', proof: 'deuxième moitié 4 % plus lente' }] }) } as unknown as AiInput);
    expect(race.body()).toContain('### Bilan de la course');
    expect(race.body()).toContain('- 10 km en 43:26');
    expect(race.body()).toContain('À corriger : Départ trop rapide');
  });

  it('profil : niveau par qualité face à la course, et les manques', () => {
    const doc = new MdDoc();
    qualityLevelsSection(doc, input);
    const md = doc.body();
    expect(md).toContain('Qualités acquises, face à 10 km de Blagnac');
    expect(md).toContain('| Seuil | 30 % | 39 % | 20 % | 10 min | 35 min |');
    expect(md).toContain('Manques : Seuil (39 %).');
  });
});
