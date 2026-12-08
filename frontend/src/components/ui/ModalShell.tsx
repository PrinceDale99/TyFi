import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Shared frame for every modal in the app.
 *
 * - Renders into <body> through a portal. A `position: fixed` overlay nested
 *   inside an element with `transform`, `filter` or `backdrop-filter` (every
 *   `.glass-panel`) is positioned against that element instead of the screen,
 *   which on a long page left dialogs off-screen above the user.
 * - The panel scrolls inside the screen (dynamic viewport units), so tall
 *   dialogs never lose their top or their buttons.
 * - On phones it docks to the bottom as a sheet, within thumb reach.
 * - Locks page scroll behind it, closes on Escape / backdrop tap when
 *   `onClose` is given, and returns focus to where it was.
 */

const stack: number[] = [];
let nextId = 0;

interface ModalShellProps {
  /** Called on Escape or a tap outside the panel. Omit to make the modal non-dismissable. */
  onClose?: () => void;
  children: ReactNode;
  /** Stacking order. Later modals still sit above earlier ones at equal zIndex. */
  zIndex?: number;
  /** Dock to the bottom of the screen on phones (default). */
  sheet?: boolean;
  /** id of the element that names the dialog. */
  labelledBy?: string;
}

export function ModalShell({ onClose, children, zIndex = 200, sheet = true, labelledBy }: ModalShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const id = ++nextId;
    stack.push(id);
    const previous = document.activeElement as HTMLElement | null;
    document.documentElement.classList.add('modal-open');
    panelRef.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      // Only the top-most modal reacts, so Escape closes one layer at a time.
      if (e.key === 'Escape' && stack[stack.length - 1] === id) onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(id), 1);
      if (stack.length === 0) document.documentElement.classList.remove('modal-open');
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, []);

  const dismiss = () => onCloseRef.current?.();

  return createPortal(
    <div className="modal-root" style={{ zIndex }}>
      <div className="modal-backdrop" aria-hidden="true" />
      <div
        className={`modal-scroller${sheet ? ' modal-sheet' : ''}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          className="modal-panel"
          onClick={(e) => {
            if (e.target === e.currentTarget) dismiss();
          }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default ModalShell;
