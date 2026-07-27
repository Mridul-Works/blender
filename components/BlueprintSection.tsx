"use client";

import { Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, useGLTF } from "@react-three/drei";
import * as THREE from "three";

/**
 * Split feature section in the illoca.com style: a grainy "model on a drafting
 * desk" 3D panel on the left, graph-paper copy column on the right — circled
 * step number, handwritten annotation, oversized heading, mono-font CTA.
 *
 * How the blueprint look is faked, cheaply:
 *
 *   - The tower from `public/building.glb` is CLONED and every material is
 *     swapped for one flat pale-blue standard material — the golden-hour glass
 *     tower becomes a foam massing model. (Cloned because useGLTF caches the
 *     scene; BuildingScene renders the same file with its real materials.)
 *   - It stands on a cream "drawing sheet" plane laid on a cobalt desk plane,
 *     with one hard directional light throwing the long architectural shadow.
 *   - A tiled SVG turbulence noise overlays the canvas (mix-blend multiply),
 *     which is what sells the whole panel as printed-on-paper. illoca does
 *     this with a film-grain postprocessing pass; a DOM overlay is free.
 *
 * The model auto-rotates on a turntable and is draggable, same interaction
 * grammar as <Scene3D />. Copy column reveals with a staggered rise the first
 * time it scrolls into view (IntersectionObserver, no scroll listener).
 */

// Tiled greyscale noise, inlined so nothing is fetched. (# → %23)
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='240' height='240' filter='url(%23n)'/%3E%3C/svg%3E\")";

/** The tower as a massing model: recentred, ground at y=0, ~10 units tall. */
function MassingModel() {
  const { scene } = useGLTF("/building.glb");

  const model = useMemo(() => {
    const clone = scene.clone(true);
    const foam = new THREE.MeshStandardMaterial({
      color: "#dce5f4",
      roughness: 0.95,
      metalness: 0,
    });
    clone.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = foam;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });

    // Normalise: centre on the turntable axis, base on the sheet, height 10.
    const box = new THREE.Box3().setFromObject(clone);
    const center = box.getCenter(new THREE.Vector3());
    clone.position.x -= center.x;
    clone.position.z -= center.z;
    clone.position.y -= box.min.y;
    const group = new THREE.Group();
    group.add(clone);
    group.scale.setScalar(10 / (box.max.y - box.min.y));
    return group;
  }, [scene]);

  return <primitive object={model} />;
}

