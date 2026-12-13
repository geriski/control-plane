import { useState } from 'react';
import {
  exerciseStatuses,
  unreviewedClients,
  hintPolicy,
  hours,
  hoursLeft,
  type ExerciseReport,
  type ExerciseStatus,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, Empty, RefChips, ScreenTitle } from '../components.tsx';

export function ExercisesScreen() {
  const { game } = useGame();
  if (!game) return null;
  const list = exerciseStatuses(game, content);
  const reasons = hintPolicy(content, game.scenarioId).reasons;
  return (
    <div>
      <ScreenTitle
        title="Exercises"
        subtitle={`One-off checks. Each costs engineer hours this week and reports how things stand right now. Reports are always right, but they go stale as things change, and they are not evidence for an auditor.${reasons ? '' : ' At this level the report names the problem and leaves the why to you.'}`}
        aside={<Badge tone="neutral">{hours(hoursLeft(game))} left this week</Badge>}
      />
      {list.length === 0 ? (
        <Empty>No exercises at this level.</Empty>
      ) : (
        <div className="space-y-4">
          {list.map((s) => (
            <ExerciseCard key={s.id} status={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function ExerciseCard({ status }: { status: ExerciseStatus }) {
  const { game, runExercise } = useGame();
  const [hintId, setHintId] = useState('');
  const [clientId, setClientId] = useState('');
  if (!game) return null;
  const x = status.exercise;
  const affordable = x.hours <= hoursLeft(game);
  const hints = x.kind === 'hint_check' ? (game.hints ?? []) : [];
  const clients =
    x.kind === 'contract_review'
      ? unreviewedClients(game, content).map((id) =>
          content.scenarios[game.scenarioId]!.clients.find((c) => c.id === id)!,
        )
      : [];
  const needsHint =
    (x.kind === 'hint_check' && !hintId) || (x.kind === 'contract_review' && !clientId);
  return (
    <Card className={status.available ? '' : 'opacity-80'}>
      <div className="grid grid-cols-[1fr_auto] gap-6 px-6 py-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">{x.name}</h2>
            <Badge tone="neutral">{hours(x.hours)}</Badge>
            {status.report && <Badge tone="good">Ran in week {status.report.week}</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-600">{x.description.trim()}</p>
          {x.refs && <RefChips refs={x.refs} />}
          {status.available && hints.length > 0 && (
            <label className="mt-3 block text-sm">
              <span className="text-slate-600">Hint to check: </span>
              <select
                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
                value={hintId}
                onChange={(e) => setHintId(e.target.value)}
              >
                <option value="">Choose a hint…</option>
                {hints.map((h) => (
                  <option key={h.hintId} value={h.hintId}>
                    Week {h.week}, {h.from}: {content.hints[h.hintId]?.text}
                  </option>
                ))}
              </select>
            </label>
          )}
          {status.available && clients.length > 0 && (
            <label className="mt-3 block text-sm">
              <span className="text-slate-600">Contract to review: </span>
              <select
                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                <option value="">Choose a client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            variant="primary"
            disabled={!status.available || !affordable || needsHint}
            onClick={() => {
              runExercise(x.id, {
                hintId: hintId || undefined,
                clientId: clientId || undefined,
              });
              setClientId('');
            }}
          >
            Run ({hours(x.hours)})
          </Button>
          {!status.available && status.reason && (
            <span className="text-xs text-slate-500">{status.reason}</span>
          )}
          {status.available && !affordable && (
            <span className="text-xs text-slate-500">Not enough hours left this week.</span>
          )}
        </div>
      </div>
      {status.report && <Report report={status.report} nothing={x.nothing_found} />}
    </Card>
  );
}

function Report({ report, nothing }: { report: ExerciseReport; nothing: string }) {
  const { game } = useGame();
  const stale = game && game.week > report.week;
  return (
    <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 text-sm">
      <div className="mb-2 text-xs text-slate-500">
        Report from {report.from}, week {report.week}
        {report.clientId &&
          `, on ${game?.clients[report.clientId]?.name ?? report.clientId}'s contract`}
        {stale && ' (things may have changed since)'}
      </div>
      {report.findings.length === 0 ? (
        <p className="text-slate-700">{nothing.trim()}</p>
      ) : (
        <ul className="list-disc space-y-2 pl-5">
          {report.findings.map((f, i) => (
            <li key={i}>
              <span className="text-slate-900">{f.text}</span>
              {f.why && <div className="text-slate-600">{f.why}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
