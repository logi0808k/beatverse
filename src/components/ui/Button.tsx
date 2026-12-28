import { forwardRef, type ReactNode } from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';
type ButtonFeedbackState = 'idle' | 'success' | 'error';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  feedbackState?: ButtonFeedbackState;
  icon?: ReactNode;
  children?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--bv-primary)] text-[#090A0D] font-semibold shadow-[var(--bv-glow-primary)] hover:bg-[#9DAAFF] border border-white/10',
  secondary:
    'bg-[var(--bv-surface)] text-[var(--bv-text)] border border-[var(--bv-border)] hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-panel-hover)]',
  outline:
    'bg-transparent text-[var(--bv-text)] border border-[var(--bv-border-strong)] hover:bg-[var(--bv-primary-soft)]',
  ghost:
    'bg-transparent text-[var(--bv-text-muted)] border border-transparent hover:bg-white/[0.06] hover:text-[var(--bv-text)]',
  danger:
    'bg-[#F07878]/16 text-[#F79A9A] border border-[#F07878]/35 hover:bg-[#F07878]/26',
};

const FEEDBACK_CLASSES: Record<Exclude<ButtonFeedbackState, 'idle'>, string> = {
  success:
    'bg-[#56D6A0]/20 text-[#56D6A0] border border-[#56D6A0]/45 shadow-none',
  error:
    'bg-[#F07878]/22 text-[#F79A9A] border border-[#F07878]/50 shadow-none',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-11 px-5 text-sm sm:text-base rounded-xl gap-2 font-semibold',
  icon: 'h-9 w-9 p-0 rounded-xl justify-center',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    feedbackState = 'idle',
    icon,
    className,
    children,
    disabled,
    ...rest
  },
  ref
) {
  const prefersReducedMotion = useReducedMotion();
  const isDisabled = Boolean(disabled || loading);

  const leadingIcon = loading ? (
    <Loader2 className="h-4 w-4 animate-spin" />
  ) : feedbackState === 'success' ? (
    <Check className="h-4 w-4" />
  ) : feedbackState === 'error' ? (
    <AlertCircle className="h-4 w-4" />
  ) : (
    icon
  );

  return (
    <motion.button
      ref={ref}
      whileHover={isDisabled || prefersReducedMotion ? undefined : { scale: 1.015 }}
      whileTap={isDisabled || prefersReducedMotion ? undefined : { scale: 0.975 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center font-medium select-none whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bv-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bv-bg)]',
        feedbackState !== 'idle' ? FEEDBACK_CLASSES[feedbackState] : VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...rest}
    >
      {leadingIcon}
      {children}
    </motion.button>
  );
});
