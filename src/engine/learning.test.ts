import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent, SCENARIO, testContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { answerAuditRequest, auditFindings, auditNote, currentRequest, gradeOf } from './audit.ts';
import { markConceptsRead, unreadConcepts, CONCEPTS_PER_WEEK } from './concepts.ts';
import { hintPolicy } from './hints.ts';
import { queueChange } from './changes.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();

function play(s: GameState, weeks: number): GameState {
  for (let i = 0; i < weeks && s.phase === 'playing'; i++) s = endWeek(s, content).state;
  return s;
}

function toAudit(s: GameState, pack = content): GameState {
  while (s.phase === 'playing') s = endWeek(s, pack).state;
  return s;
}

describe('hints', () => {
  it('fade by level: reasoned and plentiful at level 1, sparse and unexplained at level 4', () => {
    const l1 = hintPolicy(content, 'tabletop_drill');
    const l4 = hintPolicy(content, 'platform_growth');
    expect(l1.reasons).toBe(true);
    expect(l1.wrong_chance).toBe(0);
    expect(l4.reasons).toBe(false);
    expect(l4.wrong_chance).toBeGreaterThan(0);
    expect(l4.per_week / l4.every_weeks).toBeLessThan(l1.per_week / l1.every_weeks);
  });

  it('gives reasoned advice in week 1 at level 1, named after the scenario cast', () => {
    const s = newGame(content, 'tabletop_drill', 1);
    expect(s.hints!.length).toBeGreaterThan(0);
    expect(s.hints!.length).toBeLessThanOrEqual(2);
    for (const h of s.hints!) {
      expect(h.reasoned).toBe(true);
      expect(h.wrong).toBe(false);
      expect(h.from).toContain('Ama Mensah');
    }
  });

  it('never gives the same hint twice, and stops when the advice no longer applies', () => {
    let s = newGame(content, SCENARIO, 3);
    expect(s.hints!.map((h) => h.hintId)).toContain('close_public_customer_bucket');
    s = play(s, 6);
    const ids = s.hints!.map((h) => h.hintId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('skips advice that no longer fits the state', () => {
    let s = newGame(content, SCENARIO, 3);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'admins',
      }),
    );
    s = play(s, 3);
    const mfaWeek = s.hints!.find((h) => h.hintId === 'mfa_for_admins')?.week;
    // Either it came before the fix landed (week 1), or never.
    expect(mfaWeek === undefined || mfaWeek === 1).toBe(true);
  });

  it('gives wrong advice only at levels that allow it', () => {
    const wrongAt = (scenario: string) => {
      let total = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const s = play(newGame(content, scenario, seed), 11);
        total += (s.hints ?? []).filter((h) => h.wrong).length;
      }
      return total;
    };
    expect(wrongAt(SCENARIO)).toBe(0);
    expect(wrongAt('platform_growth')).toBeGreaterThan(0);
  });

  it('does not shift the game dice', () => {
    const quiet = structuredClone(content);
    quiet.hints = {};
    const a = play(newGame(content, SCENARIO, 42), 12);
    const b = play(newGame(quiet, SCENARIO, 42), 12);
    expect(a.rngState).toBe(b.rngState);
    expect(a.cash).toBe(b.cash);
  });
});

describe('concept cards', () => {
  it('shows at most a couple of new cards a week, starting with shared responsibility', () => {
    const s = newGame(content, SCENARIO, 1);
    expect(s.concepts!.length).toBeLessThanOrEqual(CONCEPTS_PER_WEEK);
    expect(s.concepts![0]!.id).toBe('shared_responsibility');
    expect(unreadConcepts(s)).toHaveLength(s.concepts!.length);
  });

  it('unlocks a card the first time its trigger happens, once', () => {
    let s = newGame(content, SCENARIO, 1);
    s = play(s, 11);
    const ids = s.concepts!.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    // MFA's resource is there from week 1; it appears within the first weeks.
    expect(ids).toContain('mfa');
  });

  it('adds the audit cards that fit the kind of audit when fieldwork begins', () => {
    // First enterprise client has an ISO-style audit: no sampling or Type II opinion cards.
    const s = toAudit(newGame(content, SCENARIO, 1));
    const ids = s.concepts!.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['certification_audit', 'honest_disclosure']));
    expect(ids).not.toContain('audit_sampling');
    expect(ids).not.toContain('audit_opinions');

    const type2 = structuredClone(content);
    type2.scenarios[SCENARIO]!.audit = 'kestrel_type2';
    const t = toAudit(newGame(type2, SCENARIO, 1), type2);
    expect(t.concepts!.map((c) => c.id)).toEqual(
      expect.arrayContaining(['audit_sampling', 'audit_opinions', 'honest_disclosure']),
    );
  });

  it('marks cards read', () => {
    const s = newGame(content, SCENARIO, 1);
    const read = markConceptsRead(s, unreadConcepts(s));
    expect(unreadConcepts(read)).toHaveLength(0);
  });

  it('every concept can be triggered by content that exists', () => {
    // The loader already checks ids; this checks each card has something to say.
    for (const c of Object.values(testContent().concepts)) {
      expect(c.short.length).toBeGreaterThan(20);
      expect(c.body.length).toBeGreaterThan(80);
    }
  });
});

