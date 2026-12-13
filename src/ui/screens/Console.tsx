import { useState } from 'react';
import type { FieldDef, ResourceType } from '../../content/schemas.ts';
import {
  creatable,
  approvalProcess,
  defaultFields,
  fieldCost,
  formatValue,
  hours,
  money,
  pendingHours,
  pendingValue,
  resourceCost,
  type ConfigChange,
  type Environment,
  type FieldValue,
  type GameState,
  type ResourceInstance,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, CardHeader, Empty, ScreenTitle, cx } from '../components.tsx';

/** Resource types a test environment is built from (others can still be created in production). */
const TEST_TYPES = ['database', 'container_cluster', 'container_registry'];

/** A resource's outgoing connections, flagging a test resource wired into production. */
function connections(game: GameState, r: ResourceInstance) {
  const type = content.resources[r.type];
  return (type?.fields ?? [])
    .filter((f) => f.type === 'link' && r.fields[f.id])
    .map((f) => {
      const target = String(r.fields[f.id]);
      const t = game.resources[target];
      return {
        field: f.id,
        label: f.label,
        target,
        crosses: envOf(r) === 'test' && !!t && envOf(t) === 'production',
      };
    });
}

/** Resources whose connections point at this one. */
function connectedFrom(game: GameState, r: ResourceInstance) {
  return game.resourceOrder
    .map((id) => game.resources[id]!)
    .filter(
      (o) =>
        o &&
        (content.resources[o.type]?.fields ?? []).some(
          (f) => f.type === 'link' && o.fields[f.id] === r.id,
        ),
    );
}

function envOf(r: ResourceInstance): Environment {
  return r.environment ?? 'production';
}

/** Fields the console shows for a resource in this environment. */
function visibleFields(type: ResourceType, env: Environment): FieldDef[] {
  return type.fields.filter((f) => !f.only_in || f.only_in === env);
}

