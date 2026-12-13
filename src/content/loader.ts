/**
 * Content loader. Pure: takes file paths + text, returns a validated
 * ContentPack or a list of readable errors naming the file and field.
 * Used by the app (via import.meta.glob) and by scripts/validate-content.ts.
 */
import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';
import {
  AuditSchema,
  AuditorSchema,
  ConceptSchema,
  EventSchema,
  ExerciseSchema,
  HintSchema,
  LevelSchema,
  OutsideSlotSchema,
  ProcessSchema,
  ReferenceSchema,
  ResourceTypeSchema,
  ScenarioSchema,
  ThreatSchema,
  type ContentPack,
  type Draw,
  type Effects,
  type Predicate,
} from './schemas.ts';

export interface ContentFile {
  /** Path relative to /content, e.g. "resources/bucket.yaml". */
  path: string;
  text: string;
}

export type LoadResult = { ok: true; pack: ContentPack } | { ok: false; errors: string[] };

const SCHEMAS = {
  resources: ResourceTypeSchema,
  processes: ProcessSchema,
  threats: ThreatSchema,
  events: EventSchema,
  audits: AuditSchema,
  auditors: AuditorSchema,
  scenarios: ScenarioSchema,
  levels: LevelSchema,
  outside_world: OutsideSlotSchema,
  hints: HintSchema,
  exercises: ExerciseSchema,
  concepts: ConceptSchema,
  reference: ReferenceSchema,
} as const;

type Folder = keyof typeof SCHEMAS;

function formatIssues(file: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const where = issue.path.length ? issue.path.join('.') : '(root)';
    return `content/${file}: ${where}: ${issue.message}`;
  });
}

export function loadContent(files: ContentFile[]): LoadResult {
  const errors: string[] = [];
  const pack: ContentPack = {
    resources: {},
    processes: {},
    threats: {},
    events: {},
    audits: {},
    auditors: {},
    scenarios: {},
    levels: {},
    outside_world: {},
    hints: {},
    exercises: {},
    concepts: {},
    reference: {},
    docs: {},
  };

  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const [folder, ...rest] = file.path.split('/');
    const name = rest.join('/');
    if (folder === 'docs') {
      if (name.endsWith('.md')) pack.docs[name.replace(/\.md$/, '')] = file.text;
      continue;
    }
    if (!folder || !(folder in SCHEMAS)) {
      if (file.path.endsWith('.yaml') || file.path.endsWith('.yml'))
        errors.push(`content/${file.path}: unknown content folder "${folder ?? ''}"`);
      continue;
    }
    let raw: unknown;
    try {
      raw = parseYaml(file.text);
    } catch (e) {
      errors.push(`content/${file.path}: YAML syntax error: ${(e as Error).message}`);
      continue;
    }
    const schema = SCHEMAS[folder as Folder];
    const result = schema.safeParse(raw);
    if (!result.success) {
      errors.push(...formatIssues(file.path, result.error));
      continue;
    }
    const item = result.data as { id: string };
    const bucket = pack[folder as Folder] as Record<string, unknown>;
    if (bucket[item.id]) {
      errors.push(`content/${file.path}: id: duplicate ${folder} id "${item.id}"`);
      continue;
    }
    const expected = name.replace(/\.ya?ml$/, '');
    if (expected !== item.id)
      errors.push(`content/${file.path}: id: id "${item.id}" should match the file name "${expected}"`);
    bucket[item.id] = item;
  }

  errors.push(...crossCheck(pack));
  if (!errors.length) errors.push(...expandScenarios(pack));
  return errors.length ? { ok: false, errors } : { ok: true, pack };
}

