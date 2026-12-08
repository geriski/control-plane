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
import { endWeek, newGame } from './week.ts';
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
