"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, Stars } from "@react-three/drei";
import * as THREE from "three";
import type { Group, PointLight } from "three";

const STAGES = [
  {
    title: "Raw power, up close",
    body: "Start at the engine bay — five bells of controlled fire, soot-stained from the last static fire.",
    center: 0.14,
  },
  {
    title: "Built for the journey",
    body: "Climb the hull. Welded panels, folded landing legs, and a raceway of cabling built to survive max-Q.",
    center: 0.5,
  },
  {
    title: "Ready for liftoff",
    body: "Reach the nose cone. Your learning journey launches from here.",
    center: 0.86,
  },
];

/* ------------------------------ exhaust shader ------------------------------ */

const FLAME_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    float ax = 1.0 - uv.y; // 0 at nozzle exit, 1 at plume tail
    vec3 pos = position;

    // the tail of the plume sways and pulses, the root stays anchored
    float sway = 0.06 * ax * ax;
    pos.x += sin(uTime * 3.1 + ax * 7.0 + uSeed) * sway;
    pos.z += cos(uTime * 2.6 + ax * 5.0 + uSeed) * sway;
    pos.xz *= 1.0 + 0.08 * sin(uTime * 22.0 - ax * 9.0 + uSeed) * ax;

    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FLAME_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uIntensity;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  float hash(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i);
    float n100 = hash(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p *= 2.1;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float axial = 1.0 - vUv.y; // 0 at nozzle exit

    // seamless turbulence sampled on the plume's circumference
    float angle = vUv.x * 6.28318;
    vec3 np = vec3(
      cos(angle) * 1.5,
      sin(angle) * 1.5,
      axial * 3.5 - uTime * 2.6 + uSeed * 11.0
    );
    float n = fbm(np);

    // brightness dies off along the plume
    float falloff = pow(1.0 - axial, 1.6);

    // shock diamonds — periodic bright cells fading downstream
    float diamonds = pow(max(sin(axial * 24.0 + 1.2), 0.0), 4.0) * exp(-axial * 4.0);

    // volumetric edge: bright looking through the core, soft at the silhouette
    vec3 V = normalize(cameraPosition - vWorldPos);
    float edge = pow(abs(dot(normalize(vNormalW), V)), 1.4);

    float alpha = (falloff * (0.45 + 0.55 * n) + diamonds * 0.6) * edge * uIntensity;
    alpha *= 0.85 + 0.15 * sin(uTime * 47.0 + uSeed * 20.0);

    // blue-white core -> yellow -> deep orange tail
    vec3 col = mix(vec3(0.78, 0.87, 1.0), vec3(1.0, 0.85, 0.5), smoothstep(0.02, 0.3, axial));
    col = mix(col, vec3(1.0, 0.4, 0.1), smoothstep(0.25, 0.75, axial));
    col += diamonds * vec3(1.0, 0.95, 0.85) * 0.8;

    gl_FragColor = vec4(col * (1.1 + 0.4 * n), alpha);
  }
