import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { queueChange } from './changes.ts';
import { preset } from './difficulty.ts';
import { exerciseStatuses, runExercise } from './exercises.ts';
import { evaluate, instancesOf, resolvePath } from './predicates.ts';
import { processAvailable } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();

const build = (difficulty = preset('standard')) => {
  const s = newGame(content, 'platform_growth', 1, difficulty);
  const id = exerciseStatuses(s, content).find((x) => x.exercise.kind === 'provision')!.id;
  return { id, state: endWeek(must(runExercise(s, content, id)), content).state };
};

const exposed = (s: GameState, threat: string) =>
  evaluate(content.threats[threat]!.exposed_when, s);

describe('test environments', () => {
  it('wires production automatically where there is one thing to connect to', () => {
    const s = newGame(content, 'platform_growth', 1);
    expect(s.resources['app-cluster']!.fields.database).toBe('core-db');
    expect(s.resources['app-cluster']!.fields.registry).toBe('app-registry');
    expect(resolvePath(s, 'app-cluster.database.region')).toBe('uk-south');
    // Several client databases: left for the scenario to say.
    expect(newGame(content, 'second_client', 1).resources['app-cluster']!.fields.database).toBe('');
  });

  it('the template builds a connected test environment at the end of the week', () => {
    const { state: s } = build();
    const test = s.resourceOrder.filter((id) => s.resources[id]!.environment === 'test');
    expect(test.sort()).toEqual(['test-cluster', 'test-db', 'test-registry']);
    expect(s.resources['test-cluster']!.fields.database).toBe('test-db');
    expect(resolvePath(s, 'test-cluster.database.environment')).toBe('test');
    // Rules written before test environments ignore test resources.
    expect(instancesOf(s, 'database').map((r) => r.id)).toEqual(['core-db']);
    expect(instancesOf(s, 'database', 'any').map((r) => r.id)).toEqual(['core-db', 'test-db']);
    expect(processAvailable(s, content, 'test_environment_review')).toBe(true);
  });

  it('builds it the quick way unless the player chose relaxed incidents', () => {
    const quick = build();
    expect(quick.id).toBe('test_environment_template_quick');
    expect(quick.state.resources['test-db']!.fields.data).toBe('full_copy');
    expect(exposed(quick.state, 'test_data_leak')).toBe(true);

    const safe = build(preset('relaxed'));
    expect(safe.id).toBe('test_environment_template_safe');
    expect(safe.state.resources['test-db']!.fields.data).toBe('synthetic');
    expect(exposed(safe.state, 'test_data_leak')).toBe(false);
    expect(exposed(safe.state, 'test_hits_production')).toBe(false);
    // Once built, the template is not offered again.
    expect(runExercise(safe.state, content, safe.id).ok).toBe(false);
  });

  it('a test cluster connected to production is exposed and flagged by the review', () => {
    let s = build(preset('relaxed')).state;
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'test-cluster',
        field: 'database',
        value: 'core-db',
      }),
    );
    s = endWeek(s, content).state;
    expect(exposed(s, 'test_hits_production')).toBe(true);
    expect(evaluate(content.processes.test_environment_review!.outcome.exception_when!, s)).toBe(
      true,
    );
    s = must(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'test-cluster',
        field: 'registry',
        value: 'app-registry',
      }),
    );
    s = endWeek(s, content).state;
    expect(exposed(s, 'test_image_overwrite')).toBe(true);
  });

  it('keeps production wiring fixed and test-only options out of production', () => {
    const s = build().state;
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'app-cluster',
        field: 'database',
        value: 'test-db',
      }).ok,
    ).toBe(false);
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'core-db',
        field: 'size',
        value: 'x_small',
      }).ok,
    ).toBe(false);
    expect(
      queueChange(s, content, {
        kind: 'set',
        resourceId: 'test-cluster',
        field: 'database',
        value: 'app-registry',
      }).ok,
    ).toBe(false);
  });

  it('test resources created by hand start with the quick defaults', () => {
    let s = newGame(content, 'platform_growth', 1);
    s = produce(s, (d) => {
      d.capacityHours += 100;
    });
    s = must(
      queueChange(s, content, {
        kind: 'create',
        type: 'database',
        resourceId: 'qa-db',
        name: 'qa-db',
        environment: 'test',
      }),
    );
    s = endWeek(s, content).state;
    expect(s.resources['qa-db']!.environment).toBe('test');
    expect(s.resources['qa-db']!.fields.data).toBe('full_copy');
    expect(s.resources['core-db']!.fields.data).toBe('live');
  });
});
