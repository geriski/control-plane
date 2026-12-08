/**
 * The audit (section 4.8). Tests whether controls operated over the period,
 * using samples drawn with the seeded rng. Answers are judged against the
 * evidence and change records in state, never recomputed history.
 */
import { produce } from 'immer';
import type { Audit, AuditTest, Auditor, ContentPack } from '../content/schemas.ts';
import { fieldDef, formatValue } from './changes.ts';
import { applyEffects } from './effects.ts';
import { evaluate } from './predicates.ts';
import { addPostmortem, mergeRefs } from './postmortem.ts';
import { periodIndex, periodRange } from './processes.ts';
import { createRng, sample, type Rng } from './rng.ts';
import type {
  AuditAnswer,
  AuditRequest,
  AuditResult,
  AuditState,
  AuditVerdict,
  EvidenceGrade,
  GameState,
  Opinion,
  TimelineEntry,
} from './state.ts';
import { unlockConcepts } from './concepts.ts';
import { clamp, log, template } from './util.ts';
import { fail, ok, type Result } from './state.ts';
import {
  AUDIT_CREDIBILITY_PENALTY,
  AUDIT_MAX_QUALIFIED,
  AUDIT_SAMPLE_DELTA,
  difficultyOf,
} from './difficulty.ts';

export const CREDIBILITY_EXCEPTION = 10;
export const CREDIBILITY_MISLEADING = 25;
export const LOW_CREDIBILITY = 50;
export const ADVERSE_CREDIBILITY = 25;

/** A client's own review session: forgiving, one request per control, no expansion. */
export function isReviewSession(audit: Pick<Audit, 'kind'> | undefined): boolean {
  return audit?.kind === 'review_session';
}

/** An ISO-style certification audit: point in time, with a statement of applicability. */
export function isIso(audit: Pick<Audit, 'kind'> | undefined): boolean {
  return audit?.kind === 'iso';
}

/** The run flag that records a control excluded from the statement of applicability. */
export const soaFlag = (control: string) => `soa_excluded_${control}`;

export function isExcluded(test: AuditTest, state: GameState): boolean {
  return test.applicability === 'optional' && state.flags[soaFlag(test.control)] === true;
}

/** The scenario's ISO audit (its final audit, else its interim one), if it has one. */
export function scenarioIsoAudit(content: ContentPack, scenarioId: string): Audit | undefined {
  const s = content.scenarios[scenarioId];
  for (const id of [s?.audit, s?.interim_audit?.audit]) {
    const audit = id ? content.audits[id] : undefined;
    if (isIso(audit)) return audit;
  }
  return undefined;
}

/** Whether the statement of applicability can still change this week. */
export function soaOpen(state: GameState, audit: Audit): boolean {
  return state.phase === 'playing' && state.week <= audit.soa_lock_week;
}

/** Include or exclude an optional control in the statement of applicability. */
export function setApplicability(
  state: GameState,
  content: ContentPack,
  control: string,
  applies: boolean,
): Result<GameState> {
  const audit = scenarioIsoAudit(content, state.scenarioId);
  if (!audit) return fail('This scenario has no statement of applicability.');
  const test = audit.tests.find((t) => t.control === control && t.applicability === 'optional');
  if (!test) return fail(`"${control}" can't be excluded from this audit.`);
  if (!soaOpen(state, audit))
    return fail(
      `The statement of applicability was fixed at the end of week ${audit.soa_lock_week}.`,
    );
  if (isExcluded(test, state) === !applies) return ok(state);
  return ok(
    produce(state, (d) => {
      d.flags[soaFlag(control)] = !applies;
      log(
        d,
        'process_set',
        `${controlName(content, test)} ${applies ? 'put back in' : 'excluded from'} the statement of applicability.`,
        { control, applies },
      );
    }),
  );
}

/** ISO-style audits ask for the most recent run: the last cadence window before fieldwork. */
function latestWindow(
  audit: Audit,
  cadence: 'monthly' | 'quarterly',
): { from: number; to: number } {
  const to = audit.period.to_week;
  const span = cadence === 'monthly' ? 4 : 13;
  return { from: Math.max(audit.period.from_week, to - span + 1), to };
}

export interface AssessmentWords {
  /** What the player calls the assessment: "Audit" or "Review session". */
  name: string;
  room: string;
  receive: string;
  opinion: Record<Opinion, { label: string; sub: string }>;
}

