import { describe, expect, it } from 'vitest';
import type { Predicate } from '../content/schemas.ts';
import { PredicateSchema } from '../content/schemas.ts';
import { SCENARIO, testContent } from '../testing/content.ts';
import { evaluate, matchingInstances, predicateFields, resolvePath } from './predicates.ts';
import { newGame } from './week.ts';
import type { GameState } from './state.ts';
import { produce } from 'immer';

const base = () => newGame(testContent(), SCENARIO, 1);
const with_ = (s: GameState, fn: (d: GameState) => void) => produce(s, fn);

describe('resolvePath', () => {
  const s = base();
  it('reads resource fields by id and via resources.<id>', () => {
    expect(resolvePath(s, 'identity.mfa')).toBe('off');
    expect(resolvePath(s, 'resources.core-db.backup_retention')).toBe('0');
    expect(resolvePath(s, 'settings.config_scanning')).toBe(false);
  });
  it('reads top-level values', () => {
    expect(resolvePath(s, 'week')).toBe(1);
    expect(resolvePath(s, 'cash')).toBe(120000);
    expect(resolvePath(s, 'trust.kestrel')).toBe(60);
    expect(resolvePath(s, 'clients.kestrel.signed')).toBe(false);
    expect(resolvePath(s, 'processes.access_review.cadence')).toBe('none');
  });
  it('returns undefined for unknown paths', () => {
    expect(resolvePath(s, 'nope.field')).toBeUndefined();
    expect(resolvePath(s, 'flags.missing')).toBeUndefined();
    expect(resolvePath(s, '$.region')).toBeUndefined();
  });
  it('reads instance fields and metadata with $', () => {
    const db = s.resources['core-db']!;
    expect(resolvePath(s, '$.region', db)).toBe('us-east');
    expect(resolvePath(s, '$.client', db)).toBe('kestrel');
    expect(resolvePath(s, '$.id', db)).toBe('core-db');
  });
});

describe('leaf operators', () => {
  const s = base();
  const cases: [Predicate, boolean][] = [
    [{ path: 'identity.admin_users', eq: 5 }, true],
    [{ path: 'identity.admin_users', ne: 5 }, false],
    [{ path: 'identity.mfa', in: ['off', 'admins'] }, true],
    [{ path: 'identity.mfa', not_in: ['off'] }, false],
    [{ path: 'identity.admin_users', gt: 4 }, true],
    [{ path: 'identity.admin_users', gt: 5 }, false],
    [{ path: 'identity.admin_users', gte: 5 }, true],
    [{ path: 'identity.admin_users', lt: 5 }, false],
    [{ path: 'identity.admin_users', lte: 5 }, true],
    [{ path: 'identity.mfa', gt: 1 }, false], // numeric ops on non-numbers are false
    [{ path: 'flags.missing', eq: null }, true], // missing values compare as null
    [{ path: 'flags.missing', ne: true }, true],
  ];
  it.each(cases)('%j → %s', (p, want) => expect(evaluate(p, s)).toBe(want));
});

describe('combinators', () => {
  const s = base();
  const T: Predicate = { always: true };
  const F: Predicate = { always: false };
  it('all / any / not', () => {
    expect(evaluate({ all: [T, T] }, s)).toBe(true);
    expect(evaluate({ all: [T, F] }, s)).toBe(false);
    expect(evaluate({ all: [] }, s)).toBe(true);
    expect(evaluate({ any: [F, T] }, s)).toBe(true);
    expect(evaluate({ any: [] }, s)).toBe(false);
    expect(evaluate({ not: F }, s)).toBe(true);
    expect(evaluate({ not: { all: [T, { not: T }] } }, s)).toBe(true);
  });
});

