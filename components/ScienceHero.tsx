"use client";

import { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { MathUtils } from "three";
import type { Group, Mesh } from "three";

const SUN_DIRECTION = new THREE.Vector3(8, 3, 5).normalize();

/** Ashima 3D simplex noise + fbm, shared by the earth and cloud shaders. */
const NOISE_GLSL = /* glsl */ `
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod289(i);
    vec4 p = permute(permute(permute(
        i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;

    vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  float fbm(vec3 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 5; i++) {
      value += amplitude * snoise(p);
      p *= 2.02;
      amplitude *= 0.5;
    }
    return value;
  }
`;

const SPHERE_VERTEX = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vPos = normalize(position);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const EARTH_FRAGMENT = /* glsl */ `
  uniform vec3 uLightDir;
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  ${NOISE_GLSL}

  void main() {
    float h = fbm(vPos * 1.8 + vec3(3.1));

    // ocean and land
    vec3 deepOcean = vec3(0.016, 0.11, 0.28);
    vec3 shallowOcean = vec3(0.05, 0.28, 0.52);
    vec3 lowland = vec3(0.13, 0.36, 0.18);
    vec3 highland = vec3(0.45, 0.4, 0.26);

    float landMask = smoothstep(0.05, 0.12, h);
    vec3 ocean = mix(deepOcean, shallowOcean, smoothstep(-0.35, 0.05, h));
    vec3 land = mix(lowland, highland, smoothstep(0.15, 0.5, h));
    vec3 albedo = mix(ocean, land, landMask);

    // polar ice caps
    float ice = smoothstep(0.7, 0.82, abs(vPos.y) + h * 0.08);
    albedo = mix(albedo, vec3(0.9, 0.93, 0.97), ice);

    // day/night lighting
    vec3 N = normalize(vNormalW);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = clamp(dot(N, L), 0.0, 1.0);
    vec3 color = albedo * (0.1 + ndl * 1.15);

    // sun glint on water
    float spec = pow(max(dot(reflect(-L, N), V), 0.0), 28.0);
    color += spec * (1.0 - landMask) * (1.0 - ice) * 0.5;

    // atmosphere rim hugging the surface
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    color += vec3(0.25, 0.5, 0.9) * fresnel * (0.25 + ndl * 0.75);

    gl_FragColor = vec4(color, 1.0);
  }
`;

const CLOUD_FRAGMENT = /* glsl */ `
  uniform vec3 uLightDir;
  uniform float uTime;
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  ${NOISE_GLSL}

  void main() {
    float c = fbm(vPos * 3.2 + vec3(uTime * 0.015, 0.0, uTime * 0.01));
    float alpha = smoothstep(0.22, 0.6, c) * 0.5;

    float ndl = clamp(dot(normalize(vNormalW), normalize(uLightDir)), 0.0, 1.0);
    vec3 color = vec3(1.0) * (0.2 + ndl * 0.95);

    gl_FragColor = vec4(color, alpha);
  }
`;

const ATMOSPHERE_FRAGMENT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vPos;

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    float glow = pow(1.0 - abs(dot(normalize(vNormalW), V)), 2.0);
    gl_FragColor = vec4(vec3(0.3, 0.55, 1.0) * glow, glow * 0.9);
  }
