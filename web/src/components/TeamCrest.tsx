import { useState } from 'react';

interface TeamCrestProps {
  src: string;
  name: string;
  tla: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TeamCrestProps['size']>, string> = {
  xs: 'h-4 w-4 text-[8px]',
  sm: 'h-5 w-5 text-[9px]',
  md: 'h-7 w-7 text-[10px]',
  lg: 'h-11 w-11 text-xs',
};

export function TeamCrest({ src, name, tla, size = 'sm', className = '' }: TeamCrestProps) {
  const [failed, setFailed] = useState(false);
  const sizeClass = SIZE_CLASSES[size];

  if (!src || failed) {
    return (
      <span
        aria-label={name}
        title={name}
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 font-mono font-semibold uppercase tracking-tighter text-slate-600 select-none ${sizeClass} ${className}`}
      >
        {tla.slice(0, 3)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={`Escudo ${name}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`inline-block shrink-0 object-contain select-none ${sizeClass} ${className}`}
    />
  );
}
