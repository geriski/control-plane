import { useState } from 'react';
import type { FieldDef, ResourceType } from '../../content/schemas.ts';
import {
  creatable,
  approvalProcess,
  fieldCost,
  formatValue,
  hours,
  money,
  pendingHours,
  pendingValue,
  resourceCost,
  type ConfigChange,
  type FieldValue,
  type GameState,
  type ResourceInstance,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, CardHeader, Empty, ScreenTitle, cx } from '../components.tsx';

export function ConsoleScreen() {
  const { game, selectedResource, selectResource } = useGame();
  const [creating, setCreating] = useState<string | null>(null);
  if (!game) return null;
  const all = game.resourceOrder.map((id) => game.resources[id]!).filter(Boolean);
  // Types you already run first, then the catalogue of things you could create.
  const owned = new Set(all.map((r) => r.type));
  const types = Object.values(content.resources).sort(
    (a, b) => Number(owned.has(b.id)) - Number(owned.has(a.id)),
  );
  const current = creating ? null : (game.resources[selectedResource ?? ''] ?? all[0]);
  const approval = approvalProcess(game, content);

  return (
    <div>
      <ScreenTitle
        title="Console"
        subtitle="Changes are queued now and applied at the end of the week."
        aside={
          approval ? (
            <Badge tone="good">
              Change approval on: +{hours(approval.hours)} and a ticket per change
            </Badge>
          ) : (
            <Badge tone="warn">Change approval off: changes leave no ticket</Badge>
          )
        }
      />
      <div className="grid grid-cols-[280px_1fr] gap-6">
        <div className="space-y-4">
          {types.map((t) => {
            const list = all.filter((r) => r.type === t.id);
            const canCreate = creatable(content, game.scenarioId, t.id);
            if (!list.length && !canCreate) return null;
            return (
              <Card key={t.id} className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
                  <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    {t.kind === 'account' || t.name.includes('(') ? t.name : `${t.name}s`}
                  </span>
                  {canCreate && game.phase === 'playing' && (
                    <button
                      type="button"
                      className="text-xs font-medium text-indigo-600 hover:underline"
                      onClick={() => setCreating(t.id)}
                    >
                      + Create
                    </button>
                  )}
                </div>
                <ul>
                  {list.map((r) => {
                    const pend = game.pending.filter(
                      (p) => p.change.kind === 'set' && p.change.resourceId === r.id,
                    ).length;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setCreating(null);
                            selectResource(r.id);
                          }}
                          className={cx(
                            'flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-slate-50',
                            current?.id === r.id && 'bg-indigo-50 font-medium text-indigo-700',
                          )}
                        >
                          <span className="truncate font-mono text-[13px]">{r.name}</span>
                          {pend > 0 && <Badge tone="accent">{pend} pending</Badge>}
                        </button>
                      </li>
                    );
                  })}
                  {game.pending
                    .filter((p) => p.change.kind === 'create' && p.change.type === t.id)
                    .map((p) => (
                      <li
                        key={p.id}
                        className="px-4 py-2 font-mono text-[13px] text-slate-400 italic"
                      >
                        {p.change.kind === 'create' && p.change.name} (creating)
                      </li>
                    ))}
                </ul>
              </Card>
            );
          })}
        </div>
        <div className="space-y-6">
          {creating ? (
            <CreateForm type={content.resources[creating]!} onDone={() => setCreating(null)} />
          ) : current ? (
            <ResourceForm game={game} r={current} />
          ) : (
            <Empty>Select a resource.</Empty>
          )}
          <PendingCard />
        </div>
      </div>
    </div>
  );
}

function ResourceForm({ game, r }: { game: GameState; r: ResourceInstance }) {
  const type = content.resources[r.type]!;
  const cost = resourceCost(content, r, game.priceMultiplier);
  const client = r.client ? game.clients[r.client]?.name : null;
  return (
    <Card>
      <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
        <div>
          <div className="text-xs text-slate-500">{type.name}</div>
          <h2 className="font-mono text-lg font-semibold">{r.name}</h2>
          <p className="mt-1 text-sm text-slate-500">{type.description}</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-lg">{money(cost.total)}/mo</div>
          {client && <Badge tone="info">Client: {client}</Badge>}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {type.fields.map((f) => (
          <FieldRow key={f.id} game={game} r={r} f={f} />
        ))}
      </div>
    </Card>
  );
}

