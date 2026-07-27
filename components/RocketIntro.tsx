"use client";

import { Suspense, useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";

/**
 * Opening hero in the illoca.com mould: oversized display type sits BEHIND the
 * live 3D vehicle, utilitarian mono-font specs sit in front, and one scroll
 * value drives a keyframed camera push-in.
 *
 * The depth trick is plain z-stacking — the giant "AURORA-9" is a DOM layer
 * under a transparent canvas, so the rim-lit rocket physically occludes its
 * own name. No shaders or masking involved.
 *
 * Two animation systems, deliberately separate:
 *
 *   - Entrance (time-driven, runs once): CSS keyframes from globals.css with
 *     per-element delays — the masked-line "rise" that sites like illoca do
 *     with GSAP, done here for free in CSS.
 *   - Scroll (position-driven): the same tall-track/sticky rig as the other
 *     sections. Scroll progress lives in a ref, never React state, and both
 *     the camera and the DOM overlays read it per frame.
 *
 * Reuses `public/rocket.glb` (AURORA-9 on its pad, 74 m tall, +Z is the decal
 * side) — see RocketScene.tsx for the export conventions.
 */

// ---------------------------------------------------------------------------
// camera path
// ---------------------------------------------------------------------------

/** Same cylindrical shot grammar as RocketScene: height/look in metres along
 *  the rocket's axis, radius is distance from it, angle swings off +Z. */
type Shot = {
  at: number;
  height: number;
  look: number;
  radius: number;
  angle: number;
};

const SHOTS: Shot[] = [
  // establishing wide: the full 74 m stack centred, far enough out that the
  // fog still greys it — it reads as a vehicle on a pad at dawn, not a render
  { at: 0.0, height: 26, look: 35, radius: 132, angle: 0.55 },
  // the push-in begins as the headline starts to clear
  { at: 0.45, height: 30, look: 36, radius: 92, angle: 0.34 },
  // ends tight on the mid-hull, square enough to read the lettering — the
  // black hand-off overlay covers the last stretch of this move
  { at: 1.0, height: 44, look: 47, radius: 42, angle: 0.15 },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => t * t * (3 - 2 * t);

function sampleShots(p: number): Omit<Shot, "at"> {
  let i = 0;
  while (i < SHOTS.length - 2 && p > SHOTS[i + 1].at) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const t = smoothstep(clamp01((p - a.at) / (b.at - a.at)));
  return {
    height: lerp(a.height, b.height, t),
    look: lerp(a.look, b.look, t),
    radius: lerp(a.radius, b.radius, t),
    angle: lerp(a.angle, b.angle, t),
  };
}

/** Chases the scroll value and adds a faint idle drift so the wide shot never
 *  looks like a still frame while the visitor reads the headline. */
function Rig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const { camera } = useThree();
  const smoothed = useRef(0);

  useFrame(({ clock }) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const shot = sampleShots(smoothed.current);

    const t = clock.getElapsedTime();
    const angle = shot.angle + Math.sin(t * 0.1) * 0.012;
    const height = shot.height + Math.sin(t * 0.16) * 0.2;

    camera.position.set(
      Math.sin(angle) * shot.radius,
      height,
      Math.cos(angle) * shot.radius
    );
    camera.lookAt(0, shot.look, 0);
  });

  return null;
}

function Rocket() {
  const { scene } = useGLTF("/rocket.glb");
  return <primitive object={scene} />;
}

// ---------------------------------------------------------------------------
// section
// ---------------------------------------------------------------------------

