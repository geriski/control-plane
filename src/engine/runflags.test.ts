/**
 * Run draws and the small engine features the content drafts rely on:
 * update_fields effects, relative task deadlines, events.<id>.weeks_since,
 * decay rules, check applies_when / info, audit include_when, process fees
 * and the per-scenario console catalogue.
 */
import { describe, expect, it } from 'vitest';
import { calmContent, cloneContent, SCENARIO } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { startAuditDraft } from './audit.ts';
import { queueChange } from './changes.ts';
import { applyEffects } from './effects.ts';
import { respondToEvent } from './events.ts';
import { resolvePath } from './predicates.ts';
import { setProcessCadence } from './processes.ts';
import type { GameState } from './state.ts';
import { endWeek, newGame } from './week.ts';

const runTo = (s: GameState, week: number, content = calmContent()) => {
  while (s.week < week && s.phase === 'playing') s = endWeek(s, content).state;
  return s;
};

describe('run draws', () => {
  const content = calmContent();
  const draws = content.scenarios[SCENARIO]!.draws;

  it('picks the right number of options per draw and sets their flags', () => {
    const s = newGame(content, SCENARIO, 42);
    for (const d of draws) {
      const chosen = s.draws![d.id]!;
      expect(chosen).toHaveLength(d.pick);
      for (const f of chosen) expect(s.flags[f]).toBe(true);
      for (const o of d.options)
        if (!chosen.includes(o.flag)) expect(s.flags[o.flag]).toBeUndefined();
    }
  });

  it('is fixed by the seed and varies between seeds', () => {
    expect(newGame(content, SCENARIO, 7).draws).toEqual(newGame(content, SCENARIO, 7).draws);
    const seen = new Set(
      Array.from({ length: 30 }, (_, i) => JSON.stringify(newGame(content, SCENARIO, i).draws)),
    );
    expect(seen.size).toBeGreaterThan(20);
  });

  it('uses its own rng stream, so the main game rng starts where it always did', () => {
    const c = calmContent();
    c.scenarios[SCENARIO]!.draws = [];
    expect(newGame(content, SCENARIO, 5).rngState).toBe(newGame(c, SCENARIO, 5).rngState);
  });

  it('applies option effects (client mood changes starting trust)', () => {
    for (let seed = 0; seed < 40; seed++) {
      const s = newGame(content, SCENARIO, seed);
      const expected = s.flags.kestrel_relaxed ? 65 : s.flags.kestrel_strict ? 55 : 60;
      expect(s.clients.kestrel!.trust).toBe(expected);
    }
  });

  it('delivers exactly the drawn pitches, in their weeks', () => {
    for (const seed of [1, 2, 3, 4]) {
      const s = runTo(newGame(content, SCENARIO, seed), 11);
      const pitches = [
        'launch_video',
        'board_dashboard',
        'ai_reply_pitch',
        'skyport_credits',
        'kestrel_telemetry_promise',
        'ml_hack_week',
      ].filter((e) => s.firedEvents.includes(e));
      expect(pitches).toHaveLength(2);
      const outside = s.firedEvents.filter((e) => e.startsWith('ext_'));
      expect(outside).toHaveLength(3);
    }
  });
});

describe('update_fields effects', () => {
  const content = calmContent();

  it('sets fields on every matching instance without a change record', () => {
    const s = structuredClone(newGame(content, SCENARIO, 1));
    applyEffects(
      s,
      content,
      { update_fields: [{ type: 'database', field: 'patch_level', value: 'current' }] },
      'test',
    );
    expect(s.resources['core-db']!.fields.patch_level).toBe('current');
    expect(s.changes).toHaveLength(0);
  });

  it('respects where filters, and as_change writes an unticketed change record', () => {
    const s = structuredClone(newGame(content, SCENARIO, 1));
    applyEffects(
      s,
      content,
      {
        update_fields: [
          {
            type: 'bucket',
            where: { path: '$.classification', eq: 'customer_data' },
            field: 'public_access',
            value: false,
            as_change: true,
          },
        ],
      },
      'test',
    );
    expect(s.resources['customer-exports']!.fields.public_access).toBe(false);
    expect(s.resources['web-assets']!.fields.public_access).toBe(true);
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]).toMatchObject({ ticketId: null, accidental: false });
  });
});

