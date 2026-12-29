import { type PointerEvent, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { SPRING_CHEWY } from '../../lib/motion';
import { cn } from '../../lib/utils';

export interface CardProps {
  children: ReactNode;
  className?: string;
  hoverable?: boolean;
  spotlight?: boolean;
  variant?: 'default' | 'subtle' | 'flat';
  onClick?: () => void;
}

const VARIANT_MAP: Record<NonNullable<CardProps['variant']>, string> = {
  default: 'bv-panel',
  subtle: 'rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] backdrop-blur-xl',
  flat: 'rounded-xl bg-[var(--bv-bg-elevated)]',
};

function updateSpotlightCoords(e: PointerEvent<HTMLDivElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
  e.currentTarget.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
}

export function Card({
  children,
  className,
  hoverable = false,
  spotlight = true,
  variant = 'default',
  onClick,
}: CardProps) {
  const prefersReducedMotion = useReducedMotion();
  const baseClass = VARIANT_MAP[variant];

  if (hoverable) {
    return (
      <motion.div
        whileHover={prefersReducedMotion ? undefined : { y: -4, scale: 1.008 }}
        whileTap={onClick && !prefersReducedMotion ? { scale: 0.982 } : undefined}
        transition={SPRING_CHEWY}
        onPointerMove={spotlight ? updateSpotlightCoords : undefined}
        onClick={onClick}
        className={cn(
          baseClass,
          spotlight && 'bv-spotlight',
          'transition-[border-color,background-color,box-shadow] duration-200 hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-panel-hover)]',
          onClick && 'cursor-pointer',
          className
        )}
      >
        {children}
      </motion.div>
    );
  }
  return (
    <div
      onPointerMove={spotlight ? updateSpotlightCoords : undefined}
      onClick={onClick}
      className={cn(baseClass, spotlight && 'bv-spotlight', onClick && 'cursor-pointer', className)}
    >
      {children}
    </div>
  );
}
