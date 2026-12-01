export type Goal = { kind: 'call' | 'find' | 'submit'; label: string };
export type Profile = {
  id: string; name: string; age: number; group: string;           // group : « Seniors », « Pressés »…
  device: 'mobile' | 'desktop'; os: 'android' | 'ios' | 'windows' | 'mac';
  network: 'fast' | '4g' | 'slow4g';
  tech: 'low' | 'mid' | 'high';
  vision: 'normal' | 'low' | 'screenreader';
  dexterity: 'normal' | 'low';
  patience: number; patienceSec: number;  // actions max · secondes avant « trop long »
  stress: number;                         // 1 calme, 2 en panne au bord de la route
  trust: 'normal' | 'wary'; context: string; voice: string; goal: Goal;
};
export type Candidate = { action: 'tap' | 'scroll' | 'back' | 'type'; target?: string; text?: string;
  direction?: 'down' | 'up' | 'bottom' | 'top'; p: number; why: string };
export type Event = 'dead_click' | 'mis_tap' | 'slow_load' | 'overlay' | 'layout_shift' | 'tiny_text'
  | 'unnamed_control' | 'pdf' | 'form_error' | 'not_found' | 'too_long' | 'manual_dial';
export type LeaveReason = 'not_found' | 'no_trust' | 'too_slow' | 'too_complex' | 'too_expensive'
  | 'out_of_patience' | 'bot_blocked';
export type Step = { n: number; t: number; url: string; thought: string; candidates: Candidate[];
  chosen?: Candidate; targetLabel?: string; hitLabel?: string; events: Event[];
  frustration: number; simMs: number; loadMs: number; shot?: string;
  end?: 'done' | 'leave';                  // done/leave : candidates [], pas de chosen
  unverified?: boolean };                  // done cru sur parole : lu dans une image sans alt
export type Outcome = { dummyId: string; status: 'success' | 'gave_up'; easy: boolean;
  reason?: LeaveReason; frustration: number; simMs: number; steps: number; score: number; unverified?: boolean;
  dialed?: true };                         // a « call » goal reached by dialing a number read on screen: done, not a call link
// One gesture as the wall shows it; text already through safe(), 40 characters at most.
export type Gesture = { kind: 'down' | 'up' | 'bottom' | 'top' | 'tap' | 'type' | 'choose' | 'back' | 'cancel';
  text?: string; accident?: 'mis_tap' | 'overlay' | 'dead_click' };
// <run>/<dummy>/live.json, what the wall shows; strings already through safe(). aria: a screen reader's first 400 characters.
// last: the 3 latest gestures, oldest first (absent from runs made before it).
export type Live = { status: 'waiting' | 'browsing' | 'success' | 'gave_up'; url: string; thought: string;
  said: string; frustration: number; actionsLeft: number; simMs: number; n: number;
  tap?: { x: number; y: number }; viewport: { w: number; h: number }; aria?: string; outcome?: Outcome; last: Gesture[] };