export default function BlueprintSection() {
  const revealRef = useRef<HTMLDivElement>(null);

  // One-shot staggered reveal of the copy column when it enters the viewport.
  useEffect(() => {
    const el = revealRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        el.querySelectorAll<HTMLElement>("[data-reveal]").forEach((n) => {
          n.style.opacity = "1";
          n.style.transform = "none";
        });
        io.disconnect();
      },
      { threshold: 0.35 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <section
      className="relative flex min-h-screen flex-col text-zinc-800 lg:flex-row"
      // beige graph paper, drawn in CSS — the right column shows it bare and
      // it also frames the 3D panel with a thin border
      style={{
        backgroundColor: "#ece4d1",
        backgroundImage:
          "linear-gradient(#dbd1b6 1px, transparent 1px), linear-gradient(90deg, #dbd1b6 1px, transparent 1px)",
        backgroundSize: "28px 28px",
      }}
    >
      {/* ---- left: the drafting-desk scene ---- */}
      <div className="relative m-3 h-[55vh] cursor-grab overflow-hidden active:cursor-grabbing lg:m-4 lg:h-auto lg:min-h-[calc(100vh-2rem)] lg:flex-[1.9]">
        <Canvas
          shadows
          camera={{ position: [15, 10.5, 15], fov: 33 }}
          gl={{ antialias: true }}
          style={{ background: "#2b4bdb" }}
        >
          {/* flat, bright, print-like light: high ambient + one hard sun that
              throws the long shadow across the desk */}
          <ambientLight intensity={1.1} />
          <hemisphereLight args={["#ffffff", "#2b4bdb", 0.5]} />
          <directionalLight
            castShadow
            position={[-14, 26, 10]}
            intensity={2.2}
            color="#fff7ea"
            shadow-mapSize={[2048, 2048]}
          >
            <orthographicCamera
              attach="shadow-camera"
              args={[-24, 24, 24, -24, 1, 70]}
            />
          </directionalLight>

          {/* cobalt desk */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[400, 400]} />
            <meshStandardMaterial color="#2b4bdb" roughness={1} />
          </mesh>
          {/* cream drawing sheet, laid slightly askew under the model */}
          <mesh
            rotation={[-Math.PI / 2, 0, 0.06]}
            position={[0, 0.02, 0]}
            receiveShadow
          >
            <planeGeometry args={[26, 19]} />
            <meshStandardMaterial color="#efe6d2" roughness={1} />
          </mesh>

          <Suspense fallback={null}>
            <MassingModel />
          </Suspense>

          <OrbitControls
            autoRotate
            autoRotateSpeed={0.7}
            enableZoom={false}
            enablePan={false}
            // keep the camera above the desk and off the poles
            minPolarAngle={0.6}
            maxPolarAngle={Math.PI / 2.25}
            target={[0, 4, 0]}
          />
        </Canvas>

        {/* paper grain over the render — the whole "printed" trick */}
        <div
          className="pointer-events-none absolute inset-0 mix-blend-multiply"
          style={{ backgroundImage: GRAIN, opacity: 0.14 }}
        />
        {/* faint warm vignette so the panel edges sink into the paper */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(115% 115% at 50% 45%, transparent 60%, rgba(40,30,10,0.18) 100%)",
          }}
        />
      </div>

      {/* ---- right: the copy column ---- */}
      <div
        ref={revealRef}
        className="flex items-center px-8 py-16 sm:px-12 lg:flex-1 lg:py-0 lg:pr-16 lg:pl-4"
      >
        <div className="max-w-md">
          {/* circled step number + handwritten annotation */}
          <div
            data-reveal
            className="flex translate-y-5 items-center gap-3 opacity-0 transition-all duration-700 ease-out"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-zinc-800 text-sm font-bold">
              3
            </span>
            <span className="relative font-hand text-2xl font-semibold tracking-wide">
              Ideas, launched!
              <svg
                className="absolute -bottom-1 left-0 w-full"
                viewBox="0 0 140 8"
                fill="none"
                preserveAspectRatio="none"
                aria-hidden
              >
                <path
                  d="M2 5 C 34 2, 72 7, 138 3"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </div>

          <h2
            data-reveal
            className="mt-6 translate-y-5 text-6xl font-medium tracking-tight opacity-0 transition-all duration-700 ease-out lg:text-7xl"
            style={{ transitionDelay: "120ms" }}
          >
            Ground
            <br />
            Control
          </h2>

          <p
            data-reveal
            className="mt-6 max-w-sm translate-y-5 text-lg leading-7 text-zinc-600 opacity-0 transition-all duration-700 ease-out"
            style={{ transitionDelay: "240ms" }}
          >
            Every flight starts on the ground — the campus where AURORA-9 was
            sketched, argued over, and built.
          </p>

          <a
            data-reveal
            href="#"
            className="mt-10 inline-flex translate-y-5 items-center border border-zinc-400/70 bg-white/70 opacity-0 shadow-sm transition-all duration-700 ease-out hover:bg-white"
            style={{ transitionDelay: "360ms" }}
          >
            <span className="m-1.5 flex h-9 w-9 items-center justify-center bg-[#d43518]">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden>
                <path
                  d="M4 3 L 11 8 L 4 13 M 12 3 V 13"
                  stroke="#fff"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="px-5 font-mono text-sm text-zinc-700">
              Watch the demo
            </span>
          </a>
        </div>
      </div>
    </section>
  );
}

useGLTF.preload("/building.glb");
