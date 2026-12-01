import type { Candidate, Profile } from './types.ts';

// Hash the seed (FNV-1a), then mulberry32: reproducible sequence in [0, 1).
export function rng(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MIX = { low: 0.4, mid: 0.15, high: 0.05 };

// Normalise p, blend with uniform by tech level (p' = (1-m)p + m/n), then sample with roll.
export function pick(cands: Candidate[], roll: number, p: Profile): Candidate {
  const n = cands.length, m = MIX[p.tech];
  const sum = cands.reduce((s, c) => s + c.p, 0);
  let cum = 0;
  for (const c of cands) {
    cum += (1 - m) * (sum > 0 ? c.p / sum : 1 / n) + m / n;
    if (cum > roll) return c;
  }
  return cands[n - 1];
}
