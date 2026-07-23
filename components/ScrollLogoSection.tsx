"use client";

import { Suspense, useEffect, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, useGLTF } from "@react-three/drei";
import type { Group } from "three";
import BuildingScene from "@/components/BuildingScene";

/**
 * The opening act: a 3D logo flies out of the dark, past the camera, and hands
 * off to the sunset building scene behind the welcome line.
 *
 * Everything is driven by one number — how far the visitor has scrolled through
 * this section — which the effect below writes into `progressRef`. Both canvases
 * and all four DOM overlays read that same value, so the whole sequence stays in
 * lockstep without any of them re-rendering React.
 */

const CAMERA_Z = 10; // the logo camera sits here and never moves
const START_Z = -70; // logo starts far away in the dark
const END_Z = 16; // ...and ends past the camera, off-screen
const LOGO_PHASE_END = 0.55; // logo finishes its fly-through at this progress

/** Moves and rotates the logo along its fly-through, driven by scroll. */
function LogoRig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const group = useRef<Group>(null);
  const { scene } = useGLTF("/logo.glb");
  // Trails the raw scroll value so the motion glides instead of snapping.
  const smoothed = useRef(0);

  useFrame(() => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.1;
    // Remap the first LOGO_PHASE_END of the section onto the full flight.
    const p = Math.min(1, smoothed.current / LOGO_PHASE_END);
    const eased = p * p * (3 - 2 * p); // smoothstep
    if (group.current) {
      group.current.position.z = START_Z + eased * (END_Z - START_Z);
      // Rotation unwinds to zero as it arrives, so it settles square-on to
      // the camera right as it fills the frame.
      group.current.rotation.y = (1 - eased) * 0.5;
      group.current.rotation.x = (1 - eased) * -0.12;
    }
  });

  return (
    <group ref={group}>
      <primitive object={scene} />
    </group>
  );
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export default function ScrollLogoSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const logoWrapRef = useRef<HTMLDivElement>(null);
  const buildingWrapRef = useRef<HTMLDivElement>(null);
  // Scroll progress 0-1. A ref (not state) so scrolling mutates a value the
  // render loop reads, rather than re-rendering the tree 60 times a second.
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // The sticky child is one viewport tall, so only (height - viewport) of
      // the track actually scrolls the animation.
      const total = rect.height - window.innerHeight;
      const p = clamp01(-rect.top / total);
      progressRef.current = p;

      // The overlays are staggered so they cross-fade rather than cut. Each
      // one remaps a slice of `p` onto its own 0-1 range.

      // building backdrop fades in as the logo clears the camera
      if (buildingWrapRef.current) {
        const bt = clamp01((p - 0.62) / 0.2);
        buildingWrapRef.current.style.opacity = String(bt);
      }
      // logo canvas fades out once it has passed
      if (logoWrapRef.current) {
        logoWrapRef.current.style.opacity = String(1 - clamp01((p - 0.58) / 0.1));
      }
      // welcome text reveal — fades up and drifts into place
      if (textRef.current) {
        const t = clamp01((p - 0.62) / 0.16);
        textRef.current.style.opacity = String(t);
        textRef.current.style.transform = `translateY(${(1 - t) * 28}px)`;
      }
      // scroll hint retires near the end of the section
      if (hintRef.current) {
        hintRef.current.style.opacity = String(1 - clamp01((p - 0.8) / 0.1));
      }
    };
    onScroll(); // set the initial frame (e.g. on a restored scroll position)
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    // Tall track + sticky viewport-height child: the classic scrollytelling
    // rig. 600vh of scrolling maps onto one pinned screen.
    <section ref={sectionRef} className="relative h-[600vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {/* sunset building scene from building.blend (revealed at the end) */}
        <div ref={buildingWrapRef} className="absolute inset-0 opacity-0">
          <BuildingScene progressRef={progressRef} />
        </div>

        {/* flying 3D logo — stacked above the building and faded out on exit */}
        <div ref={logoWrapRef} className="absolute inset-0">
          <Canvas
            camera={{ position: [0, 0, CAMERA_Z], fov: 50 }}
            gl={{ antialias: true, alpha: true }}
            style={{ background: "transparent" }}
          >
            {/* Fog does the "out of the dark" reveal: the logo starts beyond
                the far plane of the fog and materialises as it approaches. */}
            <fog attach="fog" args={["#050507", 25, 75]} />
            <ambientLight intensity={0.35} />

            <directionalLight position={[4, 6, 8]} intensity={2.5} />
            {/* cool rim so the logo edges separate from the black backdrop */}
            <directionalLight position={[5, 2, 6]} intensity={4} color="#8ab4ff" />
            <Suspense fallback={null}>
              <LogoRig progressRef={progressRef} />
              <Environment preset="city" />
            </Suspense>
          </Canvas>
        </div>

        {/* welcome reveal */}
        <div
          ref={textRef}
          className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center opacity-0"
        >
          <p
            className="text-sm tracking-[0.3em] text-zinc-200 uppercase"
            // hand-rolled shadow: the text sits over a bright sunset sky
            style={{ textShadow: "0 2px 16px rgba(0,0,0,0.7)" }}
          >
            Welcome to
          </p>
          <h2
            className="mt-4 text-4xl font-medium tracking-tight text-white sm:text-7xl"
            style={{ textShadow: "0 4px 32px rgba(0,0,0,0.7)" }}
          >
            Masters&rsquo; Union
          </h2>
        </div>

        {/* scroll hint */}
        <div
          ref={hintRef}
          className="pointer-events-none absolute inset-x-0 bottom-8 z-20 flex justify-center"
        >
          <p className="text-xs tracking-widest text-zinc-500 uppercase">
            Keep scrolling
          </p>
        </div>
      </div>
    </section>
  );
}

useGLTF.preload("/logo.glb");
