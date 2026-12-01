// What an <input type=date|time|datetime-local> wants, from a date or an hour as a person writes it.
// ponytail: French only, no « midi » nor « demain »; month and week inputs are typed as they are.
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const pad = (n: number) => String(n).padStart(2, '0');
// No accents, no case, spaces collapsed (a no-break space too).
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

function hour(t: string): [string, string] | null { // [HH:MM, the text without it]
  const m = /\b(\d{1,2})\s*(?:h(?:eures?)?|:)\s*(\d{2})?(?!\d)/.exec(t);
  if (!m) return null;
  // « 2h de l'après-midi », « 8h du soir »: 14:00, 20:00.
  const h = +m[1] + (+m[1] < 12 && /\bapres.?midi\b|\bsoir\b/.test(t) ? 12 : 0), min = +(m[2] ?? 0);
  return h > 23 || min > 59 ? null : [`${pad(h)}:${pad(min)}`, t.replace(m[0], ' ')];
}

function day(t: string, now: Date): string | null {
  let y: number | undefined, mo: number, d: number, m: RegExpExecArray | null;
  const year = (s?: string) => (s ? (s.length === 2 ? 2000 : 0) + +s : undefined);
  if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![/.-]?\d)/.exec(t))) [d, mo, y] = [+m[1], +m[2], year(m[3])];
  else if ((m = /\b(\d{1,2})(?:er)?\s+([a-z]{3,})\.?(?:\s+(\d{4}|\d{2}(?![\d:]|\s*h)))?/.exec(t))) {
    mo = MONTHS.findIndex((n) => n.startsWith(m![2])) + 1;
    if (!mo) return null;
    [d, y] = [+m[1], year(m[3])];
  } else return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (y === undefined) { y = today.getFullYear(); if (new Date(y, mo - 1, d) < today) y++; }
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
}

export function inputValue(type: 'date' | 'time' | 'datetime-local', text: string, now = new Date()): string | null {
  const t = fold(text).replace(/(\d)t(\d)/, '$1 $2'); // ISO: 2026-12-15T14:30
  if (type === 'date') return day(t, now);
  const h = hour(t);
  if (type === 'time') return h && h[0];
  const d = h && day(h[1], now);
  return d && `${d}T${h[0]}`;
}