`;

function Earth() {
  const surface = useRef<Mesh>(null);
  const clouds = useRef<Mesh>(null);

  const surfaceMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uLightDir: { value: SUN_DIRECTION } },
        vertexShader: SPHERE_VERTEX,
        fragmentShader: EARTH_FRAGMENT,
      }),
    []
  );

  const cloudMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uLightDir: { value: SUN_DIRECTION },
          uTime: { value: 0 },
        },
        vertexShader: SPHERE_VERTEX,
        fragmentShader: CLOUD_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    []
  );

  const atmosphereMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    []
  );

  useFrame(({ clock }, delta) => {
    if (surface.current) surface.current.rotation.y += delta * 0.05;
    if (clouds.current) clouds.current.rotation.y += delta * 0.068;
    cloudMaterial.uniforms.uTime.value = clock.elapsedTime;
  });

  return (
    <group>
      <mesh ref={surface} rotation={[0, 0, -0.41]}>
        <sphereGeometry args={[2.2, 96, 96]} />
        <primitive object={surfaceMaterial} attach="material" />
      </mesh>
      <mesh ref={clouds} rotation={[0, 1.2, -0.41]}>
        <sphereGeometry args={[2.24, 64, 64]} />
        <primitive object={cloudMaterial} attach="material" />
      </mesh>
      <mesh>
        <sphereGeometry args={[2.62, 64, 64]} />
        <primitive object={atmosphereMaterial} attach="material" />
      </mesh>
    </group>
  );
}

function Moon() {
  const pivot = useRef<Group>(null);

  useFrame((_, delta) => {
    if (pivot.current) pivot.current.rotation.y += delta * 0.24;
  });

  return (
    <group rotation={[0.35, 0, 0.1]}>
      <group ref={pivot}>
        <mesh position={[3.3, 0, 0]}>
          <sphereGeometry args={[0.26, 32, 32]} />
          <meshStandardMaterial color="#b9bcc4" roughness={0.9} />
        </mesh>
      </group>
    </group>
  );
}

/** A faint orbital path with a small planet travelling along it. */
function PlanetOrbit({
  radius,
  tilt,
  speed,
  offset,
  size,
  color,
}: {
  radius: number;
  tilt: [number, number, number];
  speed: number;
  offset: number;
  size: number;
  color: string;
}) {
  const planet = useRef<Mesh>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime * speed + offset;
    planet.current?.position.set(
      Math.cos(t) * radius,
      Math.sin(t) * radius,
      0
    );
  });

  return (
    <group rotation={tilt}>
      <mesh>
        <torusGeometry args={[radius, 0.01, 8, 128]} />
        <meshBasicMaterial color={color} transparent opacity={0.12} />
      </mesh>
      <mesh ref={planet}>
        <sphereGeometry args={[size, 24, 24]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.8}
          roughness={0.5}
        />
      </mesh>
    </group>
  );
}

/** Damped mouse parallax so the whole scene subtly follows the cursor. */
function ParallaxRig({ children }: { children: React.ReactNode }) {
  const group = useRef<Group>(null);

  useFrame(({ pointer }, delta) => {
    if (!group.current) return;
    group.current.rotation.x = MathUtils.damp(
      group.current.rotation.x,
      -pointer.y * 0.08,
      3,
      delta
    );
    group.current.rotation.z = MathUtils.damp(
      group.current.rotation.z,
      -pointer.x * 0.05,
      3,
      delta
    );
  });

  return <group ref={group}>{children}</group>;
}

export default function ScienceHero() {
  const headline = ["Experience", "Science", "Like", "Never", "Before"];

  return (
    <section className="relative h-screen w-full overflow-hidden bg-[#050507] text-zinc-50">
      {/* Full-screen 3D scene */}
      <div className="absolute inset-0 cursor-grab active:cursor-grabbing">
        <Canvas
          camera={{ position: [0, 0.6, 10.5], fov: 45 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <ambientLight intensity={0.25} />
          <directionalLight
            position={[8, 3, 5]}
            intensity={2.5}
            color="#fff6e5"
          />
          <pointLight position={[-8, -2, -4]} intensity={12} color="#4f46e5" />

          <Stars
            radius={60}
            depth={40}
            count={3200}
            factor={3}
            saturation={0}
            fade
            speed={0.6}
          />

          <ParallaxRig>
            <Float speed={1} rotationIntensity={0.06} floatIntensity={0.35}>
              <Earth />
              <Moon />
            </Float>
            <PlanetOrbit
              radius={4}
              tilt={[Math.PI / 2.3, 0.35, 0]}
              speed={0.16}
              offset={1.1}
              size={0.14}
              color="#f59e0b"
            />
            <PlanetOrbit
              radius={4.9}
              tilt={[Math.PI / 2.1, -0.4, 0.35]}
              speed={0.11}
              offset={3.8}
              size={0.11}
              color="#a78bfa"
            />
          </ParallaxRig>

          <OrbitControls
            autoRotate
            autoRotateSpeed={0.5}
            enableZoom={false}
            enablePan={false}
            dampingFactor={0.06}
            minPolarAngle={Math.PI / 2.8}
            maxPolarAngle={Math.PI / 1.7}
          />
        </Canvas>
      </div>

      {/* Readability vignette — lets pointer events fall through to the canvas */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(5,5,7,0.55)_78%)]" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-[#050507]" />

      {/* Overlay content */}
      <div className="pointer-events-none relative z-10 flex h-full flex-col">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-8">
          <span className="pointer-events-auto text-base font-medium tracking-tight">
            SciLab
          </span>
          <nav className="pointer-events-auto flex items-center gap-8 text-sm text-zinc-400">
            <a href="#" className="hidden transition-colors hover:text-zinc-50 sm:block">
              Courses
            </a>
            <a href="#" className="hidden transition-colors hover:text-zinc-50 sm:block">
              Labs
            </a>
            <a href="#" className="transition-colors hover:text-zinc-50">
              Sign in
            </a>
          </nav>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p
            className="hero-rise text-xs tracking-[0.35em] text-cyan-300/80 uppercase"
            style={{ animationDelay: "0.1s" }}
          >
            Interactive 3D Learning
          </p>

          <h1 className="mt-6 max-w-4xl text-5xl font-medium leading-[1.08] tracking-tight sm:text-7xl">
            {headline.map((word, i) => (
              <span
                key={word}
                className="hero-rise mr-[0.28em] inline-block last:mr-0"
                style={{ animationDelay: `${0.25 + i * 0.12}s` }}
              >
                {word === "Science" ? (
                  <span className="bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400 bg-clip-text text-transparent">
                    {word}
                  </span>
                ) : (
                  word
                )}
              </span>
            ))}
          </h1>

          <p
            className="hero-rise mt-7 max-w-xl text-base leading-7 text-zinc-400"
            style={{ animationDelay: "1s" }}
          >
            Orbit a living Earth, wander the solar system, and watch science
            come alive in fully interactive 3D — no telescope required.
          </p>

          <div
            className="hero-rise mt-10 flex flex-col items-center gap-4 sm:flex-row"
            style={{ animationDelay: "1.15s" }}
          >
            <a
              href="#courses"
              className="pointer-events-auto rounded-full bg-gradient-to-r from-cyan-500 to-sky-500 px-8 py-3.5 text-sm font-medium text-zinc-950 shadow-[0_0_40px_-8px_rgba(34,211,238,0.6)] transition-all duration-300 hover:scale-[1.04] hover:shadow-[0_0_56px_-8px_rgba(34,211,238,0.8)]"
            >
              Explore Courses
            </a>
            <a
              href="#start"
              className="pointer-events-auto rounded-full border border-zinc-700 px-8 py-3.5 text-sm font-medium text-zinc-200 transition-all duration-300 hover:scale-[1.04] hover:border-zinc-400 hover:bg-zinc-50/5"
            >
              Start Learning
            </a>
          </div>
        </div>

        <div
          className="hero-rise flex justify-center pb-8"
          style={{ animationDelay: "1.5s" }}
        >
          <p className="text-xs tracking-widest text-zinc-600 uppercase">
            Drag to explore · Scroll to continue
          </p>
        </div>
      </div>
    </section>
  );
}
