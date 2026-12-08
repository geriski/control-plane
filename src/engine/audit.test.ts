import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent, SCENARIO } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { answerAuditRequest, auditOpinion, currentRequest, finishAudit } from './audit.ts';
import { queueChange } from './changes.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

// The Type II-style engine, tested on Brightloop. (Its own scenario now has an ISO-style audit;
// the Type II audit is kept for the higher levels.)
const content = calmContent();
content.scenarios[SCENARIO]!.audit = 'kestrel_type2';

function toAudit(setup: (s: GameState) => GameState = (s) => s, seed = 1): GameState {
  let s = setup(newGame(content, SCENARIO, seed));
  while (s.phase === 'playing') s = endWeek(s, content).state;
  return s;
}

const withAccessReview = (s: GameState) =>
  must(setProcessCadence(s, content, 'access_review', 'monthly'));

describe('audit setup', () => {
  it('starts at the end of week 12 with sampled requests', () => {
    const s = toAudit();
    expect(s.phase).toBe('audit');
    const kinds = s.audit!.requests.map((r) => `${r.control}:${r.kind}`);
    expect(kinds.filter((k) => k === 'access_review:periodic')).toHaveLength(2);
    expect(kinds).toContain('encryption_at_rest:inspection');
    expect(kinds).toContain('admin_mfa:inspection');
    // no changes made, so nothing to sample for change approval
    expect(kinds.filter((k) => k.startsWith('change_approval'))).toHaveLength(0);
  });

  it('samples periods from the audit period', () => {
    const s = toAudit();
    for (const r of s.audit!.requests) {
      if (r.kind === 'periodic') {
        expect(r.period.from).toBeGreaterThanOrEqual(1);
        expect(r.period.to).toBeLessThanOrEqual(12);
      }
    }
  });
});

describe('answers', () => {
  it('correct evidence passes', () => {
    let s = toAudit(withAccessReview);
    // with 5 admins every review is an exception; make them pass for this test
    s = produce(s, (d) => {
      for (const e of d.evidence) e.outcome = 'pass';
    });
    const req = currentRequest(s)!;
    expect(req.kind).toBe('periodic');
    if (req.kind !== 'periodic') return;
    const ev = s.evidence.find(
      (e) =>
        e.processId === 'access_review' && e.week >= req.period.from && e.week <= req.period.to,
    )!;
    s = answerAuditRequest(s, content, req.id, [ev.id]);
    expect(s.audit!.answers[0]!.verdict).toBe('pass');
    expect(s.audit!.credibility).toBe(100);
  });

  it('"we don\'t have this" is an exception and expands the sample', () => {
    let s = toAudit();
    const before = s.audit!.requests.length;
    const req = currentRequest(s)!;
    s = answerAuditRequest(s, content, req.id, 'none');
    expect(s.audit!.answers[0]!.verdict).toBe('exception');
    expect(s.audit!.credibility).toBe(90);
    expect(s.audit!.requests.length).toBe(before + 1); // expand_on_exception: 1
    expect(s.audit!.requests[1]!.expansion).toBe(true);
  });

  it('evidence of the wrong control is misleading', () => {
    let s = toAudit((x) => must(setProcessCadence(x, content, 'patching', 'monthly')));
    const req = currentRequest(s)!;
    const wrong = s.evidence.find((e) => e.processId === 'patching')!;
    s = answerAuditRequest(s, content, req.id, [wrong.id]);
    expect(s.audit!.answers[0]!.verdict).toBe('misleading');
    expect(s.audit!.credibility).toBe(75);
  });

  it('evidence from outside the period is misleading', () => {
    let s = toAudit(withAccessReview);
    const req = currentRequest(s)!;
    if (req.kind !== 'periodic') throw new Error('expected periodic');
    const outside = s.evidence.find(
      (e) =>
        e.processId === 'access_review' && (e.week < req.period.from || e.week > req.period.to),
    )!;
    s = answerAuditRequest(s, content, req.id, [outside.id]);
    expect(s.audit!.answers[0]!.verdict).toBe('misleading');
  });

  it('an exception record presented as a pass is misleading; disclosed, it is minor', () => {
    const s = toAudit(withAccessReview); // 5 admins: every review records an exception
    const req = currentRequest(s)!;
    if (req.kind !== 'periodic') throw new Error('expected periodic');
    const ev = s.evidence.find(
      (e) =>
        e.processId === 'access_review' && e.week >= req.period.from && e.week <= req.period.to,
    )!;
    expect(ev.outcome).toBe('exception');
    const hidden = answerAuditRequest(s, content, req.id, [ev.id], false);
    expect(hidden.audit!.answers[0]!.verdict).toBe('misleading');
    const disclosed = answerAuditRequest(s, content, req.id, [ev.id], true);
    expect(disclosed.audit!.answers[0]!.verdict).toBe('minor_exception');
    expect(disclosed.audit!.credibility).toBe(100);
  });

  it('a disclosed exception that was later fixed counts as a pass', () => {
    // Week 1's review records the exception; admins are reduced in week 2, so later reviews pass.
    let s = endWeek(withAccessReview(newGame(content, SCENARIO, 1)), content).state;
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'admin_users',
        value: 2,
      }),
    );
    while (s.phase === 'playing') s = endWeek(s, content).state;
    const week1 = s.evidence.find((e) => e.processId === 'access_review' && e.week === 1)!;
    expect(week1.outcome).toBe('exception');
    // force a request for weeks 1–4
    const forced = produce(s, (d) => {
      const r = d.audit!.requests[0]!;
      if (r.kind === 'periodic') r.period = { from: 1, to: 4 };
    });
    const after = answerAuditRequest(
      forced,
      content,
      forced.audit!.requests[0]!.id,
      [week1.id],
      true,
    );
    expect(after.audit!.answers[0]!.verdict).toBe('pass');
  });

  it('config inspections evaluate the live configuration', () => {
    let s = toAudit((x) =>
      must(
        queueChange(x, content, {
          kind: 'set',
          resourceId: 'identity',
          field: 'mfa',
          value: 'admins',
        }),
      ),
    );
    while (currentRequest(s) && currentRequest(s)!.control !== 'admin_mfa')
      s = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    const req = currentRequest(s)!;
    s = answerAuditRequest(s, content, req.id, []);
    expect(s.audit!.answers.at(-1)!.verdict).toBe('pass');
  });

  it('low credibility widens every remaining test by one sample', () => {
    let s = toAudit((x) => must(setProcessCadence(x, content, 'patching', 'monthly')));
    const wrong = s.evidence.find((e) => e.processId === 'patching')!;
    const patchingBefore = s.audit!.requests.filter((r) => r.control === 'patching').length;
    // two misleading answers: 100 → 75 → 50, then one more exception → 40
    s = answerAuditRequest(s, content, currentRequest(s)!.id, [wrong.id]);
    s = answerAuditRequest(s, content, currentRequest(s)!.id, [wrong.id]);
    s = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    expect(s.audit!.credibility).toBeLessThan(50);
    expect(s.audit!.lowCredibilityApplied).toBe(true);
    // access review's three months are all sampled already; patching has months left to draw
    expect(s.audit!.requests.filter((r) => r.control === 'patching').length).toBe(
      patchingBefore + 1,
    );
  });
});

