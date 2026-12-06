import { money } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, CardHeader, Empty, ScreenTitle } from '../components.tsx';

const OPINION = {
  unqualified: { label: 'Unqualified opinion', sub: 'Clean', tone: 'good' as const },
  qualified: { label: 'Qualified opinion', sub: 'Exceptions noted', tone: 'warn' as const },
  adverse: { label: 'Adverse opinion', sub: 'Controls not effective', tone: 'bad' as const },
};

export function EndScreen() {
  const { game, start, openPostmortem } = useGame();
  if (!game) return null;
  const r = game.auditResult;
  return (
    <div className="max-w-4xl">
      <ScreenTitle title="Results" subtitle={content.scenarios[game.scenarioId]?.name} />
      <div className="grid grid-cols-2 gap-6">
        <Card className="p-6">
          {game.gameOver ? (
            <>
              <Badge tone="bad">Game over</Badge>
              <p className="mt-3 text-lg font-semibold">{game.gameOver.reason}</p>
              <p className="mt-1 text-sm text-slate-500">Week {game.week}</p>
            </>
          ) : r ? (
            <>
              <Badge tone={OPINION[r.opinion].tone}>{OPINION[r.opinion].sub}</Badge>
              <p className="mt-3 text-2xl font-semibold">{OPINION[r.opinion].label}</p>
              <p className="mt-2 text-slate-700">{r.outcomeText}</p>
              <dl className="mt-4 space-y-1 text-sm">
                <div>
                  Credibility: <span className="font-mono">{r.credibility}</span>
                </div>
                <div>
                  Controls with exceptions:{' '}
                  {r.controlsWithExceptions.length ? r.controlsWithExceptions.join(', ') : 'none'}
                </div>
                {r.minorControls.length > 0 && (
                  <div>Minor findings: {r.minorControls.join(', ')}</div>
                )}
              </dl>
            </>
          ) : (
            <Empty>No audit result.</Empty>
          )}
        </Card>
        <Card className="p-6">
          <div className="text-xs text-slate-500">Final cash</div>
          <div className="font-mono text-2xl font-semibold">{money(game.cash)}</div>
          <ul className="mt-4 space-y-1 text-sm">
            {Object.values(game.clients).map((c) => (
              <li key={c.id}>
                {c.name}: {c.signed ? 'signed' : 'not signed'} · trust {c.trust}
              </li>
            ))}
            <li>Incidents: {game.incidents.length}</li>
          </ul>
          <div className="mt-6 flex gap-2">
            <Button variant="primary" onClick={() => start(game.scenarioId)}>
              Replay with a new seed
            </Button>
            <Button onClick={() => start(game.scenarioId, game.seed)}>
              Replay seed {game.seed}
            </Button>
          </div>
        </Card>
      </div>
      <Card className="mt-6 overflow-hidden">
        <CardHeader title="Post-mortems" />
        {game.postmortems.length === 0 ? (
          <Empty>
            None. Either you were careful or lucky. The post-mortems would tell you which.
          </Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {game.postmortems.map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span>
                  <span className="mr-2 font-mono text-xs text-slate-400">Week {p.week}</span>
                  {p.title}
                </span>
                <Button variant="ghost" onClick={() => openPostmortem(p.id)}>
                  Read →
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
