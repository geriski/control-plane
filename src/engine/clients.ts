/**
 * Several clients at once (level 5 and up). Each client has its own trust,
 * revenue, data and contract obligations. A client whose trust falls too low
 * gives notice and the run goes on; it ends early only if cash runs out or
 * every client has left. Single-client scenarios keep the old rule: the main
 * client losing all trust ends the game.
 */
import type { ContentPack } from '../content/schemas.ts';
import { applyEffects } from './effects.ts';
import { evaluate } from './predicates.ts';
import type { GameState } from './state.ts';
import { log, money } from './util.ts';

/** In a multi-client scenario, a client at or below this trust gives notice. */
export const LEAVE_TRUST = 15;

/** Bystander clients lose this share of the trust an incident costs the clients it hit. */
export const BYSTANDER_SHARE = 1 / 3;

export function isMultiClient(content: ContentPack, scenarioId: string): boolean {
  return (content.scenarios[scenarioId]?.clients.length ?? 0) > 1;
}

export interface ObligationStatus {
  clientId: string;
  client: string;
  id: string;
  label: string;
  why?: string;
  holds: boolean;
  /** Not checked yet (before its from_week) or the client is not signed. */
  active: boolean;
}

/** Every contract obligation and whether it holds right now. */
export function obligationStatus(state: GameState, content: ContentPack): ObligationStatus[] {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return [];
  return scenario.clients.flatMap((c) => {
    const cs = state.clients[c.id];
    return c.obligations.map((o) => ({
      clientId: c.id,
      client: c.name,
      id: o.id,
      label: o.label,
      why: o.why,
      holds: evaluate(o.holds_when, state),
      active: !!cs?.signed && state.week >= o.from_week,
    }));
  });
}

/** End of week: each broken obligation of a signed client costs that client trust. Mutates a draft. */
export function checkObligations(state: GameState, content: ContentPack): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return;
  for (const c of scenario.clients) {
    if (!state.clients[c.id]?.signed) continue;
    for (const o of c.obligations) {
      if (state.week < o.from_week || evaluate(o.holds_when, state)) continue;
      log(
        state,
        'obligation',
        `${c.name}: contract obligation broken: ${o.label}.`,
        {
          clientId: c.id,
          obligationId: o.id,
        },
        true,
      );
      applyEffects(state, content, { trust: { [c.id]: o.trust_per_week } }, `Contract: ${o.label}`);
    }
  }
}

/** End of week, multi-client scenarios: clients at or below LEAVE_TRUST give notice. Mutates a draft. */
export function clientsLeave(state: GameState, content: ContentPack): void {
  if (!isMultiClient(content, state.scenarioId)) return;
  for (const c of Object.values(state.clients)) {
    if (!c.signed || c.trust > LEAVE_TRUST) continue;
    c.signed = false;
    state.flags[`left_${c.id}`] = true;
    log(
      state,
      'client_left',
      `${c.name} gave notice. Their ${money(c.revenueMonthly)}/month contract ends.`,
      { clientId: c.id },
      true,
    );
  }
}

/**
 * How an incident's trust consequences land. In a multi-client scenario, a
 * `main` entry hits the signed clients whose resources were involved, and the
 * other signed clients lose a third as much. Otherwise unchanged.
 */
export function incidentTrust(
  state: GameState,
  content: ContentPack,
  trust: Record<string, number> | undefined,
  culprits: string[],
): Record<string, number> | undefined {
  if (!trust || trust.main === undefined || !isMultiClient(content, state.scenarioId)) return trust;
  const affected = new Set(
    culprits
      .map((id) => state.resources[id]?.client)
      .filter((c): c is string => !!c && !!state.clients[c]?.signed),
  );
  if (!affected.size) return trust;
  const { main: delta, ...rest } = trust;
  const out: Record<string, number> = { ...rest };
  for (const c of Object.values(state.clients)) {
    if (!c.signed || out[c.id] !== undefined) continue;
    out[c.id] = affected.has(c.id) ? delta! : Math.round(delta! * BYSTANDER_SHARE);
  }
  return out;
}
