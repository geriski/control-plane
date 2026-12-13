/**
 * Condition evaluator for the structured predicates in content (section 5.1).
 * Content is data, never code: nothing here evaluates strings.
 *
 * Path resolution (first segment):
 *   $.<field>               the current instance inside for_each (fields, then id/type/name/client/environment)
 *   $.<link>.<field>        follows a link field to the resource it connects to (any depth)
 *   resources.<id>.<field>  a resource instance field
 *   <resourceId>.<field>    shorthand, e.g. identity.mfa, settings.config_scanning
 *   week | cash | revenue_monthly | salaries_monthly | price_multiplier | capacity
 *   flags.<name>            scenario flags set by effects
 *   trust.<client>          client trust
 *   clients.<id>.signed     client attributes
 *   processes.<id>.cadence  process cadence / automated
 *   events.<id>.weeks_since weeks since the event arrived (0 in its arrival week), or null
 *   difficulty.<knob>       the player's difficulty tier for a knob (0 relaxed to 3 brutal)
 */
import type { LeafPredicate, Predicate, Scalar } from '../content/schemas.ts';
import type { Environment, GameState, ResourceInstance } from './state.ts';

export type EnvironmentScope = Environment | 'any';

/** The environment a resource belongs to (production unless created as test). */
export function envOf(r: ResourceInstance): Environment {
  return r.environment ?? 'production';
}

type Value = Scalar | undefined;

export function resolvePath(state: GameState, path: string, current?: ResourceInstance): Value {
  const [head, ...rest] = path.split('.');
  if (head === '$') {
    if (!current) return undefined;
    return walk(state, current, rest);
  }
  switch (head) {
    case 'week':
      return state.week;
    case 'cash':
      return state.cash;
    case 'revenue_monthly':
      return state.revenueMonthly;
    case 'salaries_monthly':
      return state.salariesMonthly;
    case 'price_multiplier':
      return state.priceMultiplier;
    case 'capacity':
      return state.capacityHours;
    case 'flags':
      return rest[0] === undefined ? undefined : state.flags[rest[0]];
    case 'trust':
      return rest[0] === undefined ? undefined : state.clients[rest[0]]?.trust;
    case 'clients': {
      const c = rest[0] === undefined ? undefined : state.clients[rest[0]];
      if (!c) return undefined;
      return rest[1] === 'signed' ? c.signed : rest[1] === 'trust' ? c.trust : undefined;
    }
    case 'processes': {
      const p = rest[0] === undefined ? undefined : state.processes[rest[0]];
      if (!p) return undefined;
      return rest[1] === 'cadence' ? p.cadence : rest[1] === 'automated' ? p.automated : undefined;
    }
    case 'difficulty':
      return rest[0] === undefined
        ? undefined
        : ((state.difficulty as Record<string, number> | undefined)?.[rest[0]] ?? 1);
    case 'events': {
      const item =
        rest[0] === undefined ? undefined : state.inbox.find((i) => i.eventId === rest[0]);
      if (rest[1] === 'arrived') return !!item;
      if (rest[1] === 'weeks_since') return item ? state.week - item.arrivedWeek : null;
      return undefined;
    }
    case 'resources': {
      const r = rest[0] === undefined ? undefined : state.resources[rest[0]];
      return r ? walk(state, r, rest.slice(1)) : undefined;
    }
    default: {
      const r = head === undefined ? undefined : state.resources[head];
      return r ? walk(state, r, rest) : undefined;
    }
  }
}

/**
 * Read keys[0] from r; when more keys follow, treat that value as a link to
 * another resource and keep going. A broken or empty link reads as undefined.
 */
function walk(state: GameState, r: ResourceInstance, keys: string[]): Value {
  let cur: ResourceInstance | undefined = r;
  for (let i = 0; i < keys.length - 1; i++) {
    const v = instanceValue(cur, keys[i]);
    cur = typeof v === 'string' && v ? state.resources[v] : undefined;
    if (!cur) return undefined;
  }
  return instanceValue(cur, keys[keys.length - 1]);
}

function instanceValue(r: ResourceInstance, key: string | undefined): Value {
  if (key === undefined) return undefined;
  if (key in r.fields) return r.fields[key];
  switch (key) {
    case 'id':
      return r.id;
    case 'type':
      return r.type;
    case 'name':
      return r.name;
    case 'client':
      return r.client;
    case 'environment':
      return envOf(r);
  }
  return undefined;
}

function norm(v: Value): Scalar {
  return v === undefined ? null : v;
}

