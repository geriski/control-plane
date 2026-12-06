import { describe, expect, it } from 'vitest';
import { SCENARIO, testContent } from '../testing/content.ts';
import { burn, cloudBill, resourceCost } from './costs.ts';
import { newGame } from './week.ts';
import { produce } from 'immer';

const content = testContent();

describe('costs', () => {
  it('adds base cost and option costs', () => {
    const c = resourceCost(content, {
      id: 'b',
      name: 'b',
      type: 'bucket',
      fields: {
        region: 'uk-south',
        versioning: true,
        encryption: 'customer',
        lifecycle: 'archive_90',
        public_access: false,
        classification: 'internal',
      },
    });
    // 150 base + 40 UK + 30 versioning + 25 CMK - 60 lifecycle
    expect(c.total).toBe(185);
    expect(c.lines.map((l) => l.amount)).toEqual([150, 40, 30, 25, -60]);
  });

  it('applies the price multiplier', () => {
    const c = resourceCost(
      content,
      { id: 'd', name: 'd', type: 'database', fields: { size: 'medium' } },
      1.1,
    );
    expect(c.total).toBeCloseTo(1800 * 1.1);
  });

  it('charges int fields per unit', () => {
    const c2 = structuredClone(content);
    c2.resources.identity!.fields.find((f) => f.id === 'admin_users')!.cost_per_unit = 10;
    expect(
      resourceCost(c2, { id: 'i', name: 'i', type: 'identity', fields: { admin_users: 4 } }).total,
    ).toBe(40);
  });

  it('sums the starting bill', () => {
    const s = newGame(content, SCENARIO, 1);
    // two buckets at 150, one small database at 900, account settings free
    expect(cloudBill(s, content).total).toBe(1200);
  });

  it('computes burn and runway', () => {
    const s = newGame(content, SCENARIO, 1);
    const b = burn(s, content);
    expect(b.net).toBe(9000 - 24000 - 1200);
    expect(b.runwayWeeks).toBe(Math.floor(120000 / (16200 / 4)));
    const rich = produce(s, (d) => {
      d.revenueMonthly = 100000;
    });
    expect(burn(rich, content).runwayWeeks).toBeNull();
  });
});