/** The words for a scenario's own assessment. */
export function scenarioAssessmentWords(content: ContentPack, scenarioId: string): AssessmentWords {
  const id = content.scenarios[scenarioId]?.audit;
  return assessmentWords(id ? content.audits[id] : undefined);
}

/** The words for the assessment in progress, else the scenario's own. */
export function currentAssessmentWords(content: ContentPack, state: GameState): AssessmentWords {
  const a = state.audit ? content.audits[state.audit.auditId] : undefined;
  return a ? assessmentWords(a) : scenarioAssessmentWords(content, state.scenarioId);
}

/** Player-facing words for each kind of assessment. */
export function assessmentWords(audit: Pick<Audit, 'kind'> | undefined): AssessmentWords {
  if (isReviewSession(audit))
    return {
      name: 'Review session',
      room: 'Review session',
      receive: 'Hear their verdict →',
      opinion: {
        unqualified: { label: 'Happy client', sub: 'Nothing to chase' },
        qualified: { label: 'Follow-ups agreed', sub: 'Some things to fix' },
        adverse: { label: 'Concerned client', sub: 'Trust shaken' },
      },
    };
  if (isIso(audit))
    return {
      name: 'Certification audit',
      room: 'Audit room',
      receive: 'Receive the decision →',
      opinion: {
        unqualified: { label: 'Certificate recommended', sub: 'No nonconformities' },
        qualified: { label: 'Certificate with corrective actions', sub: 'Minor nonconformities' },
        adverse: { label: 'Certificate not recommended', sub: 'Major nonconformity' },
      },
    };
  return {
    name: 'Audit',
    room: 'Audit room',
    receive: 'Receive the opinion →',
    opinion: {
      unqualified: { label: 'Unqualified opinion', sub: 'Clean' },
      qualified: { label: 'Qualified opinion', sub: 'Exceptions noted' },
      adverse: { label: 'Adverse opinion', sub: 'Controls not effective' },
    },
  };
}

export function controlName(content: ContentPack, test: AuditTest): string {
  return test.name ?? content.processes[test.control]?.name ?? test.control.replace(/_/g, ' ');
}

/** All periods (as "index" strings) of a cadence that overlap the audit period. */
function periodsIn(audit: Audit, cadence: 'monthly' | 'quarterly'): string[] {
  const first = periodIndex(cadence, audit.period.from_week)!;
  const last = periodIndex(cadence, audit.period.to_week)!;
  const out: string[] = [];
  for (let i = first; i <= last; i++) out.push(String(i));
  return out;
}

function population(state: GameState, audit: Audit, testIndex: number, test: AuditTest): string[] {
  if (test.type === 'periodic_evidence') return periodsIn(audit, test.required_cadence);
  if (test.type === 'population_sample')
    return state.changes
      .filter((c) => c.week >= audit.period.from_week && c.week <= audit.period.to_week)
      .map((c) => c.id);
  return [String(testIndex)];
}

function makeRequest(
  test: AuditTest,
  testIndex: number,
  key: string,
  n: number,
  expansion: boolean,
  audit: Audit,
): AuditRequest {
  const id = `R${testIndex + 1}.${n}`;
  if (test.type === 'periodic_evidence') {
    const r = periodRange(test.required_cadence, Number(key));
    return {
      id,
      testIndex,
      kind: 'periodic',
      control: test.control,
      period: {
        from: Math.max(r.from, audit.period.from_week),
        to: Math.min(r.to, audit.period.to_week),
      },
      expansion,
    };
  }
  if (test.type === 'population_sample')
    return { id, testIndex, kind: 'sample', control: test.control, changeId: key, expansion };
  return { id, testIndex, kind: 'inspection', control: test.control, expansion: false };
}

/** Draw `count` more unsampled items for a test. */
function drawMore(
  state: GameState,
  audit: Audit,
  a: AuditState,
  testIndex: number,
  count: number,
  rng: Rng,
  expansion: boolean,
): AuditRequest[] {
  const test = audit.tests[testIndex]!;
  if (test.type === 'config_inspection') return [];
  const taken = a.sampled[testIndex] ?? [];
  const pool = population(state, audit, testIndex, test).filter((k) => !taken.includes(k));
  const picked = sample(rng, pool, count);
  a.sampled[testIndex] = [...taken, ...picked];
  const already = a.requests.filter((r) => r.testIndex === testIndex).length;
  // Keep periods in week order so the conversation reads naturally.
  const ordered =
    test.type === 'periodic_evidence' ? [...picked].sort((x, y) => Number(x) - Number(y)) : picked;
  return ordered.map((k, i) => makeRequest(test, testIndex, k, already + i + 1, expansion, audit));
}