/** Check that ids referenced between files exist. */
export function crossCheck(pack: ContentPack): string[] {
  const errors: string[] = [];
  const err = (file: string, field: string, msg: string) =>
    errors.push(`content/${file}: ${field}: ${msg}`);

  const typeIds = new Set(Object.keys(pack.resources));
  const checkTypes = (file: string, field: string, pred: Predicate | undefined) => {
    for (const t of predicateTypes(pred)) {
      if (!typeIds.has(t)) err(file, field, `unknown resource type "${t}"`);
    }
    for (const p of predicateProcesses(pred)) {
      if (!pack.processes[p]) err(file, field, `unknown process "${p}"`);
    }
  };

  const checkEffects = (file: string, field: string, effects: Effects | undefined) => {
    for (const u of effects?.update_fields ?? []) {
      for (const t of [u.type].flat()) {
        const type = pack.resources[t];
        if (!type) err(file, field, `unknown resource type "${t}"`);
        else if (!type.fields.some((x) => x.id === u.field))
          err(file, field, `type "${t}" has no field "${u.field}"`);
      }
      checkTypes(file, field, u.where);
    }
  };

  for (const r of Object.values(pack.resources)) {
    for (const f of r.fields) {
      if (f.type === 'link' && f.target && !pack.resources[f.target])
        err(`resources/${r.id}.yaml`, `fields.${f.id}.target`, `unknown resource type "${f.target}"`);
      for (const d of [f.decays ?? []].flat())
        checkTypes(`resources/${r.id}.yaml`, `fields.${f.id}.decays`, d.when);
      for (const o of f.options ?? []) {
        if (o.adds_process && !pack.processes[o.adds_process])
          err(`resources/${r.id}.yaml`, `fields.${f.id}`, `unknown process "${o.adds_process}"`);
      }
    }
  }
  for (const p of Object.values(pack.processes)) {
    checkTypes(`processes/${p.id}.yaml`, 'outcome.exception_when', p.outcome.exception_when);
    for (const e of p.run_effects ?? []) {
      const t = pack.resources[e.type];
      if (!t) err(`processes/${p.id}.yaml`, 'run_effects', `unknown resource type "${e.type}"`);
      else if (!t.fields.some((f) => f.id === e.field))
        err(`processes/${p.id}.yaml`, 'run_effects', `type "${e.type}" has no field "${e.field}"`);
    }
  }
  for (const t of Object.values(pack.threats)) {
    checkTypes(`threats/${t.id}.yaml`, 'exposed_when', t.exposed_when);
    checkEffects(`threats/${t.id}.yaml`, 'consequences', t.consequences);
    t.modifiers.forEach((m, i) => checkTypes(`threats/${t.id}.yaml`, `modifiers.${i}.when`, m.when));
  }
  for (const e of Object.values(pack.events)) {
    checkTypes(`events/${e.id}.yaml`, 'when', e.when);
    checkEffects(`events/${e.id}.yaml`, 'on_arrive', e.on_arrive);
    for (const c of e.choices) {
      checkEffects(`events/${e.id}.yaml`, `choices.${c.id}.effects`, c.effects);
      if (c.creates_task && 'done_when' in c.creates_task)
        checkTypes(`events/${e.id}.yaml`, `choices.${c.id}.creates_task`, c.creates_task.done_when);
    }
    for (const c of e.checks ?? []) {
      checkTypes(`events/${e.id}.yaml`, `checks.${c.id}`, c.passes_when);
      checkTypes(`events/${e.id}.yaml`, `checks.${c.id}.applies_when`, c.applies_when);
      checkEffects(`events/${e.id}.yaml`, `checks.${c.id}.on_fail`, c.on_fail);
    }
  }
  for (const a of Object.values(pack.audits)) {
    if (!pack.auditors[a.auditor]) err(`audits/${a.id}.yaml`, 'auditor', `unknown auditor "${a.auditor}"`);
    a.tests.forEach((t, i) => {
      checkTypes(`audits/${a.id}.yaml`, `tests.${i}.include_when`, t.include_when);
      if (t.type === 'config_inspection') checkTypes(`audits/${a.id}.yaml`, `tests.${i}.check`, t.check);
      else if (t.type === 'periodic_evidence' && !pack.processes[t.control])
        err(`audits/${a.id}.yaml`, `tests.${i}.control`, `unknown process "${t.control}"`);
    });
  }
  for (const sc of Object.values(pack.scenarios))
    for (const c of sc.clients)
      for (const o of c.obligations)
        checkTypes(`scenarios/${sc.id}.yaml`, `clients.${c.id}.obligations.${o.id}`, o.holds_when);
  for (const h of Object.values(pack.hints)) {
    checkTypes(`hints/${h.id}.yaml`, 'when', h.when);
    for (const sc of h.scenarios ?? [])
      if (!pack.scenarios[sc]) err(`hints/${h.id}.yaml`, 'scenarios', `unknown scenario "${sc}"`);
  }
  for (const x of Object.values(pack.exercises)) {
    checkTypes(`exercises/${x.id}.yaml`, 'available_when', x.available_when);
    checkTypes(`exercises/${x.id}.yaml`, 'offered_when', x.offered_when);
    for (const c of x.checks) {
      checkTypes(`exercises/${x.id}.yaml`, `checks.${c.id}`, c.passes_when);
      checkTypes(`exercises/${x.id}.yaml`, `checks.${c.id}.applies_when`, c.applies_when);
    }
    const made = new Map(x.creates.map((c) => [c.id, c.type]));
    for (const c of x.creates) {
      const file = `exercises/${x.id}.yaml`;
      const type = pack.resources[c.type];
      if (!type) {
        err(file, `creates.${c.id}.type`, `unknown resource type "${c.type}"`);
        continue;
      }
      for (const [k, v] of Object.entries(c.fields)) {
        const f = type.fields.find((y) => y.id === k);
        if (!f) err(file, `creates.${c.id}.fields.${k}`, `type "${c.type}" has no field "${k}"`);
        else if (f.type === 'enum' && !f.options?.some((o) => o.value === v))
          err(file, `creates.${c.id}.fields.${k}`, `"${String(v)}" is not an option`);
        else if (f.type === 'link' && v !== '' && made.get(String(v)) !== f.target)
          err(file, `creates.${c.id}.fields.${k}`, `"${String(v)}" is not a ${f.target ?? '?'} this exercise creates`);
      }
    }
  }
  for (const c of Object.values(pack.concepts)) {
    const file = `concepts/${c.id}.yaml`;
    const t = c.triggers;
    for (const e of t.events) if (!pack.events[e]) err(file, 'triggers.events', `unknown event "${e}"`);
    for (const x of t.threats) if (!pack.threats[x]) err(file, 'triggers.threats', `unknown threat "${x}"`);
    for (const r of t.resources) if (!pack.resources[r]) err(file, 'triggers.resources', `unknown resource type "${r}"`);
    checkTypes(file, 'triggers.when', t.when);
    const any =
      t.events.length || t.threats.length || t.resources.length || t.first_change || t.accidental_change || t.audit || t.when;
    if (!any) err(file, 'triggers', 'a concept needs at least one trigger');
  }
  const levelNumbers = new Map<number, string>();
  const unlockedAt = new Map<string, number>();
  for (const l of Object.values(pack.levels)) {
    const file = `levels/${l.id}.yaml`;
    if (levelNumbers.has(l.number))
      err(file, 'number', `level ${l.number} is also defined in levels/${levelNumbers.get(l.number)}.yaml`);
    levelNumbers.set(l.number, l.id);
    if (l.weeks.min > l.weeks.max) err(file, 'weeks', 'min is larger than max');
    const u = l.unlocks;
    const kinds = [
      ['resources', u.resources, pack.resources],
      ['processes', u.processes, pack.processes],
      ['threats', u.threats, pack.threats],
      ['events', u.events, pack.events],
      ['outside_slots', u.outside_slots, pack.outside_world],
    ] as const;
    for (const [kind, ids, known] of kinds) {
      for (const x of ids) {
        if (!(known as Record<string, unknown>)[x]) err(file, `unlocks.${kind}`, `unknown id "${x}"`);
        const key = `${kind}:${x}`;
        if (unlockedAt.has(key))
          err(file, `unlocks.${kind}`, `"${x}" is already unlocked at level ${unlockedAt.get(key)}`);
        unlockedAt.set(key, l.number);
      }
    }
  }
  const nums = [...levelNumbers.keys()].sort((a, b) => a - b);
  nums.forEach((n, i) => {
    if (n !== i + 1) err('levels', 'number', `levels must run 1, 2, 3… with no gaps (missing ${i + 1})`);
  });
  for (const o of Object.values(pack.outside_world)) {
    o.draws.forEach((d, i) => {
      for (const opt of d.options)
        checkEffects(`outside_world/${o.id}.yaml`, `draws.${i}.${opt.flag}`, opt.effects);
    });
  }

  for (const s of Object.values(pack.scenarios)) {
    const file = `scenarios/${s.id}.yaml`;
    const level = [...Object.values(pack.levels)].find((l) => l.number === s.level);
    if (!level) err(file, 'level', `no level ${s.level} in content/levels`);
    else if (s.weeks < level.weeks.min || s.weeks > level.weeks.max)
      err(file, 'weeks', `level ${s.level} runs ${level.weeks.min}–${level.weeks.max} weeks, not ${s.weeks}`);
    const resIds = new Set<string>();
    const clientIds = new Set(s.clients.map((c) => c.id));
    s.resources.forEach((r, i) => {
      if (resIds.has(r.id)) err(file, `resources.${i}.id`, `duplicate resource id "${r.id}"`);
      resIds.add(r.id);
      const type = pack.resources[r.type];
      if (!type) return err(file, `resources.${i}.type`, `unknown resource type "${r.type}"`);
      for (const [k, v] of Object.entries(r.fields)) {
        const f = type.fields.find((x) => x.id === k);
        if (!f) err(file, `resources.${i}.fields.${k}`, `type "${r.type}" has no field "${k}"`);
        else if (f.type === 'enum' && !f.options?.some((o) => o.value === v))
          err(file, `resources.${i}.fields.${k}`, `"${String(v)}" is not an option`);
        else if (
          f.type === 'link' &&
          v &&
          s.resources.find((x) => x.id === v)?.type !== f.target
        )
          err(file, `resources.${i}.fields.${k}`, `"${String(v)}" is not a ${f.target ?? '?'} in this scenario`);
      }
      if (r.client && !clientIds.has(r.client))
        err(file, `resources.${i}.client`, `unknown client "${r.client}"`);
    });
    for (const t of Object.values(pack.resources)) {
      if (t.kind === 'account' && s.resources.filter((r) => r.type === t.id).length > 1)
        err(file, 'resources', `account type "${t.id}" can only have one instance`);
    }
    for (const t of s.catalogue ?? [])
      if (!pack.resources[t]) err(file, 'catalogue', `unknown resource type "${t}"`);
    s.draws.forEach((d, i) => {
      for (const o of d.options) checkEffects(file, `draws.${i}.${o.flag}`, o.effects);
    });
    for (const p of Object.keys(s.processes))
      if (!pack.processes[p]) err(file, `processes.${p}`, `unknown process "${p}"`);
    for (const e of s.events) if (!pack.events[e]) err(file, 'events', `unknown event "${e}"`);
    for (const t of s.threats) if (!pack.threats[t]) err(file, 'threats', `unknown threat "${t}"`);
    if (s.audit && !pack.audits[s.audit]) err(file, 'audit', `unknown audit "${s.audit}"`);
    if (s.interim_audit) {
      const ia = pack.audits[s.interim_audit.audit];
      if (!ia) err(file, 'interim_audit.audit', `unknown audit "${s.interim_audit.audit}"`);
      else if (ia.fieldwork_week >= s.weeks)
        err(file, 'interim_audit.audit', `its fieldwork (week ${ia.fieldwork_week}) must come before the last week`);
    }
    for (const d of s.documents) if (pack.docs[d.id] === undefined) err(file, 'documents', `missing docs/${d.id}.md`);
    if (s.clients.filter((c) => c.main).length !== 1) err(file, 'clients', 'exactly one client must be main');
    s.fat_fingers.forEach((f, i) => {
      if (!pack.resources[f.type]) err(file, `fat_fingers.${i}.type`, `unknown resource type "${f.type}"`);
    });
  }
  return errors;
}

