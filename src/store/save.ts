import type { GameState } from '../engine/index.ts';

const KEY = 'control-plane:autosave';

export function autosave(state: GameState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage full or unavailable: autosave is best effort.
  }
}

export function loadAutosave(): GameState | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseSave(raw) : null;
  } catch {
    return null;
  }
}

export function clearAutosave(): void {
  localStorage.removeItem(KEY);
}

export function parseSave(raw: string): GameState {
  const data = JSON.parse(raw) as Partial<GameState>;
  if (data.version !== 1 || typeof data.scenarioId !== 'string' || !Array.isArray(data.log)) {
    throw new Error('This file is not a Control Plane save.');
  }
  return data as GameState;
}

export function downloadSave(state: GameState): void {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `control-plane-week-${state.week}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