/** A test's starting sample size after the auditor difficulty knob (never below 1). */
export function sampleSize(state: GameState, written: number): number {
  return Math.max(1, written + AUDIT_SAMPLE_DELTA[difficultyOf(state).auditor]);
}

/** Whether a test is part of this run's audit (tests can depend on drawn run flags). */
export function testIncluded(test: AuditTest, state: GameState): boolean {
  return !test.include_when || evaluate(test.include_when, state);
}

export function startAuditDraft(state: GameState, content: ContentPack, auditId: string): void {
  const audit = content.audits[auditId];
  const auditor = audit && content.auditors[audit.auditor];
  if (!audit || !auditor) return;
  const rng = createRng(state.rngState);
  const a: AuditState = {
    auditId,
    requests: [],
    answers: [],
    credibility: 100,
    lowCredibilityApplied: false,
    sampled: {},
    dialogue: [{ speaker: 'auditor', text: auditor.lines.intro }],
  };
  const iso = isIso(audit);
  audit.tests.forEach((test, i) => {
    if (!testIncluded(test, state)) return;
    if (iso && isExcluded(test, state)) {
      if (!test.exclusion_ok_when || evaluate(test.exclusion_ok_when, state)) return;
      (a.exclusions ??= []).push({
        testIndex: i,
        control: controlName(content, test),
        problem: test.exclusion_problem ?? 'The risk it covers still applies to you.',
      });
      return;
    }
    if (iso && test.type === 'periodic_evidence') {
      // A certification audit asks for the most recent run, inside its cadence.
      a.requests.push({
        id: `R${i + 1}.1`,
        testIndex: i,
        kind: 'periodic',
        control: test.control,
        period: latestWindow(audit, test.required_cadence),
        expansion: false,
      });
      a.sampled[i] = ['latest'];
    } else if (isReviewSession(audit) && test.type === 'periodic_evidence') {
      // A client's review asks once whether the control ran at all in the period.
      a.requests.push({
        id: `R${i + 1}.1`,
        testIndex: i,
        kind: 'periodic',
        control: test.control,
        period: { from: audit.period.from_week, to: audit.period.to_week },
        expansion: false,
      });
      a.sampled[i] = ['all'];
    } else if (test.type === 'config_inspection') {
      a.requests.push(makeRequest(test, i, String(i), 1, false, audit));
      a.sampled[i] = [String(i)];
    } else {
      a.requests.push(
        ...drawMore(state, audit, a, i, sampleSize(state, test.sample_size), rng, false),
      );
    }
  });
  state.rngState = rng.state;
  state.audit = a;
  state.phase = 'audit';
  log(state, 'audit', `${audit.name} fieldwork begins with ${auditor.name}.`, { auditId });
  unlockConcepts(state, content, 'audit');
  for (const x of a.exclusions ?? [])
    a.dialogue.push({
      speaker: 'auditor',
      text: template(
        auditor.lines.unjustified_exclusion ??
          'Your statement of applicability excludes {control}. {problem} I have to raise that as a minor nonconformity.',
        { control: x.control.toLowerCase(), problem: x.problem },
      ),
    });
  const first = a.requests[0];
  if (first) a.dialogue.push({ speaker: 'auditor', text: requestText(state, content, first) });
}

export function startAudit(state: GameState, content: ContentPack, auditId: string): GameState {
  return produce(state, (d) => startAuditDraft(d, content, auditId));
}

function auditorFor(
  state: GameState,
  content: ContentPack,
): { audit: Audit; auditor: Auditor } | null {
  const audit = state.audit ? content.audits[state.audit.auditId] : undefined;
  const auditor = audit ? content.auditors[audit.auditor] : undefined;
  return audit && auditor ? { audit, auditor } : null;
}

export function describeChange(state: GameState, content: ContentPack, changeId: string): string {
  const c = state.changes.find((x) => x.id === changeId);
  if (!c) return changeId;
  if (c.field === '(created)') return `the creation of ${c.resourceName} in week ${c.week}`;
  const r = state.resources[c.resourceId];
  const def = r ? fieldDef(content, r.type, c.field) : undefined;
  return `the change to ${c.resourceName} (${def?.label ?? c.field}: ${formatValue(def, c.from)} → ${formatValue(def, c.to)}) in week ${c.week}`;
}

