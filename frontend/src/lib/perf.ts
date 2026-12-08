/**
 * Device capability flags, decided once in index.html before first paint
 * (html.lite / html.touch). Read them here so React and CSS agree.
 */
const cls = () => (typeof document !== 'undefined' ? document.documentElement.classList : null);

/** Weak device, data saver, slow network or reduced motion: skip heavy effects. */
export const isLiteMode = (): boolean => !!cls()?.contains('lite');

/** Coarse pointer (phone or tablet). */
export const isTouchDevice = (): boolean => !!cls()?.contains('touch');

/** Large WebGL scenes only where they are cheap: big screen, fine pointer, not lite. */
export const canRunWebGLHero = (): boolean =>
  typeof window !== 'undefined' &&
  !isLiteMode() &&
  !isTouchDevice() &&
  window.innerWidth >= 1024 &&
  !!window.WebGLRenderingContext;

/** Run a task when the browser is idle (falls back to a timeout on Safari). */
export const whenIdle = (fn: () => void, timeout = 2500): void => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 1200);
};
