"use client";

import { Suspense, useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";

/**
 * AURORA-9 launch-pad scene.
 *
 * The model is `public/rocket.glb`, baked out of `blender-scene/rocket.blend`
 * by `blender-scene/rocket_export.py` (which also paints MASTERS' UNION onto
 * the hull). Everything here assumes that export's conventions:
 *
 *   - glTF is Y-up, so the rocket stands along +Y with its base at y ≈ 4.6 m
 *     and the nose cone at y ≈ 74 m. One world unit == one metre.
 *   - the hull decals were projected from Blender's -Y, which becomes +Z after
 *     the Y-up conversion — so the camera has to stay on the +Z side to read
 *     the lettering.
 *
 * The section is a tall scroll track with a sticky canvas: scrolling flies the
 * camera up the vehicle, staying tight against the hull the whole way rather
 * than pulling back to a full-rocket wide shot.
 */

// ---------------------------------------------------------------------------
// camera path
// ---------------------------------------------------------------------------

/** Landmark heights on the vehicle (metres, matching the Blender build). */
const BRAND_Y = 34; // centre of the big vertical MASTERS' UNION on stage 1
const FAIRING_Y = 64; // the stacked MASTERS' UNION lockup on the fairing

/**
 * One keyframe of the fly-up. The camera is always described in cylindrical
 * terms around the rocket's axis, which keeps it locked at a fixed distance
 * from the hull no matter how the shot is retimed:
 *
 *   at      scroll progress (0-1) this shot lands on
 *   height  camera height in metres
 *   look    the height on the rocket's axis the camera aims at
 *   radius  distance from the axis — this is the "zoom"; smaller == tighter
 *   angle   radians swung off the decal-facing +Z axis
 */
type Shot = {
  at: number;
  height: number;
  look: number;
  radius: number;
  angle: number;
};

const SHOTS: Shot[] = [
  // base of the stack: mount table, hold-down clamps and stowed landing legs.
  // The wide angle here also swings the umbilical tower clear of the vehicle.
  { at: 0.0, height: 7, look: 11, radius: 25, angle: 0.72 },
  // climbing the sooty lower booster; the decal is still above the frame so
  // the lettering drops in from the top rather than starting half-cropped
  { at: 0.3, height: 17, look: 21, radius: 27, angle: 0.44 },
  // hero frame: MASTERS' UNION dead centre, nearly square-on
  { at: 0.55, height: BRAND_Y, look: BRAND_Y + 1, radius: 29, angle: 0.14 },
  // grid fins, interstage and the carbon collar
  { at: 0.8, height: 49, look: 51, radius: 27, angle: 0.3 },
  // second MASTERS' UNION on the payload fairing, nose cone above it
  { at: 1.0, height: FAIRING_Y - 2, look: FAIRING_Y + 1, radius: 22, angle: 0.42 },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Ease in/out so the camera never snaps direction at a keyframe. */
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Interpolate the shot list at scroll progress `p`. */
function sampleShots(p: number): Omit<Shot, "at"> {
  // find the segment `p` falls in (the list is short, a scan is cheapest)
  let i = 0;
  while (i < SHOTS.length - 2 && p > SHOTS[i + 1].at) i++;
  const a = SHOTS[i];
  const b = SHOTS[i + 1];
  const t = smoothstep(clamp01((p - a.at) / (b.at - a.at)));
  return {
    height: lerp(a.height, b.height, t),
    look: lerp(a.look, b.look, t),
    radius: lerp(a.radius, b.radius, t),
    angle: lerp(a.angle, b.angle, t),
  };
}

/** Drives the camera from the scroll progress ref, with a slow idle drift. */
function Rig({ progressRef }: { progressRef: React.RefObject<number> }) {
  const { camera } = useThree();
  // Chases the raw scroll value instead of using it directly, so a flicked
  // scrollwheel still produces a smooth crane move.
  const smoothed = useRef(0);

  useFrame(({ clock }) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const shot = sampleShots(smoothed.current);

    // a barely-there sway, so the shot never feels frozen while idle
    const t = clock.getElapsedTime();
    const angle = shot.angle + Math.sin(t * 0.11) * 0.015;
    const height = shot.height + Math.sin(t * 0.17) * 0.15;

    camera.position.set(
      Math.sin(angle) * shot.radius,
      height,
      Math.cos(angle) * shot.radius
    );
    camera.lookAt(0, shot.look, 0);
  });

  return null;
}

function Rocket() {
  const { scene } = useGLTF("/rocket.glb");
  return <primitive object={scene} />;
}

// ---------------------------------------------------------------------------
// section
// ---------------------------------------------------------------------------

export default function RocketScene() {
  const sectionRef = useRef<HTMLElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  // Written from a scroll listener and read inside useFrame — a ref rather
  // than state so scrolling never triggers a React re-render.
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // the sticky child is one viewport tall, so that much of the track is
      // spent holding the last frame — exclude it from the progress range
      const total = rect.height - window.innerHeight;
      progressRef.current = clamp01(-rect.top / total);

      // fade the scroll hint out once the climb is under way
      if (hintRef.current) {
        hintRef.current.style.opacity = String(
          1 - clamp01(progressRef.current / 0.12)
        );
      }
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
    <section ref={sectionRef} className="relative h-[500vh] bg-[#0d1a2b]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {/* Dawn sky painted in CSS behind a transparent canvas — cheaper than
            a skybox mesh, and it stays sharp at any resolution. */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, #16305a 0%, #43709f 38%, #8fb0c8 66%, #d9cfc2 86%, #edd8bd 100%)",
          }}
        />

        <Canvas
          camera={{ position: [8, 8, 20], fov: 38, near: 0.5, far: 2000 }}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          {/* Haze tuned so it never touches the vehicle (always inside ~35 m of
              the camera) but swallows the far edge of the 400 m concrete pad —
              otherwise the pad ends in a hard slab edge against the sky. */}
          <fog attach="fog" args={["#c2cad0", 45, 300]} />

          {/* Sky/ground split: cool zenith above, warm concrete bounce below */}
          <hemisphereLight args={["#bcd4ff", "#6b5f52", 0.75]} />
          <ambientLight intensity={0.2} />
          {/* Low sun coming over the camera's right shoulder — it rakes across
              the hull so the panel joins and stringers pick up an edge. */}
          <directionalLight
            position={[70, 45, 90]}
            intensity={2.6}
            color="#ffe0bd"
          />

          {/* Local image-based lighting. Built from Lightformer panels rather
              than a drei HDRI preset so nothing has to be fetched from a CDN;
              the white paint and the metal fittings both need a broad, soft
              source to read as anything other than flat. */}
          <Environment resolution={256} frames={1}>
            <color attach="background" args={["#20406b"]} />
            {/* warm key on the sun side (+X/+Z, where the camera lives) */}
            <Lightformer
              form="rect"
              intensity={4}
              color="#ffd7a8"
              position={[60, 40, 60]}
              rotation={[0, Math.PI * 0.75, 0]}
              scale={[80, 80, 1]}
            />
            {/* big cool sky fill wrapping the shadow side */}
            <Lightformer
              form="rect"
              intensity={2.4}
              color="#93b8ff"
              position={[-70, 45, -20]}
              rotation={[0, Math.PI / 2, 0]}
              scale={[100, 100, 1]}
            />
            {/* overhead dome so the top of the fairing does not go black */}
            <Lightformer
              form="ring"
              intensity={1.6}
              color="#e8f1ff"
              position={[0, 120, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[80, 80, 1]}
            />
            {/* dim warm bounce off the concrete pad */}
            <Lightformer
              form="rect"
              intensity={0.9}
              color="#c9a887"
              position={[0, -20, 30]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[120, 120, 1]}
            />
          </Environment>

          <Suspense fallback={null}>
            <Rocket />
          </Suspense>
          <Rig progressRef={progressRef} />
        </Canvas>

        <div
          ref={hintRef}
          className="pointer-events-none absolute inset-x-0 bottom-8 z-20 flex justify-center"
        >
          <p
            className="text-xs tracking-widest text-white uppercase"
            // the hint sits over pale concrete, so it needs its own contrast
            style={{ textShadow: "0 2px 12px rgba(0,0,0,0.85)" }}
          >
            Scroll to climb
          </p>
        </div>
      </div>
    </section>
  );
}

// Warm the loader early — the GLB is a few MB, so start it before the section
// scrolls into view rather than showing an empty sky.
useGLTF.preload("/rocket.glb");