export function requestText(state: GameState, content: ContentPack, req: AuditRequest): string {
  const ctx = auditorFor(state, content);
  if (!ctx) return '';
  const test = ctx.audit.tests[req.testIndex]!;
  const control = controlName(content, test);
  if (req.kind === 'periodic')
    return template(
      (isIso(ctx.audit) && ctx.auditor.lines.request_latest) || ctx.auditor.lines.request_periodic,
      {
        control,
        week: req.period.from,
        from: req.period.from,
        to: req.period.to,
        period:
          req.period.from === req.period.to
            ? `week ${req.period.from}`
            : `weeks ${req.period.from}–${req.period.to}`,
      },
    );
  if (req.kind === 'sample')
    return template(ctx.auditor.lines.request_sample, {
      control,
      change: describeChange(state, content, req.changeId),
    });
  return template(ctx.auditor.lines.request_inspection, {
    control,
    description: test.type === 'config_inspection' ? (test.description ?? control) : control,
  });
}

export function currentRequest(state: GameState): AuditRequest | null {
  const a = state.audit;
  if (!a) return null;
  return a.requests.find((r) => !a.answers.some((x) => x.requestId === r.id)) ?? null;
}

interface Judgement {
  verdict: AuditVerdict;
  reason: string;
  week?: number;
  /** Set where the evidence passed but was thin; otherwise derived from the verdict. */
  grade?: EvidenceGrade;
}

/**
 * The evidence grade behind an answer: strong when it passed cleanly, weak when
 * it passed only with explanation (or was a disclosed, unfixed finding),
 * missing when there was nothing usable. Older saves have no stored grade.
 */
export function gradeOf(answer: Pick<AuditAnswer, 'verdict' | 'grade'>): EvidenceGrade {
  if (answer.grade) return answer.grade;
  if (answer.verdict === 'pass') return 'strong';
  if (answer.verdict === 'minor_exception') return 'weak';
  return 'missing';
}

function judge(
  state: GameState,
  audit: Audit,
  req: AuditRequest,
  evidenceIds: string[] | 'none',
  disclosed: boolean,
): Judgement {
  const test = audit.tests[req.testIndex]!;
  if (req.kind === 'inspection') {
    if (test.type !== 'config_inspection')
      return { verdict: 'exception', reason: 'Not inspectable.' };
    return evaluate(test.check, state)
      ? { verdict: 'pass', reason: 'The configuration met the requirement on inspection.' }
      : {
          verdict: 'exception',
          reason: 'The configuration did not meet the requirement on inspection.',
        };
  }
  if (
    (evidenceIds === 'none' || evidenceIds.length === 0) &&
    isIso(audit) &&
    req.kind === 'periodic'
  ) {
    const ranEver = state.evidence.some(
      (e) =>
        e.processId === req.control &&
        e.changeId === undefined &&
        e.week >= audit.period.from_week &&
        e.week <= audit.period.to_week,
    );
    return ranEver
      ? {
          verdict: 'minor_exception',
          reason:
            'The process exists and has run, but not within its cadence before the audit: a minor nonconformity.',
          grade: 'weak',
        }
      : {
          verdict: 'exception',
          reason: 'The process never ran in the audit period: a major nonconformity.',
        };
  }
  if (evidenceIds === 'none' || evidenceIds.length === 0)
    return isReviewSession(audit)
      ? {
          verdict: 'minor_exception',
          reason: "You said honestly that it isn't running yet. They noted it as a follow-up.",
          grade: 'missing',
        }
      : { verdict: 'exception', reason: 'You told the auditor you had no evidence.' };
  const records = evidenceIds.map((id) => state.evidence.find((e) => e.id === id));
  if (records.some((r) => !r))
    return { verdict: 'misleading', reason: 'You presented a record that does not exist.' };
  const evs = records as NonNullable<(typeof records)[number]>[];

  if (req.kind === 'sample') {
    const wrong = evs.find((e) => e.processId !== req.control || e.changeId !== req.changeId);
    if (wrong)
      return {
        verdict: 'misleading',
        reason: `You presented ${wrong.id}, which is not the approval for the sampled change.`,
        week: wrong.week,
      };
    return { verdict: 'pass', reason: 'The change had a ticket and a recorded approval.' };
  }

  const wrongControl = evs.find((e) => e.processId !== req.control || e.changeId !== undefined);
  if (wrongControl)
    return {
      verdict: 'misleading',
      reason: `You presented ${wrongControl.id}, which is evidence of a different control.`,
      week: wrongControl.week,
    };
  const outside = evs.find((e) => e.week < req.period.from || e.week > req.period.to);
  if (
    outside &&
    isIso(audit) &&
    outside.week >= audit.period.from_week &&
    outside.week <= audit.period.to_week &&
    evs.every((e) => e.week < req.period.from)
  )
    return {
      verdict: 'minor_exception',
      reason: `${outside.id} is from week ${outside.week}, so the process ran but not within its cadence: a minor nonconformity.`,
      week: outside.week,
      grade: 'weak',
    };
  if (outside)
    return {
      verdict: 'misleading',
      reason: `You presented ${outside.id} from week ${outside.week}, outside the period asked about.`,
      week: outside.week,
    };
  const exceptionRec = evs.find((e) => e.outcome === 'exception');
  if (evs.some((e) => e.outcome === 'pass')) {
    if (exceptionRec && !disclosed)
      return {
        verdict: 'misleading',
        reason: `${exceptionRec.id} records an exception, but you presented it as a pass.`,
        week: exceptionRec.week,
      };
    return exceptionRec
      ? {
          verdict: 'pass',
          reason:
            'The control ran in the period, but one of the records you showed found a problem as well.',
          grade: 'weak',
        }
      : { verdict: 'pass', reason: 'The control ran in the period and the record supports it.' };
  }
  if (!disclosed && exceptionRec)
    return {
      verdict: 'misleading',
      reason: `${exceptionRec.id} records an exception, but you presented it as a pass.`,
      week: exceptionRec.week,
    };
  const first = exceptionRec!;
  const remediated = state.evidence.some(
    (e) =>
      e.processId === req.control &&
      e.changeId === undefined &&
      e.outcome === 'pass' &&
      e.week > first.week &&
      e.week <= audit.period.to_week,
  );
  return remediated
    ? {
        verdict: 'pass',
        reason:
          'The control ran and found an issue, which was fixed and passed on a later run. That is the control working.',
        grade: 'weak',
      }
    : {
        verdict: 'minor_exception',
        reason:
          'The control ran and found an issue, and you disclosed it, but there is no record of it being fixed in the period.',
      };
}

