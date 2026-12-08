/**
 * Every infrastructure change goes through applyChange(). Stage 2 (IaC) and
 * Stage 3 (pipeline) plug in here via `source`; don't bypass it.
 */
import { produce } from 'immer';
import type { ContentPack, FieldDef, ResourceType } from '../content/schemas.ts';
import type {
  ChangeRecord,
  ChangeSource,
  ConfigChange,
  FieldValue,
  GameState,
  QueuedChange,
  ResourceInstance,
  Result,
} from './state.ts';
import { fail, ok } from './state.ts';
import { hours, hoursLeft, log, nextId } from './util.ts';

export interface ApplyOptions {
  /** Change approval ran for this change: give it a ticket and an approver. */
  approvedBy?: string | null;
  /** Not intended by the player (fat finger, attacker). */
  accidental?: boolean;
}

export function fieldDef(content: ContentPack, type: string, field: string): FieldDef | undefined {
  return content.resources[type]?.fields.find((f) => f.id === field);
}

export function formatValue(field: FieldDef | undefined, value: FieldValue | null): string {
  if (value === null) return '(none)';
  const opt = field?.options?.find((o) => o.value === value);
  if (opt) return opt.label;
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  return String(value);
}

export function defaultFields(type: ResourceType): Record<string, FieldValue> {
  return Object.fromEntries(type.fields.map((f) => [f.id, f.default]));
}

/** Validate a value against a field definition. Returns an error message or null. */
export function checkValue(field: FieldDef, value: FieldValue): string | null {
  switch (field.type) {
    case 'bool':
      return typeof value === 'boolean' ? null : `${field.label} must be on or off`;
    case 'int':
      if (typeof value !== 'number' || !Number.isInteger(value))
        return `${field.label} must be a whole number`;
      if (field.min !== undefined && value < field.min)
        return `${field.label} must be at least ${field.min}`;
      if (field.max !== undefined && value > field.max)
        return `${field.label} must be at most ${field.max}`;
      return null;
    case 'enum':
      return field.options?.some((o) => o.value === value)
        ? null
        : `"${String(value)}" is not an option for ${field.label}`;
  }
}

/**
 * Apply one change to a mutable state (an Immer draft or a fresh copy).
 * Writes change records to state.changes and the log. Returns the records.
 */
export function applyChange(
  state: GameState,
  content: ContentPack,
  change: ConfigChange,
  source: ChangeSource,
  opts: ApplyOptions = {},
): ChangeRecord[] {
  const approvedBy = opts.approvedBy ?? null;
  const ticketId = approvedBy ? nextId(state, 'CHG') : null;
  const accidental = opts.accidental ?? false;

  if (change.kind === 'create') {
    const type = content.resources[change.type];
    if (!type || state.resources[change.resourceId]) {
      log(
        state,
        'change_failed',
        `Could not create ${change.name}: it already exists or its type is unknown.`,
        undefined,
        true,
      );
      return [];
    }
    const inst: ResourceInstance = {
      id: change.resourceId,
      type: change.type,
      name: change.name,
      client: change.client ?? null,
      fields: { ...defaultFields(type), ...(change.fields ?? {}) },
      setWeek: Object.fromEntries(type.fields.map((f) => [f.id, state.week])),
    };
    state.resources[inst.id] = inst;
    state.resourceOrder.push(inst.id);
    const record: ChangeRecord = {
      id: nextId(state, 'rec'),
      week: state.week,
      resourceId: inst.id,
      resourceName: inst.name,
      field: '(created)',
      from: null,
      to: type.name,
      source,
      ticketId,
      approvedBy,
      accidental,
    };
    state.changes.push(record);
    log(state, 'change', `Created ${type.name.toLowerCase()} "${inst.name}".`, {
      changeId: record.id,
      resourceId: inst.id,
      source,
      ticketId,
    });
    return [record];
  }

  const r = state.resources[change.resourceId];
  const field = r ? fieldDef(content, r.type, change.field) : undefined;
  if (!r || !field) {
    log(
      state,
      'change_failed',
      `Change to ${change.resourceId}.${change.field} failed: no such resource or field.`,
      undefined,
      true,
    );
    return [];
  }
  const from = r.fields[change.field] ?? null;
  r.fields[change.field] = change.value;
  r.setWeek[change.field] = state.week;
  const record: ChangeRecord = {
    id: nextId(state, 'rec'),
    week: state.week,
    resourceId: r.id,
    resourceName: r.name,
    field: change.field,
    from,
    to: change.value,
    source,
    ticketId,
    approvedBy,
    accidental,
  };
  state.changes.push(record);
  log(
    state,
    accidental ? 'fat_finger' : 'change',
    `${r.name}: ${field.label} changed from ${formatValue(field, from)} to ${formatValue(field, change.value)}${ticketId ? ` (ticket ${ticketId})` : ''}.`,
    {
      changeId: record.id,
      resourceId: r.id,
      type: r.type,
      field: change.field,
      from,
      to: change.value,
      source,
      ticketId,
    },
  );
  return [record];
}

