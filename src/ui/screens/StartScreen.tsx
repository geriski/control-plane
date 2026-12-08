import { useRef, useState } from 'react';
import { STANDARD, type Difficulty } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Badge, Button, Card, Markdown } from '../components.tsx';
import { DifficultyPicker } from '../DifficultyPicker.tsx';

export function StartScreen() {
  const { start, continueSaved, hasAutosave, load, toast } = useGame();
  const [seed, setSeed] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty>(STANDARD);
  const [custom, setCustom] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const scenarios = Object.values(content.scenarios).sort(
    (a, b) => a.level - b.level || a.name.localeCompare(b.name),
  );
  const levelName = (n: number) =>
    Object.values(content.levels).find((l) => l.number === n)?.name ?? '';
  return (
    <div className="min-h-full bg-slate-900 py-16">
      <div className="mx-auto max-w-4xl px-8">
        <h1 className="text-4xl font-semibold text-white">Control Plane</h1>
        <p className="mt-2 max-w-2xl text-slate-400">
          Run the cloud infrastructure of a small software company. Keep the money flowing, keep the
          attackers out, and get through the audit. Auditors test whether controls operated over
          time, not whether they're switched on today.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          {hasAutosave && (
            <Button variant="primary" onClick={continueSaved}>
              Continue saved game
            </Button>
          )}
          <Button onClick={() => fileRef.current?.click()}>Import save file</Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) load(await f.text());
            }}
          />
          <label className="ml-auto flex items-center gap-2 text-sm text-slate-400">
            Seed (optional)
            <input
              value={seed}
              onChange={(e) => setSeed(e.target.value.replace(/\D/g, ''))}
              placeholder="random"
              className="w-28 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 font-mono text-white"
            />
          </label>
        </div>
        {toast && <p className="mt-4 text-sm text-rose-400">{toast}</p>}
        <div className="mt-6">
          <DifficultyPicker
            value={difficulty}
            custom={custom}
            onChange={setDifficulty}
            onCustom={setCustom}
          />
        </div>
        <div className="mt-8 space-y-6">
          {scenarios.map((s) => (
            <Card key={s.id} className="p-6">
              <div className="flex items-start justify-between gap-6">
                <div>
                  <Badge>
                    Level {s.level} · {levelName(s.level)}
                  </Badge>
                  <h2 className="mt-2 text-lg font-semibold">{s.name}</h2>
                  <p className="text-sm text-slate-500">
                    {s.weeks} weeks · {s.summary}
                  </p>
                </div>
                <Button
                  variant="primary"
                  onClick={() => start(s.id, seed ? Number(seed) : undefined, difficulty)}
                >
                  Start
                </Button>
              </div>
              <div className="mt-4">
                <Markdown>{s.briefing}</Markdown>
              </div>
            </Card>
          ))}
        </div>
        <p className="mt-10 text-xs text-slate-500">
          Every company, person and cloud provider in this game is fictional. Placeholder content.
        </p>
      </div>
    </div>
  );
}
