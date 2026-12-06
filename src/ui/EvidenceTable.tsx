import { useState } from 'react';
import { formatValue, fieldDef, type GameState } from '../engine/index.ts';
import { content } from '../store/game.ts';
import { Badge, Empty, cx } from './components.tsx';

export interface EvidenceFilter {
  control: string;
  from: number;
  to: number;
}

export function useEvidenceFilter(game: GameState, initial?: Partial<EvidenceFilter>) {
  return useState<EvidenceFilter>({ control: '', from: 1, to: game.week, ...initial });
}

export function FilterBar({
  game,
  filter,
  setFilter,
}: {
  game: GameState;
  filter: EvidenceFilter;
  setFilter: (f: EvidenceFilter) => void;
}) {
  const controls = Object.keys(game.processes);
  const weeks = Array.from({ length: content.scenarios[game.scenarioId]!.weeks }, (_, i) => i + 1);
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">
        Control
        <select
          value={filter.control}
          onChange={(e) => setFilter({ ...filter, control: e.target.value })}
          className="rounded-md border border-slate-300 bg-white px-2 py-1"
        >
          <option value="">All</option>
          {controls.map((c) => (
            <option key={c} value={c}>
              {content.processes[c]?.name ?? c}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        Weeks
        <select
          value={filter.from}
          onChange={(e) => setFilter({ ...filter, from: Number(e.target.value) })}
          className="rounded-md border border-slate-300 bg-white px-2 py-1"
        >
          {weeks.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </select>
        to
        <select
          value={filter.to}
          onChange={(e) => setFilter({ ...filter, to: Number(e.target.value) })}
          className="rounded-md border border-slate-300 bg-white px-2 py-1"
        >
          {weeks.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Evidence records, optionally selectable (used by the audit room). */
export function EvidenceList({
  game,
  filter,
  selected,
  onToggle,
}: {
  game: GameState;
  filter: EvidenceFilter;
  selected?: string[];
  onToggle?: (id: string) => void;
}) {
  const rows = game.evidence.filter(
    (e) =>
      (!filter.control || e.processId === filter.control) &&
      e.week >= filter.from &&
      e.week <= filter.to,
  );
  if (!rows.length) return <Empty>No evidence records match.</Empty>;
  return (
    <table className="w-full text-sm">
      <thead className="bg-slate-50 text-left text-xs text-slate-500">
        <tr>
          {onToggle && <th className="w-8 px-3 py-2" />}
          <th className="px-3 py-2">Record</th>
          <th className="px-3 py-2">Control</th>
          <th className="px-3 py-2">Week</th>
          <th className="px-3 py-2">Outcome</th>
          <th className="px-3 py-2">Details</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => {
          const isSel = selected?.includes(e.id);
          return (
            <tr
              key={e.id}
              onClick={onToggle ? () => onToggle(e.id) : undefined}
              className={cx(
                'border-t border-slate-100 align-top',
                onToggle && 'cursor-pointer hover:bg-slate-50',
                isSel && 'bg-indigo-50',
              )}
            >
              {onToggle && (
                <td className="px-3 py-2">
                  <input type="checkbox" readOnly checked={!!isSel} />
                </td>
              )}
              <td className="px-3 py-2 font-mono text-xs">{e.id}</td>
              <td className="px-3 py-2">{content.processes[e.processId]?.name ?? e.processId}</td>
              <td className="px-3 py-2">{e.week}</td>
              <td className="px-3 py-2">
                <Badge tone={e.outcome === 'pass' ? 'good' : 'warn'}>{e.outcome}</Badge>
              </td>
              <td className="px-3 py-2 text-slate-600">{e.details}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ChangeLog({ game, filter }: { game: GameState; filter: EvidenceFilter }) {
  const rows = game.changes.filter((c) => c.week >= filter.from && c.week <= filter.to);
  if (!rows.length) return <Empty>No changes recorded in these weeks.</Empty>;
  return (
    <table className="w-full text-sm">
      <thead className="bg-slate-50 text-left text-xs text-slate-500">
        <tr>
          <th className="px-3 py-2">Record</th>
          <th className="px-3 py-2">Week</th>
          <th className="px-3 py-2">Resource</th>
          <th className="px-3 py-2">Change</th>
          <th className="px-3 py-2">Source</th>
          <th className="px-3 py-2">Ticket</th>
          <th className="px-3 py-2">Approved by</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => {
          const r = game.resources[c.resourceId];
          const def = r ? fieldDef(content, r.type, c.field) : undefined;
          return (
            <tr key={c.id} className="border-t border-slate-100">
              <td className="px-3 py-2 font-mono text-xs">{c.id}</td>
              <td className="px-3 py-2">{c.week}</td>
              <td className="px-3 py-2 font-mono text-[13px]">{c.resourceName}</td>
              <td className="px-3 py-2">
                {c.field === '(created)'
                  ? 'Created'
                  : `${def?.label ?? c.field}: ${formatValue(def, c.from)} → ${formatValue(def, c.to)}`}
              </td>
              <td className="px-3 py-2">{c.source}</td>
              <td className="px-3 py-2 font-mono text-xs">
                {c.ticketId ?? <span className="text-slate-400">none</span>}
              </td>
              <td className="px-3 py-2">
                {c.approvedBy ?? <span className="text-slate-400">none</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
