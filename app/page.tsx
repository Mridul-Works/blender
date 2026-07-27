import BlueprintSection from "@/components/BlueprintSection";
import Footer from "@/components/Footer";
import Hero from "@/components/Hero";
import IgnitionSequence from "@/components/IgnitionSequence";
import RocketIntro from "@/components/RocketIntro";
import RocketScene from "@/components/RocketScene";
import ScrollLogoSection from "@/components/ScrollLogoSection";

/**
 * Landing page.
 *
 * Scroll-driven acts, all authored in Blender:
 *
 *   0. RocketIntro — illoca-style opener: giant AURORA-9 type behind the
 *      rim-lit vehicle, spec strip in front, camera push-in on scroll,
 *      dip-to-black hand-off into the logo act.
 *   1. ScrollLogoSection — the logo flies past the camera, then the sunset
 *      building scene fades up behind the welcome line.
 *   2. RocketScene — the camera climbs the AURORA-9 launch vehicle, which
 *      carries MASTERS' UNION on its hull.
 *   3. IgnitionSequence — hard cut to a 100 mm macro inside the engine bell as
 *      the igniter lights. Ends the page on fire rather than on a nose cone.
 *
 * The first two render `public/*.glb` live in three.js. The third cannot: it is
 * lit entirely by volumetrics inside the nozzle, so it ships as a pre-rendered
 * frame sequence that scroll scrubs.
 *
 * All three own their own scroll tracks and sticky canvases, so they stack.
 *
 * Footer closes the page: a static (non-scroll-driven), user-draggable planet
 * + asteroid scene, in the same interaction style as the parked <Hero />'s
 * <Scene3D />.
 */
export default function Home() {
  return (
    <>
      {/* Static marketing hero — currently parked while the 3D intro leads. */}
      {/* <Hero /> */}
      <RocketIntro />
      {/* <ScrollLogoSection /> */}
      {/* <RocketScene /> */}
      <IgnitionSequence />
      <BlueprintSection />
      <Footer />
    </>
  );
}
