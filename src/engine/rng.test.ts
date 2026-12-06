import { describe, expect, it } from 'vitest';
import { createRng, sample } from './rng.ts';

describe('rng', () => {
  it('is deterministic for a seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
  });

  it('resumes from a stored state', () => {
    const a = createRng(7);
    a.next();
    const resumed = createRng(a.state);
    expect(resumed.next()).toBe(a.next());
  });

  it('produces values in [0, 1)', () => {
    const r = createRng(1);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('samples without replacement', () => {
    const r = createRng(3);
    const s = sample(r, [1, 2, 3, 4, 5], 3);
    expect(new Set(s).size).toBe(3);
    expect(sample(r, [1, 2], 5)).toHaveLength(2);
  });
});