/** The levels at or below `level`, lowest first. */
export function levelsUpTo(pack: ContentPack, level: number) {
  return Object.values(pack.levels)
    .filter((l) => l.number <= level)
    .sort((a, b) => a.number - b.number);
}

/**
 * Turn each scenario's level into concrete lists. After this, a scenario's
 * catalogue, processes, threats, events and draws hold everything it uses:
 * the shared items its level unlocks (minus its excludes), then its own extras.
 * The engine only ever reads the expanded lists.
 */
export function expandScenarios(pack: ContentPack): string[] {
  const errors: string[] = [];
  for (const s of Object.values(pack.scenarios)) {
    const file = `scenarios/${s.id}.yaml`;
    const levels = levelsUpTo(pack, s.level);
    const ex = s.exclude;
    const shared = (pick: (l: (typeof levels)[number]) => string[], skip: string[] = []) =>
      levels.flatMap(pick).filter((x) => !skip.includes(x));
    const merge = (a: string[], b: string[]) => [...new Set([...a, ...b])];

    for (const [kind, list] of Object.entries(ex)) {
      const unlocked = levels.flatMap((l) => l.unlocks[kind as keyof typeof l.unlocks]);
      for (const x of list ?? [])
        if (!unlocked.includes(x))
          errors.push(`content/${file}: exclude.${kind}: "${x}" is not unlocked at level ${s.level}`);
    }

    s.catalogue = merge(shared((l) => l.unlocks.resources, ex.resources), s.catalogue);
    s.threats = merge(shared((l) => l.unlocks.threats, ex.threats), s.threats);
    s.events = merge(s.events, shared((l) => l.unlocks.events, ex.events));
    const processes: Record<string, (typeof s.processes)[string]> = {};
    for (const p of shared((l) => l.unlocks.processes, ex.processes)) processes[p] = 'none';
    s.processes = { ...processes, ...s.processes };

    const slotDraws: Draw[] = [];
    for (const slotId of shared((l) => l.unlocks.outside_slots, ex.outside_slots)) {
      for (const d of pack.outside_world[slotId]!.draws) {
        const options = d.options.filter((o) => (o.min_level ?? 1) <= s.level);
        if (options.length < d.pick) {
          errors.push(`content/${file}: outside_world/${slotId}: draw "${d.id}" has too few options at level ${s.level}`);
          continue;
        }
        slotDraws.push({ ...d, options, outside_slot: slotId });
      }
    }
    const own = new Set(s.draws.map((d) => d.id));
    for (const d of slotDraws)
      if (own.has(d.id)) errors.push(`content/${file}: draws: "${d.id}" is already a shared outside-world draw`);
    s.draws = [...s.draws, ...slotDraws];
  }
  return errors;
}

function walk(pred: Predicate | undefined, visit: (p: Predicate) => void) {
  if (!pred) return;
  visit(pred);
  if ('all' in pred) pred.all.forEach((p) => walk(p, visit));
  else if ('any' in pred) pred.any.forEach((p) => walk(p, visit));
  else if ('not' in pred) walk(pred.not, visit);
  else if ('for_each' in pred) {
    walk(pred.for_each.where, visit);
    walk(pred.for_each.require, visit);
    walk(pred.for_each.require_any, visit);
  }
}

export function predicateTypes(pred: Predicate | undefined): string[] {
  const out: string[] = [];
  walk(pred, (p) => {
    if ('for_each' in p) out.push(...[p.for_each.type].flat());
  });
  return out;
}

function predicateProcesses(pred: Predicate | undefined): string[] {
  const out: string[] = [];
  walk(pred, (p) => {
    if ('evidence_within' in p) out.push(p.evidence_within.process);
  });
  return out;
}
