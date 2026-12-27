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
        'inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold tracking-wide',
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
        border: `1px solid ${meta.color}40`,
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
      <Badge className="border border-[#00D9FF]/40 bg-[#00D9FF]/15 text-[#00D9FF]">
        Gemini AI
      </Badge>
    );
  }
  if (source === 'dsp') {
    return (
      <Badge className="border border-[#FFBE3B]/40 bg-[#FFBE3B]/15 text-[#FFBE3B]">
        DSP 베타
      </Badge>
    );
  }
  if (source === 'builtin') {
    return (
      <Badge className="border border-[#9B6CFF]/40 bg-[#9B6CFF]/15 text-[#C1A3FF]">
        공식 오리지널
      </Badge>
    );
  }
  return (
    <Badge className="border border-white/15 bg-white/8 text-[var(--bv-text-muted)]">
      수동 제작
    </Badge>
  );
}
