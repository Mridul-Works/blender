"use client";

import { ReactLenis } from "lenis/react";
import "lenis/dist/lenis.css";

/**
 * Global smooth-scroll provider (Lenis).
 *
 * `root` attaches Lenis to the window and smooths the real page scroll, so the
 * scroll-driven reveal keeps working unchanged — native `scroll` events still
 * fire every frame, just against an eased scroll position. autoRaf drives
 * Lenis's own requestAnimationFrame loop.
 */
export default function SmoothScroll({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ReactLenis
      root
      options={{
        lerp: 0.09, // easing toward the target scroll — lower = heavier glide
        wheelMultiplier: 1,
        smoothWheel: true,
        syncTouch: false, // native momentum on touch devices
      }}
    >
      {children}
    </ReactLenis>
  );
}
