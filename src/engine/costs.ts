import type { ContentPack, FieldDef } from '../content/schemas.ts';
import type { FieldValue, GameState, ResourceInstance } from './state.ts';

export interface CostLine {
  label: string;
  amount: number;
}

export interface ResourceCost {
  resourceId: string;
  name: string;
  type: string;
  total: number;
  lines: CostLine[];
}

export function fieldCost(field: FieldDef, value: FieldValue): number {
  if (field.type === 'int')
    return typeof value === 'number' ? value * (field.cost_per_unit ?? 0) : 0;
  return field.options?.find((o) => o.value === value)?.cost_add ?? 0;
}

/** Monthly cost of one instance, before the price multiplier is applied to the total. */
export function resourceCost(
  content: ContentPack,
  r: Pick<ResourceInstance, 'id' | 'name' | 'type' | 'fields'>,
  priceMultiplier = 1,
): ResourceCost {
  const type = content.resources[r.type];
  if (!type) return { resourceId: r.id, name: r.name, type: r.type, total: 0, lines: [] };
  const lines: CostLine[] = [];
  if (type.base_monthly) lines.push({ label: 'Base', amount: type.base_monthly });
  for (const f of type.fields) {
    const v = r.fields[f.id];
    if (v === undefined) continue;
    const c = fieldCost(f, v);
    if (c !== 0) {
      const opt = f.options?.find((o) => o.value === v);
      lines.push({ label: `${f.label}: ${opt?.label ?? String(v)}`, amount: c });
    }
  }
  if (priceMultiplier !== 1) {
    const sub = lines.reduce((s, l) => s + l.amount, 0);
    lines.push({ label: 'Nimbus price change', amount: sub * (priceMultiplier - 1) });
  }
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return { resourceId: r.id, name: r.name, type: r.type, total, lines };
}

export function cloudBill(
  state: GameState,
  content: ContentPack,
): { total: number; resources: ResourceCost[] } {
  const resources = state.resourceOrder
    .map((id) => state.resources[id])
    .filter((r): r is ResourceInstance => !!r)
    .map((r) => resourceCost(content, r, state.priceMultiplier));
  return { total: resources.reduce((s, r) => s + r.total, 0), resources };
}

export function monthlyRevenue(state: GameState): number {
  return (
    state.revenueMonthly +
    Object.values(state.clients)
      .filter((c) => c.signed)
      .reduce((s, c) => s + c.revenueMonthly, 0)
  );
}

export interface Burn {
  revenue: number;
  salaries: number;
  cloud: number;
  /** Net change per month (negative = burning cash). */
  net: number;
  /** Weeks until cash runs out at this rate, or null if not burning. */
  runwayWeeks: number | null;
}

export function burn(state: GameState, content: ContentPack): Burn {
  const revenue = monthlyRevenue(state);
  const cloud = cloudBill(state, content).total;
  const net = revenue - state.salariesMonthly - cloud;
  const weekly = net / 4;
  return {
    revenue,
    salaries: state.salariesMonthly,
    cloud,
    net,
    runwayWeeks: weekly < 0 ? Math.max(0, Math.floor(state.cash / -weekly)) : null,
  };
}
