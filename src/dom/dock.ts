/**
 * Keep the toast above a bar docked at the bottom of the screen, without a framework: the one
 * implementation behind `useBottomDock` (React) and `bindBottomDock` (DOM and the script-tag build).
 */

export interface BottomDockOptions {
  /** The CSS custom property to write on `<html>`. Default `--undo-toast-dock`. */
  property?: string;
  /** `false` binds nothing (a bar hidden some other way); the property is never touched. Default `true`. */
  active?: boolean;
}

const OWN_EVENTS = ['transitionend', 'transitioncancel', 'animationend'] as const;

/**
 * The distance from the bar's top to the bottom of the viewport, measured live, becomes
 * `--undo-toast-dock` on the root element. No hard-coded offset: the toast sits at the very bottom
 * when the bar is gone (removed, or slid off-screen by a transform while it stays in the page),
 * right above it when it is there, floating bars (a safe-area gap below them) included.
 *
 * Returns `unbind`, which stops watching and removes the property. It also runs by itself once the
 * element has left the document (noticed on the next observer callback or resize). One bar per
 * property: two binds on the same property share it, and either `unbind` removes it. A bar that
 * comes back later needs a new bind (in React, pass the element from a callback ref kept in state).
 */
export function bindBottomDock(el: HTMLElement | null | undefined, { property = '--undo-toast-dock', active = true }: BottomDockOptions = {}): () => void {
  if (!el || !active) return () => {}; // never touch the property this instance did not write
  const root = el.ownerDocument.documentElement;
  const view = el.ownerDocument.defaultView ?? window;
  // The layout viewport (what position: fixed uses): steady under pinch-zoom and the Android
  // keyboard, and it follows iOS's toolbar collapse.
  const viewport = () => Math.max(view.innerHeight, root.clientHeight);
  let bound = true;
  const unbind = () => {
    if (!bound) return;
    bound = false;
    io?.disconnect();
    ro?.disconnect();
    for (const ev of OWN_EVENTS) el.removeEventListener(ev, own);
    view.removeEventListener('resize', measure);
    root.style.removeProperty(property);
  };
  const run = (binding: boolean) => {
    if (!bound) return;
    // Bound before it is in the page (create, bind, then append) is fine; a bar that LEAVES is not watched any more.
    if (!binding && !el.isConnected) return unbind();
    const rect = el.getBoundingClientRect();
    const vh = viewport();
    const lift = Number.isFinite(rect.top) ? Math.min(vh, Math.max(0, vh - rect.top)) : rect.height;
    root.style.setProperty(property, `${lift}px`);
  };
  const measure = () => run(false);
  const own = (e: Event) => {
    if (e.target === el) measure(); // not every hover inside the bar
  };
  // A slide is a transform (no resize, maybe no transition event: reduced motion, JS-driven, an
  // ancestor moving): an IntersectionObserver sees it whatever moved it.
  const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(measure, { threshold: [0, 0.25, 0.5, 0.75, 1] });
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  run(true);
  io?.observe(el);
  ro?.observe(el);
  for (const ev of OWN_EVENTS) el.addEventListener(ev, own);
  view.addEventListener('resize', measure);
  return unbind;
}
