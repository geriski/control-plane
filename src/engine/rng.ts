/**
 * Seeded PRNG (mulberry32). The generator state is a single 32-bit integer
 * stored in GameState, so saves and replays stay deterministic.
 */
export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [0, n). */
  int(n: number): number;
  /** Current internal state, to write back into GameState. */
  readonly state: number;
}

export function mulberry32Step(state: number): [value: number, nextState: number] {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [value, next];
}

export function createRng(seed: number): Rng {
  let s = seed | 0;
  return {
    next() {
      const [v, n] = mulberry32Step(s);
      s = n;
      return v;
    },
    int(n: number) {
      return Math.floor(this.next() * n);
    },
    get state() {
      return s;
    },
  };
}

/** Pick `count` distinct items without replacement, preserving rng order. */
export function sample<T>(rng: Rng, items: readonly T[], count: number): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < count && pool.length > 0) {
    const i = rng.int(pool.length);
    out.push(pool.splice(i, 1)[0] as T);
  }
  return out;
}
