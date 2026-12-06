import { describe, expect, it } from 'vitest';
import { cloneContent, SCENARIO, testContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { applyChange, cancelChange, queueChange } from './changes.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import { hoursLeft } from './util.ts';
import { produce } from 'immer';

const content = testContent();
const start = () => newGame(content, SCENARIO, 1);

describe('queueChange', () => {
  it('reserves hours and applies at end of week with a change record', () => {
    let s = start();
    const before = hoursLeft(s);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'everyone',
      }),
    );
    expect(hoursLeft(s)).toBe(before - 4);
    expect(s.resources.identity!.fields.mfa).toBe('off');
    s = endWeek(s, content).state;
    expect(s.resources.identity!.fields.mfa).toBe('everyone');
    const rec = s.changes.find((c) => c.field === 'mfa')!;
    expect(rec).toMatchObject({
      week: 1,
      resourceId: 'identity',
      from: 'off',
      to: 'everyone',
      source: 'console',
      ticketId: null,
      approvedBy: null,
    });
  });

  it('rejects invalid values, read-only fields and no-ops', () => {
    const s = start();
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'sometimes',
      }).ok,
    ).toBe(false);
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'core-db',
        field: 'patch_level',
        value: 'current',
      }).ok,
    ).toBe(false);
    expect(
      queueChange(s, content, { kind: 'set', resourceId: 'identity', field: 'mfa', value: 'off' })
        .ok,
    ).toBe(false);
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'admin_users',
        value: 0,
      }).ok,
    ).toBe(false);
    expect(
      queueChange(s, content, { kind: 'set', resourceId: 'nope', field: 'x', value: 1 }).ok,
    ).toBe(false);
  });

  it('rejects changes beyond the hours left', () => {
    const s = produce(start(), (d) => {
      d.hoursSpent = d.capacityHours - 1;
    });
    const r = queueChange(s, content, {
      kind: 'set',
      resourceId: 'core-db',
      field: 'region',
      value: 'uk-south',
    });
    expect(r.ok).toBe(false);
  });

  it('replaces a pending change to the same field, and reverting cancels it', () => {
    let s = start();
    const h = hoursLeft(s);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'admins',
      }),
    );
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'identity',
        field: 'mfa',
        value: 'everyone',
      }),
    );
    expect(s.pending).toHaveLength(1);
    expect(hoursLeft(s)).toBe(h - 4);
    s = must(
      queueChange(s, content, { kind: 'set', resourceId: 'identity', field: 'mfa', value: 'off' }),
    );
    expect(s.pending).toHaveLength(0);
    expect(hoursLeft(s)).toBe(h);
  });

  it('cancelChange refunds hours', () => {
    let s = start();
    const h = hoursLeft(s);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'settings',
        field: 'log_retention',
        value: '90',
      }),
    );
    s = cancelChange(s, s.pending[0]!.id);
    expect(s.pending).toHaveLength(0);
    expect(hoursLeft(s)).toBe(h);
  });

  it('change approval adds an hour, a ticket, an approver and evidence', () => {
    let s = start();
    s = must(setProcessCadence(s, content, 'change_approval', 'per_change'));
    const h = hoursLeft(s);
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'settings',
        field: 'log_retention',
        value: '90',
      }),
    );
    expect(hoursLeft(s)).toBe(h - 2);
    s = endWeek(s, content).state;
    const rec = s.changes.find((c) => c.field === 'log_retention')!;
    expect(rec.ticketId).toMatch(/^CHG-/);
    expect(rec.approvedBy).toContain('Priya');
    expect(s.evidence.find((e) => e.changeId === rec.id)).toMatchObject({
      processId: 'change_approval',
      outcome: 'pass',
    });
  });

  it('creates new resources of creatable types only', () => {
    let s = start();
    expect(
      queueChange(s, content, { kind: 'create', type: 'identity', resourceId: 'id2', name: 'x' })
        .ok,
    ).toBe(false);
    expect(
      queueChange(s, content, { kind: 'create', type: 'bucket', resourceId: 'core-db', name: 'x' })
        .ok,
    ).toBe(false);
    s = must(
      queueChange(s, content, {
        kind: 'create',
        type: 'bucket',
        resourceId: 'exports',
        name: 'exports',
        client: 'kestrel',
        fields: { region: 'uk-south' },
      }),
    );
    s = endWeek(s, content).state;
    expect(s.resources.exports).toMatchObject({ type: 'bucket', client: 'kestrel' });
    expect(s.resources.exports!.fields.region).toBe('uk-south');
    expect(s.resources.exports!.fields.public_access).toBe(false);
    expect(s.resourceOrder).toContain('exports');
  });
});

describe('applyChange', () => {
  it('records the source so later stages can plug in', () => {
    const s = produce(start(), (d) => {
      applyChange(
        d,
        content,
        { kind: 'set', resourceId: 'identity', field: 'sso', value: true },
        'iac',
      );
    });
    expect(s.changes[0]).toMatchObject({ source: 'iac', field: 'sso', from: false, to: true });
    expect(s.log.at(-1)!.kind).toBe('change');
  });
});

describe('fat finger', () => {
  it('with chance 1, every console change causes an accidental change', () => {
    const c = cloneContent();
    c.scenarios[SCENARIO]!.fat_finger_chance = 1;
    // At the start every fat-finger target is already in its bad state; give it something to break.
    let s = produce(newGame(c, SCENARIO, 5), (d) => {
      d.resources.network!.fields.admin_access = 'vpn';
    });
    s = must(
      queueChange(s, c, {
        kind: 'set',
        resourceId: 'settings',
        field: 'log_retention',
        value: '90',
      }),
    );
    const { state, report } = endWeek(s, c);
    expect(state.resources.network!.fields.admin_access).toBe('open');
    const accidental = state.changes.filter((x) => x.accidental);
    expect(accidental).toHaveLength(1);
    expect(report.warnings.some((w) => w.text.startsWith('Something changed'))).toBe(true);
  });

  it('config scanning names the accidental change', () => {
    const c = cloneContent();
    c.scenarios[SCENARIO]!.fat_finger_chance = 1;
    let s = newGame(c, SCENARIO, 5);
    s = produce(s, (d) => {
      d.resources.settings!.fields.config_scanning = true;
      d.resources.network!.fields.admin_access = 'vpn';
    });
    s = must(
      queueChange(s, c, {
        kind: 'set',
        resourceId: 'settings',
        field: 'log_retention',
        value: '90',
      }),
    );
    const { report } = endWeek(s, c);
    expect(report.warnings.some((w) => w.text.startsWith('Config scanning flagged'))).toBe(true);
  });
});
