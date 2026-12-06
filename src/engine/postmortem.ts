/**
 * Post-mortem builders. Timelines are read from the log and change records;
 * nothing here recomputes history.
 */
import type { ContentPack, Predicate, Refs } from '../content/schemas.ts';
import { fieldDef, formatValue } from './changes.ts';
import { predicateFields } from './predicates.ts';
import type { GameState, Postmortem, TimelineEntry } from './state.ts';
import { nextId } from './util.ts';

/** Timeline entries for every recorded change that touched a field the predicates read. */
export function changeTimeline(
  state: GameState,
  content: ContentPack,
  preds: (Predicate | undefined)[],
): TimelineEntry[] {
  const fields = preds.flatMap((p) => predicateFields(p));
  const out: TimelineEntry[] = [];
  for (const c of state.changes) {
    const r = state.resources[c.resourceId];
    if (!r) continue;
    const relevant =
      c.field === '(created)'
        ? fields.some((f) => (f.isType ? f.scope === r.type : f.scope === r.id))
        : fields.some(
            (f) => f.field === c.field && (f.isType ? f.scope === r.type : f.scope === r.id),
          );
    if (!relevant) continue;
    if (c.field === '(created)') {
      out.push({ week: c.week, text: `${c.resourceName} created.` });
      continue;
    }
    const def = fieldDef(content, r.type, c.field);
    const how = c.accidental
      ? ' by accident (nobody intended this change)'
      : c.ticketId
        ? ` under ticket ${c.ticketId}`
        : ' with no change ticket';
    out.push({
      week: c.week,
      text: `${c.resourceName}: ${def?.label ?? c.field} changed from ${formatValue(def, c.from)} to ${formatValue(def, c.to)}${how}.`,
    });
  }
  return out;
}

/** Starting values (week 1) of the fields a predicate reads, for resources that existed at the start. */
export function startingValues(
  state: GameState,
  content: ContentPack,
  pred: Predicate,
  resourceIds: string[],
): TimelineEntry[] {
  const fields = predicateFields(pred);
  const out: TimelineEntry[] = [];
  for (const id of resourceIds) {
    const r = state.resources[id];
    if (!r) continue;
    for (const f of fields) {
      if (f.isType ? f.scope !== r.type : f.scope !== r.id) continue;
      const firstChange = state.changes.find((c) => c.resourceId === r.id && c.field === f.field);
      const created = state.changes.some((c) => c.resourceId === r.id && c.field === '(created)');
      if (created) continue;
      const startValue = firstChange ? firstChange.from : r.fields[f.field];
      const def = fieldDef(content, r.type, f.field);
      if (startValue === undefined) continue;
      out.push({
        week: 1,
        text: `${r.name}: ${def?.label ?? f.field} was ${formatValue(def, startValue ?? null)} from the start.`,
      });
    }
  }
  return dedupe(out);
}

export function dedupe(entries: TimelineEntry[]): TimelineEntry[] {
  const seen = new Set<string>();
  return entries
    .filter((e) => {
      const k = `${e.week}|${e.text}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.week - b.week);
}

export function addPostmortem(state: GameState, pm: Omit<Postmortem, 'id'>): Postmortem {
  const full: Postmortem = { id: nextId(state, 'PM'), ...pm, timeline: dedupe(pm.timeline) };
  state.postmortems.push(full);
  return full;
}

export function mergeRefs(...refs: (Refs | null | undefined)[]): Refs {
  const out: Refs = {};
  for (const r of refs) {
    if (!r) continue;
    for (const key of ['iso27001_2022', 'soc2', 'cis'] as const) {
      const v = r[key];
      if (v?.length) out[key] = [...new Set([...(out[key] ?? []), ...v])];
    }
  }
  return out;
}
