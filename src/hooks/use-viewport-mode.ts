'use client';

import * as React from 'react';

/**
 * Three-tier viewport contract used by the editor shells:
 *
 *  - 'desktop'  (>= 1280px wide)          3-column resizable workspace
 *  - 'tablet'   (768-1279px wide, OR any
 *               width with height < 480)  icon rail + overlay panels; a bottom
 *                                        tab bar would waste scarce vertical
 *                                        space on landscape phones
 *  - 'compact'  (< 768px wide with
 *               height >= 480)            single-view shell + bottom tab bar
 *
 * Returns null during SSR and the first client frame so shells can avoid
 * flashing the wrong layout, then tracks viewport changes live (rAF-throttled).
 */
export type ViewportMode = 'compact' | 'tablet' | 'desktop';

const DESKTOP_MIN_WIDTH = 1280;
const TABLET_MIN_WIDTH = 768;
const SHORT_VIEWPORT_HEIGHT = 480;

function computeMode(): ViewportMode {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w >= DESKTOP_MIN_WIDTH) return 'desktop';
  if (w >= TABLET_MIN_WIDTH || h < SHORT_VIEWPORT_HEIGHT) return 'tablet';
  return 'compact';
}

export function useViewportMode(): ViewportMode | null {
  const [mode, setMode] = React.useState<ViewportMode | null>(null);

  React.useEffect(() => {
    let raf = 0;
    const onChange = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const next = computeMode();
        setMode((prev) => (prev === next ? prev : next));
      });
    };
    onChange();
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
    };
  }, []);

  return mode;
}