`;

function createFlameMaterial(seed: number, intensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uIntensity: { value: intensity },
    },
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/* --------------------------- glowing bell interior --------------------------- */

const BELL_GLOW_FRAGMENT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    // v = 0 at the throat, 1 at the exit — heat glow lives deep in the bell
    float heat = pow(1.0 - vUv.y, 2.4) * (1.25 + 0.25 * sin(uTime * 30.0));
    vec3 col = vec3(0.06, 0.055, 0.06) + vec3(1.0, 0.42, 0.13) * heat;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const BELL_GLOW_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/* ------------------------- procedural hull textures ------------------------- */

function createHullMaps(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const W = 2048;
  const H = 4096;

  const color = document.createElement("canvas");
  color.width = W;
  color.height = H;
  const c = color.getContext("2d")!;

  const bump = document.createElement("canvas");
  bump.width = W / 2;
  bump.height = H / 2;
  const b = bump.getContext("2d")!;

  const rough = document.createElement("canvas");
  rough.width = W / 2;
  rough.height = H / 2;
  const r = rough.getContext("2d")!;

  // --- base paint ---
  const base = c.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#f0f0f2");
  base.addColorStop(1, "#dadade");
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);

  b.fillStyle = "#808080";
  b.fillRect(0, 0, bump.width, bump.height);

  r.fillStyle = "#787878"; // semi-gloss paint
  r.fillRect(0, 0, rough.width, rough.height);

  // --- per-panel tonal variation ---
  const panelW = W / 16;
  for (let px = 0; px < 16; px++) {
    for (let py = 0; py < 24; py++) {
      const warm = Math.random() > 0.5;
      c.fillStyle = `rgba(${warm ? "120,110,95" : "95,105,120"},${(Math.random() * 0.035).toFixed(3)})`;
      c.fillRect(px * panelW, (py * H) / 24, panelW, H / 24);
    }
  }

  // --- paint grain + scuffs ---
  for (let i = 0; i < 7000; i++) {
    const shade = Math.random() > 0.5 ? "0,0,0" : "255,255,255";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.04).toFixed(3)})`;
    c.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
  for (let i = 0; i < 140; i++) {
    c.strokeStyle = `rgba(70,70,74,${(0.03 + Math.random() * 0.05).toFixed(3)})`;
    c.lineWidth = 1 + Math.random() * 2;
    const x = Math.random() * W;
    const y = Math.random() * H;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (Math.random() - 0.5) * 90, y + Math.random() * 40);
    c.stroke();
  }

  // --- vertical panel seams with rivet lines ---
  for (let x = 0; x <= W; x += panelW) {
    c.strokeStyle = "rgba(0,0,0,0.07)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, H);
    c.stroke();

    const bx = x / 2;
    b.strokeStyle = "#5a5a5a";
    b.lineWidth = 2;
    b.beginPath();
    b.moveTo(bx, 0);
    b.lineTo(bx, bump.height);
    b.stroke();

    for (let y = 30; y < H; y += 72) {
      c.fillStyle = "rgba(0,0,0,0.1)";
      c.beginPath();
      c.arc(x + 14, y, 3, 0, Math.PI * 2);
      c.fill();
      b.fillStyle = "#c8c8c8";
      b.beginPath();
      b.arc(bx + 7, y / 2, 2, 0, Math.PI * 2);
      b.fill();
    }
  }

  // --- horizontal weld lines with faint drip stains ---
  for (const f of [0.18, 0.32, 0.46, 0.58, 0.7, 0.82]) {
    const y = H * f;
    c.strokeStyle = "rgba(0,0,0,0.1)";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(W, y);
    c.stroke();

    b.strokeStyle = "#d8d8d8";
    b.lineWidth = 3;
    b.beginPath();
    b.moveTo(0, y / 2);
    b.lineTo(bump.width, y / 2);
    b.stroke();

    for (let i = 0; i < 26; i++) {
      const x = Math.random() * W;
      const len = 25 + Math.random() * 110;
      const drip = c.createLinearGradient(0, y, 0, y + len);
      drip.addColorStop(0, `rgba(88,84,78,${(0.05 + Math.random() * 0.08).toFixed(3)})`);
      drip.addColorStop(1, "rgba(88,84,78,0)");
      c.fillStyle = drip;
      c.fillRect(x, y, 2 + Math.random() * 4, len);
    }
  }

  // --- interstage band (texture top = nose tip, flipY) ---
  c.fillStyle = "#1a1a1e";
  c.fillRect(0, H * 0.155, W, H * 0.055);
  r.fillStyle = "#909090";
  r.fillRect(0, (H / 2) * 0.155, rough.width, (H / 2) * 0.055);

  // --- brand chevron near the nose ---
  c.fillStyle = "#0891b2";
  c.beginPath();
  c.moveTo(W * 0.46, H * 0.128);
  c.lineTo(W * 0.5, H * 0.112);
  c.lineTo(W * 0.54, H * 0.128);
  c.lineTo(W * 0.54, H * 0.142);
  c.lineTo(W * 0.5, H * 0.126);
  c.lineTo(W * 0.46, H * 0.142);
  c.closePath();
  c.fill();

  // --- access hatch with bolt circle ---
  c.strokeStyle = "rgba(0,0,0,0.16)";
  c.lineWidth = 4;
  c.beginPath();
  c.arc(W * 0.72, H * 0.64, 70, 0, Math.PI * 2);
  c.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    c.fillStyle = "rgba(0,0,0,0.18)";
    c.beginPath();
    c.arc(W * 0.72 + Math.cos(a) * 58, H * 0.64 + Math.sin(a) * 58, 4, 0, Math.PI * 2);
    c.fill();
  }
  b.strokeStyle = "#4a4a4a";
  b.lineWidth = 3;
  b.beginPath();
  b.arc(bump.width * 0.72, bump.height * 0.64, 35, 0, Math.PI * 2);
  b.stroke();

  // --- vertical lettering ---
  c.save();
  c.translate(W * 0.5, H * 0.44);
  c.rotate(Math.PI / 2);
  c.fillStyle = "#1e293b";
  c.font = "bold 190px Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.letterSpacing = "34px";
  c.fillText("SCILAB", 0, 0);
  c.restore();

  r.save();
  r.translate(rough.width * 0.5, rough.height * 0.44);
  r.rotate(Math.PI / 2);
  r.fillStyle = "#5c5c5c"; // decal is glossier than paint
  r.font = "bold 95px Arial, sans-serif";
  r.textAlign = "center";
  r.textBaseline = "middle";
  r.fillText("SCILAB", 0, 0);
  r.restore();

  // --- launch soot at the base ---
  const soot = c.createLinearGradient(0, H, 0, H * 0.74);
  soot.addColorStop(0, "rgba(14,13,13,0.65)");
  soot.addColorStop(0.55, "rgba(20,18,18,0.3)");
  soot.addColorStop(1, "rgba(20,18,18,0)");
  c.fillStyle = soot;
  c.fillRect(0, H * 0.74, W, H * 0.26);

  const sootR = r.createLinearGradient(0, rough.height, 0, rough.height * 0.74);
  sootR.addColorStop(0, "rgba(200,200,200,0.85)"); // soot is matte
  sootR.addColorStop(1, "rgba(200,200,200,0)");
  r.fillStyle = sootR;
  r.fillRect(0, rough.height * 0.74, rough.width, rough.height * 0.26);

  for (let i = 0; i < 110; i++) {
    const x = Math.random() * W;
    const len = 90 + Math.random() * 320;
    const streak = c.createLinearGradient(0, H, 0, H - len);
    streak.addColorStop(0, `rgba(12,11,11,${(0.12 + Math.random() * 0.22).toFixed(3)})`);
    streak.addColorStop(1, "rgba(12,11,11,0)");
    c.fillStyle = streak;
    c.fillRect(x, H - len, 3 + Math.random() * 10, len);
  }

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.anisotropy = 8;

  return { map, roughnessMap, bumpMap };
}

