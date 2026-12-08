import { useState } from 'react';
import { content, useGame } from '../../store/game.ts';
import { Card, CardHeader, Empty, ScreenTitle, cx } from '../components.tsx';
import { ConceptBody } from '../learning.tsx';

export function GlossaryScreen() {
  const game = useGame((s) => s.game);
  const [selected, setSelected] = useState<string | null>(null);
  if (!game) return null;
  const seen = (game.concepts ?? [])
    .map((c) => ({ ...c, concept: content.concepts[c.id] }))
    .filter((c) => !!c.concept)
    .sort((a, b) => a.concept!.term.localeCompare(b.concept!.term));
  const total = Object.keys(content.concepts).length;
  const current = seen.find((c) => c.id === selected) ?? seen[0];
  return (
    <div>
      <ScreenTitle
        title="Glossary"
        subtitle={`Concepts you've met in this run: ${seen.length} of ${total}. New ones appear the first time they come up.`}
      />
      <div className="grid grid-cols-[280px_1fr] gap-6">
        <Card className="overflow-hidden">
          <CardHeader title="Concepts" />
          {seen.length === 0 && <Empty>None yet.</Empty>}
          <ul className="divide-y divide-slate-100">
            {seen.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id)}
                  className={cx(
                    'w-full px-4 py-2 text-left text-sm hover:bg-slate-50',
                    current?.id === c.id && 'bg-indigo-50/60 font-medium',
                  )}
                >
                  {c.concept!.term}
                  <span className="block text-xs text-slate-400">Met in week {c.week}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {current?.concept && (
          <Card>
            <CardHeader title={current.concept.term} />
            <div className="px-6 py-4">
              <ConceptBody concept={current.concept} />
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
