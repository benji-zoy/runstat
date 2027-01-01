import { sessionIcs, watchBlocks, watchText } from './watch';

describe('séance à recopier', () => {
  it('course et marche alternées : ni effort ni récupération', () => {
    expect(watchBlocks({ steps: "6×(3' Z2 / 1' Z1)", durationSec: 1440, distanceKm: null })[0].steps!.map((b) => b.title)).toEqual(['Course', 'Marche']);
  });

  it('suit l’ordre demandé par la montre', () => {
    const blocks = watchBlocks({ steps: "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1", durationSec: null, distanceKm: null });
    expect(blocks.map((b) => b.title)).toEqual(['Échauffement', 'Répéter 6 fois', 'Retour au calme']);
    expect(blocks[1].steps).toEqual([
      { title: 'Effort', lines: ['Distance : 1000 m', 'Objectif : allure 4:10 à 4:15 /km'] },
      { title: 'Récupération', lines: ['Durée : 2 min', 'Objectif : zone de fréquence cardiaque 1'] },
    ]);
  });

  it('étapes illisibles : une seule étape en durée ou en distance', () => {
    expect(watchBlocks({ steps: 'courir tranquille', durationSec: null, distanceKm: 8 })).toEqual([
      { title: 'Course', lines: ['Distance : 8 km', 'Objectif : Aucun objectif'] },
    ]);
  });

  it('fichier calendrier : journée entière, texte échappé, lignes pliées', () => {
    const text = watchText('Footing', watchBlocks({ steps: undefined, durationSec: 2700, distanceKm: null }));
    const ics = sessionIcs('2026-12-31', 'Côtes, récup; longue \\ ' + 'é'.repeat(60), text, new Date('2026-01-02T03:04:05.000Z'));
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101');
    expect(ics).toContain('DTSTAMP:20260102T030405Z');
    expect(ics.replaceAll('\r\n ', '')).toContain('SUMMARY:Côtes\\, récup\\; longue \\\\ é');
    expect(ics).toContain('Footing\\n\\n1. Course\\n');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