function FieldRow({ game, r, f }: { game: GameState; r: ResourceInstance; f: FieldDef }) {
  const queue = useGame((s) => s.queueChange);
  const current = r.fields[f.id]!;
  const pending = pendingValue(game, r.id, f.id);
  const shown = pending ?? current;
  const disabled = f.readonly || game.phase !== 'playing';
  const set = (value: FieldValue) => queue({ kind: 'set', resourceId: r.id, field: f.id, value });
  const delta = (v: FieldValue) => fieldCost(f, v) - fieldCost(f, current);

  return (
    <div className="grid grid-cols-[1fr_300px] items-center gap-6 px-6 py-3">
      <div>
        <div className="flex items-center gap-2 text-sm font-medium">
          {f.label}
          {pending !== undefined && (
            <Badge tone="accent">
              {formatValue(f, current)} → {formatValue(f, pending)} at end of week
            </Badge>
          )}
        </div>
        <div className="text-xs text-slate-500">
          {f.description ? `${f.description} ` : ''}
          {f.readonly ? 'Read-only.' : `Change: ${hours(f.change_hours)}.`}
        </div>
      </div>
      <div>
        {f.type === 'enum' && (
          <select
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50 disabled:text-slate-500"
            value={String(shown)}
            disabled={disabled}
            onChange={(e) => {
              const opt = f.options!.find((o) => String(o.value) === e.target.value)!;
              set(opt.value);
            }}
          >
            {f.options!.map((o) => {
              const d = delta(o.value);
              return (
                <option key={String(o.value)} value={String(o.value)}>
                  {o.label}
                  {d !== 0 && o.value !== current
                    ? ` (${d > 0 ? '+' : ''}${money(d * game.priceMultiplier)}/mo)`
                    : ''}
                </option>
              );
            })}
          </select>
        )}
        {f.type === 'bool' && (
          <label className={cx('flex items-center gap-3 text-sm', disabled && 'opacity-60')}>
            <button
              type="button"
              role="switch"
              aria-checked={shown === true}
              disabled={disabled}
              onClick={() => set(!shown)}
              className={cx(
                'relative h-6 w-11 rounded-full transition-colors',
                shown ? 'bg-indigo-600' : 'bg-slate-300',
              )}
            >
              <span
                className={cx(
                  'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all',
                  shown ? 'left-[22px]' : 'left-0.5',
                )}
              />
            </button>
            {shown ? 'On' : 'Off'}
            {delta(!shown) !== 0 && (
              <span className="text-xs text-slate-500">
                ({delta(!current) > 0 ? '+' : ''}
                {money(delta(!current) * game.priceMultiplier)}/mo if {current ? 'off' : 'on'})
              </span>
            )}
          </label>
        )}
        {f.type === 'int' && (
          <div className="flex items-center gap-2">
            <Button
              disabled={disabled || (f.min !== undefined && Number(shown) <= f.min)}
              onClick={() => set(Number(shown) - 1)}
            >
              −
            </Button>
            <span className="w-10 text-center font-mono">{String(shown)}</span>
            <Button
              disabled={disabled || (f.max !== undefined && Number(shown) >= f.max)}
              onClick={() => set(Number(shown) + 1)}
            >
              +
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function CreateForm({ type, onDone }: { type: ResourceType; onDone: () => void }) {
  const { game, queueChange } = useGame();
  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [fields, setFields] = useState<Record<string, FieldValue>>({});
  if (!game) return null;
  const id = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const approval = approvalProcess(game, content);
  const total = (type.create_hours ?? 0) + (approval?.hours ?? 0);
  const editable = type.fields.filter((f) => !f.readonly);
  const submit = () => {
    const change: ConfigChange = {
      kind: 'create',
      type: type.id,
      resourceId: id,
      name: id,
      client: client || null,
      fields,
    };
    if (queueChange(change)) onDone();
  };
  return (
    <Card>
      <CardHeader
        title={`Create ${type.name.toLowerCase()}`}
        aside={<span className="text-sm text-slate-500">{hours(total)}</span>}
      />
      <div className="space-y-4 px-6 py-4">
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm">
            <span className="font-medium">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. kestrel-exports"
              className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono"
            />
            {id && id !== name && (
              <span className="text-xs text-slate-500">Will be created as {id}</span>
            )}
          </label>
          <label className="text-sm">
            <span className="font-medium">Client data tag</span>
            <select
              value={client}
              onChange={(e) => setClient(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
            >
              <option value="">None</option>
              {Object.values(game.clients).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Fields left alone use Nimbus defaults. Check them: defaults are rarely what you want.
        </p>
        <div className="grid grid-cols-2 gap-4">
          {editable.map((f) => {
            const v = fields[f.id] ?? f.default;
            return (
              <label key={f.id} className="text-sm">
                <span className="font-medium">{f.label}</span>
                {f.type === 'enum' ? (
                  <select
                    value={String(v)}
                    onChange={(e) =>
                      setFields({
                        ...fields,
                        [f.id]: f.options!.find((o) => String(o.value) === e.target.value)!.value,
                      })
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
                  >
                    {f.options!.map((o) => (
                      <option key={String(o.value)} value={String(o.value)}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'bool' ? (
                  <select
                    value={String(v)}
                    onChange={(e) => setFields({ ...fields, [f.id]: e.target.value === 'true' })}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5"
                  >
                    <option value="false">Off</option>
                    <option value="true">On</option>
                  </select>
                ) : (
                  <input
                    type="number"
                    value={Number(v)}
                    min={f.min}
                    max={f.max}
                    onChange={(e) => setFields({ ...fields, [f.id]: Number(e.target.value) })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5"
                  />
                )}
              </label>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Button variant="primary" disabled={!id} onClick={submit}>
            Queue creation ({hours(total)})
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  );
}

function PendingCard() {
  const { game, cancelChange } = useGame();
  if (!game) return null;
  return (
    <Card>
      <CardHeader
        title="Pending changes"
        aside={
          <span className="text-sm text-slate-500">Applied at the end of week {game.week}</span>
        }
      />
      {game.pending.length === 0 ? (
        <Empty>No changes queued.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {game.pending.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-4 px-4 py-2 text-sm">
              <span>{describe(game, p.change)}</span>
              <span className="flex items-center gap-3">
                {p.approvalProcessId && <Badge tone="good">ticketed</Badge>}
                <span className="font-mono text-slate-500">{hours(pendingHours(p))}</span>
                <Button variant="ghost" onClick={() => cancelChange(p.id)}>
                  Cancel
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function describe(game: GameState, c: ConfigChange): string {
  if (c.kind === 'create')
    return `Create ${content.resources[c.type]?.name.toLowerCase()} ${c.name}`;
  const r = game.resources[c.resourceId];
  const f = r ? content.resources[r.type]?.fields.find((x) => x.id === c.field) : undefined;
  return `${r?.name}: ${f?.label ?? c.field} → ${formatValue(f, c.value)}`;
}
