"use client";

import { Suspense, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useGLTF, Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";

/**
 * The golden-hour city backdrop revealed at the end of <ScrollLogoSection />.
 *
 * Geometry comes from `public/building.glb` + `public/sky.glb` (exported from
 * blender-scene/building.blend); the clouds and lighting are built here so the
 * scene can be re-timed without going back to Blender.
 */

/** Camera rig: matches the Blender framing, with a slow drift and a gentle
 *  push-in as the reveal completes. */
function Rig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const { camera } = useThree();
  const smoothed = useRef(0);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    // This scene only owns the tail of the parent section's scroll, so remap
    // progress 0.62-1.0 onto its own 0-1 reveal.
    const reveal = Math.min(1, Math.max(0, (progressRef.current - 0.62) / 0.38));
    smoothed.current += (reveal - smoothed.current) * 0.06;
    const s = smoothed.current;
    // Low hero angle: the camera descends toward ground level and pushes in as
    // the reveal completes, tilting up so the building towers over the viewer.
    camera.position.set(
      48 - s * 6 + Math.sin(t * 0.1) * 0.4,
      6.5 - s * 4.7,
      44 - s * 6
    );
    camera.lookAt(18, 13 + s * 1.5, 18);
  });
  return null;
}

/** The baked Blender geometry: the tower itself plus its backdrop dome. */
function Models() {
  const building = useGLTF("/building.glb");
  const sky = useGLTF("/sky.glb");
  return (
    <>
      <primitive object={building.scene} />
      <primitive object={sky.scene} />
    </>
  );
}

/** Small deterministic PRNG so each cloud's shape is stable across renders
 *  (no hydration flicker, no per-frame regeneration). */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soft billboard cloud — several overlapping radial puffs composited into a
 *  fluffy cumulus silhouette. Guaranteed smooth, cheap (one sprite), and each
 *  `seed` yields a different shape. */
function Cloud({
  position,
  scale,
  tint,
  opacity,
  seed = 1,
}: {
  position: [number, number, number];
  scale: [number, number, number];
  tint: string;
  opacity: number;
  seed?: number;
}) {
  const texture = useMemo(() => {
    const W = 512;
    const H = 256;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d")!;
    const rnd = mulberry32(seed * 9301 + 49297);

    // A cluster of soft puffs: larger lobes along the base, smaller on top,
    // fading to nothing at the edges so the billboard has no hard border.
    const puffs = 14 + Math.floor(rnd() * 8);
    for (let i = 0; i < puffs; i++) {
      const cx = W * (0.12 + 0.76 * rnd());
      const cy = H * (0.42 + 0.4 * rnd()); // biased toward the lower half
      const r = H * (0.16 + 0.24 * rnd());
      const g = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      g.addColorStop(0, "rgba(255,255,255,0.55)");
      g.addColorStop(0.55, "rgba(255,255,255,0.22)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }, [seed]);

  return (
    <sprite position={position} scale={scale}>
      <spriteMaterial
        map={texture}
        color={tint}
        transparent
        opacity={opacity}
        depthWrite={false}
      />
    </sprite>
  );
}

/** A scattered field of background clouds, tinted for the golden-hour sky —
 *  warmer toward the sun side (+X), cooler and greyer toward camera-left. */
function CloudField() {
  const clouds: {
    position: [number, number, number];
    scale: [number, number, number];
    tint: string;
    opacity: number;
    seed: number;
  }[] = [
    // Centred on the camera's up-and-left view axis (lookAt 12,15,4).
    // Cooler greys toward the shadow side (−X, the visible sky), a couple of
    // warm ones lower/right where the sunset glow spills in.
    { position: [-170, 150, -320], scale: [560, 200, 1], tint: "#efe7e2", opacity: 0.1, seed: 3 },
    { position: [-360, 215, -470], scale: [580, 205, 1], tint: "#ddd9e3", opacity: 0.62, seed: 7 },
    { position: [-470, 130, -400], scale: [440, 155, 1], tint: "#cfccd9", opacity: 0.5, seed: 11 },
    { position: [-220, 275, -530], scale: [660, 215, 1], tint: "#e7dee1", opacity: 0.52, seed: 17 },
    { position: [-120, 150, -360], scale: [470, 165, 1], tint: "#ffdcb4", opacity: 0.6, seed: 23 },
    { position: [-60, 205, -430], scale: [540, 185, 1], tint: "#f5e3d5", opacity: 0.5, seed: 29 },
    { position: [-540, 205, -560], scale: [540, 185, 1], tint: "#c8c6d2", opacity: 0.4, seed: 31 },
  ];
  return (
    <>
      {clouds.map((c, i) => (
        <Cloud key={i} {...c} />
      ))}
    </>
  );
}

export default function BuildingScene({
  progressRef,
}: {
  // Shared with <ScrollLogoSection />, which owns the scroll listener.
  progressRef: React.RefObject<number>;
}) {
  return (
    <Canvas
      // `far` is pushed out to 3000 because the cloud field and sky dome sit
      // hundreds of units behind the building.
      camera={{ position: [48, 6.5, 44], fov: 46, far: 3000 }}
      gl={{ antialias: true }}
      style={{ background: "#050507" }}
    >
      {/* Smooth base gradient: cool sky above, warm bounce below */}
      <hemisphereLight args={["#9db8ff", "#2a1c12", 0.55]} />
      <ambientLight intensity={0.22} />
      {/* One soft golden key for gentle directional definition + shadow shaping.
          All the color now comes from the environment below, so the glass
          reflects a smooth blend instead of three hard directional hits. */}
      <directionalLight position={[220, 130, 70]} intensity={1.3} color="#ffcf94" />

      {/* Image-based lighting: large soft colored panels baked into an env map.
          The curtain-wall glass reflects and scatters these smoothly across
          every facade. Fully local — no HDR/CDN needed. */}
      <Environment resolution={256} frames={1}>
        <color attach="background" args={["#0b0d16"]} />
        {/* warm sun-side glow (camera-right / +X, the gold facade) */}
        <Lightformer
          form="rect"
          intensity={4.5}
          color="#ff9a45"
          position={[70, 35, 25]}
          rotation={[0, -Math.PI / 2, 0]}
          scale={[90, 90, 1]}
        />
        {/* cool sky fill wrapping in from the front-right */}
        <Lightformer
          form="rect"
          intensity={2.3}
          color="#5a86ff"
          position={[20, 55, 90]}
          rotation={[0, Math.PI, 0]}
          scale={[120, 70, 1]}
        />
        {/* golden bounce from camera-left (−X) */}
        <Lightformer
          form="rect"
          intensity={2.6}
          color="#ffd35a"
          position={[-80, 25, 35]}
          rotation={[0, Math.PI / 2, 0]}
          scale={[80, 70, 1]}
        />
        {/* soft warm dome overhead for an even, smooth top wash */}
        <Lightformer
          form="ring"
          intensity={1.7}
          color="#ffe7c4"
          position={[0, 110, 10]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[70, 70, 1]}
        />
      </Environment>

      {/* Atmospheric scatter — blends distant geometry into a soft warm haze */}
      <fog attach="fog" args={["#b9a99a", 160, 1200]} />

      <Suspense fallback={null}>
        <Models />
      </Suspense>
      {/* Scattered golden-hour clouds behind the building */}
      <CloudField />
      <Rig progressRef={progressRef} />
    </Canvas>
  );
}

useGLTF.preload("/building.glb");
useGLTF.preload("/sky.glb");
