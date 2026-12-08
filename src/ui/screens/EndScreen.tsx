import { Fragment } from 'react';
import { describeDifficulty, difficultyOf, money } from '../../engine/index.ts';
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
  const draws = (content.scenarios[game.scenarioId]?.draws ?? []).flatMap((d) => {
    const flags = game.draws?.[d.id];
    if (!flags) return [];
    const chosen = flags.map((f) => d.options.find((o) => o.flag === f)?.label ?? f);
    return [{ id: d.id, label: d.label, chosen }];
  });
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
            <li>
              Level {content.scenarios[game.scenarioId]?.level} · Difficulty:{' '}
              {describeDifficulty(difficultyOf(game))}
            </li>
          </ul>
          <div className="mt-6 flex gap-2">
            <Button
              variant="primary"
              onClick={() => start(game.scenarioId, undefined, difficultyOf(game))}
            >
              Replay with a new seed
            </Button>
            <Button onClick={() => start(game.scenarioId, game.seed, difficultyOf(game))}>
              Replay seed {game.seed}
            </Button>
          </div>
        </Card>
      </div>
      {draws.length > 0 && (
        <Card className="mt-6 overflow-hidden">
          <CardHeader title={`This run (seed ${game.seed})`} />
          <p className="px-4 pt-3 text-sm text-slate-500">
            Drawn before week 1. Replaying the same seed at the same difficulty gives the same
            draws; a new seed may go differently.
          </p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 px-4 py-3 text-sm">
            {draws.map((d) => (
              <Fragment key={d.id}>
                <dt className="text-slate-500">{d.label}</dt>
                <dd>{d.chosen.join(', ')}</dd>
              </Fragment>
            ))}
          </dl>
        </Card>
      )}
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
