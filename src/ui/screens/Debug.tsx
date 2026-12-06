import { useState } from 'react';
import { useGame } from '../../store/game.ts';
import { Button, Card, CardHeader, ScreenTitle } from '../components.tsx';

export function DebugScreen() {
  const game = useGame((s) => s.game);
  const [showState, setShowState] = useState(false);
  if (!game) return null;
  return (
    <div>
      <ScreenTitle
        title="Debug"
        subtitle="The full engine log, including hidden entries (threat exposure). Not part of the game."
        aside={
          <Button onClick={() => setShowState(!showState)}>
            {showState ? 'Hide' : 'Show'} state JSON
          </Button>
        }
      />
      {showState && (
        <Card className="mb-6 overflow-hidden">
          <pre className="max-h-[480px] overflow-auto bg-slate-950 p-4 font-mono text-xs text-slate-200">
            {JSON.stringify(game, null, 2)}
          </pre>
        </Card>
      )}
      <Card className="overflow-hidden">
        <CardHeader title={`Log (${game.log.length} entries)`} />
        <table className="w-full font-mono text-xs">
          <tbody>
            {[...game.log].reverse().map((e) => (
              <tr key={e.seq} className="border-t border-slate-100 align-top">
                <td className="w-12 px-3 py-1 text-slate-400">{e.seq}</td>
                <td className="w-12 px-3 py-1">w{e.week}</td>
                <td className="w-32 px-3 py-1 text-indigo-700">{e.kind}</td>
                <td className={e.warn ? 'px-3 py-1 text-rose-700' : 'px-3 py-1'}>{e.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
