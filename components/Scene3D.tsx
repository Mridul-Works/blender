"use client";

import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, OrbitControls, useGLTF } from "@react-three/drei";

/**
 * The small draggable model that sits beside the marketing copy in <Hero />.
 *
 * Unlike the scroll-driven sections this one is user-driven: OrbitControls
 * auto-rotates until the visitor grabs it.
 */

function Model() {
  // `scene.glb` is the turntable prop exported from blender-scene/scene.blend.
  const { scene } = useGLTF("/scene.glb");
  return <primitive object={scene} />;
}

export default function Scene3D() {
  return (
    <Canvas
      camera={{ position: [7, 4.5, 7], fov: 40 }}
      // alpha + transparent background so the section's own colour shows
      // through instead of the canvas painting a box behind the model
      gl={{ antialias: true, alpha: true }}
      style={{ background: "transparent" }}
    >
      <ambientLight intensity={0.3} />
      {/* Three-point rig: bright neutral key, warm rim, cool back-fill. */}
      <directionalLight position={[5, 8, 4]} intensity={3} />
      <directionalLight position={[-6, 4, -4]} intensity={1.2} color="#ffb27a" />
      <directionalLight position={[0, 3, -8]} intensity={0.8} color="#8ab4ff" />
      <Suspense fallback={null}>
        <Model />
        {/* Reflections for the model's metal/glass surfaces. */}
        <Environment preset="city" />
      </Suspense>
      <OrbitControls
        autoRotate
        autoRotateSpeed={1.2}
        // Look-around only: zoom and pan would let visitors lose the model.
        enableZoom={false}
        enablePan={false}
        target={[0, 1, 0]}
      />
    </Canvas>
  );
}

// Kick off the download during render of the page shell, not on mount.
useGLTF.preload("/scene.glb");