describe('auditor feedback', () => {
  it('grades evidence strong, weak or missing and maps findings to Annex A', () => {
    let s = newGame(content, SCENARIO, 1);
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    s = toAudit(s);
    s = produce(s, (d) => {
      for (const e of d.evidence) e.outcome = 'pass';
    });
    // Answer everything: evidence where there is some, "none" otherwise.
    while (currentRequest(s)) {
      const req = currentRequest(s)!;
      const ev =
        req.kind === 'periodic'
          ? s.evidence.find(
              (e) =>
                e.processId === req.control && e.week >= req.period.from && e.week <= req.period.to,
            )
          : undefined;
      s = answerAuditRequest(
        s,
        content,
        req.id,
        req.kind === 'inspection' ? [] : ev ? [ev.id] : 'none',
      );
    }
    const findings = auditFindings(s, content);
    const access = findings.find((f) => f.testIndex === 0)!;
    expect(access.grade).toBe('strong');
    expect(access.prevention).toBeNull();
    expect(access.annex.map((a) => a.id)).toEqual(['A.5.18', 'A.8.2']);
    expect(access.annex[0]!.title).toBe('Access rights');
    const mfa = findings.find((f) => f.annex.some((a) => a.id === 'A.8.5'))!;
    expect(mfa.grade).toBe('missing'); // MFA is off in this scenario
    expect(mfa.prevention).toBeTruthy();
    expect(mfa.notes[0]!.text).toMatch(/checked that/);
    const patching = findings.find(
      (f) => content.audits.kestrel_type2!.tests[f.testIndex]!.control === 'patching',
    )!;
    expect(patching.grade).toBe('missing');
    expect(patching.notes[0]!.text).toMatch(/nothing I could use/);
  });

  it('grades a disclosed, unfixed exception as weak', () => {
    let s = newGame(content, SCENARIO, 1);
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    s = toAudit(s);
    const req = currentRequest(s)!;
    if (req.kind !== 'periodic') throw new Error('expected a periodic request first');
    s = produce(s, (d) => {
      for (const e of d.evidence) if (e.processId === 'access_review') e.outcome = 'exception';
    });
    const ev = s.evidence.find(
      (e) =>
        e.processId === 'access_review' && e.week >= req.period.from && e.week <= req.period.to,
    )!;
    s = answerAuditRequest(s, content, req.id, [ev.id], true);
    const answer = s.audit!.answers[0]!;
    expect(answer.verdict).toBe('minor_exception');
    expect(gradeOf(answer)).toBe('weak');
    expect(auditNote(s, content, answer)!.text).toMatch(/thin/);
  });

  it('falls back to a grade from the verdict for older saves', () => {
    expect(gradeOf({ verdict: 'pass' })).toBe('strong');
    expect(gradeOf({ verdict: 'minor_exception' })).toBe('weak');
    expect(gradeOf({ verdict: 'misleading' })).toBe('missing');
  });

  it('has a title for every Annex A control the content refers to', () => {
    const c = testContent();
    const titles = c.reference.annex_a!.entries;
    const ids = new Set<string>();
    for (const p of Object.values(c.processes))
      for (const r of p.refs?.iso27001_2022 ?? []) ids.add(r);
    for (const a of Object.values(c.audits))
      for (const t of a.tests) for (const r of t.refs?.iso27001_2022 ?? []) ids.add(r);
    for (const id of ids) expect(titles[id], id).toBeTruthy();
  });
});
