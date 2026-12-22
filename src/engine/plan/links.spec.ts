import { InvalidEntry, validatePlanLinks } from '../entries.ts';
import { PLAN_LINKS_MAX, sessionKey } from './links.ts';

const at = '2026-12-12T08:10:00Z';
const link = { session: sessionKey('2026-12-09', '6 × 1000 m'), activities: ['482913'], at };

describe('validatePlanLinks', () => {
  it('garde les champs connus et renvoie le fichier normalisé', () => {
    const body = {
      v: 1,
      links: [
        link,
        { session: sessionKey('2026-12-11', 'Footing 40 min'), activities: [], missed: true, at },
        { session: sessionKey('2026-12-12', 'Footing 30 min'), skipped: true, reason: 'gêne au mollet', at },
        { session: sessionKey('2026-12-13', 'Renfo'), done: true, at },
        { activity: '482777', unplanned: true, at },
      ],
    };
    expect(validatePlanLinks(body)).toEqual(body);
    expect(validatePlanLinks({ links: [] })).toEqual({ v: 1, links: [] });
  });

  it('refuse champs inconnus, formats invalides et liens incomplets', () => {
    const bad = (l: unknown) => expect(() => validatePlanLinks({ v: 1, links: [l] })).toThrow(InvalidEntry);
    bad({ ...link, secret: 1 });
    bad({ ...link, session: '2026-12-09' });
    bad({ ...link, session: '2026-02-30|x' });
    bad({ ...link, activities: ['1', '2', '3', '4'] });
    bad({ ...link, activities: ['../x'] });
    bad({ ...link, reason: 'x'.repeat(121) });
    bad({ ...link, at: 'hier' });
    bad({ activity: '482777', at });
    bad({ at });
    bad({ ...link, activity: '5', unplanned: true });
    expect(() => validatePlanLinks({ v: 2, links: [] })).toThrow(InvalidEntry);
    expect(() => validatePlanLinks({ v: 1 })).toThrow(InvalidEntry);
    expect(() => validatePlanLinks([])).toThrow(InvalidEntry);
  });

  it('une séance ou une sortie ne figure que dans un lien', () => {
    expect(() => validatePlanLinks({ v: 1, links: [link, { ...link, activities: ['9'] }] })).toThrow(/séance déjà/);
    expect(() => validatePlanLinks({ v: 1, links: [link, { session: sessionKey('2026-12-10', 'x'), activities: ['482913'], at }] })).toThrow(/sortie 482913 déjà/);
    expect(() => validatePlanLinks({ v: 1, links: [link, { activity: '482913', unplanned: true, at }] })).toThrow(/déjà/);
  });

  it('2 000 liens au plus', () => {
    const many = Array.from({ length: PLAN_LINKS_MAX + 1 }, (_, i) => ({ session: sessionKey('2026-12-09', `s${i}`), missed: true, at }));
    expect(() => validatePlanLinks({ v: 1, links: many })).toThrow(/2000 liens/);
    expect(validatePlanLinks({ v: 1, links: many.slice(0, PLAN_LINKS_MAX) }).links).toHaveLength(PLAN_LINKS_MAX);
  });

  it('blocs corrigés : par sortie du lien, [départ, répétition]', () => {
    const ok = { ...link, blocks: { '482913': [[900, 1], [1500, 2], [1800, 2], [2700, 0]] } };
    expect(validatePlanLinks({ v: 1, links: [ok] }).links[0]).toEqual(ok);
    const bad = (blocks: unknown) => expect(() => validatePlanLinks({ v: 1, links: [{ ...link, blocks }] })).toThrow(/blocks/);
    bad([]);
    bad({ '999': [[900, 1]] });
    bad({ '482913': [[900, 1, 2]] });
    bad({ '482913': [[900, -1]] });
    bad({ '482913': [[900.5, 1]] });
    bad({ '482913': [[900, 1], [900, 2]] });
    bad({ '482913': Array.from({ length: 61 }, (_, i) => [i, 1]) });
  });
});
