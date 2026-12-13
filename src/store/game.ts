/**
 * The UI store. Wraps the pure engine: every action calls an engine
 * function and stores the returned state. The engine never imports this.
 */
import { create } from 'zustand';
import { content } from '../content/index.ts';
import * as engine from '../engine/index.ts';
import type { Cadence } from '../content/schemas.ts';
import type {
  AuditResult,
  ConfigChange,
  Difficulty,
  GameState,
  Result,
  WeekReport,
} from '../engine/index.ts';
import { autosave, clearAutosave, loadAutosave, parseSave } from './save.ts';

export type Screen =
  | 'inbox'
  | 'documents'
  | 'console'
  | 'processes'
  | 'costs'
  | 'evidence'
  | 'postmortems'
  | 'audit'
  | 'end'
  | 'glossary'
  | 'exercises'
  | 'debug';

interface Store {
  game: GameState | null;
  report: WeekReport | null;
  auditResult: AuditResult | null;
  screen: Screen;
  selectedResource: string | null;
  selectedPostmortem: string | null;
  selectedDoc: string | null;
  toast: string | null;
  hasAutosave: boolean;

  go(screen: Screen): void;
  selectResource(id: string | null): void;
  openPostmortem(id: string): void;
  openDoc(id: string): void;
  dismissToast(): void;
  dismissReport(): void;
  readConcepts(ids: string[]): void;

  start(scenarioId: string, seed?: number, difficulty?: Difficulty): void;
  continueSaved(): void;
  load(raw: string): void;
  quit(): void;

  queueChange(change: ConfigChange): boolean;
  cancelChange(id: string): void;
  setCadence(processId: string, cadence: Cadence): void;
  setProcessWeek(processId: string, week: number): void;
  runOnce(processId: string): void;
  cancelRunOnce(processId: string): void;
  automate(processId: string): void;
  runExercise(exerciseId: string, opts?: { hintId?: string; clientId?: string }): void;
  setApplicability(control: string, applies: boolean): void;
  respond(eventId: string, choiceId: string): void;
  endWeek(): void;
  answerAudit(requestId: string, evidenceIds: string[] | 'none', disclosed: boolean): void;
  finishAudit(): void;
}

export const useGame = create<Store>((set, get) => {
  /** Apply an engine action that may fail; show the error as a toast. */
  const act = (fn: (s: GameState) => Result<GameState>): boolean => {
    const g = get().game;
    if (!g) return false;
    const r = fn(g);
    if (!r.ok) {
      set({ toast: r.error });
      return false;
    }
    set({ game: r.value, toast: null });
    return true;
  };

  return {
    game: null,
    report: null,
    auditResult: null,
    screen: 'inbox',
    selectedResource: null,
    selectedPostmortem: null,
    selectedDoc: null,
    toast: null,
    hasAutosave: loadAutosave() !== null,

    go: (screen) => set({ screen }),
    selectResource: (id) => set({ selectedResource: id, screen: 'console' }),
    openPostmortem: (id) => set({ selectedPostmortem: id, screen: 'postmortems', report: null }),
    openDoc: (id) => set({ selectedDoc: id, screen: 'documents' }),
    dismissToast: () => set({ toast: null }),
    dismissReport: () => set({ report: null }),
    readConcepts: (ids) => {
      const g = get().game;
      if (!g) return;
      const next = engine.markConceptsRead(g, ids);
      autosave(next);
      set({ game: next });
    },

    start: (scenarioId, seed, difficulty) => {
      const s = seed ?? Math.floor(Math.random() * 2 ** 31);
      const game = engine.newGame(content, scenarioId, s, difficulty);
      autosave(game);
      set({
        game,
        report: null,
        auditResult: null,
        screen: 'inbox',
        selectedResource: null,
        toast: null,
      });
    },
    continueSaved: () => {
      const game = loadAutosave();
      if (game) set({ game, report: null, auditResult: game.auditResult, screen: screenFor(game) });
    },
    load: (raw) => {
      try {
        const game = parseSave(raw);
        if (!content.scenarios[game.scenarioId])
          throw new Error(`Unknown scenario "${game.scenarioId}".`);
        autosave(game);
        set({
          game,
          report: null,
          auditResult: game.auditResult,
          screen: screenFor(game),
          toast: null,
        });
      } catch (e) {
        set({ toast: `Could not load save: ${(e as Error).message}` });
      }
    },
    quit: () => {
      clearAutosave();
      set({ game: null, report: null, auditResult: null, hasAutosave: false });
    },

    queueChange: (change) => act((s) => engine.queueChange(s, content, change)),
    cancelChange: (id) => {
      const g = get().game;
      if (g) set({ game: engine.cancelChange(g, id) });
    },
    setCadence: (processId, cadence) => {
      act((s) => engine.setProcessCadence(s, content, processId, cadence));
    },
    setProcessWeek: (processId, week) => {
      act((s) => engine.setProcessWeek(s, content, processId, week));
    },
    runOnce: (processId) => {
      act((s) => engine.runProcessOnce(s, content, processId));
    },
    cancelRunOnce: (processId) => {
      act((s) => engine.cancelRunOnce(s, content, processId));
    },
    automate: (processId) => {
      act((s) => engine.automateProcess(s, content, processId));
    },
    runExercise: (exerciseId, opts) => {
      act((s) => engine.runExercise(s, content, exerciseId, opts ?? {}));
    },
    setApplicability: (control, applies) => {
      act((s) => engine.setApplicability(s, content, control, applies));
    },
    respond: (eventId, choiceId) => {
      act((s) => engine.respondToEvent(s, content, eventId, choiceId));
    },
    endWeek: () => {
      const g = get().game;
      if (!g) return;
      const { state, report } = engine.endWeek(g, content);
      autosave(state);
      set({
        game: state,
        report,
        toast: null,
        screen: state.phase === 'playing' ? get().screen : screenFor(state),
      });
    },
    answerAudit: (requestId, evidenceIds, disclosed) => {
      const g = get().game;
      if (!g) return;
      const next = engine.answerAuditRequest(g, content, requestId, evidenceIds, disclosed);
      autosave(next);
      set({ game: next });
    },
    finishAudit: () => {
      const g = get().game;
      if (!g) return;
      const { state, result } = engine.finishAssessment(g, content);
      autosave(state);
      // An interim audit hands back to play; the final one ends the run.
      if (state.phase === 'playing')
        set({ game: state, toast: `${result.outcomeText}`, screen: 'inbox' });
      else set({ game: state, auditResult: result, screen: 'end' });
    },
  };
});

function screenFor(game: GameState): Screen {
  if (game.phase === 'audit') return 'audit';
  if (game.phase === 'ended') return 'end';
  return 'inbox';
}

export { content };
