import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Outcome, Profile, Step } from '../src/types.ts';
import { SCROLLS_PER_ACTION } from '../src/run.ts';
import { scoreColor, siteScore } from '../src/rules.ts';

export type RunData = { run: { url: string; startedAt: number; finishedAt: number; errors?: number }; casting: Profile[];
  steps: Record<string, Step[]>; outcomes: Outcome[] };

const readJson = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

export function loadRun(dir: string): RunData {
  if (!existsSync(join(dir, 'run.json'))) throw new Error(`${dir} : run.json manquant : le test n'a pas été terminé (finish)`);
  const run = readJson(join(dir, 'run.json'));
  if (run.finishedAt === undefined) throw new Error(`${dir} : test pas terminé (finish)`); // run.json is written at the start
  const casting: Profile[] = readJson(join(dir, 'casting.json'));
  const steps: Record<string, Step[]> = {};
  const outcomes: Outcome[] = [];
  for (const { id } of casting) {
    const f = join(dir, id, 'steps.jsonl');
    steps[id] = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    const r = join(dir, id, 'result.json');
    if (existsSync(r)) outcomes.push(readJson(r));
  }
  return { run, casting, steps, outcomes };
}

const allSteps = (d: RunData) => Object.values(d.steps).flat();
const phone = /^(\d[ .]?){9}\d$/;
// The footer link labels of Garage Bidon (bench/garage-bidon/*.html, <footer>): P7 is a slip of the finger there.
const FOOTER = ['Mentions légales', 'CGV', 'Plan du site', 'Cookies', 'FAQ', 'Nous écrire'];

