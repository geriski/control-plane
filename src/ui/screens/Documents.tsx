import { content, useGame } from '../../store/game.ts';
import { Card, Empty, Markdown, ScreenTitle, cx } from '../components.tsx';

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
