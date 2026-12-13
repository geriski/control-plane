import { describe, expect, it } from 'vitest';
import { calmContent, SCENARIO } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { queueChange } from './changes.ts';
import {
  automateProcess,
  cancelRunOnce,
  periodIndex,
  processAvailable,
  runProcessOnce,
  setProcessCadence,
  setProcessWeek,
} from './processes.ts';
import { endWeek, newGame } from './week.ts';
import { hoursLeft } from './util.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const start = () => newGame(content, SCENARIO, 1);
const runWeeks = (s: GameState, n: number) => {
  for (let i = 0; i < n; i++) s = endWeek(s, content).state;
  return s;
};

describe('periods', () => {
  it('maps weeks to monthly and quarterly periods', () => {
    expect([1, 4, 5, 8, 9, 12].map((w) => periodIndex('monthly', w))).toEqual([0, 0, 1, 1, 2, 2]);
    expect([1, 12, 13].map((w) => periodIndex('quarterly', w))).toEqual([0, 0, 1]);
    expect(periodIndex('none', 3)).toBeNull();
  });
});

describe('process runs', () => {
  it('a monthly process reserves toil and runs once per month', () => {
    let s = start();
    const h = hoursLeft(s);
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    expect(s.toilHours).toBe(4);
    expect(hoursLeft(s)).toBe(h - 4);
    s = runWeeks(s, 1);
    expect(s.evidence.filter((e) => e.processId === 'access_review').map((e) => e.week)).toEqual([
      1,
    ]);
    expect(s.toilHours).toBe(0); // already ran this month
    s = runWeeks(s, 11);
    expect(s.evidence.filter((e) => e.processId === 'access_review').map((e) => e.week)).toEqual([
      1, 5, 9,
    ]);
  });

  it('switching on late creates no evidence for earlier periods', () => {
    let s = runWeeks(start(), 9); // now week 10
    s = must(setProcessCadence(s, content, 'access_review', 'monthly'));
    s = runWeeks(s, 3);
    expect(s.evidence.filter((e) => e.processId === 'access_review').map((e) => e.week)).toEqual([
      10,
    ]);
  });

  it('outcome depends on state: too many admins is an exception', () => {
    let s = must(setProcessCadence(start(), content, 'access_review', 'monthly'));
    s = runWeeks(s, 1);
    expect(s.evidence[0]!.outcome).toBe('exception');
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'admin_users',
        value: 2,
      }),
    );
    s = runWeeks(s, 4); // runs again in week 5
    expect(s.evidence.at(-1)).toMatchObject({ week: 5, outcome: 'pass' });
  });

  it('backup restore test fails with no backups', () => {
    let s = must(setProcessCadence(start(), content, 'backup_restore_test', 'quarterly'));
    s = runWeeks(s, 1);
    expect(s.evidence[0]).toMatchObject({ processId: 'backup_restore_test', outcome: 'exception' });
  });

  it('patching sets patch level, which decays later', () => {
    let s = must(setProcessCadence(start(), content, 'patching', 'quarterly'));
    s = runWeeks(s, 1);
    expect(s.resources['core-db']!.fields.patch_level).toBe('current');
    s = runWeeks(s, 5); // decays 6 weeks after week 1
    expect(s.resources['core-db']!.fields.patch_level).toBe('behind');
  });

  it('turning a process off releases its reserved hours', () => {
    let s = must(setProcessCadence(start(), content, 'patching', 'monthly'));
    const h = hoursLeft(s);
    s = must(setProcessCadence(s, content, 'patching', 'none'));
    expect(hoursLeft(s)).toBe(h + 5);
  });

  it('rejects cadences a process does not support', () => {
    expect(setProcessCadence(start(), content, 'change_approval', 'monthly').ok).toBe(false);
    expect(setProcessCadence(start(), content, 'access_review', 'per_change').ok).toBe(false);
  });
});

describe('automation', () => {
  it('costs unlock hours once and makes runs cheaper', () => {
    let s = must(setProcessCadence(start(), content, 'access_review', 'monthly'));
    const h = hoursLeft(s);
    s = must(automateProcess(s, content, 'access_review'));
    // spent 35 to unlock, toil drops from 4 to 0.5
    expect(hoursLeft(s)).toBe(h - 35 + 3.5);
    expect(automateProcess(s, content, 'access_review').ok).toBe(false);
  });

  it('switches a process that is not running on at its first cadence', () => {
    let s = start();
    const h = hoursLeft(s);
    s = must(automateProcess(s, content, 'access_review'));
    expect(s.processes.access_review!.cadence).toBe('monthly');
    expect(s.dueProcesses.access_review).toBe(0.5);
    expect(hoursLeft(s)).toBe(h - 35 - 0.5);
    s = runWeeks(s, 1);
    expect(s.evidence.some((e) => e.processId === 'access_review')).toBe(true);
  });

  it('keeps a cadence the player already chose', () => {
    let s = must(setProcessCadence(start(), content, 'backup_restore_test', 'quarterly'));
    s = must(automateProcess(s, content, 'backup_restore_test'));
    expect(s.processes.backup_restore_test!.cadence).toBe('quarterly');
  });
});

describe('week of the month', () => {
  it('runs a monthly process in the chosen week of each month', () => {
    let s = must(setProcessCadence(start(), content, 'access_review', 'monthly'));
    s = must(setProcessWeek(s, content, 'access_review', 3));
    expect(s.dueProcesses.access_review).toBeUndefined();
    s = runWeeks(s, 2);
    expect(s.week).toBe(3);
    expect(s.dueProcesses.access_review).toBe(4);
    s = runWeeks(s, 5);
    const weeks = s.evidence.filter((e) => e.processId === 'access_review').map((e) => e.week);
    expect(weeks).toEqual([3, 7]);
  });

  it('only applies to processes that can run monthly', () => {
    expect(setProcessWeek(start(), content, 'key_rotation', 2).ok).toBe(false);
    expect(setProcessWeek(start(), content, 'access_review', 5).ok).toBe(false);
  });
});

describe('run once', () => {
  it('runs a process that is not running once, then never again', () => {
    let s = start();
    const h = hoursLeft(s);
    s = must(runProcessOnce(s, content, 'access_review'));
    expect(hoursLeft(s)).toBe(h - 4);
    expect(runProcessOnce(s, content, 'access_review').ok).toBe(false);
    s = runWeeks(s, 6);
    expect(s.evidence.filter((e) => e.processId === 'access_review')).toHaveLength(1);
    expect(s.processes.access_review!.runOnce).toBeUndefined();
  });

  it('can be cancelled before the week ends', () => {
    let s = must(runProcessOnce(start(), content, 'access_review'));
    s = must(cancelRunOnce(s, content, 'access_review'));
    expect(s.dueProcesses.access_review).toBeUndefined();
    expect(s.toilHours).toBe(0);
  });

  it('is not offered for change approval', () => {
    expect(runProcessOnce(start(), content, 'change_approval').ok).toBe(false);
  });
});

describe('optional processes', () => {
  it('key rotation is only available with a customer-managed key', () => {
    let s = start();
    expect(processAvailable(s, content, 'key_rotation')).toBe(false);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'core-db',
        field: 'encryption',
        value: 'customer',
      }),
    );
    s = runWeeks(s, 1);
    expect(processAvailable(s, content, 'key_rotation')).toBe(true);
  });
});
