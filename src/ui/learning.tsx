/**
 * Learning aids shared between screens: evidence-grade badges, Annex A
 * chips, concept cards and the colleague hints card.
 */
import { useState } from 'react';
import {
  hintPolicy,
  unreadConcepts,
  type AnnexRef,
  type AuditFinding,
  type EvidenceGrade,
  type GameState,
} from '../engine/index.ts';
import type { Concept } from '../content/schemas.ts';
import { content, useGame } from '../store/game.ts';
import { Badge, Button, Card, CardHeader, Markdown, Portrait, RefChips } from './components.tsx';

const GRADE: Record<EvidenceGrade, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  strong: { label: 'Strong evidence', tone: 'good' },
  weak: { label: 'Weak evidence', tone: 'warn' },
  missing: { label: 'Missing evidence', tone: 'bad' },
};

export function GradeBadge({ grade }: { grade: EvidenceGrade }) {
  return <Badge tone={GRADE[grade].tone}>{GRADE[grade].label}</Badge>;
}

export function AnnexChips({ annex }: { annex: AnnexRef[] }) {
  if (!annex.length) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {annex.map((a) => (
        <span
          key={a.id}
          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs text-slate-700"
          title="ISO/IEC 27001:2022 Annex A"
        >
          <span className="font-mono">{a.id}</span>
          {a.title && <span className="text-slate-500"> {a.title}</span>}
        </span>
      ))}
    </span>
  );
}

/** The auditor's write-up of one control: grade, Annex A mapping, plain words. */
export function FindingCard({ finding }: { finding: AuditFinding }) {
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{finding.control}</span>
        <GradeBadge grade={finding.grade} />
      </div>
      <AnnexChips annex={finding.annex} />
      {finding.why && <p className="text-sm text-slate-500">{finding.why}</p>}
      <ul className="space-y-1 text-sm text-slate-800">
        {finding.notes.map((n) => (
          <li key={n.requestId} className="flex gap-2">
            <span className="font-mono text-xs text-slate-400">{n.requestId}</span>
            <span>“{n.text}”</span>
          </li>
        ))}
      </ul>
      {finding.prevention && (
        <p className="text-sm text-slate-600">
          <span className="font-medium">To make it strong: </span>
          {finding.prevention}
        </p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Concept cards
// ---------------------------------------------------------------------------

export function ConceptBody({ concept }: { concept: Concept }) {
  return (
    <div className="space-y-3">
      <p className="font-medium text-slate-800">{concept.short}</p>
      <Markdown>{concept.body}</Markdown>
      {concept.in_game && (
        <p className="rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
          <span className="font-medium">In this game: </span>
          {concept.in_game}
        </p>
      )}
      {concept.refs && <RefChips refs={concept.refs} />}
    </div>
  );
}

/** Pops up new concept cards once the week report is out of the way. */
export function ConceptModal() {
  const { game, report, readConcepts, go } = useGame();
  if (!game || report) return null;
  const unread = unreadConcepts(game);
  const id = unread[0];
  const concept = id ? content.concepts[id] : undefined;
  if (!id || !concept) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-8">
      <div className="flex max-h-full w-[600px] flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="border-b border-slate-200 px-6 py-4">
          <div className="text-xs font-medium tracking-wide text-indigo-600 uppercase">
            New concept{unread.length > 1 ? ` · 1 of ${unread.length}` : ''}
          </div>
          <h2 className="mt-1 text-lg font-semibold">{concept.term}</h2>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <ConceptBody concept={concept} />
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3">
          <span className="text-xs text-slate-500">Saved to your glossary.</span>
          <div className="flex gap-2">
            {unread.length > 1 && (
              <Button
                variant="ghost"
                onClick={() => {
                  readConcepts(unread);
                  go('glossary');
                }}
              >
                Read later in the glossary
              </Button>
            )}
            <Button variant="primary" onClick={() => readConcepts([id])}>
              {unread.length > 1 ? 'Next →' : 'Got it'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Colleague hints
// ---------------------------------------------------------------------------

/** This week's advice from colleagues, with earlier advice folded away. */
export function HintsCard({ game }: { game: GameState }) {
  const [showOlder, setShowOlder] = useState(false);
  const policy = hintPolicy(content, game.scenarioId);
  const all = game.hints ?? [];
  const current = all.filter((h) => h.week === game.week);
  const older = all.filter((h) => h.week !== game.week).reverse();
  if (policy.per_week === 0) return null;
  const cadence =
    policy.every_weeks > 1
      ? `Colleagues chip in every ${policy.every_weeks} weeks at this level`
      : 'Colleagues chip in each week';
  return (
    <Card>
      <CardHeader
        title="Advice from the team"
        aside={
          <span className="text-xs text-slate-500">
            {cadence}
            {policy.wrong_chance > 0 && '. Not all of it is right.'}
          </span>
        }
      />
      {current.length === 0 && (
        <p className="px-4 py-3 text-sm text-slate-500">Nobody has advice for you this week.</p>
      )}
      <ul className="divide-y divide-slate-100">
        {current.map((h) => (
          <HintRow key={h.hintId} hintId={h.hintId} from={h.from} reasoned={h.reasoned} />
        ))}
      </ul>
      {older.length > 0 && (
        <div className="border-t border-slate-200 px-4 py-2">
          <button
            type="button"
            className="text-xs text-indigo-700 hover:underline"
            onClick={() => setShowOlder((v) => !v)}
          >
            {showOlder ? 'Hide' : 'Show'} earlier advice ({older.length})
          </button>
          {showOlder && (
            <ul className="mt-2 divide-y divide-slate-100">
              {older.map((h) => (
                <HintRow
                  key={h.hintId}
                  hintId={h.hintId}
                  from={h.from}
                  reasoned={h.reasoned}
                  week={h.week}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function HintRow({
  hintId,
  from,
  reasoned,
  week,
}: {
  hintId: string;
  from: string;
  reasoned: boolean;
  week?: number;
}) {
  const hint = content.hints[hintId];
  if (!hint) return null;
  const name = from.split(' — ')[0] ?? from;
  return (
    <li className="flex gap-3 px-4 py-3">
      <Portrait name={name} size={32} />
      <div className="text-sm">
        <div className="text-xs text-slate-500">
          {from}
          {week !== undefined && ` · week ${week}`}
        </div>
        <p className="mt-0.5 text-slate-800">{hint.text}</p>
        {reasoned && <p className="mt-1 text-slate-500">{hint.reason}</p>}
      </div>
    </li>
  );
}
