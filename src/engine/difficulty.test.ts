import { describe, expect, it } from 'vitest';
import { calmContent, cloneContent, SCENARIO } from '../testing/content.ts';
import { doNothing, playGame } from '../testing/strategies.ts';
import { startAuditDraft } from './audit.ts';
import { preset, presetOf, scaleTrust, STANDARD, type Difficulty } from './difficulty.ts';
import { applyEffects } from './effects.ts';
import { threatOdds } from './threats.ts';
import { endWeek, newGame } from './week.ts';

const brutal = preset('brutal');
const relaxed = preset('relaxed');

describe('difficulty', () => {
  it('Standard plays exactly like a game with no difficulty set', () => {
    const c = cloneContent();
    expect(newGame(c, SCENARIO, 5, STANDARD)).toEqual(newGame(c, SCENARIO, 5));
    expect(presetOf(STANDARD)).toBe('standard');
    expect(presetOf({ ...STANDARD, cash: 3 })).toBeNull();
  });

  it('cash knob scales starting cash and cloud prices', () => {
    const c = calmContent();
    const s = newGame(c, SCENARIO, 1, brutal);
    expect(s.cash).toBe(84000);
    expect(s.priceMultiplier).toBeCloseTo(1.2);
    expect(newGame(c, SCENARIO, 1, relaxed).cash).toBe(150000);
  });

  it('incidents knob multiplies threat odds and shows up in the post-mortem odds', () => {
    const c = cloneContent();
    const t = c.threats.credential_stuffing!;
    const std = threatOdds(t, newGame(c, SCENARIO, 1));
    const hard = threatOdds(t, newGame(c, SCENARIO, 1, { ...STANDARD, incidents: 3 }));
    expect(hard.chance).toBeCloseTo(std.chance * 2);
    expect(hard.applied.at(-1)).toEqual({ label: 'Brutal difficulty', multiply: 2 });
  });

  it('client knob scales trust losses and gains', () => {
    const c = calmContent();
    const s = newGame(c, SCENARIO, 1, brutal);
    const before = s.clients.kestrel!.trust;
    applyEffects(s, c, { trust: { kestrel: -10 } }, 'test');
    expect(s.clients.kestrel!.trust).toBe(before - 20);
    applyEffects(s, c, { trust: { kestrel: 10 } }, 'test');
    expect(s.clients.kestrel!.trust).toBe(before - 15);
    expect(scaleTrust({ difficulty: relaxed }, -3)).toBe(-2);
    expect(scaleTrust({ difficulty: relaxed }, -1)).toBe(-1);
  });

  it('relaxed incidents skips the last outside-world slot and leaves other draws alone', () => {
    const c = calmContent();
    for (const seed of [1, 2, 3]) {
      const std = newGame(c, SCENARIO, seed);
      const easy = newGame(c, SCENARIO, seed, { ...STANDARD, incidents: 0 });
      expect(easy.draws!.slot_c_event).toBeUndefined();
      expect(easy.draws!.slot_c_week).toBeUndefined();
      const rest = { ...std.draws! };
      delete rest.slot_c_event;
      delete rest.slot_c_week;
      expect(easy.draws).toEqual(rest);
    }
  });

  it('auditor knob changes the starting sample sizes', () => {
    const c = calmContent();
    const requests = (d: Difficulty) => {
      let s = newGame(c, SCENARIO, 3, d);
      while (s.week < 12) s = endWeek(s, c).state;
      s = structuredClone(s);
      startAuditDraft(s, c, 'kestrel_type2');
      return s.audit!.requests.length;
    };
    expect(requests({ ...STANDARD, auditor: 0 })).toBeLessThan(requests(STANDARD));
    expect(requests({ ...STANDARD, auditor: 2 })).toBeGreaterThan(requests(STANDARD));
  });

  it('Brutal goes worse than Relaxed over many seeds', () => {
    const c = cloneContent();
    let easy = 0;
    let hard = 0;
    for (let seed = 1; seed <= 15; seed++) {
      easy += playGame(c, SCENARIO, seed, doNothing, relaxed).state.incidents.length;
      hard += playGame(c, SCENARIO, seed, doNothing, brutal).state.incidents.length;
    }
    expect(hard).toBeGreaterThan(easy);
  });
});