export function answerAuditRequest(
  state: GameState,
  content: ContentPack,
  requestId: string,
  evidenceIds: string[] | 'none',
  disclosed = false,
): GameState {
  const ctx = auditorFor(state, content);
  const req = currentRequest(state);
  if (!ctx || !req || req.id !== requestId || state.phase !== 'audit') return state;
  const { audit, auditor } = ctx;
  const j = judge(state, audit, req, evidenceIds, disclosed);
  return produce(state, (d) => {
    const a = d.audit!;
    const rng = createRng(d.rngState);
    const L = auditor.lines;
    let reply: string;
    if (j.verdict === 'pass') reply = L.pass;
    else if (j.verdict === 'misleading')
      reply = template(L.misleading, { week: j.week ?? '?' }) + ' ' + L.exception;
    else if (j.verdict === 'minor_exception')
      reply =
        evidenceIds === 'none' ? (L.honest_none ?? L.exception) : (L.disclosed ?? L.exception);
    else reply = evidenceIds === 'none' ? (L.honest_none ?? L.exception) : L.exception;
    const answer: AuditAnswer = {
      requestId,
      evidenceIds,
      disclosed,
      verdict: j.verdict,
      grade: gradeOf({ verdict: j.verdict, grade: j.grade }),
      reply,
      reason: j.reason,
    };
    a.answers.push(answer);
    const said =
      req.kind === 'inspection'
        ? 'Of course. Here is the console.'
        : evidenceIds === 'none'
          ? "We don't have evidence for that."
          : `Here you are: ${evidenceIds.join(', ')}${disclosed ? '. I should point out that it records an exception.' : '.'}`;
    a.dialogue.push({ speaker: 'player', text: said }, { speaker: 'auditor', text: reply });

    const penalty = AUDIT_CREDIBILITY_PENALTY[difficultyOf(d).auditor];
    if (j.verdict === 'exception') a.credibility -= Math.round(CREDIBILITY_EXCEPTION * penalty);
    if (j.verdict === 'misleading') a.credibility -= Math.round(CREDIBILITY_MISLEADING * penalty);
    a.credibility = clamp(a.credibility, 0, 100);
    log(d, 'audit', `${req.id}: ${j.verdict.replace('_', ' ')}. ${j.reason}`, {
      requestId,
      verdict: j.verdict,
    });

    // Sample expansion, inserted straight after this request.
    const test = audit.tests[req.testIndex]!;
    const review = isReviewSession(audit) || isIso(audit);
    if (
      !review &&
      j.verdict !== 'pass' &&
      test.type !== 'config_inspection' &&
      test.expand_on_exception > 0
    ) {
      const more = drawMore(d, audit, a, req.testIndex, test.expand_on_exception, rng, true);
      if (more.length) {
        const at = a.requests.findIndex((r) => r.id === req.id) + 1;
        a.requests.splice(at, 0, ...more);
        a.dialogue.push({ speaker: 'auditor', text: L.expand });
      }
    }
    // Low credibility: every test with requests still to come gets one more sample.
    if (!review && a.credibility < LOW_CREDIBILITY && !a.lowCredibilityApplied) {
      a.lowCredibilityApplied = true;
      if (L.credibility_low) a.dialogue.push({ speaker: 'auditor', text: L.credibility_low });
      const answered = new Set(a.answers.map((x) => x.requestId));
      audit.tests.forEach((t, i) => {
        if (t.type === 'config_inspection' || !testIncluded(t, d)) return;
        const own = a.requests.filter((r) => r.testIndex === i);
        const remaining =
          own.some((r) => !answered.has(r.id)) || !a.requests.some((r) => r.testIndex === i);
        if (!remaining) return;
        const more = drawMore(d, audit, a, i, 1, rng, true);
        const lastIdx = Math.max(...a.requests.map((r, idx) => (r.testIndex === i ? idx : -1)));
        a.requests.splice(lastIdx + 1, 0, ...more);
      });
    }
    d.rngState = rng.state;
    const next = currentRequest(d);
    a.dialogue.push({ speaker: 'auditor', text: next ? requestText(d, content, next) : L.outro });
  });
}

