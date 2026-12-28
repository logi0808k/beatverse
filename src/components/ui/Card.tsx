import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../../lib/utils';

export interface CardProps {
  children: ReactNode;
  className?: string;
  hoverable?: boolean;
  variant?: 'default' | 'subtle' | 'flat';
  onClick?: () => void;
}

const VARIANT_MAP: Record<NonNullable<CardProps['variant']>, string> = {
  default: 'bv-panel',
  subtle: 'rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)]',
  flat: 'rounded-xl bg-[var(--bv-bg-elevated)]',
};

export function Card({
  children,
  className,
  hoverable = false,
  variant = 'default',
  onClick,
}: CardProps) {
  const prefersReducedMotion = useReducedMotion();
  const baseClass = VARIANT_MAP[variant];

  if (hoverable) {
    return (
      <motion.div
        whileHover={
          prefersReducedMotion
            ? undefined
            : { y: -2, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }
        }
        whileTap={onClick && !prefersReducedMotion ? { scale: 0.992 } : undefined}
        onClick={onClick}
        className={cn(
          baseClass,
          'transition-colors duration-200 hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-panel-hover)]',
          onClick && 'cursor-pointer',
          className
        )}
      >
        {children}
      </motion.div>
    );
  }
  return (
    <div onClick={onClick} className={cn(baseClass, onClick && 'cursor-pointer', className)}>
      {children}
    </div>
  );
}
