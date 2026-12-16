'use client';

import { useEffect } from 'react';

// Keeps the app from "jumping up and hiding" when a text field gets focus on a
// phone.
//
// The app is one fixed-height shell whose <main> scrolls; the document itself
// is never supposed to scroll. But when a field is focused, iOS Safari (and
// Chrome on Android) lift the field above the keyboard by scrolling the WINDOW —
// which drags the whole shell, header included, off the top of the screen. And
// iOS doesn't reliably scroll it back when the keyboard closes, so the UI stays
// shifted until something else moves it. That was the "random" jump.
//
// What this does, only on pages inside the shell ([data-shell]):
//  - once the keyboard has settled, it puts the window back at 0 and instead
//    scrolls the field's own scroller (<main>, a sheet) so the field sits in the
//    part of the screen the keyboard leaves visible;
//  - when no field is focused any more, or the keyboard closes, it puts the
//    window back at 0;
//  - a field with no scroller of ours to move it (a short centered modal) is
//    left to the browser while typing, and still gets the reset afterwards.
// Pages outside the shell (login, registro) scroll the document on purpose and
// are left alone.

const FIELD = [
  'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=file]):not([type=range]):not([type=color])',
  'textarea', 'select', '[contenteditable=""]', '[contenteditable="true"]',
].join(',');

const isField = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.matches(FIELD);

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

export default function KeyboardGuard() {
  useEffect(() => {
    const vv = window.visualViewport;
    const inShell = () => !!document.querySelector('[data-shell]');
    const typing = () => isField(document.activeElement);
    const docScrolled = () => window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0;
    const home = () => {
      if (!docScrolled()) return;
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };

    const rehome = () => {
      if (!inShell()) return;
      const el = document.activeElement;
      if (!isField(el)) { home(); return; }
      const sp = scrollParent(el);
      if (!sp) return; // nothing of ours can bring it into view: let the browser's scroll stand
      home();
      // Visible band in layout coordinates: below the shell's top edge (or the
      // scroller's), above the keyboard.
      const vTop = vv ? vv.offsetTop : 0;
      const vBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      const box = sp.getBoundingClientRect();
      const top = Math.max(box.top, vTop) + 12;
      const bottom = Math.min(box.bottom, vBottom) - 16;
      const r = el.getBoundingClientRect();
      if (bottom - top < 40) return;
      if (r.bottom > bottom) {
        // A tall textarea: show its top, not its bottom.
        sp.scrollTop += r.height > bottom - top ? r.top - top : r.bottom - bottom;
      } else if (r.top < top) {
        sp.scrollTop -= top - r.top;
      }
    };

    let settle: ReturnType<typeof setTimeout> | undefined;
    const later = (fn: () => void, ms: number) => { clearTimeout(settle); settle = setTimeout(fn, ms); };

    // Keyboard opening/closing resizes the visual viewport; act once it stops.
    const onViewport = () => later(() => (typing() ? rehome() : inShell() && home()), 120);
    // Moving between fields with the keyboard already up: no resize fires.
    const onFocusIn = (e: FocusEvent) => { if (isField(e.target as Element)) later(rehome, 320); };
    const onFocusOut = () => later(() => { if (!typing() && inShell()) home(); }, 80);
    // The document should never stay scrolled inside the shell. While typing,
    // correct only after the browser has finished its own scrolling.
    const onScroll = () => {
      if (!inShell() || !docScrolled()) return;
      if (typing()) later(rehome, 160);
      else home();
    };

    vv?.addEventListener('resize', onViewport);
    vv?.addEventListener('scroll', onViewport);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(settle);
      vv?.removeEventListener('resize', onViewport);
      vv?.removeEventListener('scroll', onViewport);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  return null;
}
