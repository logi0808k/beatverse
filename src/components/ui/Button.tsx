import { forwardRef, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  children?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bv-gradient-bg text-white shadow-[var(--bv-glow-primary)] hover:brightness-110 border border-white/15',
  secondary:
    'bg-[var(--bv-panel-hover)] text-[var(--bv-text)] border border-[var(--bv-border)] hover:border-[var(--bv-border-strong)] hover:bg-[#242438]',
  outline:
    'bg-transparent text-[var(--bv-text)] border border-[var(--bv-border-strong)] hover:bg-[var(--bv-primary-soft)]',
  ghost:
    'bg-transparent text-[var(--bv-text-muted)] border border-transparent hover:bg-white/6 hover:text-[var(--bv-text)]',
  danger:
    'bg-[#FF4F7D]/18 text-[#FF6F95] border border-[#FF4F7D]/35 hover:bg-[#FF4F7D]/30',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-xl gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-6 text-base rounded-2xl gap-2.5 font-semibold',
  icon: 'h-9 w-9 p-0 rounded-xl justify-center',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, icon, className, children, disabled, ...rest },
  ref
) {
  return (
    <motion.button
      ref={ref}
      whileHover={disabled || loading ? undefined : { scale: 1.025 }}
      whileTap={disabled || loading ? undefined : { scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 460, damping: 28 }}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-medium select-none whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bv-secondary)]',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </motion.button>
  );
});
