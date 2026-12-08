import type { ContentPack, Effects } from '../content/schemas.ts';
import { applyChange, fieldDef, formatValue } from './changes.ts';
import { evaluate, instancesOf } from './predicates.ts';
import type { GameState } from './state.ts';
import { clamp, log, money } from './util.ts';
import { scaleTrust } from './difficulty.ts';

/** Apply content-defined effects to a mutable state. Logs each one. */
export function applyEffects(
  state: GameState,
  content: ContentPack,
  effects: Effects | undefined,
  reason: string,
): void {
  if (!effects) return;
  const parts: string[] = [];
  if (effects.cash) {
    state.cash += effects.cash;
    parts.push(`cash ${effects.cash > 0 ? '+' : ''}${money(effects.cash)}`);
  }
  for (const [key, delta] of Object.entries(effects.trust ?? {})) {
    // "main" means the scenario's main client, so shared threats work in any scenario.
    const c =
      key === 'main' ? Object.values(state.clients).find((x) => x.main) : state.clients[key];
    if (!c) continue;
    const scaled = scaleTrust(state, delta);
    c.trust = clamp(c.trust + scaled, 0, 100);
    parts.push(`${c.name} trust ${scaled > 0 ? '+' : ''}${scaled}`);
  }
  for (const [k, v] of Object.entries(effects.flags ?? {})) state.flags[k] = v;
  if (effects.capacity) {
    state.capacityHours = Math.max(0, state.capacityHours + effects.capacity);
    parts.push(`engineer capacity ${effects.capacity > 0 ? '+' : ''}${effects.capacity}h/week`);
  }
  if (effects.revenue_monthly) {
    state.revenueMonthly += effects.revenue_monthly;
    parts.push(
      `revenue ${effects.revenue_monthly > 0 ? '+' : ''}${money(effects.revenue_monthly)}/month`,
    );
  }
  if (effects.salaries_monthly) {
    state.salariesMonthly += effects.salaries_monthly;
    parts.push(
      `salaries ${effects.salaries_monthly > 0 ? '+' : ''}${money(effects.salaries_monthly)}/month`,
    );
  }
  if (effects.price_multiplier) {
    state.priceMultiplier *= effects.price_multiplier;
    parts.push(`cloud prices ×${effects.price_multiplier}`);
  }
  if (effects.sign_client && state.clients[effects.sign_client]) {
    state.clients[effects.sign_client]!.signed = true;
    parts.push(`${state.clients[effects.sign_client]!.name} signed`);
  }
  if (effects.drop_client && state.clients[effects.drop_client]) {
    state.clients[effects.drop_client]!.signed = false;
    parts.push(`${state.clients[effects.drop_client]!.name} walked away`);
  }
  for (const s of effects.set_fields ?? []) {
    if (!state.resources[s.resource] || s.value === null) continue;
    applyChange(
      state,
      content,
      { kind: 'set', resourceId: s.resource, field: s.field, value: s.value },
      'console',
      {
        accidental: true,
      },
    );
  }
  for (const u of effects.update_fields ?? []) {
    if (u.value === null) continue;
    const value = u.value;
    for (const r of instancesOf(state, u.type)) {
      if (u.where && !evaluate(u.where, state, r)) continue;
      const def = fieldDef(content, r.type, u.field);
      if (!def) continue;
      if (r.fields[u.field] === value) {
        if (!u.as_change) r.setWeek[u.field] = state.week;
        continue;
      }
      if (u.as_change) {
        applyChange(
          state,
          content,
          { kind: 'set', resourceId: r.id, field: u.field, value },
          'console',
        );
      } else {
        r.fields[u.field] = value;
        r.setWeek[u.field] = state.week;
        parts.push(`${r.name} ${def.label.toLowerCase()} → ${formatValue(def, value)}`);
      }
    }
  }
  if (parts.length) log(state, 'effects', `${reason}: ${parts.join(', ')}.`);
}
