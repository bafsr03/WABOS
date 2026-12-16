'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

// Overlays must render at <body>, not where they are declared. Shell's <main>
// is `.aurora` (isolation: isolate), which makes it a stacking context: anything
// fixed inside it — however high its z-index — is painted as part of <main>,
// and the floating nav bar, a later sibling of <main>, lands on top of it. That
// is how the bar ended up covering the register's Cobrar button.
//
// Renders nothing on the server and on the first client pass (there is no
// document.body to portal into yet), which is fine for anything that opens on
// user action.
export default function Portal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? createPortal(children, document.body) : null;
}