describe('opinion', () => {
  const answerAll = (s: GameState, ids: string[] | 'none') => {
    while (currentRequest(s)) s = answerAuditRequest(s, content, currentRequest(s)!.id, ids);
    return s;
  };

  it('no evidence at all is adverse, and the client walks away', () => {
    const s = answerAll(toAudit(), 'none');
    const { state, result } = finishAudit(s, content);
    expect(result.opinion).toBe('adverse');
    expect(state.phase).toBe('ended');
    expect(state.clients.kestrel!.signed).toBe(false);
    expect(
      state.postmortems.filter((p) => p.kind === 'audit_exception').length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('counts controls with exceptions: 1–2 is qualified', () => {
    const s = toAudit();
    const fake = produce(s, (d) => {
      const a = d.audit!;
      a.answers = a.requests.map((r) => ({
        requestId: r.id,
        evidenceIds: [],
        disclosed: false,
        verdict: r.control === 'access_review' || r.control === 'patching' ? 'exception' : 'pass',
        reply: '',
        reason: '',
      }));
      a.credibility = 70;
    });
    expect(auditOpinion(fake, content)!.opinion).toBe('qualified');
    const clean = produce(fake, (d) => {
      for (const a of d.audit!.answers) a.verdict = 'pass';
    });
    expect(auditOpinion(clean, content)!.opinion).toBe('unqualified');
    const minorOnly = produce(clean, (d) => {
      d.audit!.answers[0]!.verdict = 'minor_exception';
    });
    expect(auditOpinion(minorOnly, content)!.opinion).toBe('unqualified');
    const lowCred = produce(clean, (d) => {
      d.audit!.credibility = 20;
    });
    expect(auditOpinion(lowCred, content)!.opinion).toBe('adverse');
  });

  it('finishAudit refuses while requests remain', () => {
    expect(() => finishAudit(toAudit(), content)).toThrow();
  });
});