describe('for_each', () => {
  const s = base();
  it('require: every instance must match (vacuously true)', () => {
    expect(
      evaluate({ for_each: { type: 'bucket', require: { path: '$.encryption', eq: 'none' } } }, s),
    ).toBe(true);
    expect(
      evaluate({ for_each: { type: 'bucket', require: { path: '$.public_access', eq: true } } }, s),
    ).toBe(true);
    expect(
      evaluate(
        { for_each: { type: 'bucket', require: { path: '$.classification', eq: 'public' } } },
        s,
      ),
    ).toBe(false);
    expect(
      evaluate(
        { for_each: { type: 'bucket', where: { always: false }, require: { always: false } } },
        s,
      ),
    ).toBe(true);
  });
  it('require_any: at least one instance must match', () => {
    expect(
      evaluate(
        { for_each: { type: 'bucket', require_any: { path: '$.classification', eq: 'public' } } },
        s,
      ),
    ).toBe(true);
    expect(
      evaluate(
        { for_each: { type: 'bucket', where: { always: false }, require_any: { always: true } } },
        s,
      ),
    ).toBe(false);
  });
  it('accepts several types and a where filter', () => {
    const p: Predicate = {
      for_each: {
        type: ['bucket', 'database'],
        where: { path: '$.client', eq: 'kestrel' },
        require: { path: '$.region', eq: 'uk-south' },
      },
    };
    expect(evaluate(p, s)).toBe(false);
    const moved = with_(s, (d) => {
      d.resources['customer-exports']!.fields.region = 'uk-south';
      d.resources['core-db']!.fields.region = 'uk-south';
    });
    expect(evaluate(p, moved)).toBe(true);
  });
  it('matchingInstances lists offenders', () => {
    const p: Predicate = {
      for_each: { type: 'bucket', require: { path: '$.public_access', eq: false } },
    };
    expect(matchingInstances(p, s).map((r) => r.id)).toEqual(['customer-exports', 'web-assets']);
  });
});

describe('evidence_within', () => {
  const s = with_(base(), (d) => {
    d.week = 10;
    d.evidence.push({
      id: 'e1',
      processId: 'access_review',
      week: 3,
      outcome: 'pass',
      details: '',
    });
    d.evidence.push({
      id: 'e2',
      processId: 'access_review',
      week: 7,
      outcome: 'exception',
      details: '',
    });
  });
  it('looks back the given number of weeks', () => {
    expect(evaluate({ evidence_within: { process: 'access_review', weeks: 4 } }, s)).toBe(true);
    expect(evaluate({ evidence_within: { process: 'access_review', weeks: 3 } }, s)).toBe(false);
    expect(evaluate({ evidence_within: { process: 'access_review', weeks: 8 } }, s)).toBe(true);
  });
  it('filters by outcome', () => {
    expect(
      evaluate({ evidence_within: { process: 'access_review', weeks: 4, outcome: 'pass' } }, s),
    ).toBe(false);
    expect(
      evaluate({ evidence_within: { process: 'access_review', weeks: 8, outcome: 'pass' } }, s),
    ).toBe(true);
  });
  it('ignores other processes', () => {
    expect(evaluate({ evidence_within: { process: 'patching', weeks: 12 } }, s)).toBe(false);
  });
});

describe('schema', () => {
  it('rejects leaves with no or two operators', () => {
    expect(PredicateSchema.safeParse({ path: 'a.b' }).success).toBe(false);
    expect(PredicateSchema.safeParse({ path: 'a.b', eq: 1, ne: 2 }).success).toBe(false);
    expect(PredicateSchema.safeParse({ path: 'a.b', eq: 1 }).success).toBe(true);
  });
  it('rejects for_each without exactly one requirement', () => {
    expect(PredicateSchema.safeParse({ for_each: { type: 'bucket' } }).success).toBe(false);
    expect(
      PredicateSchema.safeParse({
        for_each: { type: 'bucket', require: { always: true }, require_any: { always: true } },
      }).success,
    ).toBe(false);
  });
  it('rejects unknown keys', () => {
    expect(PredicateSchema.safeParse({ path: 'a', eq: 1, extra: 2 }).success).toBe(false);
    expect(PredicateSchema.safeParse({ every: [] }).success).toBe(false);
  });
});

describe('predicateFields', () => {
  it('finds the fields a predicate reads', () => {
    const f = predicateFields({
      all: [
        { path: 'identity.mfa', eq: 'off' },
        { for_each: { type: 'bucket', require_any: { path: '$.public_access', eq: true } } },
      ],
    });
    expect(f).toEqual([
      { scope: 'identity', field: 'mfa', isType: false },
      { scope: 'bucket', field: 'public_access', isType: true },
    ]);
  });
});
