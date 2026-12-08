import {
  KNOBS,
  KNOB_INFO,
  PRESETS,
  TIER_LABELS,
  preset,
  presetOf,
  type Difficulty,
  type PresetId,
  type Tier,
} from '../engine/index.ts';
import { cx } from './components.tsx';

const TIERS: Tier[] = [0, 1, 2, 3];

function Segment({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'rounded-md px-3 py-1 text-sm',
        active ? 'bg-sky-500 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700',
      )}
    >
      {children}
    </button>
  );
}

/** Pick a preset, or open Custom to set each knob on its own. */
export function DifficultyPicker({
  value,
  custom,
  onChange,
  onCustom,
}: {
  value: Difficulty;
  custom: boolean;
  onChange: (d: Difficulty) => void;
  onCustom: (open: boolean) => void;
}) {
  const current = custom ? null : presetOf(value);
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 text-sm text-slate-400">Difficulty</span>
        {(Object.keys(PRESETS) as PresetId[]).map((id) => (
          <Segment
            key={id}
            active={current === id}
            onClick={() => {
              onCustom(false);
              onChange(preset(id));
            }}
          >
            {PRESETS[id].label}
          </Segment>
        ))}
        <Segment active={custom || current === null} onClick={() => onCustom(true)}>
          Custom
        </Segment>
      </div>
      <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
        {KNOBS.map((k) => (
          <div key={k} className="contents">
            <dt className="pt-1 text-slate-400">{KNOB_INFO[k].label}</dt>
            <dd>
              {custom && (
                <div className="mb-1 flex flex-wrap gap-1">
                  {TIERS.map((t) => (
                    <Segment
                      key={t}
                      active={value[k] === t}
                      onClick={() => onChange({ ...value, [k]: t })}
                    >
                      {TIER_LABELS[t]}
                    </Segment>
                  ))}
                </div>
              )}
              <span className="text-slate-500">{KNOB_INFO[k].tiers[value[k]]}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