export function ConsoleScreen() {
  const { game, selectedResource, selectResource } = useGame();
  const [creating, setCreating] = useState<{ type: string; env: Environment } | null>(null);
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
          {(['production', 'test', 'catalogue'] as const).map((group) => {
            const env: Environment = group === 'test' ? 'test' : 'production';
            const inEnv = all.filter((r) => envOf(r) === env);
            const creatingHere = game.pending.filter(
              (p) => p.change.kind === 'create' && (p.change.environment ?? 'production') === env,
            );
            const ownedHere = new Set([
              ...inEnv.map((r) => r.type),
              ...creatingHere.map((p) => (p.change.kind === 'create' ? p.change.type : '')),
            ]);
            const shownTypes =
              group === 'production'
                ? types.filter((t) => ownedHere.has(t.id))
                : group === 'catalogue'
                  ? types.filter((t) => !ownedHere.has(t.id))
                  : types.filter(
                      (t) =>
                        ownedHere.has(t.id) ||
                        (TEST_TYPES.includes(t.id) && creatable(content, game.scenarioId, t.id)),
                    );
            if (group !== 'production' && !shownTypes.length) return null;
            return (
              <div key={group} className="space-y-3">
                <div className="flex items-baseline justify-between px-1">
                  <span className="text-sm font-semibold text-slate-700">
                    {group === 'production'
                      ? 'Production'
                      : group === 'test'
                        ? 'Test environment'
                        : 'More you could create'}
                  </span>
                  {env === 'test' && !inEnv.length && !creatingHere.length && (
                    <span className="text-xs text-slate-500">nothing built yet</span>
                  )}
                </div>
                {env === 'test' && !inEnv.length && !creatingHere.length && (
                  <p className="px-1 text-xs text-slate-500">
                    Create a database, a registry and a cluster here and connect them, or run the
                    test environment template from Exercises.
                  </p>
                )}
                {shownTypes.map((t) => {
                  const list = inEnv.filter((r) => r.type === t.id);
                  const pendingHere = creatingHere.filter(
                    (p) => p.change.kind === 'create' && p.change.type === t.id,
                  );
                  const canCreate = creatable(content, game.scenarioId, t.id);
                  if (!list.length && !pendingHere.length && !canCreate) return null;
                  return (
                    <Card
                      key={t.id}
                      className={cx('overflow-hidden', env === 'test' && 'border-dashed')}
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
                        <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                          {t.kind === 'account' || t.name.includes('(')
                            ? t.name
                            : t.name.endsWith('y')
                              ? `${t.name.slice(0, -1)}ies`
                              : `${t.name}s`}
                        </span>
                        {canCreate && game.phase === 'playing' && (
                          <button
                            type="button"
                            className="text-xs font-medium text-indigo-600 hover:underline"
                            onClick={() => setCreating({ type: t.id, env })}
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
                          const links = connections(game, r);
                          return (
                            <li key={r.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setCreating(null);
                                  selectResource(r.id);
                                }}
                                className={cx(
                                  'flex w-full flex-col px-4 py-2 text-left text-sm hover:bg-slate-50',
                                  current?.id === r.id &&
                                    'bg-indigo-50 font-medium text-indigo-700',
                                )}
                              >
                                <span className="flex w-full items-center justify-between">
                                  <span className="truncate font-mono text-[13px]">{r.name}</span>
                                  {pend > 0 && <Badge tone="accent">{pend} pending</Badge>}
                                </span>
                                {links.map((l) => (
                                  <span
                                    key={l.field}
                                    className={cx(
                                      'truncate font-mono text-[11px]',
                                      l.crosses ? 'font-semibold text-rose-600' : 'text-slate-400',
                                    )}
                                  >
                                    → {l.target}
                                    {l.crosses ? ' (production!)' : ''}
                                  </span>
                                ))}
                              </button>
                            </li>
                          );
                        })}
                        {pendingHere.map((p) => (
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
            );
          })}
        </div>
        <div className="space-y-6">
          {creating ? (
            <CreateForm
              type={content.resources[creating.type]!}
              env={creating.env}
              onDone={() => setCreating(null)}
            />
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
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {type.name}
            {envOf(r) === 'test' && <Badge tone="warn">Test environment</Badge>}
          </div>
          <h2 className="font-mono text-lg font-semibold">{r.name}</h2>
          <p className="mt-1 text-sm text-slate-500">{type.description}</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-lg">{money(cost.total)}/mo</div>
          {client && <Badge tone="info">Client: {client}</Badge>}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {visibleFields(type, envOf(r))
          .filter((f) => f.type !== 'link' || envOf(r) === 'test' || r.fields[f.id])
          .map((f) => (
            <FieldRow key={f.id} game={game} r={r} f={f} />
          ))}
      </div>
      {connectedFrom(game, r).length > 0 && (
        <div className="border-t border-slate-200 px-6 py-3 text-sm">
          <span className="font-medium">Connected from: </span>
          {connectedFrom(game, r).map((o, i) => (
            <span key={o.id} className="font-mono text-[13px]">
              {i > 0 && ', '}
              {o.name}
              {envOf(o) !== envOf(r) && (
                <span className="font-sans font-semibold text-rose-600"> ({envOf(o)})</span>
              )}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}

function FieldRow({ game, r, f }: { game: GameState; r: ResourceInstance; f: FieldDef }) {
  const queue = useGame((s) => s.queueChange);
  const current = r.fields[f.id]!;
  const pending = pendingValue(game, r.id, f.id);
  const shown = pending ?? current;
  const disabled =
    f.readonly || game.phase !== 'playing' || (f.type === 'link' && envOf(r) === 'production');
  const linkTarget = f.type === 'link' ? game.resources[String(shown)] : undefined;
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
          {f.readonly
            ? 'Read-only.'
            : f.type === 'link' && envOf(r) === 'production'
              ? 'Production wiring is fixed.'
              : `Change: ${hours(f.change_hours)}.`}
          {linkTarget && envOf(r) === 'test' && envOf(linkTarget) === 'production' && (
            <span className="ml-1 font-semibold text-rose-600">
              This test resource is connected to production.
            </span>
          )}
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
            {f
              .options!.filter((o) => !o.only_in || o.only_in === envOf(r))
              .map((o) => {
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
        {f.type === 'link' && (
          <LinkSelect
            game={game}
            f={f}
            value={String(shown)}
            disabled={disabled}
            exclude={r.id}
            onChange={set}
          />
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

/** A select of every resource (and pending creation) a link field can point at. */
function LinkSelect({
  game,
  f,
  value,
  disabled,
  exclude,
  onChange,
}: {
  game: GameState;
  f: FieldDef;
  value: string;
  disabled?: boolean;
  exclude?: string;
  onChange: (v: string) => void;
}) {
  const existing = game.resourceOrder
    .map((id) => game.resources[id]!)
    .filter((t) => t && t.type === f.target && t.id !== exclude)
    .map((t) => ({ id: t.id, env: envOf(t) }));
  const pending = game.pending.flatMap((p) =>
    p.change.kind === 'create' && p.change.type === f.target
      ? [{ id: p.change.resourceId, env: p.change.environment ?? ('production' as Environment) }]
      : [],
  );
  return (
    <select
      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50 disabled:text-slate-500"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Not connected</option>
      {[...existing, ...pending].map((t) => (
        <option key={t.id} value={t.id}>
          {t.id} ({t.env})
        </option>
      ))}
    </select>
  );
}

function CreateForm({
  type,
  env,
  onDone,
}: {
  type: ResourceType;
  env: Environment;
  onDone: () => void;
}) {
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
  const editable = visibleFields(type, env).filter((f) => !f.readonly);
  const defaults = defaultFields(type, env);
  const submit = () => {
    const change: ConfigChange = {
      kind: 'create',
      type: type.id,
      resourceId: id,
      name: id,
      client: client || null,
      ...(env === 'test' ? { environment: 'test' as const } : {}),
      fields,
    };
    if (queueChange(change)) onDone();
  };
  return (
    <Card>
      <CardHeader
        title={`Create ${env === 'test' ? 'test ' : ''}${type.name.toLowerCase()}`}
        aside={<span className="text-sm text-slate-500">{hours(total)}</span>}
      />
      <div className="space-y-4 px-6 py-4">
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm">
            <span className="font-medium">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`e.g. ${exampleName(game.scenarioId, type.id)}`}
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
            const v = fields[f.id] ?? defaults[f.id] ?? f.default;
            return (
              <label key={f.id} className="text-sm">
                <span className="font-medium">{f.label}</span>
                {f.type === 'link' ? (
                  <LinkSelect
                    game={game}
                    f={f}
                    value={String(v)}
                    onChange={(x) => setFields({ ...fields, [f.id]: x })}
                  />
                ) : f.type === 'enum' ? (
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
                    {f
                      .options!.filter((o) => !o.only_in || o.only_in === env)
                      .map((o) => (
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
    return `Create ${c.environment === 'test' ? 'test ' : ''}${content.resources[c.type]?.name.toLowerCase()} ${c.name}`;
  const r = game.resources[c.resourceId];
  const f = r ? content.resources[r.type]?.fields.find((x) => x.id === c.field) : undefined;
  return `${r?.name}: ${f?.label ?? c.field} → ${formatValue(f, c.value)}`;
}

/** A name hint for a new resource, using this scenario's main client: "orchard-bucket". */
function exampleName(scenarioId: string, typeId: string): string {
  const clients = content.scenarios[scenarioId]?.clients ?? [];
  const main = clients.find((c) => c.main) ?? clients[0];
  const prefix = main?.name.split(' ')[0]?.toLowerCase() ?? 'customer';
  return `${prefix}-${typeId.replace(/_/g, '-')}`;
}
