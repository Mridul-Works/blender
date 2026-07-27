"use client";

import { useEffect, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Stars } from "@react-three/drei";
import type { Group, Mesh, PointLight } from "three";

/**
 * Scroll story: the camera starts tight on the engine bell, then climbs the
 * rocket body and pulls back to reveal the nose as the user scrolls.
 */
const STAGES = [
  {
    title: "Raw power, up close",
    body: "Start at the engines — where controlled fire turns fuel into flight.",
    center: 0.14,
  },
  {
    title: "Built for the journey",
    body: "Climb the hull. Every panel, fin, and rivet is engineered to survive the edge of space.",
    center: 0.5,
  },
  {
    title: "Ready for liftoff",
    body: "Reach the nose cone. Your learning journey launches from here.",
    center: 0.86,
  },
];

function Rocket() {
  const group = useRef<Group>(null);
  const flameOuter = useRef<Mesh>(null);
  const flameInner = useRef<Mesh>(null);
  const engineLight = useRef<PointLight>(null);

  useFrame(({ clock }, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.08;

    // flickering exhaust
    const t = clock.elapsedTime;
    const n = Math.sin(t * 27) * 0.5 + Math.sin(t * 13.7) * 0.3 + Math.sin(t * 41.3) * 0.2;
    if (flameOuter.current) {
      flameOuter.current.scale.set(1 + n * 0.08, 1 + n * 0.22, 1 + n * 0.08);
    }
    if (flameInner.current) {
      flameInner.current.scale.set(1 - n * 0.06, 1 + n * 0.3, 1 - n * 0.06);
    }
    if (engineLight.current) {
      engineLight.current.intensity = 34 + n * 10;
    }
  });

  return (
    <group ref={group}>
      {/* body */}
      <mesh position={[0, 0.5, 0]}>
        <cylinderGeometry args={[0.7, 0.7, 5, 48]} />
        <meshStandardMaterial color="#d4d4d8" metalness={0.55} roughness={0.35} />
      </mesh>

      {/* accent bands */}
      <mesh position={[0, 2.6, 0]}>
        <cylinderGeometry args={[0.705, 0.705, 0.28, 48]} />
        <meshStandardMaterial color="#0ea5e9" metalness={0.5} roughness={0.3} />
      </mesh>
      <mesh position={[0, -1.6, 0]}>
        <cylinderGeometry args={[0.705, 0.705, 0.28, 48]} />
        <meshStandardMaterial color="#0ea5e9" metalness={0.5} roughness={0.3} />
      </mesh>

      {/* porthole */}
      <mesh position={[0, 1.5, 0.66]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.26, 0.26, 0.12, 32]} />
        <meshStandardMaterial color="#3f3f46" metalness={0.7} roughness={0.3} />
      </mesh>
      <mesh position={[0, 1.5, 0.71]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.18, 0.18, 0.06, 32]} />
        <meshStandardMaterial
          color="#67e8f9"
          emissive="#22d3ee"
          emissiveIntensity={1.4}
          toneMapped={false}
        />
      </mesh>

      {/* nose cone */}
      <mesh position={[0, 3.9, 0]}>
        <coneGeometry args={[0.7, 1.8, 48]} />
        <meshStandardMaterial color="#0ea5e9" metalness={0.5} roughness={0.3} />
      </mesh>
      <mesh position={[0, 4.86, 0]}>
        <sphereGeometry args={[0.09, 16, 16]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={2}
          toneMapped={false}
        />
      </mesh>

      {/* fins */}
      {[0, 1, 2, 3].map((i) => (
        <group key={i} rotation={[0, (i * Math.PI) / 2, 0]}>
          <mesh position={[0.95, -2.1, 0]} rotation={[0, 0, 0.42]}>
            <boxGeometry args={[0.9, 1.5, 0.07]} />
            <meshStandardMaterial color="#0ea5e9" metalness={0.5} roughness={0.35} />
          </mesh>
        </group>
      ))}

      {/* engine bell */}
      <mesh position={[0, -2.35, 0]}>
        <cylinderGeometry args={[0.42, 0.62, 0.8, 48]} />
        <meshStandardMaterial color="#27272a" metalness={0.9} roughness={0.35} />
      </mesh>
      <mesh position={[0, -2.72, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.5, 0.5, 0.05, 32]} />
        <meshStandardMaterial
          color="#fdba74"
          emissive="#f97316"
          emissiveIntensity={2.5}
          toneMapped={false}
        />
      </mesh>

      {/* exhaust flame */}
      <mesh ref={flameOuter} position={[0, -3.6, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.5, 1.9, 32, 1, true]} />
        <meshBasicMaterial color="#fb923c" transparent opacity={0.55} />
      </mesh>
      <mesh ref={flameInner} position={[0, -3.35, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.28, 1.2, 32, 1, true]} />
        <meshBasicMaterial color="#fde68a" transparent opacity={0.85} />
      </mesh>
      <pointLight
        ref={engineLight}
        position={[0, -3.1, 0]}
        color="#fb923c"
        intensity={34}
        distance={9}
      />
    </group>
  );
}

