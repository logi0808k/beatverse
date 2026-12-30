import type { ReactNode } from 'react';
import { DIFFICULTY_META } from '../../data/keyLayouts';
import { cn } from '../../lib/utils';
import type { ChartSource, DifficultyKey } from '../../types/game';

export function Badge({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      style={style}
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-tight',
        className
      )}
    >
      {children}
    </span>
  );
}

export function DifficultyBadge({
  difficulty,
  rating,
}: {
  difficulty: DifficultyKey;
  rating?: number;
}) {
  const meta = DIFFICULTY_META[difficulty];
  return (
    <Badge
      style={{
        color: meta.color,
        backgroundColor: meta.bg,
        border: `1px solid ${meta.color}36`,
      }}
    >
      <span>{meta.label}</span>
      {typeof rating === 'number' && <span className="font-display opacity-90">Lv.{rating}</span>}
    </Badge>
  );
}

export function SourceBadge({ source }: { source: ChartSource }) {
  if (source === 'ai') {
    return (
      <Badge className="border border-white/12 bg-white/[0.06] text-white/80">
        AI
      </Badge>
    );
  }
  if (source === 'dsp') {
    return (
      <Badge className="border border-white/12 bg-white/[0.06] text-white/75">
        DSP
      </Badge>
    );
  }
  if (source === 'builtin') {
    return (
      <Badge className="border border-[#2DD4BF]/30 bg-[#2DD4BF]/12 text-[#5EEAD4]">
        공식
      </Badge>
    );
  }
  return (
    <Badge className="border border-white/12 bg-white/[0.05] text-[var(--bv-text-muted)]">
      유저
    </Badge>
  );
}
