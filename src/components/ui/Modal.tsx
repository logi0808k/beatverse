import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { readCurrentDeviceMode } from '../../lib/device';
import { SPRING_CHEWY } from '../../lib/motion';
import { cn } from '../../lib/utils';

const EDITABLE_FOCUS_SELECTOR =
  'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';
const FALLBACK_FOCUS_SELECTOR =
  'button:not([aria-label="닫기"]):not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  maxWidth?: string;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const backdropPointerDownRef = useRef(false);
  const prefersReducedMotion = useReducedMotion();

  onCloseRef.current = onClose;

  // IMPORTANT: Depend ONLY on `open` (never `onClose`) so re-renders inside modal forms
  // (e.g. typing in AuthModal / BugReportModal / PublishModal) NEVER steal focus or close
  // the mobile virtual keyboard!
  useEffect(() => {
    if (!open) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const isMobile = readCurrentDeviceMode() === 'mobile';

    const focusTimer = window.setTimeout(() => {
      const dialog = dialogRef.current;
      if (!dialog || dialog.contains(document.activeElement)) return;

      if (isMobile) {
        // On mobile, avoid programmatically focusing inputs outside a direct tap gesture
        // so the virtual keyboard and viewport never jump unexpectedly.
        dialog.focus({ preventScroll: true });
        return;
      }

      const explicit = dialog.querySelector<HTMLElement>('[data-autofocus]:not([disabled])');
      const editable = dialog.querySelector<HTMLElement>(EDITABLE_FOCUS_SELECTOR);
      const fallback = dialog.querySelector<HTMLElement>(FALLBACK_FOCUS_SELECTOR);
      (explicit ?? editable ?? fallback ?? dialog).focus({ preventScroll: true });
    }, 30);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain p-3 sm:p-4"
          onPointerDown={(e) => {
            backdropPointerDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropPointerDownRef.current) {
              onCloseRef.current();
            }
            backdropPointerDownRef.current = false;
          }}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.22 }}
            onPointerDown={() => {
              backdropPointerDownRef.current = true;
            }}
            onClick={() => {
              if (backdropPointerDownRef.current) {
                onCloseRef.current();
              }
              backdropPointerDownRef.current = false;
            }}
            className="fixed inset-0 bg-black/72 backdrop-blur-md"
          />
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 14 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
            transition={SPRING_CHEWY}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            onPointerDown={() => {
              backdropPointerDownRef.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') {
                e.stopPropagation();
              }
            }}
            className={cn(
              'bv-glass relative z-10 my-auto max-h-[calc(100dvh-1.5rem)] w-full overflow-y-auto overscroll-contain rounded-3xl border border-[var(--bv-border-strong)] p-5 shadow-2xl focus:outline-none sm:max-h-[90dvh] sm:p-6',
              maxWidth
            )}
          >
            {(title || subtitle) && (
              <div className="mb-5 flex items-start justify-between gap-4">
                <div>
                  {title && (
                    <h2 id={titleId} className="text-lg font-extrabold text-[var(--bv-text)]">
                      {title}
                    </h2>
                  )}
                  {subtitle && (
                    <p className="mt-1 text-xs text-[var(--bv-text-muted)]">{subtitle}</p>
                  )}
                </div>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  onClick={() => onCloseRef.current()}
                  aria-label="닫기"
                  className="rounded-full bg-white/[0.06] p-2 text-[var(--bv-text-muted)] transition hover:bg-white/[0.14] hover:text-[var(--bv-text)]"
                >
                  <X className="h-4 w-4" />
                </motion.button>
              </div>
            )}
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
