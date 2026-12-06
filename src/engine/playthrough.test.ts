import { describe, expect, it } from 'vitest';
import { calmContent, SCENARIO, testContent } from '../testing/content.ts';
import { doNothing, fixEverythingAtOnce, playGame, processesFirst } from '../testing/strategies.ts';

describe('headless playthrough', () => {
  const content = testContent();

  it('the same seed and actions produce the same game', () => {
    for (const strategy of [doNothing, processesFirst, fixEverythingAtOnce]) {
      const a = playGame(content, SCENARIO, 1234, strategy);
      const b = playGame(content, SCENARIO, 1234, strategy);
      expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
    }
  });

  it('different seeds diverge', () => {
    const outcomes = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
        JSON.stringify(playGame(content, SCENARIO, seed, doNothing).state.incidents),
      ),
    );
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it('a game survives JSON round trips mid-play (saves)', () => {
    const a = playGame(content, SCENARIO, 99, processesFirst);
    expect(JSON.parse(JSON.stringify(a.state))).toEqual(a.state);
  });

  it('plays 12 weeks and reaches the audit when nothing goes wrong', () => {
    const calm = calmContent();
    const r = playGame(calm, SCENARIO, 1, processesFirst);
    expect(r.state.week).toBe(12);
    expect(r.state.phase).toBe('ended');
    expect(r.audit).not.toBeNull();
  });

  it('different play styles give different opinions', () => {
    const calm = calmContent();
    const careful = playGame(calm, SCENARIO, 1, processesFirst).audit!;
    const careless = playGame(calm, SCENARIO, 1, doNothing).audit!;
    const crammer = playGame(calm, SCENARIO, 1, fixEverythingAtOnce).audit!;
    expect(careless.opinion).toBe('adverse');
    expect(careful.opinion).not.toBe('adverse');
    expect(['qualified', 'adverse']).toContain(crammer.opinion);
    expect(new Set([careful.opinion, careless.opinion]).size).toBe(2);
  });

  it('a careless playthrough produces incidents with readable post-mortems', () => {
    let found = false;
    for (let seed = 1; seed <= 10 && !found; seed++) {
      const r = playGame(content, SCENARIO, seed, doNothing);
      const pm = r.state.postmortems.find((p) => p.kind === 'incident');
      if (!pm) continue;
      found = true;
      expect(pm.summary.length).toBeGreaterThan(40);
      expect(pm.timeline.length).toBeGreaterThan(1);
      expect(pm.odds).toMatch(/chance/);
      expect(pm.prevention.length).toBeGreaterThan(20);
    }
    expect(found).toBe(true);
  });
});

describe('every scenario', () => {
  const content = testContent();
  for (const id of Object.keys(content.scenarios)) {
    it(`${id} plays to an end with every strategy`, () => {
      for (const strategy of [doNothing, processesFirst, fixEverythingAtOnce]) {
        for (const seed of [1, 2, 3]) {
          const r = playGame(content, id, seed, strategy);
          expect(r.state.phase).toBe('ended');
          expect(r.audit !== null || r.state.gameOver !== null).toBe(true);
        }
      }
    });
  }
});
