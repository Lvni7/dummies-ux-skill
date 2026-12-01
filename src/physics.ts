import type { Profile } from './types.ts';

export const TAP_MS = 1200;
export const SCROLL_MS = 1500;
export const GLANCE_MS = 3000;
export const SCAN_RATIO = 0.3;
export const MIN_TARGET_PX = 44;
export const SLOW_LOAD_MS = 3000;
export const NAV_TIMEOUT_MS = 15000;

export const NETWORK: Record<Profile['network'], { downloadKbps: number; latencyMs: number } | null> = {
  fast: null,
  '4g': { downloadKbps: 9000, latencyMs: 85 },
  slow4g: { downloadKbps: 1600, latencyMs: 150 },
};

export function misTap(box: { w: number; h: number }, p: Profile, roll: number): boolean {
  const min = Math.min(box.w, box.h);
  if (min >= MIN_TARGET_PX) return false;
  return roll < ((MIN_TARGET_PX - min) / MIN_TARGET_PX) * (p.dexterity === 'low' ? 0.8 : 0.3);
}

export function readingMs(words: number, p: Profile): number {
  const wpm = p.vision === 'screenreader' ? 150 : p.age >= 60 ? 160 : 230;
  return Math.round((words / wpm) * 60000);
}

export function typeMs(text: string, p: Profile): number {
  return text.length * { low: 450, mid: 250, high: 150 }[p.tech];
}
