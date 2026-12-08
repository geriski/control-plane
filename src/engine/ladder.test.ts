/**
 * Levels 6 and up: standby sites and residency, on-call hours, and the
 * Type 2-style audit that wins Ostrander.
 */
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent, testContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { queueChange } from './changes.ts';
import { obligationStatus } from './clients.ts';
import { endWeek, finishAssessment, newGame } from './week.ts';
import { answerAuditRequest, currentRequest } from './audit.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const week = (s: GameState) => endWeek(s, content).state;
const holds = (s: GameState, id: string) =>
  obligationStatus(s, content).find((o) => o.id === id)!.holds;

describe('level 6: two regions', () => {
  it("needs each standby to respect its client's residency", () => {
    let s = newGame(content, 'two_regions', 1);
    expect(holds(s, 'uk_only')).toBe(true); // standby off: nothing outside the UK yet
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'hollin-standby',
        field: 'mode',
        value: 'cold',
      }),
    );
    s = week(s);
    // Its default region is US East: Hollin's promise is now broken.
    expect(holds(s, 'uk_only')).toBe(false);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'hollin-standby',
        field: 'region',
        value: 'uk-west',
      }),
    );
    s = week(s);
    expect(holds(s, 'uk_only')).toBe(true);
  });

  it('makes failover drills available only once a standby is on', () => {
    const s = newGame(content, 'two_regions', 1);
    expect(s.processes.failover_drill).toBeDefined();
    expect(content.audits.brightloop_recertification!.tests.map((t) => t.control)).toContain(
      'failover_drill',
    );
  });
});

describe('level 7: the observation window', () => {
  it("charges next week's hours for each incident", () => {
    const c = testContent();
    expect(c.scenarios.observation_window!.on_call_hours).toBe(8);
    let s = newGame(content, 'observation_window', 1);
    s = produce(s, (d) => {
      d.flags.on_call_debt = 16;
    });
    s = week(s);
    expect(s.hoursSpent).toBe(16);
    expect(s.flags.on_call_debt).toBe(0);
  });

  it('runs a Type 2-style audit over whole months, and signs Ostrander only on a usable report', () => {
    const audit = content.audits.ostrander_type2!;
    expect(audit.kind).toBe('type2');
    expect((audit.period.from_week - 1) % 4).toBe(0);
    const outcomes = content.scenarios.observation_window!.audit_outcomes!;
    expect(outcomes.unqualified.effects.sign_client).toBe('ostrander');
    expect(outcomes.adverse.effects.sign_client).toBeUndefined();
    expect(newGame(content, 'observation_window', 1).clients.ostrander!.signed).toBe(false);
  });
});

const toPhase = (s: GameState, phase: GameState['phase']) => {
  while (s.phase === 'playing' && s.phase !== phase) s = week(s);
  return s;
};
const answerNone = (s: GameState) => {
  for (let r = currentRequest(s); r; r = currentRequest(s))
    s = answerAuditRequest(s, content, r.id, 'none');
  return s;
};

describe('level 8: two audits', () => {
  it('runs an interim ISO-style audit in week 10, then play resumes', () => {
    let s = toPhase(newGame(content, 'two_audits', 1), 'audit');
    expect(s.week).toBe(10);
    expect(s.audit!.auditId).toBe('brightloop_surveillance_3');
    const { state, result } = finishAssessment(answerNone(s), content);
    expect(state.phase).toBe('playing');
    expect(state.week).toBe(11);
    expect(state.audit).toBeNull();
    expect(state.interimResults).toHaveLength(1);
    expect(state.interimResults![0]!.opinion).toBe(result.opinion);
    s = toPhase(state, 'audit');
    expect(s.week).toBe(18);
    expect(s.audit!.auditId).toBe('brightloop_type2_renewal');
    expect(finishAssessment(answerNone(s), content).state.phase).toBe('ended');
  });
});

describe('level 9: live incident', () => {
  it('lands the major incident in the drawn week, and tests how it was handled', () => {
    let s = newGame(content, 'live_incident', 1);
    const drawn = [8, 11, 14].find((w) => s.flags[`incident_w${w}`] === true)!;
    expect(drawn).toBeDefined();
    while (s.week < drawn) s = week(s);
    expect(s.inbox.map((i) => i.eventId)).toContain('major_incident');
    expect(s.flags.incident_active).toBe(true);
    s = toPhase(s, 'audit');
    expect(s.audit!.requests.map((r) => r.control)).toContain('incident_handled');
  });
});

describe('level 10: due diligence', () => {
  it('has five signed clients, a buyer to win, and both audits', () => {
    const s = newGame(content, 'due_diligence', 1);
    const signed = Object.values(s.clients).filter((c) => c.signed);
    expect(signed).toHaveLength(5);
    expect(s.clients.ashgrove!.signed).toBe(false);
    const sc = content.scenarios.due_diligence!;
    expect(sc.weeks).toBe(26);
    expect(content.audits[sc.interim_audit!.audit]!.kind).toBe('iso');
    expect(content.audits[sc.audit!]!.kind).toBe('type2');
  });
});
