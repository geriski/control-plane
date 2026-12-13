import { hasObligations, obligationRegister, unreviewedClients } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Card, Empty, Markdown, ScreenTitle, cx } from '../components.tsx';

export function DocumentsScreen() {
  const { game, selectedDoc, openDoc } = useGame();
  if (!game) return null;
  const docs = content.scenarios[game.scenarioId]?.documents ?? [];
  const current = docs.find((d) => d.id === selectedDoc) ?? docs[0];
  return (
    <div>
      <ScreenTitle
        title="Documents"
        subtitle="Requirement documents. Not everything in here will arrive as a task."
      />
      <Obligations />
      {docs.length === 0 ? (
        <Empty>No documents in this scenario.</Empty>
      ) : (
        <div className="grid grid-cols-[260px_1fr] gap-6">
          <Card className="h-fit overflow-hidden">
            <ul>
              {docs.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => openDoc(d.id)}
                    className={cx(
                      'w-full px-4 py-3 text-left text-sm hover:bg-slate-50',
                      current?.id === d.id && 'bg-indigo-50 font-medium text-indigo-700',
                    )}
                  >
                    {d.title}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {current && (
            <Card className="max-w-3xl px-10 py-8">
              <Markdown>{content.docs[current.id] ?? ''}</Markdown>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The obligations register: what contract reviews (or client complaints) have
 * found, and what the last check said. Not live: things may have changed since.
 */
function Obligations() {
  const { game, go } = useGame();
  if (!game || !hasObligations(content, game.scenarioId)) return null;
  const list = obligationRegister(game, content).filter((o) => game.clients[o.clientId]?.signed);
  const unread = unreviewedClients(game, content).map(
    (id) => content.scenarios[game.scenarioId]!.clients.find((c) => c.id === id)!.name,
  );
  return (
    <Card className="mb-6 px-6 py-4">
      <h2 className="font-semibold">Obligations register</h2>
      <p className="mt-1 text-sm text-slate-600">
        What your contract reviews have found, and what the last check said. A broken obligation
        costs that client trust every week, whether or not it is on here. Contract reviews and the
        delivery status check are under{' '}
        <button type="button" className="text-indigo-700 underline" onClick={() => go('exercises')}>
          Exercises
        </button>
        ; the contract obligations review process re-checks the register on its schedule.
      </p>
      {list.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {list.map((o) => (
            <li key={`${o.clientId}.${o.id}`} className="flex items-center gap-3">
              <Badge tone={o.checkedWeek < o.fromWeek ? 'neutral' : o.held ? 'good' : 'bad'}>
                {game.week < o.fromWeek
                  ? `From week ${o.fromWeek}`
                  : o.checkedWeek < o.fromWeek
                    ? 'Not checked since it started'
                    : o.held
                      ? 'Kept'
                      : 'Broken'}
              </Badge>
              <span className="text-slate-500">{o.client}</span>
              <span>{o.label}</span>
              <span className="ml-auto text-xs text-slate-500">
                {o.checkedWeek === game.week
                  ? 'checked this week'
                  : `last checked week ${o.checkedWeek}`}
                {o.how === 'complaint' && ' · found by complaint'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {unread.length > 0 && (
        <p className="mt-3 text-sm text-amber-700">Not reviewed yet: {unread.join(', ')}.</p>
      )}
    </Card>
  );
}