export default function RocketIntro() {
  const sectionRef = useRef<HTMLElement>(null);
  const wordRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  // Scroll progress 0-1, mutated from the listener and read per-frame — a ref
  // so scrolling never re-renders the tree.
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const p = clamp01(-rect.top / total);
      progressRef.current = p;

      // the giant word swells slightly and burns off as the camera moves —
      // scaling opposite to the push-in sells the parallax between layers
      if (wordRef.current) {
        wordRef.current.style.opacity = String(1 - clamp01((p - 0.18) / 0.32));
        wordRef.current.style.transform = `translateY(${-p * 60}px) scale(${
          1 + p * 0.18
        })`;
      }
      // spec strip and sub-copy leave first — they are reading material for
      // the parked frame, not for the flight
      if (copyRef.current) {
        copyRef.current.style.opacity = String(1 - clamp01((p - 0.08) / 0.22));
        copyRef.current.style.transform = `translateY(${-p * 80}px)`;
      }
      if (hintRef.current) {
        hintRef.current.style.opacity = String(1 - clamp01(p / 0.1));
      }
      // fade to the next section's black so the cut is a dip, not a jump
      if (fadeRef.current) {
        fadeRef.current.style.opacity = String(clamp01((p - 0.82) / 0.18));
      }
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section ref={sectionRef} className="relative h-[400vh] bg-[#05070c]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {/* ---- layer 0: the headline, BEHIND the rocket ---- */}
        <div
          ref={wordRef}
          className="absolute inset-0 flex flex-col items-center justify-center pb-[10vh] will-change-transform"
        >
          <div className="overflow-hidden">
            <p
              className="intro-rise font-mono text-[11px] tracking-[0.5em] text-zinc-500 uppercase sm:text-xs"
              style={{ animationDelay: "0.15s" }}
            >
              Masters&rsquo; Union Aerospace &mdash; Flight 001
            </p>
          </div>
          <div className="mt-2 overflow-hidden">
            <h1
              className="intro-rise font-display text-[19vw] leading-[0.95] tracking-tight text-[#223252] uppercase select-none sm:text-[16vw]"
              style={{ animationDelay: "0.3s" }}
            >
              Aurora-9
            </h1>
          </div>
        </div>

        {/* ---- layer 1: the vehicle ---- */}
        <div className="intro-fade absolute inset-0" style={{ animationDelay: "0.55s" }}>
          <Canvas
            camera={{ position: [60, 26, 110], fov: 38, near: 0.5, far: 2000 }}
            gl={{ antialias: true, alpha: true }}
            style={{ background: "transparent" }}
          >
            {/* night haze: the wide shot starts right at the fog's leading
                edge, so the rocket materialises as the camera closes in */}
            <fog attach="fog" args={["#05070c", 110, 420]} />

            <hemisphereLight args={["#31456e", "#0b0d12", 0.5]} />
            <ambientLight intensity={0.12} />
            {/* pad floodlights: a hard warm key raking up from camera right */}
            <directionalLight
              position={[90, 18, 80]}
              intensity={2.2}
              color="#ffd9a8"
            />
            {/* cold moonlight rim from the far side, so the shadowed hull
                edge still separates from the headline behind it */}
            <directionalLight
              position={[-60, 90, -40]}
              intensity={1.6}
              color="#7fa8ff"
            />

            {/* dim local IBL — enough for the white paint and steel fittings
                to pick up gradients without lifting the night mood */}
            <Environment resolution={256} frames={1}>
              <color attach="background" args={["#0a1020"]} />
              <Lightformer
                form="rect"
                intensity={2.2}
                color="#ffcf9e"
                position={[70, 25, 70]}
                rotation={[0, Math.PI * 0.75, 0]}
                scale={[70, 60, 1]}
              />
              <Lightformer
                form="rect"
                intensity={1.4}
                color="#6f95e8"
                position={[-80, 50, -30]}
                rotation={[0, Math.PI / 2, 0]}
                scale={[100, 90, 1]}
              />
              <Lightformer
                form="ring"
                intensity={0.8}
                color="#dce8ff"
                position={[0, 130, 0]}
                rotation={[Math.PI / 2, 0, 0]}
                scale={[90, 90, 1]}
              />
            </Environment>

            <Suspense fallback={null}>
              <Rocket />
            </Suspense>
            <Rig progressRef={progressRef} />
          </Canvas>
        </div>

        {/* ---- layer 2: the reading material ---- */}
        <div
          ref={copyRef}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 will-change-transform"
        >
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 pb-16 sm:flex-row sm:items-end sm:justify-between sm:gap-12">
            <div className="max-w-sm overflow-hidden">
              <p
                className="intro-rise text-sm leading-6 text-zinc-400"
                style={{ animationDelay: "0.7s" }}
              >
                A two-stage orbital launch vehicle, built for the loud minute
                between the pad and the sky. Scroll to walk the stack.
              </p>
            </div>
            {/* spec strip: the utilitarian counterweight to the display type */}
            <div className="overflow-hidden">
              <dl
                className="intro-rise flex gap-8 font-mono text-[11px] tracking-wider text-zinc-500 uppercase sm:text-xs"
                style={{ animationDelay: "0.82s" }}
              >
                <div>
                  <dt className="text-zinc-600">Height</dt>
                  <dd className="mt-1 text-zinc-200">74 m</dd>
                </div>
                <div>
                  <dt className="text-zinc-600">Thrust</dt>
                  <dd className="mt-1 text-zinc-200">7,400 kN</dd>
                </div>
                <div>
                  <dt className="text-zinc-600">Payload</dt>
                  <dd className="mt-1 text-zinc-200">18 t &rarr; LEO</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>

        {/* scroll hint */}
        <div
          ref={hintRef}
          className="intro-fade pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center"
          style={{ animationDelay: "1.4s" }}
        >
          <p className="font-mono text-[10px] tracking-[0.4em] text-zinc-600 uppercase">
            Scroll
          </p>
        </div>

        {/* hand-off: dips to the next section's black instead of hard-cutting */}
        <div
          ref={fadeRef}
          className="pointer-events-none absolute inset-0 z-30 bg-[#050507] opacity-0"
        />
      </div>
    </section>
  );
}

// The GLB is a few MB — start fetching before first paint finishes.
useGLTF.preload("/rocket.glb");
