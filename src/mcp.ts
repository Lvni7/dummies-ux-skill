import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildCasting } from './casting.ts';
import { Run, validateCasting } from './run.ts';
import type { Screen, Summary } from './run.ts';
import { scoreColor } from './rules.ts';
import { startWall } from './wall.ts';

// stdout belongs to the MCP protocol: nothing here may write to it (Run logs to stderr).
type Content = { type: 'image'; data: string; mimeType: 'image/png' } | { type: 'text'; text: string };
type Result = { content: Content[]; isError?: boolean };

const text = (t: string, isError?: boolean): Result => ({ content: [{ type: 'text', text: t }], ...(isError && { isError }) });
const view = (s: Screen): Result => ({ content: [...(s.image ? [{ type: 'image' as const, data: s.image.toString('base64'),
  mimeType: 'image/png' as const }] : []), { type: 'text', text: s.text }] });

// Dummies stopped by an anti-bot wall are out of the score and of the count, and said so.
export function summaryText(s: Summary): string {
  const kept = s.outcomes.filter((o) => o.reason !== 'bot_blocked'), blocked = s.outcomes.length - kept.length;
  const ok = kept.filter((o) => o.status === 'success').length;
  const head = s.site === null ? 'Note : aucune (tous les mannequins ont été bloqués)'
    : `Note ${s.site}/100 (${({ red: 'rouge', orange: 'orange', green: 'vert' })[scoreColor(s.site)]})`;
  const walls = blocked ? ` · ${blocked} bloqués par une protection anti-robots (hors note)` : '';
  return [`${head} · ${ok}/${kept.length} ont atteint leur but${walls}`,
    `Par but : ${Object.entries(s.byGoal).map(([k, g]) => `${k} ${g.ok}/${g.total}`).join(' · ')}`,
    `Par profil : ${Object.entries(s.byGroup).map(([k, v]) => `${k} ${v}`).join(' · ')}`].join('\n');
}

const candidate = z.object({ action: z.enum(['tap', 'scroll', 'back', 'type']),
  target: z.string().describe('l\'identifiant de l\'élément à l\'écran, par exemple e3').optional(),
  text: z.string().describe('le texte à écrire ; dans une liste, le choix voulu ; une date ou une heure comme tu la dirais (15/12/2026, 14h30)').optional(),
  direction: z.enum(['down', 'up', 'bottom', 'top']).describe('down : descendre · up : remonter · bottom : tout en bas d\'un coup · top : tout en haut d\'un coup').optional(),
  p: z.number().describe('probabilité entre 0 et 1'), why: z.string() });
const ids = { run_id: z.string(), dummy_id: z.string() };
const goal = z.object({
  kind: z.enum(['call', 'find', 'submit']).describe('call : appeler · submit : envoyer un formulaire (rendez-vous, devis, contact) · find : trouver une information écrite sur le site'),
  label: z.string().min(3).max(80).describe('un verbe à l\'infinitif et un objet précis : Appeler le garage, Trouver les horaires du samedi') });
const shape = {
  cast: { url: z.string(),
    activite: z.string().min(2).max(80).describe('l\'activité en quelques mots, avec un ou une : une boulangerie, un garage, un cabinet dentaire'),
    goals: z.array(goal).min(3).max(5).describe('3 à 5 buts, du plus fréquent au moins fréquent') },
  start: { url: z.string(), casting_path: z.string(), only: z.number().int().positive().optional() },
  look: ids,
  act: { ...ids, thought: z.string(), candidates: z.array(candidate).min(1).max(3) },
  done: { ...ids, evidence: z.string() },
  leave: { ...ids, reason: z.enum(['not_found', 'no_trust', 'too_slow', 'too_complex', 'too_expensive', 'out_of_patience']),
    thought: z.string() },
  finish: { run_id: z.string() },
};
type Args<K extends keyof typeof shape> = z.infer<z.ZodObject<(typeof shape)[K]>>;