export function problemsFound(d: RunData): string[] {
  const found = new Set<string>();
  const byEvent = { pdf: 'P3', slow_load: 'P6', layout_shift: 'P8', form_error: 'P10' } as const;
  for (const s of allSteps(d)) {
    for (const e of s.events) {
      if (e in byEvent) found.add(byEvent[e as keyof typeof byEvent]);
      if (e === 'manual_dial' || (e === 'dead_click' && phone.test((s.targetLabel ?? '').trim()))) found.add('P1');
    }
    // Only where the trap is: a tap aimed at « Prendre RDV » under the banner, a slip on a footer link.
    if (s.chosen?.action === 'tap' && s.events.includes('overlay') && /prendre rdv/i.test(s.targetLabel ?? '')
      && s.hitLabel !== s.targetLabel) found.add('P4');
    if (s.events.includes('mis_tap') && FOOTER.includes(s.targetLabel ?? '') && FOOTER.includes(s.hitLabel ?? '')) found.add('P7');
  }
  for (const p of d.casting) {
    const o = d.outcomes.find((x) => x.dummyId === p.id);
    const steps = d.steps[p.id] ?? [];
    const gaveUp = o ? o.status === 'gave_up' : steps.at(-1)?.end === 'leave';
    const frustration = o?.frustration ?? steps.at(-1)?.frustration ?? 0;
    if ((p.vision === 'screenreader' && gaveUp) || (frustration >= 50 && steps.some((s) => s.events.includes('unnamed_control')))) found.add('P2');
    if (p.tech === 'low' && o?.status === 'gave_up' && o.reason === 'not_found') found.add('P5');
    if (/horaires/i.test(p.goal.label) && o && (o.status === 'gave_up' || o.score < 90)) found.add('P9');
  }
  return [...found].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

const JARGON = ['UX', 'UI', 'CTA', 'header', 'footer', 'navigation', 'responsive', 'ergonomie', 'interface'];
const jargonRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${JARGON.join('|')})(?![\\p{L}\\p{N}])`, 'giu');

export function jargonHits(d: RunData): number {
  return allSteps(d).reduce((n, s) => n + (s.thought.match(jargonRe)?.length ?? 0), 0);
}

// A detour: the draw took a gesture less likely than the best one (a tie is no detour).
export function detourRate(d: RunData): number {
  const chosen = allSteps(d).filter((s) => s.candidates.length && s.chosen);
  if (!chosen.length) return 0;
  const detours = chosen.filter((s) => s.chosen!.p < Math.max(...s.candidates.map((c) => c.p)));
  return detours.length / chosen.length;
}

// Steps that are scrolls, or all the others (what patience counts).
const used = (d: RunData, id: string, kind: 'actions' | 'scrolls') => (d.steps[id] ?? [])
  .filter((s) => (s.chosen?.action === 'scroll') === (kind === 'scrolls')).length;
// A visit cut before its patience ran out: the model stopped, or the tool ended it (calls cap, finish).
export const interrupted = (d: RunData): string[] => d.outcomes.filter((o) => o.reason === 'out_of_patience'
  && used(d, o.dummyId, 'actions') < (d.casting.find((p) => p.id === o.dummyId)?.patience ?? Infinity)
  && used(d, o.dummyId, 'scrolls') < SCROLLS_PER_ACTION * (d.casting.find((p) => p.id === o.dummyId)?.patience ?? Infinity)
  && d.steps[o.dummyId]?.at(-1)?.end !== 'leave').map((o) => o.dummyId); // a dummy that chose to leave wasn't cut

// What each successful « find » dummy said it saw, to check by hand (done accepts any text on screen).
export const findEvidence = (d: RunData): string[] => d.casting
  .filter((p) => p.goal.kind === 'find' && d.outcomes.find((o) => o.dummyId === p.id)?.status === 'success')
  .map((p) => `${p.id} (${p.goal.label}) : « ${(d.steps[p.id] ?? []).findLast((s) => s.end === 'done')?.thought ?? ''} »`);

// Successes taken on the dummy's word (read in an image with no alt), with the screenshot of what it saw.
export const unverifiedSuccesses = (d: RunData, dir: string): string[] => d.outcomes.filter((o) => o.unverified).map((o) => {
  const s = (d.steps[o.dummyId] ?? []).findLast((x) => x.end === 'done');
  const goal = d.casting.find((p) => p.id === o.dummyId)?.goal.label ?? '?';
  return `${o.dummyId} (${goal}) : « ${s?.thought ?? ''} »${s?.shot ? ` · ${join(dir, o.dummyId, s.shot)}` : ''}`;
});

export function maxConcurrent(d: RunData): number {
  const visits = Object.values(d.steps).filter((s) => s.length).map((s) => [s[0].t, s[s.length - 1].t]);
  // Un intervalle ouvert est compté jusqu'à son début : le max est atteint à un début de visite.
  return Math.max(0, ...visits.map(([start]) => visits.filter(([a, b]) => a <= start && start <= b).length));
}

export const durationMs = (d: RunData): number => d.run.finishedAt - d.run.startedAt;

export const scoreGap = (a: RunData, b: RunData): number => {
  const [x, y] = [siteScore(a.outcomes), siteScore(b.outcomes)];
  return x === null || y === null ? NaN : Math.abs(x - y);
};

export function report(name: string, d: RunData): string[] {
  const s = Math.round(durationMs(d) / 1000), score = siteScore(d.outcomes), found = problemsFound(d), cut = interrupted(d);
  return [`== ${name}`,
    `Durée : ${Math.floor(s / 60)} min ${s % 60} s`,
    `Parallélisme max : ${maxConcurrent(d)}`,
    `Note : ${score === null ? 'absente' : `${score}/100 (${scoreColor(score)})`}`,
    `Problèmes trouvés : ${found.length}/10 ${found.join(', ')}`,
    'Base scriptée : P1, P6, P9 peuvent sortir sans difficulté réelle.',
    `Erreurs de l'outil : ${d.run.errors ?? '?'}`,
    `Visites interrompues : ${cut.length}${cut.length ? ` (${cut.join(', ')})` : ''}`,
    'Preuves des « trouvé » (à vérifier à la main) :', ...findEvidence(d).map((l) => `  ${l}`),
    'Réussites non vérifiées (image) :', ...unverifiedSuccesses(d, name).map((l) => `  ${l}`),
    `Mots de jargon : ${jargonHits(d)}`,
    `Taux de détours : ${Math.round(detourRate(d) * 100)} %`];
}

if (import.meta.main) {
  const dirs = process.argv.slice(2);
  if (dirs.length < 1 || dirs.length > 2) { console.error('Usage : node bench/check.ts <dossierA> [dossierB]'); process.exit(1); }
  const runs = dirs.map(loadRun);
  runs.forEach((d, i) => console.log(report(dirs[i], d).join('\n')));
  runs.forEach((d, i) => console.log(`${dirs[i]} — ≤ 10 min : ${durationMs(d) <= 600000 ? 'OK' : 'KO'}`));
  if (runs.length === 2) {
    const gap = scoreGap(runs[0], runs[1]);
    console.log(Number.isNaN(gap) ? 'Écart de note : écart impossible (note absente)' : `Écart de note : ${gap}`);
    console.log(`écart ≤ 5 : ${gap <= 5 ? 'OK' : 'KO'}`);
  }
}
