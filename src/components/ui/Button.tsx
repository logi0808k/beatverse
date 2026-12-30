import { forwardRef, type ReactNode } from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { SPRING_SNAPPY } from '../../lib/motion';
import { cn } from '../../lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'gold' | 'play';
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
    'bg-[#F1F5F9] text-[#090B10] font-bold border border-white/80 shadow-[0_2px_10px_rgba(0,0,0,0.35)] hover:bg-white',
  play:
    'bv-play-trigger text-white font-extrabold tracking-wide border border-white/25 hover:brightness-105',
  gold:
    'bg-[#EAB308] text-[#090B10] font-extrabold border border-[#FDE047]/60 shadow-[var(--bv-glow-gold)] hover:bg-[#FACC15]',
  secondary:
    'bg-white/[0.06] text-[var(--bv-text)] border border-white/[0.09] hover:border-white/[0.18] hover:bg-white/[0.11]',
  outline:
    'bg-transparent text-[var(--bv-text)] border border-white/[0.16] hover:bg-white/[0.06]',
  ghost:
    'bg-transparent text-[var(--bv-text-muted)] border border-transparent hover:bg-white/[0.06] hover:text-[var(--bv-text)]',
  danger:
    'bg-[#F43F5E]/14 text-[#FDA4AF] border border-[#F43F5E]/30 hover:bg-[#F43F5E]/24',
};

const FEEDBACK_CLASSES: Record<Exclude<ButtonFeedbackState, 'idle'>, string> = {
  success: 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/40 shadow-none',
  error: 'bg-[#F43F5E]/20 text-[#FDA4AF] border border-[#F43F5E]/45 shadow-none',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-9.5 px-4 text-xs sm:text-sm rounded-xl gap-1.5',
  lg: 'h-11 px-5 text-sm rounded-xl gap-2 font-bold',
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
      whileTap={isDisabled || prefersReducedMotion ? undefined : { scale: 0.965 }}
      transition={SPRING_SNAPPY}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'relative inline-flex items-center justify-center font-semibold select-none whitespace-nowrap transition-[background-color,border-color,color,filter] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/45',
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
