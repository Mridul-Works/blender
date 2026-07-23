"use client";

import { Suspense, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import {
  Environment,
  Lightformer,
  OrbitControls,
  Stars,
  useGLTF,
} from "@react-three/drei";
import type { Mesh } from "three";

/**
 * Closing footer.
 *
 * The backdrop is `public/planet.glb` — the planet + asteroid baked out of
 * `public/blender/SpacePlanet.blend` by `blender-scene/planet_export.py`.
 * (Browsers can't load a `.blend` file directly — three.js's GLTFLoader only
 * understands glTF/GLB, so the source file has to be exported first.) The
 * source scene also had six rings of
 * particle-scattered debris orbiting the planet, but those particles are
 * EEVEE-only (the glTF exporter can't bake a running particle sim), so this
 * keeps just the two hero meshes and repositions the asteroid closer in for a
 * tighter frame — the same "reblock in code, don't fight Blender" approach
 * <BuildingScene /> takes with its cloud field.
 *
 * Unlike the scroll-driven acts above, this section is user-driven like
 * <Scene3D />: OrbitControls auto-rotates the view until the visitor drags,
 * and the drag surface is the *whole* footer — the copy sits on top with
 * `pointer-events-none` so a drag that starts over the text still orbits the
 * scene, while the actual links opt back into pointer events individually.
 */

function Planet() {
  const { nodes } = useGLTF("/planet.glb") as unknown as {
    nodes: Record<string, Mesh>;
  };
  const ref = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (ref.current) ref.current.rotation.y += delta * 0.035;
  });

  return <primitive ref={ref} object={nodes.Sphere} />;
}

function Asteroid() {
  const { nodes } = useGLTF("/planet.glb") as unknown as {
    nodes: Record<string, Mesh>;
  };
  const ref = useRef<Mesh>(null);

  // A slow independent tumble, so the rock reads as a loose body in orbit
  // rather than something rigidly attached to the planet's rotation.
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.getElapsedTime();
    ref.current.rotation.x = t * 0.22;
    ref.current.rotation.y = t * 0.13;
  });

  return (
    <primitive
      ref={ref}
      // glTF node "Cube.061" — three.js's GLTFLoader strips dots from node
      // names (they're reserved for animation-track path syntax), so the
      // key that actually lands in `nodes` is "Cube061".
      object={nodes.Cube061}
      // tucked into the gap between the nav row and the "drag to explore"
      // hint, clear of both bits of copy
      position={[8.6, 2.5, 1.8]}
      scale={1.25}
    />
  );
}

export default function Footer() {
  return (
    <footer className="relative isolate flex h-[85vh] min-h-160 w-full flex-col overflow-hidden bg-[#04050a]">
      <div className="absolute inset-0 cursor-grab active:cursor-grabbing">
        <Canvas
          camera={{ position: [9, 3, 10], fov: 42, near: 0.1, far: 500 }}
          gl={{ antialias: true }}
          style={{ background: "transparent" }}
        >
          <fog attach="fog" args={["#04050a", 22, 90]} />
          <Stars
            radius={80}
            depth={40}
            count={3000}
            factor={3}
            saturation={0}
            fade
            speed={0.4}
          />

          <ambientLight intensity={0.18} />
          {/* warm key raking across the planet's sunlit side */}
          <directionalLight position={[-14, 8, 6]} intensity={2.4} color="#ffcf94" />
          {/* cool rim on the shadow side so the limb doesn't go flat black */}
          <directionalLight position={[10, -4, -8]} intensity={0.5} color="#5a86ff" />

          <Environment resolution={256} frames={1}>
            <color attach="background" args={["#050912"]} />
            <Lightformer
              form="rect"
              intensity={3}
              color="#ffb469"
              position={[-18, 10, 8]}
              rotation={[0, Math.PI / 2, 0]}
              scale={[30, 30, 1]}
            />
            <Lightformer
              form="ring"
              intensity={1.2}
              color="#7fa8ff"
              position={[0, 20, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[20, 20, 1]}
            />
          </Environment>

          <Suspense fallback={null}>
            <Planet />
            <Asteroid />
          </Suspense>

          <OrbitControls
            autoRotate
            autoRotateSpeed={0.5}
            // Look-around only: zoom/pan would let visitors drift the planet
            // out of frame entirely.
            enableZoom={false}
            enablePan={false}
            target={[0, 0, 0]}
          />
        </Canvas>
      </div>

      {/* footer copy, layered over the canvas */}
      <div className="pointer-events-none relative z-10 flex h-full w-full flex-col justify-between px-6 py-10 sm:px-10 sm:py-14">
        <div className="flex items-start justify-between">
          <span className="text-base font-medium tracking-tight text-white">
            Masters&rsquo; Union
          </span>
          <p className="hidden text-xs tracking-widest text-zinc-500 uppercase sm:block">
            Drag to explore
          </p>
        </div>

        <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-md">
            <h3 className="text-2xl font-medium tracking-tight text-white sm:text-3xl">
              Built for the ones who launch first.
            </h3>
            <p className="mt-3 text-sm leading-6 text-zinc-400">
              Reimagining how the next generation of builders learn.
            </p>
          </div>

          <nav className="pointer-events-auto flex flex-wrap gap-x-8 gap-y-3 text-sm text-zinc-400">
            <a href="#" className="transition-colors hover:text-white">
              Programs
            </a>
            <a href="#" className="transition-colors hover:text-white">
              Admissions
            </a>
            <a href="#" className="transition-colors hover:text-white">
              About
            </a>
            <a href="#" className="transition-colors hover:text-white">
              Contact
            </a>
          </nav>
        </div>

        <div className="flex flex-col gap-3 border-t border-white/10 pt-6 text-xs text-zinc-600 sm:flex-row sm:items-center sm:justify-between">
          <span>&copy; {new Date().getFullYear()} Masters&rsquo; Union. All rights reserved.</span>
          <div className="pointer-events-auto flex gap-6">
            <a href="#" className="transition-colors hover:text-zinc-300">
              Instagram
            </a>
            <a href="#" className="transition-colors hover:text-zinc-300">
              LinkedIn
            </a>
            <a href="#" className="transition-colors hover:text-zinc-300">
              YouTube
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}

useGLTF.preload("/planet.glb");
