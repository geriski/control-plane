import { useEffect, useRef, useState } from 'react';
import {
  controlName,
  currentRequest,
  describeChange,
  type AuditRequest,
  type GameState,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { EvidenceList, FilterBar, type EvidenceFilter } from '../EvidenceTable.tsx';
import { Badge, Button, Card, CardHeader, Meter, Portrait, cx } from '../components.tsx';

export function AuditRoom() {
  const { game, answerAudit, finishAudit } = useGame();
  if (!game?.audit) return <p className="text-slate-500">The audit hasn't started.</p>;
  const audit = content.audits[game.audit.auditId]!;
  const auditor = content.auditors[audit.auditor]!;
  const a = game.audit;
  const req = currentRequest(game);
  const verdicts = new Map(a.answers.map((x) => [x.requestId, x.verdict]));

  return (
    <div className="grid grid-cols-[300px_1fr] gap-6">
      <div className="space-y-4">
        <Card className="p-5">
          <div className="flex items-center gap-4">
            <Portrait name={auditor.name} colour={auditor.colour} size={64} />
            <div>
              <div className="font-semibold">{auditor.name}</div>
              <div className="text-xs text-slate-500">{audit.name}</div>
            </div>
          </div>
          <p className="mt-3 text-sm text-slate-500 italic">{auditor.style}</p>
          <div className="mt-5">
            <div className="mb-1 flex justify-between text-xs font-medium">
              <span>Your credibility</span>
              <span className="font-mono">{a.credibility}</span>
            </div>
            <Meter value={a.credibility} />
            <p className="mt-2 text-xs text-slate-500">
              Exceptions cost 10. Misleading answers cost 25. Below 50, every remaining test gets an
              extra sample.
            </p>
          </div>
        </Card>
        <Card className="overflow-hidden">
          <CardHeader
            title="Requests"
            aside={
              <span className="text-xs text-slate-500">
                {a.answers.length} / {a.requests.length}
              </span>
            }
          />
          <ul className="divide-y divide-slate-100 text-sm">
            {a.requests.map((r) => {
              const v = verdicts.get(r.id);
              return (
                <li
                  key={r.id}
                  className={cx(
                    'flex items-center justify-between gap-2 px-4 py-2',
                    req?.id === r.id && 'bg-indigo-50',
                  )}
                >
                  <span className="truncate">
                    <span className="mr-2 font-mono text-xs text-slate-400">{r.id}</span>
                    {controlName(content, audit.tests[r.testIndex]!)}
                  </span>
                  {v ? (
                    <Badge tone={v === 'pass' ? 'good' : v === 'minor_exception' ? 'warn' : 'bad'}>
                      {v.replace('_', ' ')}
                    </Badge>
                  ) : r.expansion ? (
                    <Badge tone="neutral">extra</Badge>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <div className="space-y-4">
        <Dialogue game={game} />
        {req ? (
          <AnswerPanel key={req.id} game={game} req={req} onAnswer={answerAudit} />
        ) : (
          <Card className="flex items-center justify-between px-6 py-4">
            <p className="text-sm text-slate-600">The auditor has everything she needs.</p>
            <Button variant="primary" onClick={finishAudit}>
              Receive the opinion →
            </Button>
          </Card>
        )}
      </div>
    </div>
  );
}

function Dialogue({ game }: { game: GameState }) {
  const ref = useRef<HTMLDivElement>(null);
  const lines = game.audit!.dialogue;
  const auditor = content.auditors[content.audits[game.audit!.auditId]!.auditor]!;
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' });
  }, [lines.length]);
  return (
    <Card>
      <div ref={ref} className="h-80 space-y-3 overflow-y-auto px-6 py-4">
        {lines.map((l, i) => (
          <div key={i} className={cx('flex gap-3', l.speaker === 'player' && 'flex-row-reverse')}>
            {l.speaker === 'auditor' ? (
              <Portrait name={auditor.name} colour={auditor.colour} size={32} />
            ) : (
              <Portrait name="You" colour="#0f172a" size={32} />
            )}
            <div
              className={cx(
                'max-w-[75%] rounded-2xl px-4 py-2 text-sm',
                l.speaker === 'auditor'
                  ? 'rounded-tl-sm bg-slate-100 text-slate-800'
                  : 'rounded-tr-sm bg-indigo-600 text-white',
              )}
            >
              {l.text}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function AnswerPanel({
  game,
  req,
  onAnswer,
}: {
  game: GameState;
  req: AuditRequest;
  onAnswer: (requestId: string, ids: string[] | 'none', disclosed: boolean) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState<EvidenceFilter>({ control: '', from: 1, to: game.week });
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  if (req.kind === 'inspection') {
    return (
      <Card className="flex items-center justify-between px-6 py-4">
        <p className="text-sm text-slate-600">
          She wants to look at the live configuration. There's nothing to choose: the console is
          what it is.
        </p>
        <Button variant="primary" onClick={() => onAnswer(req.id, [], false)}>
          Show her the console
        </Button>
      </Card>
    );
  }
  const asked =
    req.kind === 'periodic'
      ? `${content.processes[req.control]?.name ?? req.control}, weeks ${req.period.from}–${req.period.to}`
      : `Approval for ${describeChange(game, content, req.changeId)}`;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 py-3">
        <div className="text-sm">
          <span className="text-slate-500">Asked for: </span>
          <span className="font-medium">{asked}</span>
        </div>
        <FilterBar game={game} filter={filter} setFilter={setFilter} />
      </div>
      <div className="max-h-72 overflow-y-auto">
        <EvidenceList game={game} filter={filter} selected={selected} onToggle={toggle} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
        <span className="text-xs text-slate-500">
          {selected.length
            ? `${selected.length} selected`
            : 'Select records from the locker, or say you have none.'}
        </span>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => onAnswer(req.id, 'none', false)}>
            We don't have this
          </Button>
          <Button
            variant="secondary"
            disabled={!selected.length}
            onClick={() => onAnswer(req.id, selected, true)}
          >
            Present, disclosing findings
          </Button>
          <Button
            variant="primary"
            disabled={!selected.length}
            onClick={() => onAnswer(req.id, selected, false)}
          >
            Present as passing evidence
          </Button>
        </div>
      </div>
    </Card>
  );
}
