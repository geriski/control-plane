/**
 * Threats. Each week, every exposed threat rolls against its (hidden) odds.
 * Exposure changes are logged (kind 'exposure', never shown during play) so
 * post-mortems can say how long the door was open.
 */
import { incidentTrust } from './clients.ts';
import type { ContentPack, Threat } from '../content/schemas.ts';
import { applyEffects } from './effects.ts';
import { evaluate, implicatedResources } from './predicates.ts';
import { addPostmortem, changeTimeline, startingValues } from './postmortem.ts';
import type { Rng } from './rng.ts';
import type { GameState, TimelineEntry } from './state.ts';
import { log, money, nextId, pct } from './util.ts';
import { TIER_LABELS, difficultyOf, incidentFactor } from './difficulty.ts';

export interface ThreatOdds {
  base: number;
  applied: { label: string; multiply: number }[];
  chance: number;
}

export function threatOdds(threat: Threat, state: GameState): ThreatOdds {
  const applied = threat.modifiers
    .filter((m) => evaluate(m.when, state))
    .map((m) => ({ label: m.label ?? 'mitigation in place', multiply: m.multiply }));
  const factor = incidentFactor(state);
  if (factor !== 1)
    applied.push({
      label: `${TIER_LABELS[difficultyOf(state).incidents]} difficulty`,
      multiply: factor,
    });
  const chance = Math.min(
    1,
    applied.reduce((c, m) => c * m.multiply, threat.weekly_chance),
  );
  return { base: threat.weekly_chance, applied, chance };
}

export function rollThreats(state: GameState, content: ContentPack, rng: Rng): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return;
  for (const tid of scenario.threats) {
    const threat = content.threats[tid];
    const ts = state.threats[tid];
    if (!threat || !ts) continue;
    const exposed = evaluate(threat.exposed_when, state);
    if (exposed !== ts.exposed) {
      ts.exposed = exposed;
      log(state, 'exposure', `${threat.name}: ${exposed ? 'exposed' : 'no longer exposed'}.`, {
        threatId: tid,
        exposed,
      });
    }
    // Always draw, so one threat's exposure never shifts another's dice.
    const roll = rng.next();
    if (!exposed || ts.fires >= threat.max_fires) continue;
    const odds = threatOdds(threat, state);
    if (roll >= odds.chance) continue;
    ts.fires += 1;
    fireThreat(state, content, threat, odds);
  }
}

function fireThreat(
  state: GameState,
  content: ContentPack,
  threat: Threat,
  odds: ThreatOdds,
): void {
  const timeline: TimelineEntry[] = [];
  const exposedEntries = state.log.filter(
    (e) => e.kind === 'exposure' && e.data?.threatId === threat.id,
  );
  const culprits = implicatedResources(threat.exposed_when, state);
  timeline.push(...startingValues(state, content, threat.exposed_when, culprits));
  timeline.push(
    ...changeTimeline(state, content, [
      threat.exposed_when,
      ...threat.modifiers.map((m) => m.when),
    ]),
  );
  for (const e of exposedEntries) {
    timeline.push({
      week: e.week,
      text: e.data?.exposed
        ? 'Exposure began: the conditions for this attack were in place.'
        : 'Exposure ended.',
    });
  }
  const weeksExposed = countExposedWeeks(state, threat.id);
  const mods = odds.applied.length
    ? odds.applied.map((m) => `${m.label} (×${m.multiply})`).join(', ')
    : 'none: no mitigations were in place';
  const cumulative = 1 - Math.pow(1 - odds.chance, weeksExposed);
  const consequence: string[] = [];
  if (threat.consequences.cash) consequence.push(`${money(threat.consequences.cash)} in costs`);
  const trust = incidentTrust(state, content, threat.consequences.trust, culprits);
  for (const [cid, d] of Object.entries(trust ?? {}))
    consequence.push(
      `${(cid === 'main' ? Object.values(state.clients).find((c) => c.main) : state.clients[cid])?.name ?? cid} trust ${d}`,
    );
  if (threat.downtime_hours) consequence.push(`${threat.downtime_hours} hours of downtime`);
  timeline.push({
    week: state.week,
    text: `${threat.headline ?? threat.name}. Impact: ${consequence.join(', ') || 'none recorded'}.`,
  });

  const pm = addPostmortem(state, {
    kind: 'incident',
    week: state.week,
    title: threat.name,
    summary: threat.postmortem.summary,
    timeline,
    odds: `Base chance ${pct(odds.base)} per week while exposed. Modifiers: ${mods}. Effective chance: ${pct(odds.chance)} per week. You were exposed for ${weeksExposed} week${weeksExposed === 1 ? '' : 's'}, so the chance of being hit at least once by now was about ${pct(cumulative)}.`,
    prevention: threat.postmortem.prevention,
    refs: threat.refs ?? {},
  });
  state.incidents.push({
    id: nextId(state, 'INC'),
    threatId: threat.id,
    week: state.week,
    name: threat.name,
    chance: odds.chance,
    postmortemId: pm.id,
  });
  log(
    state,
    'incident',
    `Incident: ${threat.headline ?? threat.name}.`,
    { threatId: threat.id, postmortemId: pm.id, chance: odds.chance },
    true,
  );
  applyEffects(state, content, { ...threat.consequences, trust }, threat.name);
  const onCall = content.scenarios[state.scenarioId]?.on_call_hours;
  if (onCall) state.flags.on_call_debt = Number(state.flags.on_call_debt ?? 0) + onCall;
}

/** Weeks this threat has been exposed so far, read from exposure log entries. */
export function countExposedWeeks(state: GameState, threatId: string): number {
  let weeks = 0;
  let since: number | null = null;
  for (const e of state.log) {
    if (e.kind !== 'exposure' || e.data?.threatId !== threatId) continue;
    if (e.data.exposed) since = e.week;
    else if (since !== null) {
      weeks += e.week - since;
      since = null;
    }
  }
  if (since !== null) weeks += state.week - since + 1;
  return weeks;
}