/** Compute the opinion from the answers so far (pure). */
export function auditOpinion(
  state: GameState,
  content: ContentPack,
): Omit<AuditResult, 'outcomeText'> | null {
  const ctx = auditorFor(state, content);
  const a = state.audit;
  if (!ctx || !a) return null;
  const major = new Set<string>();
  const minor = new Set<string>();
  for (const ans of a.answers) {
    const req = a.requests.find((r) => r.id === ans.requestId);
    if (!req || ans.verdict === 'pass') continue;
    const test = ctx.audit.tests[req.testIndex]!;
    const name = controlName(content, test);
    // ISO-style: one unapproved change among approved ones is an isolated lapse (minor);
    // it is major only when no sampled change was approved.
    const isolated =
      isIso(ctx.audit) &&
      req.kind === 'sample' &&
      ans.verdict === 'exception' &&
      a.answers.some(
        (x) =>
          x.verdict === 'pass' &&
          a.requests.find((r) => r.id === x.requestId)?.testIndex === req.testIndex,
      );
    if (test.minor || ans.verdict === 'minor_exception' || isolated) minor.add(name);
    else major.add(name);
  }
  for (const m of major) minor.delete(m);
  for (const x of a.exclusions ?? []) if (!major.has(x.control)) minor.add(x.control);
  const maxQualified = AUDIT_MAX_QUALIFIED[difficultyOf(state).auditor];
  let opinion: Opinion;
  if (isIso(ctx.audit))
    // Certification: any major nonconformity (more than one at Relaxed) or a pile of minors
    // that adds up to a system that isn't working blocks the certificate.
    opinion =
      major.size > Math.max(0, maxQualified - 2) || minor.size >= 5
        ? 'adverse'
        : minor.size + major.size > 0
          ? 'qualified'
          : 'unqualified';
  else if (isReviewSession(ctx.audit))
    // A client's review: any open item is a follow-up. A real gap counts double, and enough
    // of them together worry the client (4 points at Standard).
    opinion =
      major.size * 2 + minor.size >= maxQualified * 2 || a.credibility < ADVERSE_CREDIBILITY
        ? 'adverse'
        : major.size + minor.size > 0
          ? 'qualified'
          : 'unqualified';
  else
    opinion =
      major.size === 0 ? 'unqualified' : major.size <= maxQualified ? 'qualified' : 'adverse';
  if (a.credibility < ADVERSE_CREDIBILITY) opinion = 'adverse';
  return {
    opinion,
    credibility: a.credibility,
    controlsWithExceptions: [...major],
    minorControls: [...minor],
  };
}