describe('tasks and event timing', () => {
  it('deadline_in_weeks counts from the week the task is created', () => {
    const c = calmContent();
    c.events.welcome!.choices = [
      {
        id: 'go',
        label: 'Go',
        hours: 0,
        creates_task: {
          id: 't',
          title: 'T',
          deadline_in_weeks: 3,
          done_when: { always: false },
          on_miss: {},
        },
      },
    ];
    const s = must(respondToEvent(newGame(c, SCENARIO, 1), c, 'welcome', 'go'));
    expect(s.tasks[0]!.deadlineWeek).toBe(4);
  });

  it('events.<id>.weeks_since counts weeks since arrival, null before', () => {
    const content = calmContent();
    let s = newGame(content, SCENARIO, 1);
    expect(resolvePath(s, 'events.kestrel_residency.weeks_since')).toBeNull();
    s = runTo(s, 5, content);
    expect(resolvePath(s, 'events.kestrel_residency.weeks_since')).toBe(2);
    expect(resolvePath(s, 'events.kestrel_residency.arrived')).toBe(true);
  });
});

describe('decay rules', () => {
  it('the first matching rule decides when a field drifts (cluster baseline)', () => {
    const c = cloneContent();
    for (const t of Object.values(c.threats)) t.weekly_chance = 0;
    const drifted = (build: string, version = 'latest') => {
      let s = newGame(c, 'platform_growth', 1);
      s = structuredClone(s);
      s.resources['app-cluster']!.fields.server_build = build;
      s.resources['app-cluster']!.fields.image_version = version;
      const at: number[] = [];
      for (let w = 1; w <= 8 && s.phase === 'playing'; w++) {
        s = endWeek(s, c).state;
        if (s.resources['app-cluster']!.fields.baseline === 'drifted') at.push(w);
      }
      return at[0] ?? null;
    };
    expect(drifted('hand_built')).toBe(4);
    expect(drifted('golden_image')).toBe(6);
    expect(drifted('managed_images', 'pinned')).toBe(6);
    expect(drifted('managed_images', 'latest')).toBeNull();
  });
});

describe('checks', () => {
  it('applies_when hides checks for runs without the flag; info checks write no post-mortem', () => {
    const content = calmContent();
    let s = newGame(content, SCENARIO, 1);
    s = structuredClone(s);
    s.flags.kestrel_strict = true;
    s = runTo(s, 10, content);
    const review = s.inbox.find((i) => i.eventId === 'kestrel_security_review')!;
    expect(review.checkResults.map((c) => c.checkId)).toContain('training');

    const c = calmContent();
    c.scenarios[SCENARIO]!.events.push('ext_tidewrack_db_flaw');
    let t = structuredClone(newGame(c, SCENARIO, 1));
    Object.assign(t.flags, { ev_tidewrack: true, slot_a_w3: true, slot_a_w6: false });
    t = runTo(t, 3, c);
    const item = t.inbox.find((i) => i.eventId === 'ext_tidewrack_db_flaw')!;
    expect(item.checkResults.every((r) => r.text)).toBe(true);
    expect(t.postmortems.filter((p) => p.title.startsWith('Advisory'))).toHaveLength(0);
  });
});

describe('audit include_when', () => {
  it('only the drawn extra test is part of the audit', () => {
    const content = calmContent();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = structuredClone(runTo(newGame(content, SCENARIO, seed), 12, content));
      startAuditDraft(s, content, 'kestrel_type2');
      const controls = new Set(s.audit!.requests.map((r) => r.control));
      expect(controls.has('log_review')).toBe(s.flags.audit_extra_log_review === true);
      expect(controls.has('config_baseline_review')).toBe(
        s.flags.audit_extra_config_review === true,
      );
      expect(controls.has('data_classification')).toBe(
        s.flags.audit_extra_data_classification === true,
      );
    }
  });
});

describe('processes with a fee', () => {
  it('charges cash_per_run when the process runs', () => {
    const c = calmContent();
    const s0 = must(setProcessCadence(newGame(c, SCENARIO, 1), c, 'pen_test', 'quarterly'));
    const c2 = calmContent();
    const base = endWeek(newGame(c2, SCENARIO, 1), c2).state;
    const withFee = endWeek(s0, c).state;
    expect(base.cash - withFee.cash).toBeCloseTo(6000);
  });
});

describe('console catalogue', () => {
  it('only the scenario catalogue can be created', () => {
    const content = calmContent();
    const s = newGame(content, 'tabletop_drill', 1);
    const r = queueChange(s, content, {
      kind: 'create',
      type: 'ground_station',
      resourceId: 'sky',
      name: 'sky',
    });
    expect(r.ok).toBe(false);
    const ok = queueChange(newGame(content, SCENARIO, 1), content, {
      kind: 'create',
      type: 'ground_station',
      resourceId: 'sky',
      name: 'sky',
    });
    expect(ok.ok).toBe(true);
  });
});
