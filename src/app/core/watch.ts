/**
 * Séance à recopier à la main dans l'appli de la montre (Garmin Connect : les API sont en lecture seule), dans l'ordre où elle la
 * demande, et le fichier calendrier d'une séance. Tout est produit sur l'appareil.
 */
import { type Step, isEasy, parseSteps, targetText } from '../../engine/plan/plan';
import { duration, num } from './format';
import { PlannedSession } from './models';
import { nameInWords } from './plain-words';

export interface WatchBlock {
  title: string;
  /** Répéter N fois : les blocs dedans */
  steps?: WatchBlock[];
  lines?: string[];
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const range = (from: string, to: string) => (from === to ? from : `${from} à ${to}`);
const easy = (s: Step) => !s.intensity || (s.intensity.type === 'zone' && s.intensity.zone <= 2);

function block(title: string, s: Step): WatchBlock {
  const it = s.intensity;
  const goal = !it ? 'Aucun objectif'
    : it.type === 'zone' ? `zone de fréquence cardiaque ${it.zone}`
    : it.type === 'pace' ? `allure ${range(mmss(it.from), mmss(it.to))} /km`
    : `fréquence cardiaque ${range(String(it.from), String(it.to))} bpm`;
  return { title, lines: [`${s.target.type === 'time' ? 'Durée' : 'Distance'} : ${targetText(s)}`, `Objectif : ${goal}`] };
}

/** Étapes illisibles ou absentes : une seule étape, en durée ou en distance */
export function watchBlocks(p: Pick<PlannedSession, 'steps' | 'durationSec' | 'distanceKm'>): WatchBlock[] {
  const parts = p.steps ? parseSteps(p.steps) : null;
  if (!parts) {
    const size = p.durationSec ? `Durée : ${duration(p.durationSec)}` : p.distanceKm ? `Distance : ${num(p.distanceKm, 1)} km` : 'Durée : libre';
    return [{ title: 'Course', lines: [size, 'Objectif : Aucun objectif'] }];
  }
  return parts.map((part, i) => {
    if ('repeat' in part) {
      // Course et marche alternées : ni effort ni récupération
      const [work, rest] = part.steps.every(isEasy) ? ['Course', 'Marche'] : ['Effort', 'Récupération'];
      return { title: `Répéter ${part.repeat} fois`, steps: part.steps.map((s, j) => block(j && easy(s) ? rest : work, s)) };
    }
    const edge = parts.length > 1 && easy(part.step);
    return block(edge && i === 0 ? 'Échauffement' : edge && i === parts.length - 1 ? 'Retour au calme' : easy(part.step) && i ? 'Récupération' : 'Course', part.step);
  });
}

export function watchText(name: string, blocks: WatchBlock[]): string {
  const write = (b: WatchBlock, i: number, pad: string): string =>
    [`${pad}${i + 1}. ${b.title}`, ...(b.lines ?? []).map((l) => `${pad}   ${l}`), ...(b.steps ?? []).map((s, j) => write(s, j, `${pad}   `))].join('\n');
  return [nameInWords(name), '', ...blocks.map((b, i) => write(b, i, ''))].join('\n');
}

// RFC 5545 : barre oblique, point-virgule, virgule et retour à la ligne échappés ; lignes d'au plus 75 octets, en CRLF
const escape = (t: string) => t.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 75) (out += '\r\n '), (size = 1);
    out += ch;
    size += n;
  }
  return out;
}

/** Une séance, journée entière */
export function sessionIcs(date: string, name: string, text: string, now: Date): string {
  const day = date.replaceAll('-', '');
  const next = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
  const uid = [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 0).toString(36);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RunStat//Seance//FR', 'BEGIN:VEVENT',
    `UID:${day}-${uid}@runstat`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
    `DTSTART;VALUE=DATE:${day}`,
    `DTEND;VALUE=DATE:${next}`,
    `SUMMARY:${escape(nameInWords(name))}`,
    `DESCRIPTION:${escape(text)}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}
