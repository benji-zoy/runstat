import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes } from '../app.routes';
import { DataService } from '../core/data.service';
import { ANALYSES, QUESTIONS, SOUVENIRS, analysisLink, topicPlace } from '../core/topics';

/** Adresse atteinte, sans charger les pages */
async function visit(url: string): Promise<string> {
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  return router.url;
}

describe('adresses de Comprendre', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('hors ligne')));
    TestBed.configureTestingModule({
      providers: [provideRouter(routes.map((r) => (r.loadComponent ? { ...r, loadComponent: undefined, children: [] } : r)))],
    });
    TestBed.inject(DataService);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('chaque analyse de la liste a une adresse qui mène à son sujet, ancre comprise', async () => {
    expect(new Set(ANALYSES.map((a) => a.id)).size).toBe(ANALYSES.length);
    for (const a of ANALYSES) {
      const link = analysisLink(a);
      const url = TestBed.inject(Router).createUrlTree([link.path], { queryParams: link.queryParams, fragment: link.fragment }).toString();
      expect(await visit(url)).toBe(url);
      const topics = [...QUESTIONS.flatMap((q) => q.topics.map((t) => ({ sujet: q.id as string, id: t.id }))), ...SOUVENIRS.map((t) => ({ sujet: t.id as string, id: t.id }))];
      expect(topics).toContainEqual({ sujet: link.path.split('/').at(-1), id: a.topic });
    }
  });

  it('chaque sujet a au moins une analyse', () => {
    for (const t of [...QUESTIONS.flatMap((q) => q.topics), ...SOUVENIRS]) expect(ANALYSES.some((a) => a.topic === t.id)).toBe(true);
  });

  // Les treize sujets d'avant (« pret » n'était qu'un lien vers Courses) et leurs anciens alias
  it.each([
    ['/comprendre/potentiel', '/comprendre/viser?section=potentiel'],
    ['/comprendre/records?onglet=segments', '/comprendre/records?onglet=segments'],
    ['/comprendre/classements', '/comprendre/situer?section=classements'],
    ['/comprendre/recuperation', '/comprendre/forme?section=recuperation'],
    ['/comprendre/charge', '/comprendre/forme?section=charge'],
    ['/comprendre/progres', '/comprendre/progres'],
    ['/comprendre/endurance', '/comprendre/progres?section=endurance'],
    ['/comprendre/seances', '/comprendre/entrainement?section=seances'],
    ['/comprendre/qualites', '/comprendre/entrainement?section=qualites'],
    ['/comprendre/habitudes', '/comprendre/habitudes'],
    ['/comprendre/carte', '/comprendre/carte'],
    ['/comprendre/profil', '/comprendre/progres?section=profil'],
    ['/comprendre/pret', '/comprendre'],
    ['/comprendre/inconnu', '/comprendre'],
    ['/comprendre/analyses', '/comprendre/analyses'],
    ['/labo?section=charge', '/comprendre/forme?section=charge'],
    ['/labo?section=matrice', '/comprendre/progres?section=profil'],
    ['/labo', '/comprendre/viser?section=potentiel'],
    ['/forme?section=efficacite', '/comprendre/progres'],
    ['/performance?section=durabilite', '/comprendre/progres?section=endurance'],
    ['/records?section=situer', '/comprendre/situer?section=classements'],
    ['/habitudes?section=comment', '/comprendre/habitudes?onglet=comment'],
    ['/courses?section=classements', '/comprendre/situer?section=classements'],
  ])('%s → %s', async (from, to) => {
    expect(await visit(from)).toBe(to);
  });

  it('un sujet inconnu n\'a pas de place', () => {
    expect(topicPlace('inconnu')).toBeNull();
  });
});