function evalLeaf(p: LeafPredicate, v: Value): boolean {
  const value = norm(v);
  if (p.eq !== undefined) return value === p.eq;
  if (p.ne !== undefined) return value !== p.ne;
  if (p.in !== undefined) return p.in.includes(value);
  if (p.not_in !== undefined) return !p.not_in.includes(value);
  if (typeof value !== 'number') return false;
  if (p.gt !== undefined) return value > p.gt;
  if (p.gte !== undefined) return value >= p.gte;
  if (p.lt !== undefined) return value < p.lt;
  if (p.lte !== undefined) return value <= p.lte;
  return false;
}

/**
 * Instances of the given type(s), in stable order. Production only unless
 * asked otherwise, so rules written before test environments existed keep
 * meaning what they meant.
 */
export function instancesOf(
  state: GameState,
  type: string | string[],
  environment: EnvironmentScope = 'production',
): ResourceInstance[] {
  const types = Array.isArray(type) ? type : [type];
  return state.resourceOrder
    .map((id) => state.resources[id])
    .filter(
      (r): r is ResourceInstance =>
        !!r && types.includes(r.type) && (environment === 'any' || envOf(r) === environment),
    );
}

export function evaluate(pred: Predicate, state: GameState, current?: ResourceInstance): boolean {
  if ('path' in pred) return evalLeaf(pred, resolvePath(state, pred.path, current));
  if ('all' in pred) return pred.all.every((p) => evaluate(p, state, current));
  if ('any' in pred) return pred.any.some((p) => evaluate(p, state, current));
  if ('not' in pred) return !evaluate(pred.not, state, current);
  if ('always' in pred) return pred.always;
  if ('for_each' in pred) {
    const f = pred.for_each;
    const items = instancesOf(state, f.type, f.environment).filter(
      (r) => !f.where || evaluate(f.where, state, r),
    );
    if (f.require) return items.every((r) => evaluate(f.require as Predicate, state, r));
    if (f.require_any) return items.some((r) => evaluate(f.require_any as Predicate, state, r));
    return false;
  }
  if ('evidence_within' in pred) {
    const e = pred.evidence_within;
    const since = state.week - e.weeks;
    return state.evidence.some(
      (r) =>
        r.processId === e.process &&
        r.week > since &&
        r.week <= state.week &&
        (e.outcome === undefined || r.outcome === e.outcome),
    );
  }
  return false;
}

/**
 * For a for_each predicate, the instances that make it true (require_any)
 * or false (require). Used for post-mortem timelines.
 */
export function matchingInstances(pred: Predicate, state: GameState): ResourceInstance[] {
  if (!('for_each' in pred)) return [];
  const f = pred.for_each;
  const items = instancesOf(state, f.type, f.environment).filter(
    (r) => !f.where || evaluate(f.where, state, r),
  );
  if (f.require_any) return items.filter((r) => evaluate(f.require_any as Predicate, state, r));
  if (f.require) return items.filter((r) => !evaluate(f.require as Predicate, state, r));
  return [];
}

/** Every (type-or-resource, field) pair a predicate reads, for timelines. */
export function predicateFields(
  pred: Predicate | undefined,
  types: string[] = [],
): { scope: string; field: string; isType: boolean }[] {
  if (!pred) return [];
  if ('path' in pred) {
    const [head, ...rest] = pred.path.split('.');
    if (head === '$' && rest[0])
      return types.map((t) => ({ scope: t, field: rest[0] as string, isType: true }));
    if (head === 'resources' && rest[0] && rest[1])
      return [{ scope: rest[0], field: rest[1], isType: false }];
    if (head && rest[0] && !['flags', 'trust', 'clients', 'processes', 'events'].includes(head))
      return [{ scope: head, field: rest[0], isType: false }];
    return [];
  }
  if ('all' in pred) return pred.all.flatMap((p) => predicateFields(p, types));
  if ('any' in pred) return pred.any.flatMap((p) => predicateFields(p, types));
  if ('not' in pred) return predicateFields(pred.not, types);
  if ('for_each' in pred) {
    const t = [pred.for_each.type].flat();
    return [
      ...predicateFields(pred.for_each.where, t),
      ...predicateFields(pred.for_each.require, t),
      ...predicateFields(pred.for_each.require_any, t),
    ];
  }
  return [];
}

/**
 * Resources a predicate points at: resources named in leaf paths, plus the
 * instances that make each for_each true (require_any) or false (require).
 * Used to say "X was like this from the start" in post-mortems.
 */
export function implicatedResources(pred: Predicate | undefined, state: GameState): string[] {
  if (!pred) return [];
  const out = new Set<string>();
  const visit = (p: Predicate) => {
    if ('path' in p) {
      for (const f of predicateFields(p))
        if (!f.isType && state.resources[f.scope]) out.add(f.scope);
    } else if ('all' in p) p.all.forEach(visit);
    else if ('any' in p) p.any.forEach(visit);
    else if ('not' in p) visit(p.not);
    else if ('for_each' in p) for (const r of matchingInstances(p, state)) out.add(r.id);
  };
  visit(pred);
  return [...out];
}
