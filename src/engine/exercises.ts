/**
 * One-time exercises. Each costs engineer hours in the week it runs and gives
 * back a report on how things stand that week: which settings leave a door
 * open, which attacks are most likely, what an assessment would find missing,
 * whether a colleague's hint is sound. Reports never lie (unlike some hints
 * further up the ladder), they go stale as things change, and they leave no
 * evidence: an exercise is not a control. Findings are worked out from the
 * state alone, so running one never shifts any dice.
 */
import { produce } from 'immer';
import type { Audit, AuditTest, ContentPack, Exercise } from '../content/schemas.ts';
import { controlName, isExcluded, isIso, testIncluded } from './audit.ts';
import { approvalProcess, defaultFields, fieldDef, formatValue } from './changes.ts';
import {
  hasObligations,
  identifyObligations,
  obligationStatus,
  recordObligationChecks,
  unreviewedClients,
} from './clients.ts';
import { castName, hintPolicy } from './hints.ts';
import { evaluate, implicatedResources, predicateFields } from './predicates.ts';
import { periodIndex, periodRange } from './processes.ts';
import { threatOdds } from './threats.ts';
import { fail, ok } from './state.ts';
import type { ExerciseFinding, ExerciseReport, FieldValue, GameState, Result } from './state.ts';
import { hours, hoursLeft, log, nextId } from './util.ts';

export interface ExerciseStatus {
  id: string;
  exercise: Exercise;
  /** Whether it can be run right now (enough hours aside). */
  available: boolean;
  /** Why not, when it can't. */
  reason: string | null;
  /** The report from the last time it ran, if it has. */
  report: ExerciseReport | null;
}

/** The assessment a delivery status check looks at: the interim one if still to come, else the final one. */
export function nextAssessment(state: GameState, content: ContentPack): Audit | undefined {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return undefined;
  const interim = scenario.interim_audit && content.audits[scenario.interim_audit.audit];
  if (interim && !state.flags.interim_audit_done) return interim;
  return scenario.audit ? content.audits[scenario.audit] : undefined;
}

/** Every exercise this scenario's level offers, and whether each can run now. */
export function exerciseStatuses(state: GameState, content: ContentPack): ExerciseStatus[] {
  const level = content.scenarios[state.scenarioId]?.level ?? 1;
  return Object.values(content.exercises)
    .filter((x) => level >= x.min_level && (!x.offered_when || evaluate(x.offered_when, state)))
    .sort((a, b) => a.hours - b.hours || a.name.localeCompare(b.name))
    .map((x) => {
      const reports = (state.exercises ?? []).filter((r) => r.exerciseId === x.id);
      const report = reports[reports.length - 1] ?? null;
      const reason = blocker(state, content, x);
      return { id: x.id, exercise: x, available: reason === null, reason, report };
    });
}

function blocker(state: GameState, content: ContentPack, x: Exercise): string | null {
  if (state.phase !== 'playing') return 'Only between assessments.';
  const ran = (state.exercises ?? []).filter((r) => r.exerciseId === x.id);
  if (x.kind === 'delivery_status') {
    const audit = nextAssessment(state, content);
    if (!audit || state.week < audit.announce_week) return 'Once an assessment is announced.';
    if (ran.some((r) => r.auditId === audit.id)) return 'Already run for this assessment.';
  } else if (x.kind === 'contract_review') {
    if (!unreviewedClients(state, content).length)
      return hasObligations(content, state.scenarioId)
        ? "Every signed client's contract has been reviewed."
        : 'No client contracts with obligations in this scenario.';
  } else if (ran.length) return 'Already run in this run.';
  if (x.kind === 'hint_check' && !(state.hints ?? []).length)
    return 'Once a colleague has given a hint.';
  if (x.available_when && !evaluate(x.available_when, state)) return 'Not available yet.';
  for (const c of x.creates) {
    const taken =
      state.resources[c.id] ||
      state.pending.some((p) => p.change.kind === 'create' && p.change.resourceId === c.id);
    if (taken) return `Something called ${c.id} already exists.`;
  }
  return null;
}

/**
 * Run an exercise: spend its hours this week and store its report.
 * A hint check needs `hintId`, one of the hints given so far.
 */
