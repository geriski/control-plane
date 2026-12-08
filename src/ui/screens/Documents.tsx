import { obligationStatus } from '../../engine/index.ts';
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

/** Each client's contract obligations and whether they hold right now. */
function Obligations() {
  const { game } = useGame();
  if (!game) return null;
  const list = obligationStatus(game, content);
  if (!list.length) return null;
  return (
    <Card className="mb-6 px-6 py-4">
      <h2 className="font-semibold">Contract obligations</h2>
      <p className="mt-1 text-sm text-slate-600">
        Checked at the end of every week. Each week one is broken costs that client trust.
      </p>
      <ul className="mt-3 space-y-1 text-sm">
        {list.map((o) => (
          <li key={`${o.clientId}.${o.id}`} className="flex items-center gap-3">
            <Badge tone={!o.active ? 'neutral' : o.holds ? 'good' : 'bad'}>
              {!o.active ? 'Not yet checked' : o.holds ? 'Kept' : 'Broken'}
            </Badge>
            <span className="text-slate-500">{o.client}</span>
            <span>{o.label}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
