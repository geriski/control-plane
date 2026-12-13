import { useEffect, useRef } from 'react';
import { content, useGame, type Screen } from '../store/game.ts';
import { currentAssessmentWords } from '../engine/index.ts';
import { downloadSave } from '../store/save.ts';
import { Badge, Button, cx } from './components.tsx';
import { ConceptModal } from './learning.tsx';
import { TopBar } from './TopBar.tsx';
import { AuditRoom } from './screens/AuditRoom.tsx';
import { ConsoleScreen } from './screens/Console.tsx';
import { CostsScreen } from './screens/Costs.tsx';
import { DebugScreen } from './screens/Debug.tsx';
import { DocumentsScreen } from './screens/Documents.tsx';
import { EndScreen } from './screens/EndScreen.tsx';
import { EvidenceScreen } from './screens/Evidence.tsx';
import { ExercisesScreen } from './screens/Exercises.tsx';
import { GlossaryScreen } from './screens/Glossary.tsx';
import { InboxScreen } from './screens/Inbox.tsx';
import { PostmortemsScreen } from './screens/Postmortems.tsx';
import { ProcessesScreen } from './screens/Processes.tsx';
import { StartScreen } from './screens/StartScreen.tsx';
import { WeekReportModal } from './screens/WeekReport.tsx';

export function App() {
  const game = useGame((s) => s.game);
  if (!game) return <StartScreen />;
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <Nav />
        <main className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
          <CurrentScreen />
        </main>
      </div>
      <WeekReportModal />
      <ConceptModal />
      <Toast />
    </div>
  );
}

function CurrentScreen() {
  const screen = useGame((s) => s.screen);
  const screens: Record<Screen, () => React.JSX.Element | null> = {
    inbox: InboxScreen,
    documents: DocumentsScreen,
    console: ConsoleScreen,
    processes: ProcessesScreen,
    exercises: ExercisesScreen,
    costs: CostsScreen,
    evidence: EvidenceScreen,
    postmortems: PostmortemsScreen,
    audit: AuditRoom,
    end: EndScreen,
    glossary: GlossaryScreen,
    debug: DebugScreen,
  };
  const Comp = screens[screen];
  return <Comp />;
}

function Nav() {
  const { game, screen, go, quit, load } = useGame();
  const fileRef = useRef<HTMLInputElement>(null);
  if (!game) return null;
  const pendingEvents = game.inbox.filter((i) => i.status === 'pending').length;
  const openTasks = game.tasks.filter((t) => t.status === 'open').length;
  const items: { id: Screen; label: string; badge?: number; show?: boolean }[] = [
    { id: 'inbox', label: 'Inbox and tasks', badge: pendingEvents + openTasks },
    { id: 'documents', label: 'Documents' },
    { id: 'console', label: 'Console', badge: game.pending.length },
    { id: 'processes', label: 'Processes' },
    { id: 'exercises', label: 'Exercises' },
    { id: 'costs', label: 'Costs' },
    { id: 'evidence', label: 'Evidence locker' },
    { id: 'postmortems', label: 'Post-mortems', badge: game.postmortems.length },
    { id: 'glossary', label: 'Glossary', badge: game.concepts?.length },
    {
      id: 'audit',
      label: currentAssessmentWords(content, game).room,
      show: game.phase !== 'playing' && !!game.audit,
    },
    { id: 'end', label: 'Results', show: game.phase === 'ended' },
  ];
  return (
    <nav className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
      <ul className="flex-1 space-y-0.5 p-3">
        {items
          .filter((i) => i.show !== false)
          .map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => go(i.id)}
                className={cx(
                  'flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm',
                  screen === i.id
                    ? 'bg-indigo-50 font-medium text-indigo-700'
                    : 'text-slate-700 hover:bg-slate-50',
                )}
              >
                {i.label}
                {!!i.badge && (
                  <Badge
                    tone={
                      i.id === 'postmortems' ? 'bad' : i.id === 'glossary' ? 'neutral' : 'accent'
                    }
                  >
                    {i.badge}
                  </Badge>
                )}
              </button>
            </li>
          ))}
      </ul>
      <div className="space-y-1 border-t border-slate-200 p-3 text-sm">
        <Button variant="ghost" className="w-full" onClick={() => downloadSave(game)}>
          Export save
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => fileRef.current?.click()}>
          Import save
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) load(await f.text());
            e.target.value = '';
          }}
        />
        <Button variant="ghost" className="w-full" onClick={() => go('debug')}>
          Debug state
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          onClick={() => {
            if (confirm('Abandon this game and return to the title screen?')) quit();
          }}
        >
          New game
        </Button>
        <p className="px-3 pt-2 text-xs text-slate-400">
          {content.scenarios[game.scenarioId]?.name} · seed {game.seed}
        </p>
      </div>
    </nav>
  );
}

function Toast() {
  const { toast, dismissToast } = useGame();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(dismissToast, 6000);
    return () => clearTimeout(t);
  }, [toast, dismissToast]);
  if (!toast) return null;
  return (
    <div className="fixed right-6 bottom-6 z-50 flex max-w-md items-start gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
      <span className="flex-1">{toast}</span>
      <button
        type="button"
        onClick={dismissToast}
        className="text-slate-400 hover:text-white"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  );
}