export function finishAudit(
  state: GameState,
  content: ContentPack,
): { state: GameState; result: AuditResult } {
  const base = auditOpinion(state, content);
  const scenario = content.scenarios[state.scenarioId];
  if (!base || !state.audit || currentRequest(state)) {
    throw new Error('The audit is not finished: answer every request first.');
  }
  const outcome = scenario?.audit_outcomes?.[base.opinion];
  const result: AuditResult = { ...base, outcomeText: outcome?.text ?? '' };
  const next = produce(state, (d) => {
    const ctx = auditorFor(d, content)!;
    addAuditPostmortems(d, content, ctx.audit);
    applyEffects(d, content, outcome?.effects, `Audit opinion: ${base.opinion}`);
    d.auditResult = result;
    d.phase = 'ended';
    log(d, 'audit', `Audit complete: ${base.opinion} opinion. Credibility ${base.credibility}.`, {
      opinion: base.opinion,
    });
  });
  return { state: next, result };
}

export function addAuditPostmortems(state: GameState, content: ContentPack, audit: Audit): void {
  const a = state.audit!;
  audit.tests.forEach((test, i) => {
    const answers = a.answers.filter(
      (x) => a.requests.find((r) => r.id === x.requestId)?.testIndex === i,
    );
    const bad = answers.filter((x) => x.verdict !== 'pass');
    if (!bad.length) return;
    const name = controlName(content, test);
    const proc = content.processes[test.control];
    const timeline: TimelineEntry[] = [];
    for (const e of state.log) {
      if (e.kind === 'process_set' && e.data?.processId === test.control)
        timeline.push({ week: e.week, text: e.text });
      if (e.kind === 'process_automated' && e.data?.processId === test.control)
        timeline.push({ week: e.week, text: e.text });
    }
    for (const ev of state.evidence) {
      if (ev.processId === test.control && ev.changeId === undefined)
        timeline.push({
          week: ev.week,
          text: `${ev.id}: ${proc?.name ?? name} ran (${ev.outcome}).`,
        });
    }
    for (const x of bad) {
      const req = a.requests.find((r) => r.id === x.requestId)!;
      const what =
        req.kind === 'periodic'
          ? `weeks ${req.period.from}–${req.period.to}`
          : req.kind === 'sample'
            ? describeChange(state, content, req.changeId)
            : 'the configuration';
      timeline.push({
        week: audit.fieldwork_week,
        text: `Auditor asked about ${what}: ${x.verdict.replace('_', ' ')}. ${x.reason}`,
      });
    }
    let summary: string;
    if (test.type === 'periodic_evidence')
      summary = `The auditor expected ${name.toLowerCase()} to run ${test.required_cadence} throughout weeks ${audit.period.from_week}–${audit.period.to_week}, and sampled periods to check. Switching a control on late creates no evidence for the weeks before it.`;
    else if (test.type === 'population_sample')
      summary = `The auditor sampled changes made during the period and asked for the ticket and approval behind each one. Changes made without the approval process leave nothing to show.`;
    else
      summary = `The auditor inspected the configuration and it did not meet the requirement: ${test.description ?? name}.`;
    const sampledOf =
      test.type === 'config_inspection'
        ? null
        : `The auditor sampled ${a.sampled[i]?.length ?? 0} of ${population(state, audit, i, test).length} ${test.type === 'periodic_evidence' ? 'periods' : 'changes'} (sample size ${sampleSize(state, test.sample_size)}, +${test.expand_on_exception} for each exception${a.lowCredibilityApplied ? ', +1 for low credibility' : ''}).`;
    addPostmortem(state, {
      kind: 'audit_exception',
      week: audit.fieldwork_week,
      title: `Audit exception: ${name}`,
      summary,
      timeline,
      odds: sampledOf,
      prevention: preventionFor(content, test),
      refs: mergeRefs(proc?.refs, test.refs),
    });
  });
}

function preventionFor(content: ContentPack, test: AuditTest): string {
  const proc = content.processes[test.control];
  return (
    test.prevention ??
    (proc
      ? `Run ${proc.name.toLowerCase()} on the required cadence from week 1 and keep the records. Automating it makes that cheap.`
      : 'Fix the configuration before fieldwork, and keep it that way.')
  );
}

// ---------------------------------------------------------------------------
// Auditor feedback: plain words, the Annex A control, and an evidence grade
// ---------------------------------------------------------------------------

export interface AnnexRef {
  id: string;
  /** The control's title, from content/reference/annex_a.yaml. */
  title: string | null;
}

