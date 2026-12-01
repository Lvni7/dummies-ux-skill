import type { Goal, Profile } from './types.ts';

// casting/base.json: the 20 fixed base profiles, and the fixed order in which goals are handed out.
export type Base = { order: string[]; profiles: (Omit<Profile, 'context' | 'goal'> & { contextTemplate: string })[] };

// Goals ranked from the most to the least frequent reason to visit: the split weights the score (spec §7.1).
const SPLIT: Record<number, number[]> = { 3: [9, 6, 5], 4: [8, 5, 4, 3], 5: [6, 5, 4, 3, 2] };

// The standard casting (spec §8): same base, same goals, same casting, byte for byte.
export function buildCasting(base: Base, goals: Goal[], activite: string): Profile[] {
  const split = SPLIT[goals.length];
  if (!split) throw new Error(`casting : 3 à 5 buts attendus, ${goals.length} reçus`);
  // The summary counts per goal label: two goals with one label would be scored as one.
  if (new Set(goals.map((g) => g.label)).size < goals.length) throw new Error('casting : deux buts ont le même libellé');
  const slots = split.flatMap((n, g) => Array<number>(n).fill(g));
  const goalOf = new Map(base.order.map((id, i) => [id, goals[slots[i]]])), what = activite.trim();
  return base.profiles.map(({ contextTemplate, ...p }) => {
    const { kind, label } = goalOf.get(p.id)!;
    // « Appeler le garage » reads « veut appeler le garage » ; « RDV en ligne » keeps its capitals.
    const but = label.replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());
    // Function replacers: a « $ » in a label or an activity is text, not a replacement pattern.
    const context = contextTemplate.replaceAll('{but}', () => but).replaceAll('{activite}', () => what);
    return { ...p, context, goal: { kind, label } };
  });
}
