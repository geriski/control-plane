import { describe, expect, it } from 'vitest';
import { calmContent, SCENARIO } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { queueChange } from './changes.ts';
import { ACKNOWLEDGE, respondToEvent } from './events.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const runTo = (s: GameState, week: number) => {
  while (s.week < week) s = endWeek(s, content).state;
  return s;
};

describe('events', () => {
  it('scheduled events arrive in their week', () => {
    const s = newGame(content, SCENARIO, 1);
    expect(s.inbox.map((i) => i.eventId)).toEqual(['welcome', 'annex_a_checklist']);
    const s3 = runTo(s, 3);
    expect(s3.inbox.map((i) => i.eventId)).toContain('kestrel_residency');
  });

  it('acknowledges events without choices', () => {
    const s = must(respondToEvent(newGame(content, SCENARIO, 1), content, 'welcome', ACKNOWLEDGE));
    expect(s.inbox[0]!.status).toBe('resolved');
  });

  it('on_arrive effects apply (engineer resigns)', () => {
    const s = runTo(newGame(content, SCENARIO, 1), 6);
    expect(s.capacityHours).toBe(30);
    expect(s.flags.engineer_left).toBe(true);
  });

  it('conditional events fire when their condition becomes true', () => {
    const c = structuredClone(content);
    c.scenarios[SCENARIO]!.start.cash = 52000;
    let s = newGame(c, SCENARIO, 1);
    expect(s.inbox.some((i) => i.eventId === 'runway_warning')).toBe(false);
    s = endWeek(s, c).state;
    expect(s.inbox.some((i) => i.eventId === 'runway_warning')).toBe(true);
  });
});

describe('tasks', () => {
  it('a missed deadline costs trust and writes a post-mortem', () => {
    let s = runTo(newGame(content, SCENARIO, 1), 3);
    s = must(respondToEvent(s, content, 'kestrel_residency', 'accept'));
    expect(s.tasks[0]).toMatchObject({ deadlineWeek: 8, status: 'open' });
    const trust = s.clients.kestrel!.trust;
    s = runTo(s, 9);
    expect(s.tasks[0]!.status).toBe('missed');
    expect(s.clients.kestrel!.trust).toBeLessThan(trust);
    expect(s.postmortems.some((p) => p.kind === 'missed_deadline')).toBe(true);
  });

  it('a task completes when its predicate is true', () => {
    let s = runTo(newGame(content, SCENARIO, 1), 3);
    s = must(respondToEvent(s, content, 'kestrel_residency', 'negotiate'));
    expect(s.tasks[0]!.deadlineWeek).toBe(11);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'customer-exports',
        field: 'region',
        value: 'uk-south',
      }),
    );
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'core-db',
        field: 'region',
        value: 'uk-south',
      }),
    );
    s = endWeek(s, content).state;
    expect(s.tasks[0]).toMatchObject({ status: 'done', closedWeek: 3 });
  });

  it('hidden requirements are checked at the security review', () => {
    let s = newGame(content, SCENARIO, 1);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'admins',
      }),
    );
    s = runTo(s, 10);
    const review = s.inbox.find((i) => i.eventId === 'kestrel_security_review')!;
    expect(review.checkResults.slice(0, 2)).toEqual([
      { checkId: 'admin_mfa', label: expect.any(String), passed: true },
      { checkId: 'log_retention', label: expect.any(String), passed: false },
    ]);
    // Checks that only apply to some runs (drawn flags) are absent unless their flag is set.
    const ids = review.checkResults.map((c) => c.checkId);
    expect(ids.includes('training')).toBe(s.flags.kestrel_strict === true);
    expect(ids).not.toContain('assurances');
    expect(s.postmortems.filter((p) => p.kind === 'review_failure')).toHaveLength(1);
  });
});