/* ------------------------------- geometry ------------------------------- */

/** Hull profile: boat-tail, straight barrel, then an ogive nose — one lathe. */
function createHullGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  points.push(new THREE.Vector2(0.52, -3.5));
  points.push(new THREE.Vector2(0.6, -3.15));
  for (let i = 0; i <= 8; i++) {
    points.push(new THREE.Vector2(0.6, -3.0 + (i / 8) * 5.8));
  }
  for (let i = 1; i <= 22; i++) {
    const t = i / 22;
    points.push(
      new THREE.Vector2(0.6 * Math.pow(1 - Math.pow(t, 1.9), 0.62), 2.8 + t * 1.9)
    );
  }
  return new THREE.LatheGeometry(points, 96);
}

/** Parabolic engine bell, flared toward the exit. */
function createBellGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    points.push(new THREE.Vector2(0.07 + 0.11 * Math.pow(t, 1.7), -0.5 * t));
  }
  return new THREE.LatheGeometry(points, 48);
}

const ENGINE_OFFSETS: [number, number][] = [
  [0, 0],
  [0.32, 0],
  [-0.32, 0],
  [0, 0.32],
  [0, -0.32],
];

/* -------------------------------- rocket -------------------------------- */

function GridFin({ angle }: { angle: number }) {
  return (
    <group position={[Math.cos(angle) * 0.86, 2.35, Math.sin(angle) * 0.86]}>
      {/* rim */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.29, 0.022, 10, 32]} />
        <meshStandardMaterial color="#4a4238" metalness={0.85} roughness={0.45} />
      </mesh>
      {/* waffle spokes */}
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} rotation={[0, (i * Math.PI) / 4, 0]}>
          <boxGeometry args={[0.56, 0.035, 0.018]} />
          <meshStandardMaterial color="#544c40" metalness={0.85} roughness={0.5} />
        </mesh>
      ))}
      {/* hub + mounting pylon */}
      <mesh>
        <cylinderGeometry args={[0.05, 0.05, 0.05, 16]} />
        <meshStandardMaterial color="#3a352d" metalness={0.85} roughness={0.5} />
      </mesh>
      <mesh position={[-Math.cos(angle) * 0.28, 0, -Math.sin(angle) * 0.28]}>
        <boxGeometry args={[0.16, 0.1, 0.16]} />
        <meshStandardMaterial color="#2f2f33" metalness={0.7} roughness={0.5} />
      </mesh>
    </group>
  );
}