export function handlers(runs: Map<string, Run>, wallPort = 4319) {
  let wall: ReturnType<typeof startWall> | undefined; // started by the first start, once per process (main makes one)
  // A bad run id, an unknown dummy or a failing call is told to the caller, never thrown at the protocol.
  const on = <K extends 'look' | 'act' | 'done' | 'leave'>(f: (r: Run, a: Args<K>) => Promise<Screen>) =>
    async (a: Args<K>): Promise<Result> => {
      const r = runs.get(a.run_id);
      if (!r) return text(`run_id inconnu : ${a.run_id}`, true);
      try { return view(await f(r, a)); } catch (e) { return text((e as Error).message, true); }
    };
  return {
    async cast(a: Args<'cast'>): Promise<Result> {
      try {
        const u = new URL(a.url);
        if (!/^https?:$/.test(u.protocol)) throw new Error(`adresse non web : ${a.url}`);
        const casting = buildCasting(JSON.parse(fs.readFileSync(new URL('../casting/base.json', import.meta.url), 'utf8')), a.goals, a.activite);
        // One file per host, overwritten: the standard casting of that site (casting-localhost-4173.json).
        const file = `.dummies/casting-${u.host.replace(/[^\w-]/g, '-')}.json`;
        fs.mkdirSync('.dummies', { recursive: true });
        fs.writeFileSync(file, JSON.stringify(casting, null, 1));
        return text([`casting : ${file}`, ...a.goals.map(({ label }) => {
          const ps = casting.filter((p) => p.goal.label === label);
          return `${label} : ${ps.length} mannequins (${[...new Set(ps.map((p) => p.group))].join(', ')})`;
        })].join('\n'));
      } catch (e) { return text((e as Error).message, true); }
    },
    async start(a: Args<'start'>): Promise<Result> {
      try {
        // ponytail: .dummies/ and casting_path are relative to the cwd, where Claude Code starts the server.
        const all = validateCasting(JSON.parse(fs.readFileSync(a.casting_path, 'utf8')));
        const casting = a.only ? all.slice(0, a.only) : all;
        const run = await Run.create({ root: '.dummies', url: a.url, casting });
        runs.set(run.id, run);
        // A wall that can't start (every port taken) costs the view, never the test.
        const w = await (wall ??= startWall('.dummies', wallPort)).catch((e) => { console.error('dummies mur :', e); return null; });
        return text([`run_id : ${run.id}`, w ? `mur : ${w.url}/?run=${run.id}` : 'mur : indisponible', ...casting.map((p) => `${p.id} · ${p.name} · ${p.age} · ${p.goal.label}`),
          'Profils :', ...casting.map((p) => JSON.stringify(p))].join('\n'));
      } catch (e) { return text((e as Error).message, true); }
    },
    look: on<'look'>((r, a) => r.look(a.dummy_id)),
    act: on<'act'>((r, a) => r.act(a.dummy_id, { thought: a.thought, candidates: a.candidates })),
    done: on<'done'>((r, a) => r.done(a.dummy_id, a.evidence)),
    leave: on<'leave'>((r, a) => r.leave(a.dummy_id, a.reason, a.thought)),
    async finish(a: Args<'finish'>): Promise<Result> {
      const r = runs.get(a.run_id);
      if (!r) return text(`run_id inconnu : ${a.run_id}`, true);
      try { return text(summaryText(await r.finish())); } catch (e) { return text((e as Error).message, true); }
    },
    async closeWall(): Promise<void> { await (await wall?.catch(() => null))?.close(); },
  };
}

export async function main(): Promise<void> {
  process.on('unhandledRejection', (e) => console.error(e)); // a stray rejection never kills the server
  const runs = new Map<string, Run>(), h = handlers(runs);
  const server = new McpServer({ name: 'dummies', version: '0.1.0' });
  const tools: [keyof typeof shape, string][] = [
    ['cast', 'Construit le casting standard d\'un site : les 20 mannequins de base répartis sur 3 à 5 buts. Écrit .dummies/casting-<hôte>.json et renvoie son chemin et la répartition par but.'],
    ['start', 'Démarre une visite : charge le casting (fichier JSON) et ouvre une session par mannequin. Renvoie le run_id et la liste des mannequins.'],
    ['look', 'Regarder l\'écran.'],
    ['act', 'Faire un geste : propose 1 à 3 gestes possibles avec leur probabilité.'],
    ['done', 'Dire que tu as atteint ton but, avec ce que tu vois qui le prouve.'],
    ['leave', 'Partir du site, avec ta raison.'],
    ['finish', 'Termine la visite, ferme les navigateurs et renvoie le résumé : note sur 100, par but, par profil.'],
  ];
  for (const [name, description] of tools)
    server.registerTool(name, { description, inputSchema: shape[name] }, (a: any) => (h[name] as (a: any) => Promise<Result>)(a));
  // Claude Code quitting closes stdin: finish every open run so no Chromium is left behind.
  process.stdin.on('close', async () => {
    await Promise.allSettled([...runs.values()].map((r) => r.finish()));
    process.exit(0);
  });
  await server.connect(new StdioServerTransport());
}

if (import.meta.main) await main();
