import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';

export interface CardProps {
  children: ReactNode;
  className?: string;
  hoverable?: boolean;
  onClick?: () => void;
}

export function Card({ children, className, hoverable = false, onClick }: CardProps) {
  if (hoverable) {
    return (
      <motion.div
        whileHover={{ y: -3, transition: { duration: 0.18 } }}
        whileTap={onClick ? { scale: 0.99 } : undefined}
        onClick={onClick}
        className={cn(
          'bv-panel transition-colors duration-200 hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-panel-hover)]',
          onClick && 'cursor-pointer',
          className
        )}
      >
        {children}
      </motion.div>
    );
  }
  return (
    <div onClick={onClick} className={cn('bv-panel', onClick && 'cursor-pointer', className)}>
      {children}
    </div>
  );
}
