import type { Cadence } from '../../content/schemas.ts';
import {
  averageToil,
  hours,
  processAvailable,
  ranThisPeriod,
  runHours,
  money,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, RefChips, ScreenTitle } from '../components.tsx';

const CADENCE_LABEL: Record<Cadence, string> = {
  none: 'Not running',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  per_change: 'Every change',
};

export function ProcessesScreen() {
  const { game, setCadence, automate } = useGame();
  if (!game) return null;
  const ids = Object.keys(game.processes);
  const toil = ids.reduce((s, id) => {
    const p = game.processes[id]!;
    const def = content.processes[id];
    return def ? s + averageToil(def, p.cadence, p.automated) : s;
  }, 0);
  return (
    <div>
      <ScreenTitle
        title="Processes"
        subtitle="Controls that run on a cadence. Each run costs hours and leaves an evidence record. A run happens once per period, in the first week it can."
        aside={
          <Badge tone="neutral">Average toil ≈ {hours(Math.round(toil * 10) / 10)}/week</Badge>
        }
      />
      <div className="space-y-4">
        {ids.map((id) => {
          const def = content.processes[id]!;
          const ps = game.processes[id]!;
          const available = processAvailable(game, content, id);
          const due = game.dueProcesses[id];
          const last = [...game.evidence].reverse().find((e) => e.processId === id && !e.changeId);
          const tickets = game.evidence.filter((e) => e.processId === id && e.changeId).length;
          return (
            <Card key={id} className={available ? '' : 'opacity-60'}>
              <div className="grid grid-cols-[1fr_auto] gap-6 px-6 py-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold">{def.name}</h2>
                    {ps.automated && <Badge tone="good">Automated</Badge>}
                    {due !== undefined && (
                      <Badge tone="accent">Runs at end of this week ({hours(due)})</Badge>
                    )}
                    {ps.cadence !== 'none' &&
                      ps.cadence !== 'per_change' &&
                      due === undefined &&
                      ranThisPeriod(game, id, ps.cadence) && (
                        <Badge tone="neutral">Done this period</Badge>
                      )}
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{def.description}</p>
                  {!available && (
                    <p className="mt-1 text-sm text-amber-700">
                      Only runs when {unlockedBy(def.id)} is in use.
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
                    <span>
                      Per run: {hours(runHours(def, ps.automated))}
                      {!ps.automated &&
                        def.automation &&
                        ` (${hours(def.automation.hours_per_run)} if automated)`}
                      {def.cash_per_run ? ` + ${money(def.cash_per_run)} fee` : ''}
                    </span>
                    {ps.cadence === 'per_change' ? (
                      <span>{tickets} change tickets so far</span>
                    ) : (
                      <span>
                        Last run: {last ? `week ${last.week} (${last.outcome})` : 'never'}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <RefChips refs={def.refs ?? {}} />
                  </div>
                </div>
                <div className="flex w-56 flex-col items-stretch gap-2">
                  <select
                    className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
                    value={ps.cadence}
                    disabled={game.phase !== 'playing'}
                    onChange={(e) => setCadence(id, e.target.value as Cadence)}
                  >
                    {def.cadences.map((c) => (
                      <option key={c} value={c}>
                        {CADENCE_LABEL[c]}
                      </option>
                    ))}
                  </select>
                  {def.automation && !ps.automated && (
                    <Button disabled={game.phase !== 'playing'} onClick={() => automate(id)}>
                      Automate ({hours(def.automation.unlock_hours)} once)
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/** Plain-English list of the settings that make an optional process available. */
function unlockedBy(processId: string): string {
  const parts = Object.values(content.resources).flatMap((t) =>
    t.fields.flatMap((f) =>
      (f.options ?? [])
        .filter((o) => o.adds_process === processId)
        .map((o) => `${t.name} with ${f.label.toLowerCase()} "${o.label}"`),
    ),
  );
  return parts.join(' or ') || 'a matching setting';
}
