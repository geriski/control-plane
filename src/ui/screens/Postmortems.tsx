import { useGame } from '../../store/game.ts';
import { Badge, Card, Empty, RefChips, ScreenTitle, cx } from '../components.tsx';
import type { Postmortem } from '../../engine/index.ts';

const KIND: Record<Postmortem['kind'], { label: string; tone: 'bad' | 'warn' | 'accent' }> = {
  incident: { label: 'Incident', tone: 'bad' },
  audit_exception: { label: 'Audit exception', tone: 'accent' },
  review_failure: { label: 'Client review', tone: 'warn' },
  missed_deadline: { label: 'Missed deadline', tone: 'warn' },
};

export function PostmortemsScreen() {
  const { game, selectedPostmortem, openPostmortem } = useGame();
  if (!game) return null;
  const list = game.postmortems;
  const pm = list.find((p) => p.id === selectedPostmortem) ?? list[0];
  return (
    <div>
      <ScreenTitle
        title="Post-mortems"
        subtitle="What went wrong, how the odds stood, and what would have prevented it."
      />
      {list.length === 0 ? (
        <Empty>Nothing has gone wrong yet.</Empty>
      ) : (
        <div className="grid grid-cols-[300px_1fr] gap-6">
          <Card className="h-fit overflow-hidden">
            <ul className="divide-y divide-slate-100">
              {list.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => openPostmortem(p.id)}
                    className={cx(
                      'w-full px-4 py-3 text-left hover:bg-slate-50',
                      pm?.id === p.id && 'bg-indigo-50/60',
                    )}
                  >
                    <div className="text-sm font-medium">{p.title}</div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <Badge tone={KIND[p.kind].tone}>{KIND[p.kind].label}</Badge>
                      Week {p.week}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {pm && <PostmortemView pm={pm} />}
        </div>
      )}
    </div>
  );
}

export function PostmortemView({ pm }: { pm: Postmortem }) {
  return (
    <Card className="max-w-3xl">
      <div className="border-b border-slate-200 px-8 py-5">
        <Badge tone={KIND[pm.kind].tone}>{KIND[pm.kind].label}</Badge>
        <h2 className="mt-2 text-xl font-semibold">{pm.title}</h2>
        <p className="text-sm text-slate-500">Week {pm.week}</p>
      </div>
      <div className="space-y-6 px-8 py-6">
        <Section title="What happened">
          <p className="leading-relaxed text-slate-700">{pm.summary}</p>
        </Section>
        <Section title="Timeline">
          <ol className="relative space-y-3 border-l border-slate-200 pl-5">
            {pm.timeline.map((t, i) => (
              <li key={i} className="text-sm">
                <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-slate-400" />
                <span className="mr-2 font-mono text-xs text-slate-500">Week {t.week}</span>
                {t.text}
              </li>
            ))}
          </ol>
        </Section>
        {pm.odds && (
          <Section title={pm.kind === 'incident' ? 'The hidden odds' : 'How the auditor sampled'}>
            <p className="rounded-md bg-slate-50 px-4 py-3 text-sm text-slate-700">{pm.odds}</p>
          </Section>
        )}
        <Section title="What would have prevented it">
          <p className="leading-relaxed text-slate-700">{pm.prevention}</p>
        </Section>
        <Section title="Real-world references">
          <RefChips refs={pm.refs} />
        </Section>
      </div>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{title}</h3>
      {children}
    </section>
  );
}
