import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { cloneContent, SCENARIO, testContent } from '../testing/content.ts';
import { threatOdds } from './threats.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

describe('threat odds', () => {
  const content = testContent();
  it('multiplies modifiers that apply', () => {
    const t = content.threats.public_bucket_scrape!;
    let s = newGame(content, SCENARIO, 1);
    expect(threatOdds(t, s).chance).toBeCloseTo(0.12);
    s = produce(s, (d) => {
      d.resources.settings!.fields.config_scanning = true;
    });
    const o = threatOdds(t, s);
    expect(o.chance).toBeCloseTo(0.024);
    expect(o.applied).toHaveLength(1);
  });
});

describe('incidents', () => {
  it('a certain threat fires, applies consequences and writes a post-mortem', () => {
    const c = cloneContent();
    c.threats.public_bucket_scrape!.weekly_chance = 1;
    const s0 = newGame(c, SCENARIO, 9);
    const { state, report } = endWeek(s0, c);
    const inc = state.incidents.find((i) => i.threatId === 'public_bucket_scrape')!;
    expect(inc).toBeDefined();
    expect(report.warnings.some((w) => w.kind === 'incident')).toBe(true);
    expect(state.clients.kestrel!.trust).toBeLessThanOrEqual(s0.clients.kestrel!.trust - 20);
    const pm = state.postmortems.find((p) => p.id === inc.postmortemId)!;
    expect(pm.kind).toBe('incident');
    expect(pm.odds).toContain('100%');
    expect(
      pm.timeline.some(
        (t) => t.text.includes('customer-exports') && t.text.includes('Public access'),
      ),
    ).toBe(true);
    expect(pm.refs.soc2).toContain('CC6.1');
  });

  it('timelines name account settings that were bad from the start', () => {
    const c = cloneContent();
    c.threats.credential_stuffing!.weekly_chance = 1;
    const { state } = endWeek(newGame(c, SCENARIO, 9), c);
    const pm = state.postmortems.find(
      (p) => p.title === 'Credential stuffing on an admin account',
    )!;
    expect(pm.timeline.map((t) => t.text)).toContain(
      'Identity: MFA enforcement was Off from the start.',
    );
  });

  it('respects max_fires', () => {
    const c = cloneContent();
    c.threats.zone_outage!.weekly_chance = 1;
    let s: GameState = newGame(c, SCENARIO, 2);
    for (let i = 0; i < 5; i++) s = endWeek(s, c).state;
    expect(s.incidents.filter((i) => i.threatId === 'zone_outage')).toHaveLength(2);
  });

  it('a threat that is not exposed never fires', () => {
    const c = cloneContent();
    c.threats.leaver_access!.weekly_chance = 1;
    let s: GameState = newGame(c, SCENARIO, 2);
    for (let i = 0; i < 4; i++) s = endWeek(s, c).state; // engineer leaves in week 6
    expect(s.incidents.some((i) => i.threatId === 'leaver_access')).toBe(false);
  });

  it('exposure is logged but hidden from the week report', () => {
    const content = testContent();
    const { state, report } = endWeek(newGame(content, SCENARIO, 1), content);
    expect(state.log.some((e) => e.kind === 'exposure')).toBe(true);
    expect(report.entries.some((e) => e.kind === 'exposure')).toBe(false);
  });
});