function RealisticRocket() {
  const group = useRef<Group>(null);
  const engineLight = useRef<PointLight>(null);

  const { map, roughnessMap, bumpMap } = useMemo(createHullMaps, []);
  const hullGeometry = useMemo(createHullGeometry, []);
  const bellGeometry = useMemo(createBellGeometry, []);

  const coreMaterials = useMemo(
    () => ENGINE_OFFSETS.map((_, i) => createFlameMaterial(i * 3.7, 1.0)),
    []
  );
  const plumeMaterial = useMemo(() => createFlameMaterial(23.1, 0.4), []);
  const bellGlowMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: BELL_GLOW_VERTEX,
        fragmentShader: BELL_GLOW_FRAGMENT,
        side: THREE.BackSide,
      }),
    []
  );

  useFrame(({ clock }, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.06;

    const t = clock.elapsedTime;
    coreMaterials.forEach((m) => (m.uniforms.uTime.value = t));
    plumeMaterial.uniforms.uTime.value = t;
    bellGlowMaterial.uniforms.uTime.value = t;

    const n =
      Math.sin(t * 27) * 0.5 + Math.sin(t * 13.7) * 0.3 + Math.sin(t * 41.3) * 0.2;
    if (engineLight.current) {
      engineLight.current.intensity = 32 + n * 10;
    }
  });

  return (
    <group ref={group}>
      {/* hull */}
      <mesh geometry={hullGeometry}>
        <meshStandardMaterial
          map={map}
          roughnessMap={roughnessMap}
          roughness={1}
          bumpMap={bumpMap}
          bumpScale={0.015}
          metalness={0.06}
          envMapIntensity={0.85}
        />
      </mesh>

      {/* cable raceway running the length of the barrel */}
      <mesh position={[0, -0.1, 0.6]}>
        <boxGeometry args={[0.1, 5.6, 0.07]} />
        <meshStandardMaterial color="#3f3f46" metalness={0.4} roughness={0.5} />
      </mesh>
      {/* conduit clamps */}
      {[-2.4, -1.2, 0, 1.2, 2.4].map((y) => (
        <mesh key={y} position={[0, y, 0.61]}>
          <boxGeometry args={[0.14, 0.06, 0.08]} />
          <meshStandardMaterial color="#26262a" metalness={0.6} roughness={0.45} />
        </mesh>
      ))}

      {/* grid fins */}
      {[0, 1, 2, 3].map((i) => (
        <GridFin key={i} angle={(i * Math.PI) / 2 + Math.PI / 4} />
      ))}

      {/* RCS thruster blocks below the interstage */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i * Math.PI) / 2;
        return (
          <group
            key={i}
            position={[Math.cos(a) * 0.58, 2.62, Math.sin(a) * 0.58]}
            rotation={[0, -a, 0]}
          >
            <mesh>
              <boxGeometry args={[0.1, 0.12, 0.16]} />
              <meshStandardMaterial color="#2b2b2f" metalness={0.7} roughness={0.45} />
            </mesh>
            <mesh position={[0.07, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
              <coneGeometry args={[0.035, 0.07, 12]} />
              <meshStandardMaterial color="#1c1c1f" metalness={0.85} roughness={0.4} />
            </mesh>
          </group>
        );
      })}

      {/* folded landing legs hugging the base */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i * Math.PI) / 2;
        return (
          <group
            key={i}
            position={[Math.cos(a) * 0.63, -2.05, Math.sin(a) * 0.63]}
            rotation={[0, -a + Math.PI / 2, 0.06]}
          >
            <mesh>
              <boxGeometry args={[0.24, 2.3, 0.07]} />
              <meshStandardMaterial color="#26262a" metalness={0.75} roughness={0.4} />
            </mesh>
            <mesh position={[0, -1.2, 0.01]} rotation={[0.18, 0, 0]}>
              <boxGeometry args={[0.28, 0.32, 0.09]} />
              <meshStandardMaterial color="#1f1f23" metalness={0.75} roughness={0.4} />
            </mesh>
          </group>
        );
      })}

      {/* hold-down lugs at the base */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        return (
          <mesh
            key={i}
            position={[Math.cos(a) * 0.55, -3.32, Math.sin(a) * 0.55]}
            rotation={[0, -a, 0]}
          >
            <boxGeometry args={[0.16, 0.18, 0.12]} />
            <meshStandardMaterial color="#26262a" metalness={0.7} roughness={0.45} />
          </mesh>
        );
      })}

      {/* engine mount plate */}
      <mesh position={[0, -3.55, 0]}>
        <cylinderGeometry args={[0.5, 0.46, 0.16, 48]} />
        <meshStandardMaterial color="#1c1c1f" metalness={0.85} roughness={0.45} />
      </mesh>

      {/* engine bells: polished shell outside, heat-glow shader inside */}
      {ENGINE_OFFSETS.map(([x, z], i) => (
        <group key={i} position={[x, -3.62, z]}>
          <mesh geometry={bellGeometry}>
            <meshStandardMaterial
              color="#3a3a3e"
              metalness={0.95}
              roughness={0.3}
              envMapIntensity={1.2}
            />
          </mesh>
          <mesh geometry={bellGeometry} scale={[0.97, 1, 0.97]}>
            <primitive object={bellGlowMaterial} attach="material" />
          </mesh>
        </group>
      ))}

      {/* exhaust: shader-driven cores per engine inside one shared plume */}
      {ENGINE_OFFSETS.map(([x, z], i) => (
        <mesh key={i} position={[x, -4.95, z]}>
          <cylinderGeometry args={[0.065, 0.2, 1.7, 24, 24, true]} />
          <primitive object={coreMaterials[i]} attach="material" />
        </mesh>
      ))}
      <mesh position={[0, -5.75, 0]}>
        <cylinderGeometry args={[0.32, 0.78, 3.4, 32, 32, true]} />
        <primitive object={plumeMaterial} attach="material" />
      </mesh>

      <pointLight
        ref={engineLight}
        position={[0, -4.2, 0]}
        color="#ff9c50"
        intensity={32}
        distance={10}
      />
      <pointLight position={[0, -4.05, 0]} color="#9db8ff" intensity={8} distance={4} />
    </group>
  );
}

/** Drives the camera from the engine bay up to the nose as scroll progresses. */
function CameraRig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const smoothed = useRef(0);

  useFrame(({ camera }) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const p = smoothed.current;
    const eased = p * p * (3 - 2 * p); // smoothstep

    const angle = -0.35 + eased * 1.1;
    const distance = 4.8 + eased * 3.6;
    const height = -3.8 + eased * 7.2;

    camera.position.set(
      Math.sin(angle) * distance,
      height,
      Math.cos(angle) * distance
    );
    camera.lookAt(0, -3.4 + eased * 6.8, 0);
  });

  return null;
}

export default function RealisticRocketSection() {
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
    <section ref={sectionRef} className="relative h-[350vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <Canvas
          camera={{ position: [0, -3.8, 4.8], fov: 45 }}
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

          <RealisticRocket />
          <Environment preset="city" />
          <CameraRig progressRef={progressRef} />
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
