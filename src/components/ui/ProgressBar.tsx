import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';

export function ProgressBar({
  value,
  max = 100,
  className,
  heightClass = 'h-2',
  colorClass = 'bv-gradient-bg',
}: {
  value: number;
  max?: number;
  className?: string;
  heightClass?: string;
  colorClass?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-white/8', heightClass, className)}>
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        className={cn('h-full rounded-full', colorClass)}
      />
    </div>
  );
}
