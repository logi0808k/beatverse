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
    'bg-gradient-to-r from-[#38BDF8] via-[#60A5FA] to-[#A78BFA] text-[#050811] font-bold shadow-[var(--bv-glow-primary)] border border-white/25 hover:brightness-108',
  play:
    'bv-play-trigger text-[#060911] font-black tracking-wide border border-white/30 hover:brightness-108',
  gold:
    'bg-gradient-to-r from-[#FBBF24] via-[#F59E0B] to-[#FB7185] text-[#090A0F] font-extrabold shadow-[var(--bv-glow-gold)] border border-white/30 hover:brightness-108',
  secondary:
    'bg-[var(--bv-surface)] text-[var(--bv-text)] border border-[var(--bv-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)] hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-panel-hover)]',
  outline:
    'bg-white/[0.03] text-[var(--bv-text)] border border-[var(--bv-border-strong)] hover:bg-[var(--bv-primary-soft)]',
  ghost:
    'bg-transparent text-[var(--bv-text-muted)] border border-transparent hover:bg-white/[0.07] hover:text-[var(--bv-text)]',
  danger:
    'bg-[#FB7185]/16 text-[#FDA4AF] border border-[#FB7185]/35 hover:bg-[#FB7185]/28',
};

const FEEDBACK_CLASSES: Record<Exclude<ButtonFeedbackState, 'idle'>, string> = {
  success: 'bg-[#34D399]/20 text-[#34D399] border border-[#34D399]/45 shadow-none',
  error: 'bg-[#FB7185]/22 text-[#FDA4AF] border border-[#FB7185]/50 shadow-none',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-xs rounded-xl gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-6 text-sm sm:text-base rounded-2xl gap-2.5 font-bold',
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
      whileHover={isDisabled || prefersReducedMotion ? undefined : { scale: 1.028, y: -1 }}
      whileTap={isDisabled || prefersReducedMotion ? undefined : { scale: 0.945, y: 0.5 }}
      transition={SPRING_SNAPPY}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'relative inline-flex items-center justify-center font-semibold select-none whitespace-nowrap transition-[background-color,border-color,color,filter] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bv-primary)]',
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
