import type { Event, Outcome, Profile } from './types.ts';

// Valeurs de départ, à calibrer (spec §17).
export const EVENT_COST: Record<Event, number> = {
  dead_click: 15, mis_tap: 12, slow_load: 10, overlay: 10,
  layout_shift: 8, tiny_text: 8, unnamed_control: 15, pdf: 20,
  form_error: 15, not_found: 6, too_long: 10, manual_dial: 10,
};

const TECH = { low: 1.5, mid: 1, high: 0.8 };

export const sensitivity = (p: Profile): number => TECH[p.tech] * p.stress;

export function addFrustration(current: number, events: Event[], p: Profile): number {
  const add = events.reduce((s, e) => s + EVENT_COST[e], 0) * sensitivity(p);
  return Math.min(100, Math.max(0, Math.round(current + add)));
}

export function dummyScore(o: { status: Outcome['status']; frustration: number }): number {
  if (o.status !== 'success') return 0;
  if (o.frustration <= 20) return 100;
  return Math.round(90 - ((o.frustration - 20) * 40) / 80);
}

export function siteScore(outcomes: Outcome[]): number | null {
  const kept = outcomes.filter((o) => o.reason !== 'bot_blocked');
  if (!kept.length) return null;
  return Math.round(kept.reduce((s, o) => s + o.score, 0) / kept.length);
}

export const scoreColor = (s: number): 'red' | 'orange' | 'green' =>
  s < 50 ? 'red' : s < 90 ? 'orange' : 'green';
