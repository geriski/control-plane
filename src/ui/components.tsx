import type { ButtonHTMLAttributes, ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Refs } from '../content/schemas.ts';

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  variant = 'secondary',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-indigo-300',
    secondary:
      'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 disabled:text-slate-400',
    danger: 'bg-rose-600 text-white hover:bg-rose-500 disabled:bg-rose-300',
    ghost: 'text-slate-600 hover:bg-slate-100 disabled:text-slate-300',
  };
  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed',
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
      {children}
    </div>
  );
}

export function CardHeader({ title, aside }: { title: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {aside}
    </div>
  );
}

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const styles: Record<Tone, string> = {
    neutral: 'bg-slate-100 text-slate-700',
    good: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    warn: 'bg-amber-50 text-amber-800 ring-amber-200',
    bad: 'bg-rose-50 text-rose-700 ring-rose-200',
    info: 'bg-sky-50 text-sky-700 ring-sky-200',
    accent: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  };
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-transparent ring-inset',
        styles[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Markdown({ children }: { children: string }) {
  return (
    <div className="doc">
      <ReactMarkdown>{children}</ReactMarkdown>
    </div>
  );
}

/** Placeholder portrait: initials in a coloured circle, until real art exists. */
export function Portrait({
  name,
  colour,
  size = 56,
}: {
  name: string;
  colour?: string;
  size?: number;
}) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .filter((c) => c && /[A-Za-z]/.test(c))
    .slice(0, 2)
    .join('');
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: colour ?? '#475569', fontSize: size / 2.6 }}
      aria-hidden
    >
      {initials}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-slate-500">{children}</p>;
}

export function RefChips({ refs }: { refs: Refs }) {
  const labels: Record<string, string> = {
    iso27001_2022: 'ISO 27001:2022',
    soc2: 'SOC 2',
    cis: 'CIS',
  };
  const entries = Object.entries(refs).filter(([, v]) => v && v.length);
  if (!entries.length) return <p className="text-sm text-slate-500">No references recorded.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {entries.flatMap(([k, ids]) =>
        (ids ?? []).map((id) => (
          <span
            key={`${k}${id}`}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700"
          >
            {labels[k] ?? k} {id}
          </span>
        )),
      )}
    </div>
  );
}

export function Meter({ value, max = 100, tone }: { value: number; max?: number; tone?: Tone }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const auto: Tone = pct >= 60 ? 'good' : pct >= 35 ? 'warn' : 'bad';
  const colours: Record<Tone, string> = {
    good: 'bg-emerald-500',
    warn: 'bg-amber-500',
    bad: 'bg-rose-500',
    neutral: 'bg-slate-400',
    info: 'bg-sky-500',
    accent: 'bg-indigo-500',
  };
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
      <div
        className={cx('h-full rounded-full transition-all', colours[tone ?? auto])}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function ScreenTitle({
  title,
  subtitle,
  aside,
}: {
  title: string;
  subtitle?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {aside}
    </div>
  );
}
