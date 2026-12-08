/**
 * Difficulty: chosen by the player at the start of a run, separate from the
 * scenario's level. Level decides what is in the run; difficulty decides how
 * hard it bites. Each knob has four tiers; Standard (tier 1 everywhere) plays
 * exactly as the content is written.
 */
import type { GameState } from './state.ts';

export type Tier = 0 | 1 | 2 | 3;

export interface Difficulty {
  /** Threat odds, fat-finger chance and (at the lowest tier) one fewer outside-world event. */
  incidents: Tier;
  /** Sample sizes, credibility penalties and how many findings make an adverse opinion. */
  auditor: Tier;
  /** Starting cash and cloud prices. */
  cash: Tier;
  /** How far client trust falls on bad news and rises on good. */
  client: Tier;
}

export type Knob = keyof Difficulty;
export const KNOBS: Knob[] = ['incidents', 'auditor', 'cash', 'client'];

export type PresetId = 'relaxed' | 'standard' | 'tough' | 'brutal';
export const PRESETS: Record<PresetId, { label: string; tier: Tier }> = {
  relaxed: { label: 'Relaxed', tier: 0 },
  standard: { label: 'Standard', tier: 1 },
  tough: { label: 'Tough', tier: 2 },
  brutal: { label: 'Brutal', tier: 3 },
};
export const TIER_LABELS = ['Relaxed', 'Standard', 'Tough', 'Brutal'] as const;

export const STANDARD: Difficulty = { incidents: 1, auditor: 1, cash: 1, client: 1 };

export function preset(id: PresetId): Difficulty {
  const t = PRESETS[id].tier;
  return { incidents: t, auditor: t, cash: t, client: t };
}

/** The preset this difficulty matches, or null for a custom mix. */
export function presetOf(d: Difficulty): PresetId | null {
  for (const [id, p] of Object.entries(PRESETS))
    if (KNOBS.every((k) => d[k] === p.tier)) return id as PresetId;
  return null;
}

export function describeDifficulty(d: Difficulty): string {
  const p = presetOf(d);
  if (p) return PRESETS[p].label;
  return `Custom (${KNOBS.map((k) => `${KNOB_INFO[k].label.toLowerCase()} ${TIER_LABELS[d[k]].toLowerCase()}`).join(', ')})`;
}

/** Older saves have no difficulty: they were played at Standard. */
export function difficultyOf(state: Pick<GameState, 'difficulty'>): Difficulty {
  return state.difficulty ?? STANDARD;
}

// ---------------------------------------------------------------------------
// The numbers behind each tier. Index = tier.
// ---------------------------------------------------------------------------

export const INCIDENT_ODDS = [0.5, 1, 1.5, 2] as const;
/** Change to each sampled test's size (never below 1). */
export const AUDIT_SAMPLE_DELTA = [-1, 0, 1, 1] as const;
export const AUDIT_CREDIBILITY_PENALTY = [0.5, 1, 1.25, 1.5] as const;
/** Most major findings that still give a qualified (not adverse) opinion. */
export const AUDIT_MAX_QUALIFIED = [3, 2, 2, 1] as const;
export const START_CASH = [1.25, 1, 0.85, 0.7] as const;
export const CLOUD_PRICES = [1, 1, 1.1, 1.2] as const;
export const TRUST_LOSS = [0.5, 1, 1.5, 2] as const;
export const TRUST_GAIN = [1, 1, 0.75, 0.5] as const;

export const KNOB_INFO: Record<Knob, { label: string; tiers: [string, string, string, string] }> = {
  incidents: {
    label: 'Incidents',
    tiers: [
      'Attacks and slips half as likely; one fewer outside-world event',
      'As written',
      'Attacks and slips 1.5× as likely',
      'Attacks and slips twice as likely',
    ],
  },
  auditor: {
    label: 'Auditor',
    tiers: [
      'One fewer sample per test, mistakes cost half the credibility, 3 findings still qualified',
      'As written',
      'One more sample per test, mistakes cost more credibility',
      'One more sample per test, mistakes cost 1.5× credibility, 2 findings is adverse',
    ],
  },
  cash: {
    label: 'Cash',
    tiers: [
      '25% more starting cash',
      'As written',
      '15% less starting cash, cloud prices ×1.1',
      '30% less starting cash, cloud prices ×1.2',
    ],
  },
  client: {
    label: 'Client',
    tiers: [
      'Trust losses halved',
      'As written',
      'Trust losses ×1.5, gains ×0.75',
      'Trust losses doubled, gains halved',
    ],
  },
};

export const incidentFactor = (s: Pick<GameState, 'difficulty'>) =>
  INCIDENT_ODDS[difficultyOf(s).incidents];

/** Scale a client trust change by the client knob. Rounds away from zero so small changes never vanish. */
export function scaleTrust(s: Pick<GameState, 'difficulty'>, delta: number): number {
  const t = difficultyOf(s).client;
  const f = delta < 0 ? TRUST_LOSS[t] : TRUST_GAIN[t];
  if (f === 1 || delta === 0) return delta;
  return Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) * f));
}
