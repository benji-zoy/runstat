import { describe, expect, it } from 'vitest';
import { SPACES, spaceOfUrl } from '../app.routes';

describe('espaces', () => {
  it('déduit l’espace de l’adresse', () => {
    expect(spaceOfUrl('/club')).toBe('club');
    expect(spaceOfUrl('/club/amis?x=1')).toBe('club');
    expect(spaceOfUrl('/aujourdhui')).toBe('training');
    expect(spaceOfUrl('/plan?section=courses')).toBe('training');
    expect(spaceOfUrl('/sortie/123')).toBe('training');
    expect(spaceOfUrl('/parcours/123')).toBe('training');
    expect(spaceOfUrl('/comparer/123')).toBe('training');
    expect(spaceOfUrl('/comprendre/records?onglet=segments')).toBe('training');
  });

  it('laisse l’espace courant aux pages communes', () => {
    for (const url of ['/moi', '/album', '/confidentialite', '/clubs', '/courses-x']) expect(spaceOfUrl(url)).toBeNull();
  });

  it('chaque espace a un accueil parmi ses onglets', () => {
    for (const s of SPACES) expect(s.tabs.map((t) => t.path)).toContain(s.home);
  });
});
