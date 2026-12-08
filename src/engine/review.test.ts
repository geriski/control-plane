/**
 * Customer review sessions (levels 1–2): a client's own, forgiving check.
 * One request per control, no expanded samples, and an honest "not yet" is a
 * follow-up rather than an exception.
 */
import { describe, expect, it } from 'vitest';
import { calmContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import {
  answerAuditRequest,
  assessmentWords,
  auditNote,
  auditOpinion,
  currentRequest,
  finishAudit,
} from './audit.ts';
import { queueChange } from './changes.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const KICKOFF = 'kick_off_call';

function toReview(setup: (s: GameState) => GameState = (s) => s, scenario = KICKOFF): GameState {
  let s = setup(newGame(content, scenario, 1));
  while (s.phase === 'playing') s = endWeek(s, content).state;
  return s;
}

function answerAllNone(s: GameState): GameState {
  for (let req = currentRequest(s); req; req = currentRequest(s))
    s = answerAuditRequest(s, content, req.id, 'none');
  return s;
}

describe('review session', () => {
  it('starts at the end of week 4 with one request per control', () => {
    const s = toReview();
    expect(s.phase).toBe('audit');
    expect(s.week).toBe(4);
    const controls = s.audit!.requests.map((r) => r.control);
    expect(controls).toEqual([
      'access_review',
      'backup_restore_test',
      'no_public_member_data',
      'mfa_for_admins',
    ]);
    const periodic = s.audit!.requests.find((r) => r.kind === 'periodic')!;
    expect(periodic.kind === 'periodic' && periodic.period).toEqual({ from: 1, to: 4 });
  });

  it('treats an honest "not yet" as a follow-up and never expands the sample', () => {
    let s = toReview();
    const before = s.audit!.requests.length;
    s = answerAuditRequest(s, content, currentRequest(s)!.id, 'none');
    expect(s.audit!.answers[0]!.verdict).toBe('minor_exception');
    expect(s.audit!.answers[0]!.grade).toBe('missing');
    expect(s.audit!.requests.length).toBe(before);
    expect(s.audit!.answers[0]!.reply).toMatch(/follow-up/);
    expect(auditNote(s, content, s.audit!.answers[0]!)!.text).toMatch(/No user access review yet/i);
  });

  it('honest gaps in processes give "Follow-ups agreed", open member data gives "Concerned"', () => {
    // Fix the console, run no processes: two follow-ups, no majors.
    const fixed = toReview((s) => {
      s = must(
        queueChange(s, content, {
          kind: 'set',
          resourceId: 'member-exports',
          field: 'public_access',
          value: false,
        }),
      );
      return must(
        queueChange(s, content, {
          kind: 'set',
          resourceId: 'identity',
          field: 'mfa',
          value: 'admins',
        }),
      );
    });
    const followUps = auditOpinion(answerAllNone(fixed), content)!;
    expect(followUps.opinion).toBe('qualified');
    expect(followUps.controlsWithExceptions).toEqual([]);

    // Leave everything as it was: both console checks fail.
    const concerned = auditOpinion(answerAllNone(toReview()), content)!;
    expect(concerned.opinion).toBe('adverse');
  });

  it('is clean when the processes ran and the console is fixed, and never drops the client', () => {
    let s = toReview((s) => {
      s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
      s = must(setProcessCadence(s, content, 'backup_restore_test', 'quarterly'));
      s = must(
        queueChange(s, content, {
          kind: 'set',
          resourceId: 'member-exports',
          field: 'public_access',
          value: false,
        }),
      );
      return must(
        queueChange(s, content, {
          kind: 'set',
          resourceId: 'identity',
          field: 'mfa',
          value: 'admins',
        }),
      );
    });
    for (let req = currentRequest(s); req; req = currentRequest(s)) {
      const ev = s.evidence.find((e) => e.processId === req!.control && e.outcome === 'pass');
      s = answerAuditRequest(
        s,
        content,
        req.id,
        req.kind === 'inspection' ? [] : ev ? [ev.id] : 'none',
      );
    }
    const { state, result } = finishAudit(s, content);
    expect(result.opinion).toBe('unqualified');
    expect(state.clients.stillwater).toBeDefined();

    const worst = finishAudit(answerAllNone(toReview()), content);
    expect(worst.result.opinion).toBe('adverse');
    expect(worst.state.clients.stillwater).toBeDefined();
  });

  it('uses customer words, not audit words', () => {
    const review = assessmentWords(content.audits.stillwater_review);
    expect(review.room).toBe('Review session');
    expect(review.opinion.qualified.label).toBe('Follow-ups agreed');
    expect(assessmentWords(content.audits.kestrel_type2).opinion.qualified.label).toBe(
      'Qualified opinion',
    );
  });

  it('runs Tabletop drill as a six-week level 2 review with Orchard', () => {
    const s = toReview((s) => s, 'tabletop_drill');
    expect(s.week).toBe(6);
    expect(content.audits[s.audit!.auditId]!.kind).toBe('review_session');
    expect(s.audit!.requests.filter((r) => r.control === 'access_review')).toHaveLength(1);
  });
});
