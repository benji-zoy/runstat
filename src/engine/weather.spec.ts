import { MemoryStore } from './storage/memory.ts';
import { fetchWeather } from './weather.ts';

const hour = (t: number) => ({ t, dew: 1, rh: 50, wind: 3, dir: 180 });
const day = (d: string, t: number) => Object.fromEntries(Array.from({ length: 24 }, (_, h) => [`${d}T${String(h).padStart(2, '0')}:00`, hour(t + h)]));

describe('météo Open-Meteo', () => {
  it('clés en UTC : ancien cache converti (heure de Paris) ou oublié hors d’Europe ; une case en échec n’arrête pas les autres', async () => {
    const raw = new MemoryStore({
      // Ancien cache d'une case française : heures de Paris (UTC+1 le 9 mars)
      'weather/45.0_5.0.json': JSON.stringify({ hourly: { ...day('2026-03-09', 0), ...day('2026-03-10', 100), ...day('2025-01-01', 50) } }),
      // Ancien cache à New York : heures de New York, jamais lisibles comme des heures de Paris
      'weather/40.7_-74.0.json': JSON.stringify({ hourly: day('2026-03-09', 0) }),
    });
    const snapshot = new MemoryStore({
      'coros.json': JSON.stringify({
        activities: [
          { date: '2026-03-09', lat: 45.01, lon: 5.02 },
          { date: '2026-03-09', lat: 40.71, lon: -74.01 },
          { date: '2026-03-09', lat: 10.0, lon: 10.0 },
        ],
      }),
    });
    const calls: string[] = [];
    const fetch = (async (input: string) => {
      const u = new URL(String(input));
      calls.push(u.toString());
      if (u.pathname.endsWith('/elevation')) return new Response(JSON.stringify({ elevation: u.searchParams.get('latitude')!.split(',').map(() => 200) }));
      if (u.searchParams.get('latitude') === '10.0') return new Response('panne', { status: 500 });
      const start = u.searchParams.get('start_date') ?? '2026-03-09';
      const time = Array.from({ length: 48 }, (_, h) => new Date(Date.parse(`${start}T00:00:00Z`) + h * 3_600_000).toISOString().slice(0, 13) + ':00');
      const v = time.map((_, i) => i);
      return new Response(JSON.stringify({ hourly: { time, temperature_2m: v, dew_point_2m: v, relative_humidity_2m: v, wind_speed_10m: v, wind_direction_10m: v } }));
    }) as typeof globalThis.fetch;

    await expect(fetchWeather(raw, snapshot, { fetch, now: new Date('2026-03-20T12:00:00Z') })).rejects.toThrow(/météo incomplète : 10\.0_10\.0/);

    const paris = JSON.parse((await raw.readText('weather/45.0_5.0.json'))!);
    expect(paris.utc).toBe(true);
    // 9 h à Paris = 8 h UTC ; jours sans sortie (1er janvier 2025) retirés ; le lendemain de la sortie gardé
    expect(paris.hourly['2026-03-09T08:00'].t).toBe(9);
    expect(paris.hourly['2025-01-01T12:00']).toBeUndefined();
    expect(paris.hourly['2026-03-10T05:00'].t).toBe(106);
    // Aucun appel pour la case française (cache converti, complet), hors prévision de la semaine
    expect(calls.some((c) => c.includes('latitude=45.0&') && !c.includes('timezone=auto'))).toBe(false);
    // New York : retéléchargé en UTC
    const ny = JSON.parse((await raw.readText('weather/40.7_-74.0.json'))!);
    expect(ny.utc).toBe(true);
    expect(calls.find((c) => c.includes('latitude=40.7&'))).toContain('timezone=GMT');
    // Veille gardée : une sortie du matin à l'est (ou à Paris peu après minuit) tombe la veille en UTC
    expect(ny.hourly['2026-03-08T20:00']).toBeDefined();
    expect(calls.find((c) => c.includes('latitude=40.7&'))).toContain('start_date=2026-03-08');
    // L'altitude a été demandée malgré la case en échec, à 0,1° près
    expect(JSON.parse((await raw.readText('weather/elevation.json'))!)['45.0_5.0']).toBe(200);
    expect(calls.find((c) => c.includes('/elevation'))).toContain('latitude=45.0,40.7,10.0&longitude=5.0,-74.0,10.0');
  });

  it('altitude : rien n’est envoyé pour une sortie à l’altitude mesurée ou déjà en cache', async () => {
    const raw = new MemoryStore({ 'weather/elevation.json': JSON.stringify({ '45.01_3.02': 300 }) });
    const snapshot = new MemoryStore({
      'coros.json': JSON.stringify({ activities: [{ date: '2026-03-09', lat: 45.012, lon: 3.019 }, { date: '2026-03-09', lat: 44.2, lon: 3.3, fit: { altMean: 900 } }] }),
    });
    const calls: string[] = [];
    const fetch = (async (input: string) => (calls.push(String(input)), new Response('panne', { status: 500 }))) as typeof globalThis.fetch;
    await fetchWeather(raw, snapshot, { fetch, now: new Date('2026-03-20T12:00:00Z') }).catch(() => undefined);
    expect(calls.filter((c) => c.includes('/elevation'))).toEqual([]);
  });

  it('prévision de la semaine au lieu le plus fréquent : arrondie, en heure locale, pas redemandée avant 3 h, jamais bloquante', async () => {
    const raw = new MemoryStore({});
    const run = (lat: number, lon: number) => ({ date: '2026-03-09', lat, lon });
    const snapshot = new MemoryStore({ 'coros.json': JSON.stringify({ activities: [run(45.02, 3.01), run(45.03, 2.98), run(44.1, 3.9)] }) });
    const calls: URL[] = [];
    const fetch = (async (input: string) => {
      const u = new URL(String(input));
      if (u.searchParams.get('timezone') !== 'auto') return new Response('panne', { status: 500 });
      calls.push(u);
      const time = ['2026-03-20T17:00', '2026-03-20T18:00', '2026-03-20T19:00'];
      return new Response(JSON.stringify({ hourly: { time, temperature_2m: [8, 7, null], wind_speed_10m: [10, 25, 20], precipitation: [0, 0.4, 1.2] } }));
    }) as typeof globalThis.fetch;
    const at = (iso: string) => fetchWeather(raw, snapshot, { fetch, now: new Date(iso) }).catch(() => undefined);

    await at('2026-03-20T12:00:00Z');
    expect([calls[0].searchParams.get('latitude'), calls[0].searchParams.get('longitude')]).toEqual(['45.0', '3.0']);
    // La pluie de 18 h à 19 h est celle qu'Open-Meteo range à 19 h ; une heure sans température est écartée
    expect(JSON.parse((await raw.readText('weather/week.json'))!)).toEqual({
      fetchedAt: '2026-03-20T12:00:00.000Z',
      hours: [['2026-03-20T17', 8, 10, 0.4], ['2026-03-20T18', 7, 25, 1.2]],
    });
    await at('2026-03-20T14:00:00Z');
    expect(calls).toHaveLength(1);
    await at('2026-03-20T16:00:00Z');
    expect(calls).toHaveLength(2);
  });
});
