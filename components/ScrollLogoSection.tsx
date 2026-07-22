"use client";

import { Suspense, useEffect, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, useGLTF } from "@react-three/drei";
import type { Group } from "three";
import BuildingScene from "@/components/BuildingScene";

const CAMERA_Z = 10;
const START_Z = -70; // far away in the dark
const END_Z = 16; // past the camera
const LOGO_PHASE_END = 0.55; // logo finishes its fly-through at this progress

function LogoRig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const group = useRef<Group>(null);
  const { scene } = useGLTF("/logo.glb");
  const smoothed = useRef(0);

  useFrame(() => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.1;
    const p = Math.min(1, smoothed.current / LOGO_PHASE_END);
    const eased = p * p * (3 - 2 * p); // smoothstep
    if (group.current) {
      group.current.position.z = START_Z + eased * (END_Z - START_Z);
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
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const p = clamp01(-rect.top / total);
      progressRef.current = p;

      // building backdrop fades in as the logo clears the camera
      if (buildingWrapRef.current) {
        const bt = clamp01((p - 0.62) / 0.2);
        buildingWrapRef.current.style.opacity = String(bt);
      }
      // logo canvas fades out once it has passed
      if (logoWrapRef.current) {
        logoWrapRef.current.style.opacity = String(1 - clamp01((p - 0.58) / 0.1));
      }
      // welcome text reveal
      if (textRef.current) {
        const t = clamp01((p - 0.62) / 0.16);
        textRef.current.style.opacity = String(t);
        textRef.current.style.transform = `translateY(${(1 - t) * 28}px)`;
      }
      if (hintRef.current) {
        hintRef.current.style.opacity = String(1 - clamp01((p - 0.8) / 0.1));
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
    <section ref={sectionRef} className="relative h-[600vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {/* sunset building scene from building.blend (revealed at the end) */}
        <div ref={buildingWrapRef} className="absolute inset-0 opacity-0">
          <BuildingScene progressRef={progressRef} />
        </div>

        {/* flying 3D logo */}
        <div ref={logoWrapRef} className="absolute inset-0">
          <Canvas
            camera={{ position: [0, 0, CAMERA_Z], fov: 50 }}
            gl={{ antialias: true, alpha: true }}
            style={{ background: "transparent" }}
          >
            <fog attach="fog" args={["#050507", 25, 75]} />
            <ambientLight intensity={0.35} />
            
            <directionalLight position={[4, 6, 8]} intensity={2.5} />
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
