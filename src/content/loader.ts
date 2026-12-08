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
  EventSchema,
  ProcessSchema,
  ResourceTypeSchema,
  ScenarioSchema,
  ThreatSchema,
  type ContentPack,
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
  for (const s of Object.values(pack.scenarios)) {
    const file = `scenarios/${s.id}.yaml`;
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
    for (const d of s.documents) if (pack.docs[d.id] === undefined) err(file, 'documents', `missing docs/${d.id}.md`);
    if (s.clients.filter((c) => c.main).length !== 1) err(file, 'clients', 'exactly one client must be main');
    s.fat_fingers.forEach((f, i) => {
      if (!pack.resources[f.type]) err(file, `fat_fingers.${i}.type`, `unknown resource type "${f.type}"`);
    });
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
