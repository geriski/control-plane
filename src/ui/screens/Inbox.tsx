import { useState } from 'react';
import { ACKNOWLEDGE, hours } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Empty,
  Markdown,
  ScreenTitle,
  cx,
} from '../components.tsx';
import { HintsCard } from '../learning.tsx';

export function InboxScreen() {
  const { game, respond, openPostmortem } = useGame();
  const [selected, setSelected] = useState<string | null>(null);
  if (!game) return null;
  const items = [...game.inbox].sort((a, b) =>
    a.status === b.status ? b.arrivedWeek - a.arrivedWeek : a.status === 'pending' ? -1 : 1,
  );
  const current = items.find((i) => i.eventId === selected) ?? items[0];
  const ev = current ? content.events[current.eventId] : undefined;
  // The post-mortem for a failed check in this message, if any (info-only checks have none).
  const checkPm =
    current && ev
      ? game.postmortems.find(
          (p) =>
            p.kind === 'review_failure' &&
            p.week === current.arrivedWeek &&
            p.title.startsWith(`${ev.title}: `),
        )
      : undefined;

  return (
    <div>
      <ScreenTitle
        title="Inbox and tasks"
        subtitle="Messages that need a reply, and the commitments you've made."
      />
      <div className="grid grid-cols-[320px_1fr] gap-6">
        <Card className="overflow-hidden">
          <CardHeader title="Messages" />
          {items.length === 0 && <Empty>No messages yet.</Empty>}
          <ul className="divide-y divide-slate-100">
            {items.map((i) => {
              const e = content.events[i.eventId]!;
              return (
                <li key={i.eventId}>
                  <button
                    type="button"
                    onClick={() => setSelected(i.eventId)}
                    className={cx(
                      'w-full px-4 py-3 text-left hover:bg-slate-50',
                      current?.eventId === i.eventId && 'bg-indigo-50/60',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cx(
                          'truncate text-sm',
                          i.status === 'pending' ? 'font-semibold' : 'text-slate-600',
                        )}
                      >
                        {e.title}
                      </span>
                      {i.status === 'pending' && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-500" />
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      Week {i.arrivedWeek} · {e.from}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>

        <div className="space-y-6">
          {current && ev && (
            <Card>
              <div className="border-b border-slate-200 px-6 py-4">
                <div className="text-xs text-slate-500">
                  From {ev.from} · week {current.arrivedWeek}
                </div>
                <h2 className="mt-1 text-lg font-semibold">{ev.title}</h2>
              </div>
              <div className="px-6 py-4">
                <Markdown>{ev.body}</Markdown>
                {current.checkResults.length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {current.checkResults.map((c) => (
                      <li key={c.checkId} className="flex items-start gap-3 text-sm">
                        <Badge tone={c.passed ? 'good' : 'bad'}>{c.passed ? 'Pass' : 'Fail'}</Badge>
                        <span>
                          {c.label}
                          {c.text && <span className="block text-slate-500">{c.text}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {checkPm && (
                  <Button
                    className="mt-3"
                    variant="ghost"
                    onClick={() => openPostmortem(checkPm.id)}
                  >
                    Read the post-mortem →
                  </Button>
                )}
              </div>
              <div className="border-t border-slate-200 bg-slate-50 px-6 py-4">
                {current.status === 'pending' ? (
                  <div className="flex flex-wrap gap-2">
                    {ev.choices.length === 0 ? (
                      <Button variant="primary" onClick={() => respond(ev.id, ACKNOWLEDGE)}>
                        Mark as read
                      </Button>
                    ) : (
                      ev.choices.map((c) => (
                        <Button key={c.id} variant="primary" onClick={() => respond(ev.id, c.id)}>
                          {c.label}
                          {c.hours > 0 && (
                            <span className="text-indigo-200">· {hours(c.hours)}</span>
                          )}
                        </Button>
                      ))
                    )}
                  </div>
                ) : (
                  <ResolvedNote eventId={ev.id} choiceId={current.choiceId} />
                )}
              </div>
            </Card>
          )}
          <HintsCard game={game} />
          <TasksCard />
        </div>
      </div>
    </div>
  );
}

function ResolvedNote({ eventId, choiceId }: { eventId: string; choiceId: string | null }) {
  const ev = content.events[eventId]!;
  if (choiceId === ACKNOWLEDGE || !choiceId) return <p className="text-sm text-slate-500">Read.</p>;
  const choice = ev.choices.find((c) => c.id === choiceId);
  return (
    <div className="text-sm">
      <p className="text-slate-700">
        You replied: <span className="font-medium">{choice?.label}</span>
      </p>
      {choice?.result && <p className="mt-1 text-slate-500">{choice.result}</p>}
    </div>
  );
}

function TasksCard() {
  const game = useGame((s) => s.game)!;
  const open = game.tasks.filter((t) => t.status === 'open');
  const closed = game.tasks.filter((t) => t.status !== 'open');
  return (
    <Card>
      <CardHeader
        title="Tasks"
        aside={
          <span className="text-xs text-slate-500">
            Checked automatically at the end of each week
          </span>
        }
      />
      {game.tasks.length === 0 && (
        <Empty>No tasks. Agreeing to client requests creates them.</Empty>
      )}
      <ul className="divide-y divide-slate-100">
        {[...open, ...closed].map((t) => {
          const left = t.deadlineWeek - game.week;
          return (
            <li key={t.id} className="flex items-start justify-between gap-4 px-4 py-3">
              <div>
                <div className="text-sm font-medium">{t.title}</div>
                {t.description && <div className="text-xs text-slate-500">{t.description}</div>}
              </div>
              {t.status === 'open' ? (
                <Badge tone={left <= 1 ? 'bad' : left <= 3 ? 'warn' : 'neutral'}>
                  Due end of week {t.deadlineWeek}
                </Badge>
              ) : t.status === 'done' ? (
                <Badge tone="good">Done week {t.closedWeek}</Badge>
              ) : (
                <Badge tone="bad">Missed</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