export function runExercise(
  state: GameState,
  content: ContentPack,
  exerciseId: string,
  opts: { hintId?: string; clientId?: string } = {},
): Result<GameState> {
  const x = content.exercises[exerciseId];
  const level = content.scenarios[state.scenarioId]?.level ?? 1;
  if (!x || level < x.min_level || (x.offered_when && !evaluate(x.offered_when, state)))
    return fail(`Unknown exercise "${exerciseId}".`);
  const why = blocker(state, content, x);
  if (why) return fail(`${x.name}: ${why}`);
  if (x.hours > hoursLeft(state))
    return fail(
      `${x.name} takes ${hours(x.hours)}; you have ${hours(hoursLeft(state))} left this week.`,
    );
  if (x.kind === 'hint_check' && !(state.hints ?? []).some((h) => h.hintId === opts.hintId))
    return fail('Pick one of the hints you were given.');
  if (
    x.kind === 'contract_review' &&
    !unreviewedClients(state, content).includes(opts.clientId ?? '')
  )
    return fail('Pick a signed client whose contract has not been reviewed.');
  return ok(
    produce(state, (d) => {
      const reasons = hintPolicy(content, d.scenarioId).reasons;
      const report: ExerciseReport = {
        exerciseId: x.id,
        week: d.week,
        from: castName(content, d.scenarioId, x.from),
        findings: findingsFor(d, content, x, reasons, opts.hintId, opts.clientId),
      };
      if (x.kind === 'contract_review') {
        report.clientId = opts.clientId;
        identifyObligations(d, content, opts.clientId!, 'review');
      }
      if (x.kind === 'delivery_status') recordObligationChecks(d, content);
      if (x.kind === 'delivery_status') report.auditId = nextAssessment(d, content)?.id;
      if (x.kind === 'hint_check') report.hintId = opts.hintId;
      d.hoursSpent += x.hours;
      if (x.kind === 'provision') {
        // Queued like console creations: applied (and ticketed, if change
        // approval is on) at the end of the week. The exercise's hours cover the work.
        const approval = approvalProcess(d, content);
        for (const c of x.creates)
          d.pending.push({
            id: nextId(d, 'q'),
            change: {
              kind: 'create',
              type: c.type,
              resourceId: c.id,
              name: c.id,
              environment: c.environment,
              fields: Object.fromEntries(
                Object.entries(c.fields).filter((e): e is [string, FieldValue] => e[1] !== null),
              ),
            },
            hours: 0,
            approvalHours: 0,
            approvalProcessId: approval?.id ?? null,
          });
      }
      (d.exercises ??= []).push(report);
      log(
        d,
        'exercise',
        `${report.from} ran ${x.name.toLowerCase()} (${hours(x.hours)}): ${report.findings.length || 'nothing'} to flag.`,
        { exerciseId: x.id, findings: report.findings.length },
      );
    }),
  );
}

function findingsFor(
  state: GameState,
  content: ContentPack,
  x: Exercise,
  reasons: boolean,
  hintId: string | undefined,
  clientId: string | undefined,
): ExerciseFinding[] {
  const out = (() => {
    switch (x.kind) {
      case 'config_exposure':
        return configExposure(state, content);
      case 'threat_briefing':
        return threatBriefing(state, content);
      case 'delivery_status':
        return deliveryStatus(state, content);
      case 'hint_check':
        return hintCheck(content, hintId);
      case 'contract_review':
        return contractReview(state, content, clientId!);
      case 'provision':
        return provisionReport(content, x);
      case 'checklist':
        return x.checks
          .filter(
            (c) =>
              (!c.applies_when || evaluate(c.applies_when, state)) &&
              !evaluate(c.passes_when, state),
          )
          .map((c) => ({ text: c.finding, why: c.why }));
    }
  })();
  // A second opinion on a hint is all reasoning; elsewhere the why fades with the level.
  if (reasons || x.kind === 'hint_check') return out;
  return out.map(({ text }) => ({ text }));
}

/** One client's obligations, each with whether it is met today, plus the clauses that need no work. */
function contractReview(
  state: GameState,
  content: ContentPack,
  clientId: string,
): ExerciseFinding[] {
  const client = content.scenarios[state.scenarioId]?.clients.find((c) => c.id === clientId);
  if (!client) return [];
  const status = obligationStatus(state, content).filter((o) => o.clientId === clientId);
  return [
    ...client.obligations.map((o) => {
      const holds = status.find((s) => s.id === o.id)?.holds ?? false;
      const starts = o.from_week > state.week ? ` Applies from week ${o.from_week}.` : '';
      return {
        text: `${o.label}: ${holds ? 'met today' : 'not met today'}.${starts}`,
        why:
          o.why ??
          'Each week it is broken costs that client trust, whether or not you know about it.',
      };
    }),
    ...client.review_notes.map((n) => ({ text: n })),
  ];
}

