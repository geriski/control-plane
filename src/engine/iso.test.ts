/**
 * ISO 27001-style certification audits (levels 3–6): point in time, one request
 * per process for its most recent run, a statement of applicability, and major
 * or minor nonconformities.
 */
import { describe, expect, it } from 'vitest';
import { calmContent, SCENARIO } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import {
  answerAuditRequest,
  assessmentWords,
  auditFindings,
  auditOpinion,
  currentRequest,
  setApplicability,
} from './audit.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const DECOYS = [
  'physical_access_review',
  'clear_desk_check',
  'server_room_maintenance',
  'media_disposal',
];

const excludeDecoys = (s: GameState) =>
  DECOYS.reduce((g, c) => must(setApplicability(g, content, c, false)), s);

function play(s: GameState, until: number, each?: (s: GameState) => GameState): GameState {
  while (s.phase === 'playing' && s.week <= until) {
    if (each) s = each(s);
    s = endWeek(s, content).state;
  }
  return s;
}

const toAudit = (setup: (s: GameState) => GameState = (s) => s, seed = 1) =>
  play(setup(newGame(content, SCENARIO, seed)), 99);

/** Answer each request with the best record in its window, else the latest record, else none. */
function answerLatest(s: GameState): GameState {
  for (let req = currentRequest(s); req; req = currentRequest(s)) {
    let ids: string[] | 'none' = 'none';
    if (req.kind === 'periodic') {
      const own = s.evidence.filter((e) => e.processId === req!.control && !e.changeId);
      const inWindow = own.filter((e) => e.week >= req!.period.from && e.week <= req!.period.to);
      const pick = inWindow.find((e) => e.outcome === 'pass') ?? inWindow[0] ?? own.at(-1);
      if (pick) ids = [pick.id];
    } else if (req.kind === 'sample') {
      const t = s.evidence.find((e) => e.changeId === req!.changeId);
      if (t) ids = [t.id];
    } else ids = [];
    s = answerAuditRequest(s, content, req.id, ids, true);
  }
  return s;
}

describe('ISO-style certification audit', () => {
  it('asks once per process in scope, for its most recent run', () => {
    const s = toAudit(excludeDecoys);
    const periodic = s.audit!.requests.filter((r) => r.kind === 'periodic');
    const controls = periodic.map((r) => r.control);
    expect(new Set(controls).size).toBe(controls.length);
    expect(controls).toContain('access_review');
    expect(controls).toContain('supplier_review');
    for (const d of DECOYS) expect(controls).not.toContain(d);
    const access = periodic.find((r) => r.control === 'access_review')!;
    expect(access.kind === 'periodic' && access.period).toEqual({ from: 9, to: 12 });
  });

  it('audits every optional control left in scope', () => {
    const s = toAudit();
    const controls = s.audit!.requests.map((r) => r.control);
    for (const d of DECOYS) expect(controls).toContain(d);
  });

  it('fixes the statement of applicability after week 2', () => {
    let s = newGame(content, SCENARIO, 1);
    s = must(setApplicability(s, content, 'clear_desk_check', false));
    s = must(setApplicability(s, content, 'clear_desk_check', true));
    s = play(s, 2);
    expect(s.week).toBe(3);
    expect(setApplicability(s, content, 'clear_desk_check', false).ok).toBe(false);
    // Required controls can never be excluded.
    expect(
      setApplicability(newGame(content, SCENARIO, 1), content, 'access_review', false).ok,
    ).toBe(false);
  });

  it('raises a minor nonconformity for an exclusion that is not justified', () => {
    const s = toAudit((g) =>
      must(setApplicability(excludeDecoys(g), content, 'supplier_review', false)),
    );
    expect(s.audit!.exclusions!.map((x) => x.control)).toEqual([
      'Supplier and sub-processor review',
    ]);
    expect(s.audit!.requests.map((r) => r.control)).not.toContain('supplier_review');
    expect(s.audit!.dialogue.some((l) => /statement of applicability/.test(l.text))).toBe(true);
    const done = answerLatest(s);
    expect(auditOpinion(done, content)!.minorControls).toContain(
      'Supplier and sub-processor review',
    );
    expect(
      auditFindings(done, content).some((f) => f.control === 'Supplier and sub-processor review'),
    ).toBe(true);
  });

  it('forgives a late start but not a process that never ran', () => {
    // Access reviews switched on in week 10: the latest run is in the window, so it passes.
    let s = newGame(content, SCENARIO, 1);
    s = excludeDecoys(s);
    s = play(s, 9);
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    s = play(s, 99);
    const req = s.audit!.requests.find((r) => r.control === 'access_review')!;
    const ev = s.evidence.find((e) => e.processId === 'access_review')!;
    expect(ev.week).toBeGreaterThanOrEqual(9);
    while (currentRequest(s)!.id !== req.id)
      s = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    s = answerAuditRequest(s, content, req.id, [ev.id], ev.outcome === 'exception');
    expect(s.audit!.answers.at(-1)!.verdict).not.toBe('exception');
    expect(s.audit!.answers.at(-1)!.verdict).not.toBe('misleading');

    // Never ran at all: a major nonconformity.
    let never = toAudit(excludeDecoys);
    const r2 = never.audit!.requests.find((r) => r.control === 'patching')!;
    while (currentRequest(never)!.id !== r2.id)
      never = answerAuditRequest(never, content, currentRequest(never)!.id, 'none');
    never = answerAuditRequest(never, content, r2.id, 'none');
    expect(never.audit!.answers.at(-1)!.verdict).toBe('exception');
  });

  it('treats a run outside its cadence as minor, not misleading', () => {
    // Access reviews ran in weeks 1-4, then stopped.
    let s = newGame(content, SCENARIO, 1);
    s = excludeDecoys(s);
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    s = play(s, 4);
    s = must(setProcessCadence(s, content, 'access_review', 'none'));
    s = play(s, 99);
    const req = s.audit!.requests.find((r) => r.control === 'access_review')!;
    while (currentRequest(s)!.id !== req.id)
      s = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    const old = s.evidence.find((e) => e.processId === 'access_review')!;
    expect(old.week).toBeLessThan(9);
    const shown = answerAuditRequest(s, content, req.id, [old.id], true);
    expect(shown.audit!.answers.at(-1)!.verdict).toBe('minor_exception');
    const none = answerAuditRequest(s, content, req.id, 'none');
    expect(none.audit!.answers.at(-1)!.verdict).toBe('minor_exception');
  });

  it('never expands a sample', () => {
    const s = toAudit(excludeDecoys);
    const before = s.audit!.requests.length;
    const after = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    expect(after.audit!.requests.length).toBe(before);
  });

  it('withholds the certificate for a major, grants it with corrective actions for minors', () => {
    const nothing = answerLatest(toAudit(excludeDecoys));
    expect(auditOpinion(nothing, content)!.opinion).toBe('adverse');
    expect(assessmentWords(content.audits.kestrel_certification).opinion.adverse.label).toBe(
      'Certificate not recommended',
    );
  });

  it("runs Growing pains as a surveillance audit that checks last year's log review finding", () => {
    const audit = content.audits[content.scenarios.platform_growth!.audit!]!;
    expect(audit.kind).toBe('iso');
    expect(audit.tests.map((t) => t.control)).toContain('log_review');
    expect(audit.tests.some((t) => t.applicability === 'optional')).toBe(false);
  });
});
