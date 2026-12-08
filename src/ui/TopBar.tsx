import {
  burn,
  scenarioAssessmentWords,
  describeDifficulty,
  difficultyOf,
  hours,
  hoursLeft,
  money,
} from '../engine/index.ts';
import { content, useGame } from '../store/game.ts';
import { Button, cx, Meter } from './components.tsx';

export function TopBar() {
  const { game, endWeek } = useGame();
  if (!game) return null;
  const scenario = content.scenarios[game.scenarioId]!;
  const b = burn(game, content);
  const left = hoursLeft(game);
  const pendingEvents = game.inbox.filter((i) => i.status === 'pending').length;
  return (
    <header className="flex h-16 shrink-0 items-center gap-8 border-b border-slate-800 bg-slate-900 px-6 text-white">
      <div className="w-48">
        <div className="text-sm font-semibold tracking-wide">Control Plane</div>
        <div className="truncate text-xs text-slate-400">
          Level {scenario.level} · {describeDifficulty(difficultyOf(game)).split(' (')[0]}
        </div>
      </div>
      <Stat label="Week" value={`${game.week} / ${scenario.weeks}`} />
      <Stat
        label="Cash"
        value={money(game.cash)}
        tone={game.cash < 30000 ? 'bad' : undefined}
        sub={b.runwayWeeks !== null ? `${b.runwayWeeks} weeks runway` : 'cash positive'}
      />
      <Stat
        label="Engineer hours"
        value={`${hours(left)} left`}
        tone={left <= 0 ? 'bad' : undefined}
        sub={`${hours(game.capacityHours)} capacity · ${hours(game.toilHours)} toil`}
      />
      <Stat label="Cloud cost" value={`${money(b.cloud)}/mo`} />
      <div className="flex gap-6">
        {Object.values(game.clients).map((c) => (
          <div key={c.id} className="w-36">
            <div className="flex justify-between text-xs text-slate-400">
              <span>{c.name}</span>
              <span>{c.trust}</span>
            </div>
            <div className="mt-1.5">
              <Meter value={c.trust} />
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {c.signed ? 'Signed' : game.flags[`left_${c.id}`] ? 'Gave notice' : 'Not signed yet'}{' '}
              · trust
            </div>
          </div>
        ))}
      </div>
      <div className="ml-auto">
        {game.phase === 'playing' ? (
          <Button
            variant="primary"
            onClick={() => {
              if (
                pendingEvents &&
                !confirm(
                  `You have ${pendingEvents} unanswered message${pendingEvents > 1 ? 's' : ''}. End the week anyway?`,
                )
              )
                return;
              endWeek();
            }}
          >
            End week {game.week} →
          </Button>
        ) : (
          <span className="text-sm text-slate-400">
            {game.phase === 'audit'
              ? scenarioAssessmentWords(content, game.scenarioId).name
              : game.gameOver
                ? 'Game over'
                : 'Finished'}
          </span>
        )}
      </div>
    </header>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'bad';
}) {
  return (
    <div>
      <div className="text-xs text-slate-400">{label}</div>
      <div
        className={cx(
          'font-mono text-base font-semibold',
          tone === 'bad' ? 'text-rose-400' : 'text-white',
        )}
      >
        {value}
      </div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}