/** What a provision exercise builds, with the settings that matter, so the player can check them. */
function provisionReport(content: ContentPack, x: Exercise): ExerciseFinding[] {
  return x.creates.map((c) => {
    const type = content.resources[c.type];
    const fields = defaultFields(type!, c.environment);
    for (const [k, v] of Object.entries(c.fields)) if (v !== null) fields[k] = v;
    const shown = (type?.fields ?? [])
      .filter(
        (f) =>
          !f.readonly && (f.type === 'link' || f.id in c.fields || f.only_in === c.environment),
      )
      .map((f) => `${f.label}: ${formatValue(f, fields[f.id] ?? null)}`);
    const env = c.environment === 'test' ? 'test ' : '';
    return {
      text: `${c.id} (${env}${type?.name.toLowerCase() ?? c.type}). ${shown.join('; ')}.`,
    };
  });
}

/** Resources whose current settings leave an attack possible, by setting, without the odds. */
function configExposure(state: GameState, content: ContentPack): ExerciseFinding[] {
  const scenario = content.scenarios[state.scenarioId]!;
  const out: ExerciseFinding[] = [];
  const seen = new Set<string>();
  for (const tid of scenario.threats) {
    const threat = content.threats[tid];
    if (!threat || !evaluate(threat.exposed_when, state)) continue;
    const fields = predicateFields(threat.exposed_when);
    const parts: string[] = [];
    for (const rid of implicatedResources(threat.exposed_when, state)) {
      const r = state.resources[rid];
      if (!r) continue;
      const settings: string[] = [];
      for (const f of fields) {
        if (f.isType ? f.scope !== r.type : f.scope !== r.id) continue;
        const def = fieldDef(content, r.type, f.field);
        const value = r.fields[f.field];
        if (!def || value === undefined) continue;
        const setting = `${def.label} is ${formatValue(def, value)}`;
        if (!settings.includes(setting)) settings.push(setting);
      }
      if (settings.length) parts.push(`${r.name}: ${settings.join(', ')}`);
    }
    if (!parts.length) continue;
    const text = `${parts.join('; ')}. This leaves the door open to: ${threat.name.toLowerCase()}.`;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push({ text, why: threat.postmortem.prevention.trim() });
  }
  return out;
}

/** Odds as a band, never the number. */
export function oddsBand(chance: number): 'low' | 'medium' | 'high' {
  if (chance < 0.03) return 'low';
  if (chance < 0.08) return 'medium';
  return 'high';
}

/** The three most likely attacks you are exposed to right now. */
function threatBriefing(state: GameState, content: ContentPack): ExerciseFinding[] {
  const scenario = content.scenarios[state.scenarioId]!;
  return scenario.threats
    .flatMap((tid) => {
      const threat = content.threats[tid];
      const ts = state.threats[tid];
      if (!threat || !ts || ts.fires >= threat.max_fires) return [];
      if (!evaluate(threat.exposed_when, state)) return [];
      return [{ threat, odds: threatOdds(threat, state) }];
    })
    .filter((t) => t.odds.chance > 0)
    .sort((a, b) => b.odds.chance - a.odds.chance || a.threat.id.localeCompare(b.threat.id))
    .slice(0, 3)
    .map(({ threat, odds }) => {
      const helping = odds.applied.filter((m) => m.multiply < 1).map((m) => m.label);
      return {
        text: `${threat.name}: ${oddsBand(odds.chance)} chance each week.`,
        why: helping.length
          ? `Already helping: ${helping.join('; ')}.`
          : 'Nothing is lowering the odds yet.',
      };
    });
}

const PERIODIC_WHY =
  'The auditor picks periods to sample. A period with no record, or only an exception, is an exception if it is picked.';

const NOT_RUNNING_WHY =
  'Nothing is missing yet, but every period it does not run leaves a gap the assessment can find.';

