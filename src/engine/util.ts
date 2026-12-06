import type { Scalar } from '../content/schemas.ts';
import type { GameState, LogEntry, LogKind } from './state.ts';

export function nextId(state: GameState, prefix: string): string {
  state.counter += 1;
  return `${prefix}-${state.counter}`;
}

export function log(
  state: GameState,
  kind: LogKind,
  text: string,
  data?: Record<string, Scalar | Scalar[]>,
  warn?: boolean,
): LogEntry {
  const entry: LogEntry = { seq: state.log.length + 1, week: state.week, kind, text };
  if (data) entry.data = data;
  if (warn) entry.warn = true;
  state.log.push(entry);
  return entry;
}

export function money(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}£${Math.round(Math.abs(n)).toLocaleString('en-GB')}`;
}

export function pct(n: number): string {
  const v = n * 100;
  return `${v < 1 && v > 0 ? v.toFixed(1) : Math.round(v)}%`;
}

export function hours(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, '')}h`;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function template(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function hoursLeft(state: GameState): number {
  return state.capacityHours - state.toilHours - state.hoursSpent;
}
