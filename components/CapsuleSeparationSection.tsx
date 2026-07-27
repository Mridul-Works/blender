"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, Stars } from "@react-three/drei";
import * as THREE from "three";
import type { Group, Mesh, MeshBasicMaterial, PointLight } from "three";

const BOOSTER_TOP = 2.6;

const STAGES = [
  {
    title: "Coast phase",
    body: "Main engine cutoff. The stack coasts silent above the atmosphere.",
    center: 0.12,
  },
  {
    title: "Fairing separation",
    body: "Pyro bolts fire. The nose splits open and the fairing halves peel away.",
    center: 0.4,
  },
  {
    title: "Capsule away",
    body: "Free of the booster, the capsule lights its thrusters and sails on alone.",
    center: 0.8,
  },
];

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/* ---------------------- booster hull texture (no nose) ---------------------- */

function createBoosterTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 2048;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  const base = c.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#efeff1");
  base.addColorStop(1, "#dadade");
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);

  // paint grain
  for (let i = 0; i < 3600; i++) {
    const shade = Math.random() > 0.5 ? "0,0,0" : "255,255,255";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.04).toFixed(3)})`;
    c.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }

  // vertical seams with rivets
  for (let x = 0; x <= W; x += 128) {
    c.strokeStyle = "rgba(0,0,0,0.07)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, H);
    c.stroke();
    for (let y = 24; y < H; y += 60) {
      c.fillStyle = "rgba(0,0,0,0.1)";
      c.beginPath();
      c.arc(x + 10, y, 2.5, 0, Math.PI * 2);
      c.fill();
    }
  }

  // weld lines
  c.strokeStyle = "rgba(0,0,0,0.09)";
  c.lineWidth = 3;
  for (const f of [0.2, 0.38, 0.55, 0.72, 0.86]) {
    c.beginPath();
    c.moveTo(0, H * f);
    c.lineTo(W, H * f);
    c.stroke();
  }

  // interstage band at the very top (v = 1 -> canvas top with flipY)
  c.fillStyle = "#1a1a1e";
  c.fillRect(0, 0, W, H * 0.05);

  // vertical lettering
  c.save();
  c.translate(W * 0.5, H * 0.46);
  c.rotate(Math.PI / 2);
  c.fillStyle = "#1e293b";
  c.font = "bold 96px Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.letterSpacing = "18px";
  c.fillText("SCILAB", 0, 0);
  c.restore();

  // soot at the base
  const soot = c.createLinearGradient(0, H, 0, H * 0.76);
  soot.addColorStop(0, "rgba(14,13,13,0.6)");
  soot.addColorStop(1, "rgba(20,18,18,0)");
  c.fillStyle = soot;
  c.fillRect(0, H * 0.76, W, H * 0.24);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/* ------------------------------- geometries ------------------------------- */

function createBoosterGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  points.push(new THREE.Vector2(0.52, -3.5));
  points.push(new THREE.Vector2(0.6, -3.15));
  for (let i = 0; i <= 10; i++) {
    points.push(new THREE.Vector2(0.6, -3.0 + (i / 10) * (BOOSTER_TOP + 3.0)));
  }
  points.push(new THREE.Vector2(0.55, BOOSTER_TOP + 0.02));
  return new THREE.LatheGeometry(points, 72);
}

/** One half of the ogive fairing, hinged at its base. */
function createFairingGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [new THREE.Vector2(0.6, 0)];
  for (let i = 1; i <= 22; i++) {
    const t = i / 22;
    points.push(
      new THREE.Vector2(0.6 * Math.pow(1 - Math.pow(t, 1.9), 0.62), t * 1.9)
    );
  }
  return new THREE.LatheGeometry(points, 48, 0, Math.PI);
}

/** Gumdrop capsule wall (origin at its base). */
function createCapsuleBodyGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.56, 0.02),
    new THREE.Vector2(0.58, 0.1),
    new THREE.Vector2(0.5, 0.45),
    new THREE.Vector2(0.4, 0.78),
    new THREE.Vector2(0.32, 0.98),
    new THREE.Vector2(0.24, 1.12),
    new THREE.Vector2(0.16, 1.2),
    new THREE.Vector2(0.13, 1.24),
    new THREE.Vector2(0.02, 1.26),
  ];
  return new THREE.LatheGeometry(points, 48);
}

/** Shallow curved heat shield under the capsule. */
function createHeatShieldGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.03, -0.09),
    new THREE.Vector2(0.28, -0.07),
    new THREE.Vector2(0.48, -0.03),
    new THREE.Vector2(0.57, 0.03),
  ];
  return new THREE.LatheGeometry(points, 48);
}

/* --------------------------------- scene --------------------------------- */

function SeparationScene({ progressRef }: { progressRef: React.RefObject<number> }) {
  const booster = useRef<Group>(null);
  const capsule = useRef<Group>(null);
  const fairingA = useRef<Group>(null);
  const fairingB = useRef<Group>(null);
  const plume = useRef<Mesh>(null);
  const capLight = useRef<PointLight>(null);
  const puffs = useRef<(Mesh | null)[]>([]);
  const smoothed = useRef(0);

  const boosterTexture = useMemo(createBoosterTexture, []);
  const boosterGeometry = useMemo(createBoosterGeometry, []);
  const fairingGeometry = useMemo(createFairingGeometry, []);
  const capsuleBodyGeometry = useMemo(createCapsuleBodyGeometry, []);
  const heatShieldGeometry = useMemo(createHeatShieldGeometry, []);

  const puffMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#dbe7ff",
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    []
  );

  useFrame(({ camera, clock }) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const p = smoothed.current;
    const t = clock.elapsedTime;

    // timeline
    const fairOpen = smooth01((p - 0.22) / 0.18); // hinge open
    const fairDrift = smooth01((p - 0.34) / 0.4); // tumble away
    const capT = smooth01((p - 0.5) / 0.35); // capsule departs
    const puffT = Math.min(1, Math.max(0, (p - 0.48) / 0.1));
    const puffFade = Math.sin(puffT * Math.PI);

    // fairing halves hinge open in ±z, then tumble off
    [fairingA.current, fairingB.current].forEach((half, i) => {
      if (!half) return;
      const s = i === 0 ? 1 : -1;
      half.rotation.x = s * (fairOpen * 0.7 + fairDrift * 1.1);
      half.rotation.z = s * fairDrift * 0.55;
      half.rotation.y = s * fairDrift * 0.7;
      half.position.set(
        0,
        BOOSTER_TOP - Math.pow(fairDrift, 1.2) * 3.4,
        s * (fairOpen * 0.15 + Math.pow(fairDrift, 1.3) * 3.0)
      );
    });

    // capsule pushes away, booster falls back
    if (capsule.current) {
      capsule.current.position.y = BOOSTER_TOP + 0.02 + capT * 3.6;
      capsule.current.rotation.z = capT * (0.04 + Math.sin(t * 0.9) * 0.015);
      capsule.current.rotation.y = capT * t * 0.05;
    }
    if (booster.current) {
      booster.current.position.y = -capT * 2.8;
      booster.current.rotation.z = capT * 0.07;
    }

    // separation puffs — a quick expanding ring of cold gas
    puffMaterial.opacity = puffFade * 0.7;
    puffs.current.forEach((puffMesh, i) => {
      if (!puffMesh) return;
      const a = (i / puffs.current.length) * Math.PI * 2;
      const r = 0.55 + puffT * 0.9;
      puffMesh.position.set(Math.cos(a) * r, -0.05 - puffT * 0.35, Math.sin(a) * r);
      const s = 0.12 + puffT * 0.5;
      puffMesh.scale.set(s, s, s);
    });

    // capsule thruster
    const flick = 0.85 + 0.15 * Math.sin(t * 43);
    if (plume.current) {
      const m = plume.current.material as MeshBasicMaterial;
      m.opacity = capT * 0.5 * flick;
      plume.current.scale.set(1, 1 + Math.sin(t * 31) * 0.15, 1);
    }
    if (capLight.current) capLight.current.intensity = capT * 11 * flick;

    // camera: hold on the nose, then chase the capsule
    const e = smooth01(p);
    const focusY = 2.75 + capT * 3.3;
    const angle = -0.32 + e * 0.85;
    const distance = 4.5 + e * 1.4;
    camera.position.set(
      Math.sin(angle) * distance,
      focusY + 0.25,
      Math.cos(angle) * distance
    );
    camera.lookAt(0, focusY, 0);
  });

  return (
    <>
      {/* booster */}
      <group ref={booster}>
        <mesh geometry={boosterGeometry}>
          <meshStandardMaterial
            map={boosterTexture}
            metalness={0.07}
            roughness={0.42}
            envMapIntensity={0.85}
          />
        </mesh>

        {/* open interstage: rim + bulkhead */}
        <mesh position={[0, BOOSTER_TOP - 0.1, 0]}>
          <cylinderGeometry args={[0.61, 0.61, 0.26, 48, 1, true]} />
          <meshStandardMaterial color="#1a1a1e" metalness={0.6} roughness={0.5} side={THREE.DoubleSide} />
        </mesh>
        <mesh position={[0, BOOSTER_TOP - 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.6, 48]} />
          <meshStandardMaterial color="#0e0e10" metalness={0.5} roughness={0.6} />
        </mesh>
        <mesh position={[0, BOOSTER_TOP - 0.04, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.42, 0.03, 10, 40]} />
          <meshStandardMaterial color="#26262a" metalness={0.7} roughness={0.4} />
        </mesh>

        {/* raceway */}
        <mesh position={[0, -0.3, 0.6]}>
          <boxGeometry args={[0.1, 5.4, 0.07]} />
          <meshStandardMaterial color="#3f3f46" metalness={0.4} roughness={0.5} />
        </mesh>

        {/* grid fins */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          return (
            <group key={i} position={[Math.cos(a) * 0.86, 1.9, Math.sin(a) * 0.86]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.29, 0.022, 10, 32]} />
                <meshStandardMaterial color="#4a4238" metalness={0.85} roughness={0.45} />
              </mesh>
              {[0, 1, 2, 3].map((j) => (
                <mesh key={j} rotation={[0, (j * Math.PI) / 4, 0]}>
                  <boxGeometry args={[0.56, 0.035, 0.018]} />
                  <meshStandardMaterial color="#544c40" metalness={0.85} roughness={0.5} />
                </mesh>
              ))}
              <mesh position={[-Math.cos(a) * 0.28, 0, -Math.sin(a) * 0.28]}>
                <boxGeometry args={[0.16, 0.1, 0.16]} />
                <meshStandardMaterial color="#2f2f33" metalness={0.7} roughness={0.5} />
              </mesh>
            </group>
          );
        })}
      </group>

      {/* fairing halves */}
      {[fairingA, fairingB].map((ref, i) => (
        <group key={i} ref={ref} position={[0, BOOSTER_TOP, 0]}>
          <mesh geometry={fairingGeometry} rotation={[0, i === 0 ? 0 : Math.PI, 0]}>
            <meshStandardMaterial
              color="#e9e9ec"
              metalness={0.1}
              roughness={0.38}
              envMapIntensity={0.85}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      ))}

      {/* capsule */}
      <group ref={capsule} position={[0, BOOSTER_TOP + 0.02, 0]}>
        <mesh geometry={capsuleBodyGeometry}>
          <meshStandardMaterial
            color="#eceff2"
            metalness={0.15}
            roughness={0.3}
            envMapIntensity={1}
          />
        </mesh>
        <mesh geometry={heatShieldGeometry}>
          <meshStandardMaterial color="#4a3b2e" metalness={0.1} roughness={0.75} />
        </mesh>

        {/* windows */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          return (
            <group key={i} rotation={[0, -a, 0]}>
              <mesh position={[0.44, 0.55, 0]} rotation={[0, 0, Math.PI / 2 - 0.28]}>
                <cylinderGeometry args={[0.08, 0.08, 0.04, 24]} />
                <meshStandardMaterial color="#0f172a" metalness={0.9} roughness={0.12} />
              </mesh>
            </group>
          );
        })}

        {/* RCS pods */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2;
          return (
            <group key={i} rotation={[0, -a, 0]}>
              <mesh position={[0.5, 0.22, 0]}>
                <boxGeometry args={[0.08, 0.1, 0.14]} />
                <meshStandardMaterial color="#2b2b2f" metalness={0.7} roughness={0.45} />
              </mesh>
            </group>
          );
        })}

        {/* docking port */}
        <mesh position={[0, 1.29, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 0.06, 24]} />
          <meshStandardMaterial color="#1c1c1f" metalness={0.8} roughness={0.35} />
        </mesh>

        {/* separation puffs */}
        {Array.from({ length: 8 }, (_, i) => (
          <mesh
            key={i}
            ref={(node) => {
              puffs.current[i] = node;
            }}
          >
            <sphereGeometry args={[1, 12, 12]} />
            <primitive object={puffMaterial} attach="material" />
          </mesh>
        ))}

        {/* thruster plume */}
        <mesh ref={plume} position={[0, -0.55, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.2, 0.85, 24, 1, true]} />
          <meshBasicMaterial
            color="#ffd9a8"
            transparent
            opacity={0}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
        <pointLight ref={capLight} position={[0, -0.7, 0]} color="#ffb877" intensity={0} distance={6} />
      </group>
    </>
  );
}

export default function CapsuleSeparationSection() {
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
    <section ref={sectionRef} className="relative h-[400vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <Canvas
          camera={{ position: [-1.4, 3, 4.3], fov: 45 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <ambientLight intensity={0.22} />
          <directionalLight position={[6, 5, 4]} intensity={2.4} color="#fff3e0" />
          <directionalLight position={[-5, 1, -3]} intensity={0.7} color="#8ab4ff" />

          <Stars
            radius={60}
            depth={40}
            count={2600}
            factor={3}
            saturation={0}
            fade
            speed={0.5}
          />

          <SeparationScene progressRef={progressRef} />
          <Environment preset="city" />
        </Canvas>

        {/* readability gradients */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-linear-to-b from-[#050507] to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-linear-to-t from-[#050507] to-transparent" />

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
                  Mission event {i + 1}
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
