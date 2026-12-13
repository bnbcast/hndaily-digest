import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Sheet/dialog behavior (Apple HIG Sheets): focus moves into the sheet on
 * open (first [data-autofocus], else first focusable), Tab is trapped,
 * Esc closes, body scroll locks, and focus returns to the opener on close.
 * onClose is kept in a ref so parent re-renders (e.g. SSE snapshots) never
 * tear down and re-run the trap.
 */
export function useSheet<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const root = ref.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusInitial = () => {
      const scope = ref.current;
      if (!scope) return;
      const preferred =
        scope.querySelector<HTMLElement>('[data-autofocus]') ??
        scope.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (preferred ?? scope).focus?.({ preventScroll: true });
    };
    // Panel mounts in the same commit; focus after paint
    const raf = requestAnimationFrame(focusInitial);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const scope = ref.current;
      if (!scope) return;
      const items = Array.from(
        scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    void root;
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
    // onClose intentionally read via ref (stable trap across parent renders)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return ref;
}
