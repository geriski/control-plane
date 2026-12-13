import { money, currentAssessmentWords, type LogEntry } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, cx } from '../components.tsx';

const GROUPS: { title: string; kinds: LogEntry['kind'][] }[] = [
  { title: 'Changes applied', kinds: ['change', 'change_failed'] },
  { title: 'Processes', kinds: ['process_run', 'process_skipped', 'field_decay'] },
  { title: 'Exercises', kinds: ['exercise'] },
  { title: 'Incidents', kinds: ['incident'] },
  {
    title: 'Clients and tasks',
    kinds: ['task_done', 'task_missed', 'check', 'effects', 'obligation', 'client_left'],
  },
  { title: 'Money', kinds: ['money'] },
  { title: 'New this week', kinds: ['event', 'game_over', 'audit'] },
];

export function WeekReportModal() {
  const { report, dismissReport, openPostmortem, game } = useGame();
  if (!report || !game) return null;
  const delta = report.cashAfter - report.cashBefore;
  const unexplained = report.entries.filter((e) => e.kind === 'fat_finger');
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-8">
      <div className="flex max-h-full w-[760px] flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <div className="text-xs text-slate-500">Week report</div>
            <h2 className="text-lg font-semibold">Week {report.week}</h2>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500">Cash</div>
            <div className="font-mono">
              {money(report.cashBefore)} → {money(report.cashAfter)}{' '}
              <span className={delta < 0 ? 'text-rose-600' : 'text-emerald-600'}>
                ({delta >= 0 ? '+' : ''}
                {money(delta)})
              </span>
            </div>
          </div>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
          {unexplained.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <div className="font-semibold">Something changed</div>
              {unexplained.map((e) => (
                <p key={e.seq}>{e.text}</p>
              ))}
            </div>
          )}
          {GROUPS.map((g) => {
            const entries = report.entries.filter((e) => g.kinds.includes(e.kind));
            if (!entries.length) return null;
            return (
              <section key={g.title}>
                <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  {g.title}
                </h3>
                <ul className="space-y-1">
                  {entries.map((e) => (
                    <li
                      key={e.seq}
                      className={cx(
                        'flex items-start justify-between gap-3 text-sm',
                        e.warn ? 'text-rose-700' : 'text-slate-700',
                      )}
                    >
                      <span>{e.text}</span>
                      {e.kind === 'incident' && typeof e.data?.postmortemId === 'string' && (
                        <Button
                          variant="ghost"
                          onClick={() => openPostmortem(e.data!.postmortemId as string)}
                        >
                          Post-mortem →
                        </Button>
                      )}
                      {e.kind === 'process_run' && e.data?.outcome === 'exception' && (
                        <Badge tone="warn">exception</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-6 py-3">
          <Button variant="primary" onClick={dismissReport}>
            {game.phase === 'playing'
              ? `Start week ${game.week}`
              : game.phase === 'audit'
                ? `Go to the ${currentAssessmentWords(content, game).room.toLowerCase()}`
                : 'See results'}
          </Button>
        </div>
      </div>
    </div>
  );
}
