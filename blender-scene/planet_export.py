"""Bake `public/blender/SpacePlanet.blend` into a web-ready GLB.

The source scene is a stylised EEVEE composition: a planet sphere, two loose
clusters of displaced cubes forming a pair of rock asteroids, a stray distant
rock, six particle-scattered debris rings, a volumetric backdrop plane, one
camera and one point light. glTF can't carry any of the EEVEE-only pieces
(particle systems, volume shaders, procedural noise/wave node graphs), so this
script keeps only the hero geometry — the planet + both asteroids — and
flattens its materials down to constant PBR values the same way
`rocket_export.py` does for the launch vehicle.

The source .blend is never modified — everything is written into this repo.

Run with:
    blender --background public/blender/SpacePlanet.blend \
        --python blender-scene/planet_export.py
"""

import os

import bpy

# --------------------------------------------------------------------------
# paths
# --------------------------------------------------------------------------

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SCENE_DIR = os.path.join(PROJECT, "blender-scene")
BLEND_OUT = os.path.join(SCENE_DIR, "planet.blend")
GLB_OUT = os.path.join(PROJECT, "public", "planet.glb")

# --------------------------------------------------------------------------
# 1. drop everything glTF can't represent / the web scene doesn't need
# --------------------------------------------------------------------------

# `Cube.060` is a 100x100 plane wearing the volume-shader "space dust" backdrop
# (Material.004) — that's an EEVEE-only effect and three.js paints its own
# starfield behind the canvas instead. The six `Torus.*` rings only exist to
# carry particle systems that scatter tiny rock instances around the planet;
# the official glTF exporter does not bake particle systems, so left in they
# would export as bare, unrendered ring curves.
DROP_OBJECTS = ("Cube.060", "Torus.001", "Torus.002", "Torus.003", "Torus.004", "Torus.005", "Torus.006")


def strip_for_web():
    for name in DROP_OBJECTS:
        obj = bpy.data.objects.get(name)
        if obj:
            bpy.data.objects.remove(obj, do_unlink=True)

    for obj in list(bpy.data.objects):
        if obj.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(obj, do_unlink=True)


# --------------------------------------------------------------------------
# 2. flatten materials for glTF
# --------------------------------------------------------------------------

# name -> (base colour RGB linear, roughness, metallic)
PBR = {
    # planet surface (was a Musgrave/Wave noise blend) — warm rust-orange to
    # match the site's existing golden-hour palette (rocket + building scenes)
    "Material.001": ((0.620, 0.360, 0.190), 0.62, 0.05),
    # main asteroid cluster (was noise + bump) — dark neutral rock
    "Material.002": ((0.130, 0.120, 0.110), 0.88, 0.05),
    # distant stray rock (was noise + bump) — slightly warmer, lighter rock
    "Material.005": ((0.180, 0.155, 0.140), 0.82, 0.05),
}


def flatten_materials():
    for mat in bpy.data.materials:
        spec = PBR.get(mat.name)
        if spec is None:
            continue
        (r, g, b), rough, metal = spec
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        out.location = (300, 0)
        bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])


# --------------------------------------------------------------------------
# 3. export
# --------------------------------------------------------------------------

def export_glb():
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=False,
        # bakes the subsurf/displace modifiers per object — none of the kept
        # geometry shares mesh data, so no instancing to preserve
        export_apply=True,
        export_yup=True,          # Blender Z-up -> three.js Y-up
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_materials="EXPORT",
    )


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

strip_for_web()
flatten_materials()

bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
print(f"[PLANET] blend -> {BLEND_OUT}")

export_glb()

size_mb = os.path.getsize(GLB_OUT) / 1e6
print(f"[PLANET] glb   -> {GLB_OUT} ({size_mb:.2f} MB)")