/** What the next assessment would find missing, plus open tasks and client obligations. */
function deliveryStatus(state: GameState, content: ContentPack): ExerciseFinding[] {
  const audit = nextAssessment(state, content);
  const out: ExerciseFinding[] = [];
  if (audit) {
    audit.tests.forEach((test) => {
      if (!testIncluded(test, state) || (isIso(audit) && isExcluded(test, state))) return;
      const f = testGap(state, content, audit, test);
      if (f) out.push(f);
    });
  }
  for (const t of state.tasks) {
    if (t.status !== 'open') continue;
    const left = t.deadlineWeek - state.week;
    out.push({
      text: `Open task "${t.title}": due by week ${t.deadlineWeek} (${left <= 0 ? 'this week' : `${left} week${left === 1 ? '' : 's'} left`}).`,
      why: t.prevention ?? 'A missed deadline has consequences of its own.',
    });
  }
  const known = state.obligations ?? {};
  for (const o of obligationStatus(state, content)) {
    if (o.holds || !state.clients[o.clientId]?.signed || !known[`${o.clientId}.${o.id}`]) continue;
    out.push(
      o.active
        ? {
            text: `${o.client}: "${o.label}" is broken now.`,
            why: o.why ?? 'It costs that client trust every week.',
          }
        : {
            text: `${o.client}: "${o.label}" would be broken if it were checked today.`,
            why: o.why ?? 'Once it starts being checked, it costs that client trust every week.',
          },
    );
  }
  for (const id of unreviewedClients(state, content)) {
    const name = content.scenarios[state.scenarioId]!.clients.find((c) => c.id === id)!.name;
    out.push({
      text: `${name}'s contract has not been reviewed, so its obligations are not on the register.`,
      why: 'An obligation you have not found still costs trust every week it is broken. The client only tells you once it has gone on for a while.',
    });
  }
  return out;
}

function testGap(
  state: GameState,
  content: ContentPack,
  audit: Audit,
  test: AuditTest,
): ExerciseFinding | null {
  const name = controlName(content, test);
  if (test.type === 'config_inspection')
    return evaluate(test.check, state)
      ? null
      : {
          text: `${name} would fail inspection today.`,
          why: test.why ?? 'The auditor checks the configuration on the day.',
        };
  if (test.type === 'population_sample') {
    const changes = state.changes.filter(
      (c) => c.week >= audit.period.from_week && c.week <= audit.period.to_week && !c.accidental,
    );
    const missing = changes.filter(
      (c) => !state.evidence.some((e) => e.processId === test.control && e.changeId === c.id),
    );
    if (!missing.length) return null;
    return {
      text: `${name}: ${missing.length} of ${changes.length} change${changes.length === 1 ? '' : 's'} in the period so far ha${missing.length === 1 ? 's' : 've'} no recorded approval.`,
      why: 'The auditor samples changes. One without a ticket and an approval is an exception.',
    };
  }
  // Periodic evidence: each period of the cadence that has ended inside the audit period.
  const cadence = test.required_cadence;
  const first = periodIndex(cadence, audit.period.from_week)!;
  const last = periodIndex(cadence, Math.min(audit.period.to_week, state.week - 1));
  const missing: string[] = [];
  const failed: string[] = [];
  for (let i = first; last !== null && i <= last; i++) {
    const r = periodRange(cadence, i);
    if (r.to >= state.week && state.week <= audit.period.to_week) continue; // still running
    const from = Math.max(r.from, audit.period.from_week);
    const to = Math.min(r.to, audit.period.to_week);
    const recs = state.evidence.filter(
      (e) =>
        e.processId === test.control && e.changeId === undefined && e.week >= from && e.week <= to,
    );
    const label = from === to ? `week ${from}` : `weeks ${from}–${to}`;
    if (!recs.length) missing.push(label);
    else if (!recs.some((e) => e.outcome === 'pass')) failed.push(label);
  }
  const notRunning =
    state.processes[test.control]?.cadence === 'none' && state.week <= audit.period.to_week;
  if (!missing.length && !failed.length && !notRunning) return null;
  const optional =
    isIso(audit) && test.applicability === 'optional'
      ? ' If it really does not apply to you, you can say so in the statement of applicability.'
      : '';
  const bits: string[] = [];
  if (missing.length) bits.push(`no record for ${list(missing)}`);
  if (failed.length) bits.push(`only exceptions for ${list(failed)}`);
  if (notRunning) bits.push('and it is not scheduled to run');
  return {
    text: `${name}: ${bits.join('; ').replace(/^and /, '')}.`,
    why:
      (notRunning && !missing.length && !failed.length ? NOT_RUNNING_WHY : PERIODIC_WHY) + optional,
  };
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function hintCheck(content: ContentPack, hintId: string | undefined): ExerciseFinding[] {
  const hint = hintId ? content.hints[hintId] : undefined;
  if (!hint) return [];
  return hint.wrong
    ? [{ text: `Don't follow "${hint.text}" It is plausible but wrong.`, why: hint.why_wrong }]
    : [{ text: `"${hint.text}" is sound advice.`, why: hint.reason }];
}