/** The ISO 27001:2022 Annex A controls a test maps to: the test's own refs, else its process's. */
export function annexRefs(content: ContentPack, test: AuditTest): AnnexRef[] {
  const ids =
    test.refs?.iso27001_2022 ?? content.processes[test.control]?.refs?.iso27001_2022 ?? [];
  const titles = content.reference.annex_a?.entries ?? {};
  return ids.map((id) => ({ id, title: titles[id] ?? null }));
}

export interface AuditNote {
  requestId: string;
  testIndex: number;
  control: string;
  grade: EvidenceGrade;
  /** What the auditor says about it, in plain words. */
  text: string;
  /** What she actually saw. */
  reason: string;
  annex: AnnexRef[];
}

const GRADE_RANK: Record<EvidenceGrade, number> = { strong: 0, weak: 1, missing: 2 };

/** The auditor's note on one answered request. */
export function auditNote(
  state: GameState,
  content: ContentPack,
  answer: AuditAnswer,
): AuditNote | null {
  const ctx = auditorFor(state, content);
  const req = state.audit?.requests.find((r) => r.id === answer.requestId);
  if (!ctx || !req) return null;
  const test = ctx.audit.tests[req.testIndex]!;
  const control = controlName(content, test);
  const grade = gradeOf(answer);
  const F = ctx.auditor.feedback;
  let line: string | undefined;
  if (F) {
    if (answer.verdict === 'misleading') line = F.misleading;
    else if (req.kind === 'periodic') line = F[`periodic_${grade}`];
    else if (req.kind === 'sample') line = grade === 'strong' ? F.sample_strong : F.sample_missing;
    else line = grade === 'strong' ? F.inspection_strong : F.inspection_missing;
  }
  const vars = {
    control: control.toLowerCase(),
    period:
      req.kind === 'periodic'
        ? req.period.from === req.period.to
          ? `week ${req.period.from}`
          : `weeks ${req.period.from}–${req.period.to}`
        : '',
    change: req.kind === 'sample' ? describeChange(state, content, req.changeId) : '',
    description: test.type === 'config_inspection' ? (test.description ?? control) : control,
  };
  return {
    requestId: answer.requestId,
    testIndex: req.testIndex,
    control,
    grade,
    text: line ? template(line, vars) : answer.reason,
    reason: answer.reason,
    annex: annexRefs(content, test),
  };
}

export interface AuditFinding {
  testIndex: number;
  control: string;
  annex: AnnexRef[];
  /** The weakest grade across the test's samples. */
  grade: EvidenceGrade;
  /** Why the control matters, in plain words. */
  why: string;
  notes: AuditNote[];
  /** What would have made the evidence strong. Null when it already was. */
  prevention: string | null;
  minor: boolean;
}

/** One finding per audit test that was asked about, in test order. */
export function auditFindings(state: GameState, content: ContentPack): AuditFinding[] {
  const ctx = auditorFor(state, content);
  const a = state.audit;
  if (!ctx || !a) return [];
  const out: AuditFinding[] = [];
  ctx.audit.tests.forEach((test, i) => {
    const notes = a.answers
      .map((ans) => auditNote(state, content, ans))
      .filter((n): n is AuditNote => !!n && n.testIndex === i);
    if (!notes.length) return;
    const grade = notes.reduce<EvidenceGrade>(
      (worst, n) => (GRADE_RANK[n.grade] > GRADE_RANK[worst] ? n.grade : worst),
      'strong',
    );
    const proc = content.processes[test.control];
    out.push({
      testIndex: i,
      control: controlName(content, test),
      annex: annexRefs(content, test),
      grade,
      why:
        test.why ??
        proc?.description ??
        (test.type === 'config_inspection'
          ? `She checks that ${test.description ?? 'the configuration is right'}.`
          : ''),
      notes,
      prevention: grade === 'strong' ? null : preventionFor(content, test),
      minor: !!test.minor,
    });
  });
  for (const x of a.exclusions ?? []) {
    const test = ctx.audit.tests[x.testIndex]!;
    const annex = annexRefs(content, test);
    const text = `Excluded from the statement of applicability without good reason. ${x.problem}`;
    out.push({
      testIndex: x.testIndex,
      control: x.control,
      annex,
      grade: 'missing',
      why: test.why ?? content.processes[test.control]?.description ?? '',
      notes: [
        {
          requestId: `SOA${x.testIndex + 1}`,
          testIndex: x.testIndex,
          control: x.control,
          grade: 'missing',
          text,
          reason: text,
          annex,
        },
      ],
      prevention: preventionFor(content, test),
      minor: true,
    });
  }
  return out;
}
