import { formatSignedDecimal } from '../lib/format';

interface RatingBarProps {
  value: number;
  maxAbs: number;
  variant: 'attack' | 'defense' | 'overall';
  compact?: boolean;
}

export function RatingBar({ value, maxAbs, variant, compact = false }: RatingBarProps) {
  const safeMax = maxAbs > 0 ? maxAbs : 0.5;
  const pct = Math.min(100, (Math.abs(value) / safeMax) * 100);
  const isPositive = value >= 0;

  const positiveColor =
    variant === 'attack'
      ? 'bg-emerald-600'
      : variant === 'defense'
        ? 'bg-sky-600'
        : 'bg-slate-800';
  const negativeColor = 'bg-rose-500/85';

  const valueColor =
    Math.abs(value) < 0.005
      ? 'text-slate-500'
      : isPositive
        ? variant === 'defense'
          ? 'text-sky-800'
          : 'text-emerald-800'
        : 'text-rose-700';

  return (
    <div className={`inline-flex items-center gap-2 ${compact ? 'w-[104px]' : 'w-full'}`}>
      <span
        className={`tabular-nums font-mono text-[11px] font-medium text-right ${
          compact ? 'w-[38px]' : 'w-[44px]'
        } shrink-0 ${valueColor}`}
      >
        {formatSignedDecimal(value, 2)}
      </span>
      <div className="relative flex h-2 flex-1 items-center rounded-full bg-slate-100 overflow-hidden">
        {/* Linha central (média da liga = 0) */}
        <div className="pointer-events-none absolute left-1/2 top-0 bottom-0 z-10 w-px bg-slate-300" />
        {/* Metade negativa */}
        <div className="flex h-full w-1/2 justify-end">
          {!isPositive && (
            <div
              className={`h-full rounded-l-full ${negativeColor}`}
              style={{ width: `${pct.toFixed(1)}%` }}
            />
          )}
        </div>
        {/* Metade positiva */}
        <div className="flex h-full w-1/2 justify-start">
          {isPositive && (
            <div
              className={`h-full rounded-r-full ${positiveColor}`}
              style={{ width: `${pct.toFixed(1)}%` }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
