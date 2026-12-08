import { Fragment } from 'react';
import {
  assessmentWords,
  auditFindings,
  describeDifficulty,
  difficultyOf,
  money,
} from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, CardHeader, Empty, ScreenTitle } from '../components.tsx';
import { FindingCard } from '../learning.tsx';

const TONE = { unqualified: 'good', qualified: 'warn', adverse: 'bad' } as const;

export function EndScreen() {
  const { game, start, openPostmortem } = useGame();
  if (!game) return null;
  const r = game.auditResult;
  const scenarioAudit = content.scenarios[game.scenarioId]?.audit;
  const words = assessmentWords(scenarioAudit ? content.audits[scenarioAudit] : undefined);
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
              <Badge tone={TONE[r.opinion]}>{words.opinion[r.opinion].sub}</Badge>
              <p className="mt-3 text-2xl font-semibold">{words.opinion[r.opinion].label}</p>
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
            <Empty>No {words.name.toLowerCase()} result.</Empty>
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
            {(game.interimResults ?? []).map((ir) => (
              <li key={ir.auditId}>
                Week {ir.week}: {content.audits[ir.auditId]?.name}:{' '}
                {assessmentWords(content.audits[ir.auditId]).opinion[ir.opinion].label}
              </li>
            ))}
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
      <AuditReport />
      <AdviceReview />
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

/** The auditor's write-up: each control, its Annex A mapping and how good the evidence was. */
function AuditReport() {
  const game = useGame((s) => s.game);
  if (!game?.audit) return null;
  const findings = auditFindings(game, content);
  if (!findings.length) return null;
  const auditor = content.auditors[content.audits[game.audit.auditId]!.auditor]!;
  const count = (g: string) => findings.filter((f) => f.grade === g).length;
  return (
    <Card className="mt-6 overflow-hidden">
      <CardHeader
        title={`${auditor.name}'s report`}
        aside={
          <span className="flex gap-1.5">
            <Badge tone="good">{count('strong')} strong</Badge>
            <Badge tone="warn">{count('weak')} weak</Badge>
            <Badge tone="bad">{count('missing')} missing</Badge>
          </span>
        }
      />
      <p className="px-4 pt-3 text-sm text-slate-500">
        Each control she tested, the ISO 27001 Annex A control it maps to, and how good your
        evidence was. Annex A titles are short forms; check them against the standard.
      </p>
      <ul className="divide-y divide-slate-100">
        {findings.map((f) => (
          <FindingCard key={f.testIndex} finding={f} />
        ))}
      </ul>
    </Card>
  );
}

/** Every hint the team gave, with the wrong ones revealed. */
function AdviceReview() {
  const game = useGame((s) => s.game);
  const hints = game?.hints ?? [];
  if (!hints.length) return null;
  const wrong = hints.filter((h) => h.wrong).length;
  return (
    <Card className="mt-6 overflow-hidden">
      <CardHeader
        title="Advice you were given"
        aside={
          <span className="text-xs text-slate-500">
            {wrong ? `${wrong} of ${hints.length} were wrong` : 'All of it was sound'}
          </span>
        }
      />
      <ul className="divide-y divide-slate-100">
        {hints.map((h) => {
          const hint = content.hints[h.hintId];
          if (!hint) return null;
          return (
            <li key={h.hintId} className="space-y-1 px-4 py-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500">
                  Week {h.week} · {h.from}
                </span>
                <Badge tone={h.wrong ? 'bad' : 'good'}>{h.wrong ? 'Wrong' : 'Sound'}</Badge>
              </div>
              <p className="text-slate-800">{hint.text}</p>
              <p className="text-slate-500">{h.wrong ? hint.why_wrong : hint.reason}</p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
