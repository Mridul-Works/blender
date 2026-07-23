"use client";

import { useEffect, useRef, useState } from "react";

/**
 * SHOT 01 — NOZZLE. The opening beat of the launch film.
 *
 * The frames are a pre-rendered Blender sequence, not a live 3D scene: the
 * shot is lit entirely by volumetric fire inside the engine bell, which is a
 * path-traced/froxel effect there is no honest way to fake in three.js. So it
 * ships as a scroll-scrubbed image sequence instead.
 *
 * Source: `ignition-scene/build_scene.py` → 86 frames @ 24 fps (3.58 s),
 * re-encoded to `public/ignition/f_%04d.webp` by `web_export.py`.
 *
 * The shot itself is a locked-off 100 mm macro from a camera down in the flame
 * trench, looking up into a regeneratively cooled tube-wall nozzle. Nothing
 * moves except the igniter ember building 6.4x, cryo boil-off drifting down
 * the bell, and — from frame 64 — the tripod itself starting to tremble.
 *
 * Scrolling scrubs it. Same idiom as the other sections: a tall track with a
 * sticky canvas, driven from a ref so scrolling never re-renders React.
 */

const FRAME_COUNT = 86;
const FRAME_SRC = (i: number) =>
  `/ignition/f_${String(i + 1).padStart(4, "0")}.webp`;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export default function IgnitionSequence() {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);

  // Scroll progress is written by a listener and read inside rAF — a ref, not
  // state, so a scroll never triggers a React render.
  const progressRef = useRef(0);
  // The value actually drawn. Chases `progressRef` so a flicked wheel still
  // scrubs smoothly instead of snapping between distant frames.
  const smoothedRef = useRef(0);
  const framesRef = useRef<(HTMLImageElement | null)[]>([]);
  const drawnRef = useRef(-1);

  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(0);
  // Starts false on both server and client — IntersectionObserver is a
  // browser-only API, so seeding this from `typeof IntersectionObserver`
  // would make the server and client's first render disagree and trip a
  // hydration mismatch. It only ever flips true from the client-only effect
  // below.
  const [shouldLoad, setShouldLoad] = useState(false);

  // -------------------------------------------------------- deferred start
  // The sequence is ~8 MB. This section is third on the page, so fetching it
  // on mount would fight the two GLB scenes above it for bandwidth the user
  // needs first. Start about a viewport and a half out instead — far enough
  // ahead that the head of the shot is decoded before it is on screen.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      // No IO support: defer via rAF rather than calling setState
      // synchronously in the effect body.
      const raf = requestAnimationFrame(() => setShouldLoad(true));
      return () => cancelAnimationFrame(raf);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldLoad(true);
          io.disconnect();
        }
      },
      { rootMargin: "150% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // ---------------------------------------------------------------- frames
  useEffect(() => {
    if (!shouldLoad) return;
    const frames: (HTMLImageElement | null)[] = new Array(FRAME_COUNT).fill(
      null
    );
    framesRef.current = frames;
    let alive = true;
    let count = 0;

    frames.forEach((_, i) => {
      const img = new Image();
      img.decoding = "async";
      img.src = FRAME_SRC(i);
      img.onload = () => {
        if (!alive) return;
        frames[i] = img;
        count++;
        setLoaded(count);
        // Show the section as soon as the head of the shot is buffered rather
        // than blocking on all 86 — the rest lands long before anyone has
        // scrolled far enough to need it.
        if (i === 0 || count > 8) setReady(true);
      };
      img.onerror = () => {
        if (alive) count++;
        setLoaded(count);
      };
    });

    return () => {
      alive = false;
    };
  }, [shouldLoad]);

  // ---------------------------------------------------------------- scroll
  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // The sticky child is one viewport tall, so that much of the track is
      // spent holding the last frame — exclude it from the progress range.
      const total = rect.height - window.innerHeight;
      progressRef.current = clamp01(-rect.top / total);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  // ------------------------------------------------------------ draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let raf = 0;

    const resize = () => {
      // Cap DPR at 2: past that this is just burning fill rate on a soft,
      // grain-heavy image nobody can tell apart.
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      drawnRef.current = -1; // force a redraw at the new size
    };

    /** Nearest already-decoded frame, so scrubbing never shows a blank. */
    const resolve = (i: number) => {
      const frames = framesRef.current;
      if (frames[i]) return frames[i];
      for (let d = 1; d < FRAME_COUNT; d++) {
        if (frames[i - d]) return frames[i - d];
        if (frames[i + d]) return frames[i + d];
      }
      return null;
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);

      const s = smoothedRef.current;
      smoothedRef.current = s + (progressRef.current - s) * 0.12;

      const idx = Math.min(
        FRAME_COUNT - 1,
        Math.max(0, Math.round(smoothedRef.current * (FRAME_COUNT - 1)))
      );
      if (idx === drawnRef.current) return;

      const exact = framesRef.current[idx];
      const img = exact ?? resolve(idx);
      if (!img) return;
      // Only bank the index when the *real* frame was drawn. Banking it after
      // a substitute would leave the canvas stuck on that stand-in: the frame
      // would finish decoding, but `idx === drawnRef` would skip the redraw
      // until the user happened to scroll again.
      drawnRef.current = exact ? idx : -1;

      // cover-fit: fill the viewport, crop the overflow
      const cw = canvas.width;
      const ch = canvas.height;
      const scale = Math.max(cw / img.width, ch / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, (cw - w) / 2, (ch - h) / 2, w, h);

      if (counterRef.current) {
        counterRef.current.textContent = String(idx + 1).padStart(3, "0");
      }
      if (hintRef.current) {
        hintRef.current.style.opacity = String(
          1 - clamp01(smoothedRef.current / 0.1)
        );
      }
    };

    resize();
    window.addEventListener("resize", resize);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [ready]);

  return (
    <section ref={sectionRef} className="relative h-[420vh] bg-black">
      <div className="sticky top-0 h-screen w-full overflow-hidden bg-black">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
          style={{ opacity: ready ? 1 : 0, transition: "opacity 700ms ease" }}
        />

        {/* Vignette. The render carries its own, but the section is edge-to-edge
            on wide displays where the frame gets cropped past its own falloff. */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,0.55) 100%)",
          }}
        />

        {/* Shot slate, top-left. Deliberately reads like a camera report. */}
        <div className="pointer-events-none absolute left-6 top-6 z-20 sm:left-10 sm:top-10">
          <p className="text-[10px] tracking-[0.35em] text-white/40 uppercase">
            Shot 01
          </p>
          <h2 className="mt-2 text-2xl font-light tracking-[0.2em] text-white/90 uppercase sm:text-3xl">
            Nozzle
          </h2>
          <div className="mt-4 space-y-1 text-[10px] tracking-[0.18em] text-white/35 uppercase">
            <p>100 mm macro · locked-off</p>
            <p>Exhaust is the only light source</p>
          </div>
        </div>

        {/* Frame counter, bottom-right — the tell that this is a real sequence
            being scrubbed and not a looping video. */}
        <div className="pointer-events-none absolute bottom-6 right-6 z-20 text-right sm:bottom-10 sm:right-10">
          <p className="font-mono text-[10px] tracking-[0.2em] text-white/40">
            <span ref={counterRef}>001</span>
            <span className="text-white/20"> / {FRAME_COUNT}</span>
          </p>
          <p className="mt-1 text-[10px] tracking-[0.2em] text-white/20 uppercase">
            24 fps · 3.58 s
          </p>
        </div>

        {/* Load progress — a hairline that retracts as the sequence buffers.
            Hidden until loading actually starts, so it isn't sitting at 0%. */}
        {shouldLoad && loaded < FRAME_COUNT && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-px bg-white/5">
            <div
              className="h-full bg-orange-400/50 transition-[width] duration-300"
              style={{ width: `${(loaded / FRAME_COUNT) * 100}%` }}
            />
          </div>
        )}

        <div
          ref={hintRef}
          className="pointer-events-none absolute inset-x-0 bottom-8 z-20 flex justify-center"
        >
          <p className="text-xs tracking-widest text-white/70 uppercase">
            Scroll to ignite
          </p>
        </div>
      </div>
    </section>
  );
}
