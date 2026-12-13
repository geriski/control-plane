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

/** A client notices an obligation once it has been broken this many weeks in a row. */
export const NOTICE_WEEKS = 2;

export const obligationKey = (clientId: string, obligationId: string) =>
  `${clientId}.${obligationId}`;

/** Whether this scenario has any client obligations at all. */
export function hasObligations(content: ContentPack, scenarioId: string): boolean {
  return (content.scenarios[scenarioId]?.clients ?? []).some((c) => c.obligations.length > 0);
}

/** Signed clients whose contract has obligations nobody has reviewed yet. */
export function unreviewedClients(state: GameState, content: ContentPack): string[] {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return [];
  const reviewed = new Set(
    (state.exercises ?? []).flatMap((r) => (r.clientId ? [r.clientId] : [])),
  );
  return scenario.clients
    .filter((c) => c.obligations.length && state.clients[c.id]?.signed && !reviewed.has(c.id))
    .map((c) => c.id);
}

export interface RegisterEntry extends ObligationStatus {
  identifiedWeek: number;
  how: 'review' | 'complaint';
  checkedWeek: number;
  /** What the last check found; not necessarily true today. */
  held: boolean;
  fromWeek: number;
}

/** The obligations the player has found, with what the last check said. */
export function obligationRegister(state: GameState, content: ContentPack): RegisterEntry[] {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return [];
  return obligationStatus(state, content).flatMap((o) => {
    const rec = state.obligations?.[obligationKey(o.clientId, o.id)];
    const def = scenario.clients
      .find((c) => c.id === o.clientId)
      ?.obligations.find((x) => x.id === o.id);
    return rec && def ? [{ ...o, ...rec, fromWeek: def.from_week }] : [];
  });
}

/** Put a client's obligations on the register and check them now. Mutates a draft. */
export function identifyObligations(
  state: GameState,
  content: ContentPack,
  clientId: string,
  how: 'review' | 'complaint',
  only?: string,
): void {
  const client = content.scenarios[state.scenarioId]?.clients.find((c) => c.id === clientId);
  if (!client) return;
  state.obligations ??= {};
  for (const o of client.obligations) {
    if (only && o.id !== only) continue;
    const key = obligationKey(client.id, o.id);
    state.obligations[key] ??= {
      identifiedWeek: state.week,
      how,
      checkedWeek: state.week,
      held: evaluate(o.holds_when, state),
    };
  }
  // A full review re-reads the contract, so it also refreshes anything found earlier.
  if (!only) recordObligationChecks(state, content, [clientId]);
}

/** Check the obligations on the register against today's settings. Mutates a draft. */
export function recordObligationChecks(
  state: GameState,
  content: ContentPack,
  clientIds?: string[],
): RegisterEntry[] {
  const out: RegisterEntry[] = [];
  for (const o of obligationRegister(state, content)) {
    if (clientIds && !clientIds.includes(o.clientId)) continue;
    const rec = state.obligations![obligationKey(o.clientId, o.id)]!;
    rec.checkedWeek = state.week;
    rec.held = o.holds;
    out.push({ ...o, checkedWeek: state.week, held: o.holds });
  }
  return out;
}

/**
 * End of week: each broken obligation of a signed client costs that client
 * trust, whether or not it is on the register. After NOTICE_WEEKS in a row the
 * client notices and writes in, which puts it on the register if it wasn't.
 * Mutates a draft.
 */
export function checkObligations(state: GameState, content: ContentPack): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return;
  state.breaches ??= {};
  for (const c of scenario.clients) {
    if (!state.clients[c.id]?.signed) continue;
    for (const o of c.obligations) {
      const key = obligationKey(c.id, o.id);
      if (state.week < o.from_week || evaluate(o.holds_when, state)) {
        delete state.breaches[key];
        continue;
      }
      const weeks = (state.breaches[key] ?? 0) + 1;
      state.breaches[key] = weeks;
      applyEffects(state, content, { trust: { [c.id]: o.trust_per_week } }, `Contract: ${o.label}`);
      if (weeks !== NOTICE_WEEKS) continue;
      const known = !!state.obligations?.[key];
      log(
        state,
        'obligation',
        known
          ? `${c.name} wrote in: "${o.label}" has been broken for ${weeks} weeks.`
          : `${c.name} wrote in: you are in breach of "${o.label}", and have been for ${weeks} weeks. It is now on your obligations register.`,
        { clientId: c.id, obligationId: o.id, known },
        true,
      );
      if (known) {
        state.obligations![key]!.checkedWeek = state.week;
        state.obligations![key]!.held = false;
      } else identifyObligations(state, content, c.id, 'complaint', o.id);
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