// ---------------------------------------------------------------------------
// Queueing (console changes are applied at the end of the week)
// ---------------------------------------------------------------------------

/** Processes that approve each change (cadence 'per_change'). */
export function approvalProcess(state: GameState, content: ContentPack) {
  for (const [id, p] of Object.entries(state.processes)) {
    if (p.cadence === 'per_change' && content.processes[id]) {
      const def = content.processes[id];
      const h = p.automated && def.automation ? def.automation.hours_per_run : def.manual_hours;
      return { id, def, hours: h };
    }
  }
  return null;
}

/** Value a field will have after pending changes, if any. */
export function pendingValue(
  state: GameState,
  resourceId: string,
  field: string,
): FieldValue | undefined {
  const q = state.pending.find(
    (p) =>
      p.change.kind === 'set' && p.change.resourceId === resourceId && p.change.field === field,
  );
  return q && q.change.kind === 'set' ? q.change.value : undefined;
}

/** Whether the player can create this resource type in the scenario (its console catalogue). */
export function creatable(content: ContentPack, scenarioId: string, typeId: string): boolean {
  const type = content.resources[typeId];
  if (!type || type.kind === 'account' || type.create_hours === undefined) return false;
  const catalogue = content.scenarios[scenarioId]?.catalogue;
  return !catalogue || catalogue.includes(typeId);
}

export function queueChange(
  state: GameState,
  content: ContentPack,
  change: ConfigChange,
): Result<GameState> {
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  const approval = approvalProcess(state, content);
  const approvalHours = approval?.hours ?? 0;

  if (change.kind === 'create') {
    const type = content.resources[change.type];
    if (!type) return fail(`Unknown resource type "${change.type}".`);
    if (!creatable(content, state.scenarioId, change.type))
      return fail(`You can't create new ${type.name.toLowerCase()} instances.`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(change.resourceId))
      return fail('Resource ids use lower case letters, digits and hyphens.');
    if (
      state.resources[change.resourceId] ||
      state.pending.some(
        (p) => p.change.kind === 'create' && p.change.resourceId === change.resourceId,
      )
    )
      return fail(`A resource called "${change.resourceId}" already exists.`);
    if (!change.name.trim()) return fail('Give the resource a name.');
    for (const [k, v] of Object.entries(change.fields ?? {})) {
      const f = type.fields.find((x) => x.id === k);
      if (!f) return fail(`${type.name} has no field "${k}".`);
      const err = checkValue(f, v);
      if (err) return fail(err);
    }
    if (change.client && !state.clients[change.client])
      return fail(`Unknown client "${change.client}".`);
    const total = (type.create_hours ?? 0) + approvalHours;
    if (total > hoursLeft(state))
      return fail(
        `Not enough engineer hours: this needs ${hours(total)}, you have ${hours(hoursLeft(state))} left this week.`,
      );
    return ok(
      produce(state, (d) => {
        d.pending.push({
          id: nextId(d, 'q'),
          change,
          hours: type.create_hours as number,
          approvalHours,
          approvalProcessId: approval?.id ?? null,
        });
        d.hoursSpent += total;
      }),
    );
  }

  const r = state.resources[change.resourceId];
  if (!r) return fail(`Unknown resource "${change.resourceId}".`);
  const field = fieldDef(content, r.type, change.field);
  if (!field) return fail(`${r.name} has no field "${change.field}".`);
  if (field.readonly) return fail(`${field.label} can't be changed directly.`);
  const err = checkValue(field, change.value);
  if (err) return fail(err);

  const existing = state.pending.find(
    (p) =>
      p.change.kind === 'set' && p.change.resourceId === r.id && p.change.field === change.field,
  );
  if (!existing && r.fields[change.field] === change.value)
    return fail('That is already the current value.');

  // Re-queueing the same field replaces the earlier pending change.
  const refund = existing ? existing.hours + existing.approvalHours : 0;
  const revertsToCurrent = r.fields[change.field] === change.value;
  const needed = revertsToCurrent ? 0 : field.change_hours + approvalHours;
  if (needed - refund > hoursLeft(state))
    return fail(
      `Not enough engineer hours: this needs ${hours(needed)}, you have ${hours(hoursLeft(state) + refund)} available.`,
    );

  return ok(
    produce(state, (d) => {
      if (existing) {
        d.pending = d.pending.filter((p) => p.id !== existing.id);
        d.hoursSpent -= refund;
      }
      if (!revertsToCurrent) {
        d.pending.push({
          id: nextId(d, 'q'),
          change,
          hours: field.change_hours,
          approvalHours,
          approvalProcessId: approval?.id ?? null,
        });
        d.hoursSpent += needed;
      }
    }),
  );
}

export function cancelChange(state: GameState, changeId: string): GameState {
  const q = state.pending.find((p) => p.id === changeId);
  if (!q) return state;
  return produce(state, (d) => {
    d.pending = d.pending.filter((p) => p.id !== changeId);
    d.hoursSpent -= q.hours + q.approvalHours;
  });
}

export function pendingHours(q: QueuedChange): number {
  return q.hours + q.approvalHours;
}
