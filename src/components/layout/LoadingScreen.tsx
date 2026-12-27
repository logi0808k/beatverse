import { motion } from 'framer-motion';
import { ProgressBar } from '../ui/ProgressBar';

export function LoadingScreen({
  progress = 60,
  label = 'BEATVERSE 로딩 중...',
}: {
  progress?: number;
  label?: string;
}) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <motion.div
        animate={{ scale: [1, 1.06, 1], opacity: [0.85, 1, 0.85] }}
        transition={{ repeat: Infinity, duration: 1.6 }}
        className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bv-gradient-bg shadow-[var(--bv-glow-primary)]"
      >
        <div className="flex items-end gap-1.5">
          <span className="h-5 w-1.5 rounded-full bg-white/90" />
          <span className="h-8 w-1.5 rounded-full bg-white" />
          <span className="h-4 w-1.5 rounded-full bg-white/85" />
        </div>
      </motion.div>
      <p className="font-display text-lg font-bold tracking-wider bv-gradient-text">BEATVERSE</p>
      <p className="mt-2 text-xs text-[var(--bv-text-muted)]">{label}</p>
      <div className="mt-4 w-56">
        <ProgressBar value={progress} max={100} heightClass="h-1.5" />
      </div>
    </div>
  );
}
