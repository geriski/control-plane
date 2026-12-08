/**
 * Concept cards. The first time something appears in a run (a message, an
 * incident, a resource, the audit), a short card explains the idea behind it.
 * Seen cards collect into the glossary. At most a couple of new cards arrive
 * each week, so week 1 isn't a wall of reading; the rest follow later.
 */
import { produce } from 'immer';
import type { Concept, ContentPack } from '../content/schemas.ts';
import { evaluate } from './predicates.ts';
import type { GameState } from './state.ts';

export const CONCEPTS_PER_WEEK = 2;

export type ConceptStage = 'week' | 'audit';

/** Whether a concept is about the kind of assessment this scenario has. */
function auditTriggerFits(c: Concept, state: GameState, content: ContentPack): boolean {
  const t = c.triggers.audit;
  if (!t) return false;
  if (t === true) return true;
  const id = content.scenarios[state.scenarioId]?.audit;
  return t.includes(content.audits[id ?? '']?.kind ?? 'type2');
}

function triggered(
  c: Concept,
  state: GameState,
  content: ContentPack,
  stage: ConceptStage,
): boolean {
  const t = c.triggers;
  if ((stage === 'audit' || state.audit) && auditTriggerFits(c, state, content)) return true;
  if (t.events.length && state.inbox.some((i) => t.events.includes(i.eventId))) return true;
  if (t.threats.length && state.incidents.some((i) => t.threats.includes(i.threatId))) return true;
  if (
    t.resources.length &&
    Object.values(state.resources).some((r) => t.resources.includes(r.type))
  )
    return true;
  if (t.first_change && state.changes.some((ch) => !ch.accidental)) return true;
  if (t.accidental_change && state.changes.some((ch) => ch.accidental)) return true;
  return !!t.when && evaluate(t.when, state);
}

/**
 * Unlock concepts whose triggers have happened. During the week, at most
 * CONCEPTS_PER_WEEK new cards; when fieldwork begins, every audit card.
 * Mutates a draft.
 */
export function unlockConcepts(state: GameState, content: ContentPack, stage: ConceptStage): void {
  state.concepts ??= [];
  const seen = new Set(state.concepts.map((c) => c.id));
  const fresh = Object.values(content.concepts)
    .filter((c) => !seen.has(c.id) && triggered(c, state, content, stage))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const picked =
    stage === 'audit'
      ? fresh.filter((c) => auditTriggerFits(c, state, content))
      : fresh.slice(0, CONCEPTS_PER_WEEK);
  for (const c of picked) state.concepts.push({ id: c.id, week: state.week, read: false });
}

/** Concept cards unlocked but not yet read, in the order they arrived. */
export function unreadConcepts(state: GameState): string[] {
  return (state.concepts ?? []).filter((c) => !c.read).map((c) => c.id);
}

export function markConceptsRead(state: GameState, ids: string[]): GameState {
  return produce(state, (d) => {
    for (const c of d.concepts ?? []) if (ids.includes(c.id)) c.read = true;
  });
}
