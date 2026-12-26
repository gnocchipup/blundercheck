import { useEffect, useState, type ReactNode } from 'react';
import { clamp } from '../lib/stats';
import { cn } from '../utils/cn';

export const fmtPct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
export const fmtInt = (x: number) => Math.round(x).toLocaleString('en-US');

export function Sheet({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('border border-rule bg-sheet', className)}>{children}</section>;
}

export function SectionHead({ kicker, title, children }: { kicker?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-4">
      {kicker && <p className="label mb-1">{kicker}</p>}
      <h2 className="font-display text-2xl font-medium leading-tight tracking-tight sm:text-[1.7rem]">{title}</h2>
      {children && <p className="mt-2 max-w-[68ch] text-[0.95rem] text-soft">{children}</p>}
    </div>
  );
}

export function Segmented<T extends string | number>({
  legend,
  value,
  options,
  onChange,
  disabled,
}: {
  legend: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="label mb-1.5">{legend}</legend>
      <div className="inline-flex max-w-full flex-wrap border border-rule-strong bg-sheet">
        {options.map((o, i) => {
          const on = o.value === value;
          return (
            <label
              key={String(o.value)}
              title={o.hint}
              className={cn(
                'num cursor-pointer select-none px-3 py-2 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink',
                i > 0 && 'border-l border-rule-strong',
                on ? 'bg-ink text-sheet' : 'text-ink hover:bg-paper',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              <input type="radio" className="sr-only" name={legend} checked={on} onChange={() => onChange(o.value)} />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function Notice({ tone = 'neutral', title, children }: { tone?: 'neutral' | 'warn' | 'flag' | 'ok'; title?: string; children: ReactNode }) {
  const tones = {
    neutral: 'border-rule-strong bg-paper',
    warn: 'border-warn bg-warn-soft',
    flag: 'border-flag bg-flag-soft',
    ok: 'border-ok bg-ok-soft',
  };
  return (
    <div className={cn('border-l-4 px-4 py-3 text-[0.925rem]', tones[tone])} role={tone === 'flag' ? 'alert' : undefined}>
      {title && <p className="font-semibold">{title}</p>}
      <div className={cn(title && 'mt-0.5')}>{children}</div>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 border-t border-rule pt-2.5">
      <p className="label">{label}</p>
      <p className="num mt-1 text-[1.35rem] font-medium leading-tight">{value}</p>
      {sub && <p className="mt-0.5 text-[0.8125rem] leading-snug text-soft">{sub}</p>}
    </div>
  );
}

export function ZRuler({ z }: { z: number | null }) {
  const lo = -3;
  const hi = 6;
  const pos = (v: number) => `${((clamp(v, lo, hi) - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="relative h-6" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 h-px bg-rule-strong" />
      <div className="absolute top-1/2 h-2.5 -translate-y-1/2 bg-rule" style={{ left: pos(-2), right: `calc(100% - ${pos(2)})` }} />
      <div className="absolute top-1/2 h-3.5 w-px -translate-y-1/2 bg-soft" style={{ left: pos(0) }} />
      {z != null && (
        <div
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-sheet bg-ink"
          style={{ left: pos(z) }}
        />
      )}
    </div>
  );
}

/** Re-renders every `ms` while active; for countdowns. */
export function useTick(active: boolean, ms = 500) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

export function Button({
  children,
  onClick,
  type = 'button',
  variant = 'primary',
  disabled,
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  variant?: 'primary' | 'ghost';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap border px-5 text-[0.95rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' ? 'border-ink bg-ink text-sheet hover:bg-[#35322c]' : 'border-rule-strong bg-sheet text-ink hover:border-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function ExtLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={cn('underline decoration-rule-strong decoration-1 underline-offset-[3px] hover:decoration-ink', className)}>
      {children}
    </a>
  );
}
