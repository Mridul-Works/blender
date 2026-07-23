import Scene3D from "@/components/Scene3D";

/**
 * Static marketing hero: nav, headline copy, and the draggable turntable model.
 *
 * Plain flow layout (no scroll rig) — it is the one section that behaves like
 * an ordinary page. Currently commented out of app/page.tsx while the 3D intro
 * leads the page.
 */
export default function Hero() {
  return (
    <section className="flex min-h-screen w-full flex-col bg-[#050507] text-zinc-50">
      {/* Nav */}
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-8">
        <span className="text-base font-medium tracking-tight">Blender</span>
        <nav className="flex items-center gap-8 text-sm text-zinc-500">
          <a href="#" className="hidden transition-colors hover:text-zinc-50 sm:block">
            Gallery
          </a>
          <a href="#" className="hidden transition-colors hover:text-zinc-50 sm:block">
            Learn
          </a>
          <a href="#" className="transition-colors hover:text-zinc-50">
            Sign in
          </a>
        </nav>
      </header>

      {/* Hero content */}
      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-12 px-6 pb-16 lg:grid-cols-2">
        <div className="flex flex-col items-start pt-8 lg:pt-0">
          <h1 className="max-w-2xl text-4xl font-medium leading-[1.15] tracking-tight sm:text-6xl">
            Imagine it.
            <br />
            <span className="text-zinc-500">Model it in 3D.</span>
          </h1>

          <p className="mt-8 max-w-md text-base leading-7 text-zinc-400">
            Blender helps you sculpt, texture, and render 3D models — from
            first idea to finished asset, without the clutter.
          </p>

          <p className="mt-6 text-xs text-zinc-600">
            Drag the scene to look around →
          </p>
        </div>

        {/* Fixed-height wrapper: the Canvas fills its parent, so it needs a
            parent with a real height to size against. */}
        <div className="h-80 w-full cursor-grab active:cursor-grabbing sm:h-112 lg:h-128">
          <Scene3D />
        </div>
      </div>
    </section>
  );
}
