/**
 * Colleagues' hints. Each week a colleague may offer advice that fits the
 * current state. How much help there is depends on the scenario's level
 * (content/levels: `hints`): reasoned advice at the bottom of the ladder,
 * sparser and unexplained further up, and at higher levels some advice is
 * plausible but wrong. Which wrong hints appear is drawn from the seed on its
 * own rng stream, so hints never shift threat or audit dice.
 */
import type { ContentPack, HintRole, Level } from '../content/schemas.ts';
import { evaluate } from './predicates.ts';
import { createRng } from './rng.ts';
import type { GameState, GivenHint } from './state.ts';

export type HintPolicy = Level['hints'];

const NO_HINTS: HintPolicy = { every_weeks: 1, per_week: 0, reasons: false, wrong_chance: 0 };

/** Salt for the hint rng, so hints never shift the main game dice. */
const HINT_SALT = 0x2f6b1c3d;

/** The hint policy for a scenario's level. */
export function hintPolicy(content: ContentPack, scenarioId: string): HintPolicy {
  const scenario = content.scenarios[scenarioId];
  if (!scenario) return NO_HINTS;
  const level = Object.values(content.levels).find((l) => l.number === scenario.level);
  return level?.hints ?? NO_HINTS;
}

/** The name a scenario gives a colleague role, falling back to its lead. */
export function castName(content: ContentPack, scenarioId: string, role: HintRole): string {
  const cast = content.scenarios[scenarioId]?.cast ?? {};
  return cast[role] ?? cast.lead ?? 'A colleague';
}

/** Offer this week's hints, if the level's policy allows any. Mutates a draft. */
export function offerHints(state: GameState, content: ContentPack): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return;
  const policy = hintPolicy(content, state.scenarioId);
  state.hints ??= [];
  if (policy.per_week === 0 || (state.week - 1) % policy.every_weeks !== 0) return;
  const given = new Set(state.hints.map((h) => h.hintId));
  const eligible = Object.values(content.hints)
    .filter(
      (h) =>
        !given.has(h.id) &&
        scenario.level >= h.min_level &&
        scenario.level <= h.max_level &&
        (!h.scenarios || h.scenarios.includes(scenario.id)) &&
        (!h.wrong || policy.wrong_chance > 0) &&
        evaluate(h.when, state),
    )
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const sound = eligible.filter((h) => !h.wrong);
  const wrong = eligible.filter((h) => h.wrong);
  const rng = createRng((state.seed ^ HINT_SALT ^ Math.imul(state.week, 0x9e3779b1)) | 0);
  for (let i = 0; i < policy.per_week; i++) {
    const roll = rng.next();
    const pickWrong = wrong.length > 0 && (roll < policy.wrong_chance || sound.length === 0);
    const hint = pickWrong ? wrong.splice(rng.int(wrong.length), 1)[0] : sound.shift();
    if (!hint) break;
    const entry: GivenHint = {
      hintId: hint.id,
      week: state.week,
      from: castName(content, state.scenarioId, hint.from),
      wrong: hint.wrong,
      reasoned: policy.reasons,
    };
    state.hints.push(entry);
  }
}
