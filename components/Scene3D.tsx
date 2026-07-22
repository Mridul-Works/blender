"use client";

import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, OrbitControls, useGLTF } from "@react-three/drei";

function Model() {
  const { scene } = useGLTF("/scene.glb");
  return <primitive object={scene} />;
}

export default function Scene3D() {
  return (
    <Canvas
      camera={{ position: [7, 4.5, 7], fov: 40 }}
      gl={{ antialias: true, alpha: true }}
      style={{ background: "transparent" }}
    >
      <ambientLight intensity={0.3} />
      <directionalLight position={[5, 8, 4]} intensity={3} />
      <directionalLight position={[-6, 4, -4]} intensity={1.2} color="#ffb27a" />
      <directionalLight position={[0, 3, -8]} intensity={0.8} color="#8ab4ff" />
      <Suspense fallback={null}>
        <Model />
        <Environment preset="city" />
      </Suspense>
      <OrbitControls
        autoRotate
        autoRotateSpeed={1.2}
        enableZoom={false}
        enablePan={false}
        target={[0, 1, 0]}
      />
    </Canvas>
  );
}

useGLTF.preload("/scene.glb");