/** Drives the camera from the engine bell up to the nose as scroll progresses. */
function CameraRig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const smoothed = useRef(0);

  useFrame(({ camera }) => {
    // damp toward the scroll position so motion stays fluid
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const p = smoothed.current;
    const eased = p * p * (3 - 2 * p); // smoothstep

    const angle = -0.35 + eased * 1.1;
    const distance = 5.2 + eased * 3.2;
    const height = -3.1 + eased * 6.5;

    camera.position.set(
      Math.sin(angle) * distance,
      height,
      Math.cos(angle) * distance
    );
    camera.lookAt(0, -2.7 + eased * 5.6, 0);
  });

  return null;
}

export default function RocketSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const p = Math.min(1, Math.max(0, -rect.top / total));
      progressRef.current = p;

      // fade each caption in around its scroll band
      STAGES.forEach((stage, i) => {
        const node = stageRefs.current[i];
        if (!node) return;
        const t = Math.min(1, Math.max(0, 1 - Math.abs(p - stage.center) / 0.16));
        node.style.opacity = String(t);
        node.style.transform = `translateY(${(1 - t) * 20}px)`;
      });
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
    <section ref={sectionRef} className="relative h-[350vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <Canvas
          camera={{ position: [0, -3.1, 5.2], fov: 45 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <ambientLight intensity={0.3} />
          <directionalLight position={[6, 5, 4]} intensity={2} color="#fff6e5" />
          <directionalLight position={[-5, 2, -3]} intensity={0.8} color="#8ab4ff" />

          <Stars
            radius={60}
            depth={40}
            count={2600}
            factor={3}
            saturation={0}
            fade
            speed={0.5}
          />

          <Rocket />
          <CameraRig progressRef={progressRef} />
        </Canvas>

        {/* readability gradients */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#050507] to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#050507] to-transparent" />

        {/* stage captions */}
        {STAGES.map((stage, i) => (
          <div
            key={stage.title}
            ref={(node) => {
              stageRefs.current[i] = node;
            }}
            className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 opacity-0"
          >
            <div className="mx-auto w-full max-w-6xl">
              <div className="max-w-sm">
                <p className="text-xs tracking-[0.3em] text-cyan-300/80 uppercase">
                  Stage {i + 1}
                </p>
                <h2 className="mt-4 text-3xl font-medium tracking-tight text-zinc-50 sm:text-5xl">
                  {stage.title}
                </h2>
                <p className="mt-5 text-base leading-7 text-zinc-400">
                  {stage.body}
                </p>
              </div>
            </div>
          </div>
        ))}

        {/* scroll hint */}
        <div className="pointer-events-none absolute inset-x-0 bottom-8 flex justify-center">
          <p className="text-xs tracking-widest text-zinc-600 uppercase">
            Keep scrolling
          </p>
        </div>
      </div>
    </section>
  );
}
