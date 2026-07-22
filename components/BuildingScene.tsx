"use client";

import { Suspense, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, useGLTF } from "@react-three/drei";
import * as THREE from "three";

/** Camera rig: matches the Blender framing, with a slow drift and a gentle
 *  push-in as the reveal completes. */
function Rig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const { camera } = useThree();
  const smoothed = useRef(0);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const reveal = Math.min(1, Math.max(0, (progressRef.current - 0.62) / 0.38));
    smoothed.current += (reveal - smoothed.current) * 0.06;
    const push = smoothed.current * 5;
    camera.position.set(
      32 - push * 0.5 + Math.sin(t * 0.1) * 0.4,
      2.5 + smoothed.current * 1.5,
      36 - push
    );
    camera.lookAt(12, 15, 4);
  });
  return null;
}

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

/** Soft billboard cloud — a radial-gradient sprite, guaranteed smooth. */
function Cloud({
  position,
  scale,
  tint,
  opacity,
}: {
  position: [number, number, number];
  scale: [number, number, number];
  tint: string;
  opacity: number;
}) {
  const texture = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const ctx = c.getContext("2d")!;
    const g = ctx.createRadialGradient(128, 128, 16, 128, 128, 128);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(0.5, "rgba(255,255,255,0.4)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  }, []);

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

export default function BuildingScene({
  progressRef,
}: {
  progressRef: React.RefObject<number>;
}) {
  return (
    <Canvas
      camera={{ position: [32, 2.5, 36], fov: 46, far: 3000 }}
      gl={{ antialias: true }}
      style={{ background: "#050507" }}
    >
      <ambientLight intensity={0.5} />
      <directionalLight position={[280, 30, 40]} intensity={2.5} color="#ffb066" />
      <Suspense fallback={null}>
        <Models />
        <Environment preset="sunset" />
      </Suspense>
      {/* Blender cloud positions, converted to three.js Y-up */}
      <Cloud position={[-240, 16, -280]} scale={[260, 60, 1]} tint="#6b5f62" opacity={0.35} />
      <Cloud position={[320, 110, -400]} scale={[340, 115, 1]} tint="#ffd9ae" opacity={0.5} />
      <Cloud position={[0, 55, -430]} scale={[240, 75, 1]} tint="#e8cfc4" opacity={0.3} />
      <Rig progressRef={progressRef} />
    </Canvas>
  );
}

useGLTF.preload("/building.glb");
useGLTF.preload("/sky.glb");
