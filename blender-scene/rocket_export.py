"""Rebrand the AURORA-9 rocket and bake it into a web-ready GLB.

The rocket geometry itself is authored outside this repo (the procedural build
scripts live in ``C:/Users/mridu/Desktop/Rocket3D/build``). This script takes
that finished .blend and prepares it for the browser:

  1. re-letters the hull decals to read MASTERS' UNION,
  2. flattens every procedural material down to a constant PBR value,
     because glTF cannot carry Blender's noise/wave/mapping node graphs,
  3. drops geometry that only matters to a Cycles still (ocean, lights),
  4. renders a preview PNG so the branding can be checked without a browser,
  5. saves a project-local .blend and exports ``public/rocket.glb``.

The source .blend is never modified — everything is written into this repo.

Run with:
    blender --background <source.blend> --python blender-scene/rocket_export.py
"""

import math
import os

import bpy

# --------------------------------------------------------------------------
# paths
# --------------------------------------------------------------------------

# Repo root == the parent of the blender-scene/ folder this script lives in.
# Derived from __file__ rather than bpy.data.filepath, because the latter points
# at the *source* rocket blend somewhere outside this repo.
PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SCENE_DIR = os.path.join(PROJECT, "blender-scene")
BLEND_OUT = os.path.join(SCENE_DIR, "rocket.blend")
RENDER_OUT = os.path.join(SCENE_DIR, "rocket_render.png")
GLB_OUT = os.path.join(PROJECT, "public", "rocket.glb")

# --------------------------------------------------------------------------
# rocket dimensions — mirrors Rocket3D/build/config.py so the decals land in
# the right place without importing anything from outside the repo.
# --------------------------------------------------------------------------

R = 1.83                    # core airframe radius (m)
Z0 = 4.6                    # launch-mount table height: the rocket's base
S1_LEN = 40.0               # stage 1 tank length
IS_LEN = 4.5                # interstage length
S2_LEN = 11.5               # stage 2 length

S1_TOP = Z0 + S1_LEN        # 44.6
IS_TOP = S1_TOP + IS_LEN    # 49.1
S2_TOP = IS_TOP + S2_LEN    # 60.6
FAIR_BASE = S2_TOP          # payload fairing starts here

BRAND = "MASTERS' UNION"    # what gets painted on the hull

# Decals are projected onto the hull from -Y, so -Y is the "front" of the
# rocket and every camera (Blender and web) has to sit on that side.
FRONT_Y = -1.0


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------

def activate(obj):
    """Make `obj` the sole selected + active object (bpy.ops needs this)."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return obj


def make_text(name, body, size, loc, coll):
    """Create a flat, centre-aligned bold text object at `loc`."""
    bpy.ops.object.text_add(location=loc)
    t = bpy.context.active_object
    t.name = name
    t.data.body = body
    t.data.size = size
    t.data.align_x = "CENTER"
    t.data.align_y = "CENTER"
    t.data.space_line = 0.95           # tighten multi-line decals
    try:
        t.data.font = bpy.data.fonts.load("C:/Windows/Fonts/arialbd.ttf")
    except Exception:
        pass                            # fall back to Blender's built-in font
    # move it into the decal collection (text_add drops it in the scene root)
    for c in list(t.users_collection):
        c.objects.unlink(t)
    coll.objects.link(t)
    return t


def wrap_on(t, target, offset=0.025, vertical=False, subdiv=1):
    """Convert flat text to a mesh and shrink-wrap it onto the hull from -Y.

    `vertical` rotates the text a further -90° about Z so it reads top-to-bottom
    down the booster, which is how real launch vehicles carry their name.
    """
    activate(t)
    t.rotation_euler = (math.pi / 2, 0, 0)             # stand it up, facing -Y
    if vertical:
        t.rotation_euler.rotate_axis("Z", math.radians(-90))
    bpy.ops.object.convert(target="MESH")
    t = bpy.context.active_object
    # bake the rotation in so the object's local Y matches world Y — the
    # shrinkwrap projects along *local* Y.
    bpy.ops.object.transform_apply(rotation=True)

    # Subdivide so the flat glyphs have enough interior vertices to follow the
    # hull curve. One level is enough — the glyph outlines are already dense —
    # and each extra level quadruples the decal's share of the GLB.
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    for _ in range(subdiv):
        bpy.ops.mesh.subdivide()
    bpy.ops.object.mode_set(mode="OBJECT")

    mod = t.modifiers.new("Wrap", "SHRINKWRAP")
    mod.wrap_method = "PROJECT"
    mod.use_project_y = True
    mod.use_positive_direction = True     # cast from -Y inward toward the hull
    mod.use_negative_direction = False
    mod.target = target
    mod.offset = offset                   # float just above the paint
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return t


def set_mat(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


# --------------------------------------------------------------------------
# 1. rebrand — replace the AURORA lettering with MASTERS' UNION
# --------------------------------------------------------------------------

def rebrand():
    decals = bpy.data.collections["06 Decals"]
    navy = bpy.data.materials["Decal Navy"]

    # bin the old lettering (the "FLT 014" flight number on stage 2 stays)
    for name in ("Decal AURORA-9", "Decal Fairing"):
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)

    s1 = bpy.data.objects["Stage1 Tank"]
    fairing = bpy.data.objects["Fairing Cylinder"]

    # Hero decal: ~16 m of lettering running down the stage-1 tank. This is
    # what the web camera frames, so it is deliberately oversized.
    hero = make_text("Decal Brand S1", BRAND, 1.55,
                     (0, FRONT_Y * (R + 0.9), S1_TOP - 10.5), decals)
    set_mat(wrap_on(hero, s1, vertical=True), navy)

    # Fairing mark: stacked two-line lockup, small enough that it does not
    # wrap so far around the cylinder that it becomes unreadable.
    nose = make_text("Decal Brand Fairing", "MASTERS'\nUNION", 0.44,
                     (0, FRONT_Y * (R + 0.9), FAIR_BASE + 3.2), decals)
    set_mat(wrap_on(nose, fairing, offset=0.03), navy)


# --------------------------------------------------------------------------
# 2. flatten materials for glTF
# --------------------------------------------------------------------------

# name -> (base colour RGB linear, roughness, metallic).
# The simple materials reuse the exact values from Rocket3D/build/materials.py;
# the procedural ones (hull paint, carbon, engine metal, pad steel, concrete)
# get a hand-picked constant that reads the same at web-scene distances.
PBR = {
    "AURORA Hull White":    ((0.900, 0.905, 0.910), 0.38, 0.00),
    "AURORA Hull White S1": ((0.845, 0.848, 0.852), 0.45, 0.00),
    "Interstage Carbon":    ((0.020, 0.021, 0.025), 0.30, 0.10),
    "Engine Nozzle Metal":  ((0.450, 0.420, 0.395), 0.28, 1.00),
    "Engine Housing":       ((0.100, 0.100, 0.110), 0.45, 0.85),
    "Grid Fin Titanium":    ((0.420, 0.380, 0.330), 0.38, 1.00),
    "Pad Steel":            ((0.300, 0.310, 0.320), 0.55, 0.90),
    "Tower Steel":          ((0.350, 0.360, 0.380), 0.50, 0.90),
    "Scorched Concrete":    ((0.045, 0.042, 0.040), 0.90, 0.00),
    "Pad Concrete":         ((0.280, 0.275, 0.270), 0.90, 0.00),
    "Safety Yellow":        ((0.750, 0.550, 0.030), 0.50, 0.00),
    "Decal Navy":           ((0.008, 0.020, 0.090), 0.35, 0.00),
    "Decal Red":            ((0.450, 0.020, 0.030), 0.35, 0.00),
    "Feedline Steel":       ((0.550, 0.560, 0.580), 0.30, 1.00),
    "Copper Line":          ((0.550, 0.280, 0.140), 0.35, 1.00),
    "Rubber Dark":          ((0.020, 0.020, 0.020), 0.85, 0.00),
    "Base Heatshield":      ((0.070, 0.065, 0.060), 0.70, 0.20),
    "White Metal Fitting":  ((0.700, 0.710, 0.720), 0.35, 1.00),
}


def flatten_materials():
    """Rebuild every material as a single constant Principled BSDF.

    glTF only understands a Principled BSDF whose inputs are constants (or
    image textures). Blender's procedural stacks would silently export as
    whatever default happened to be on the socket, so we replace them with
    explicit values instead of hoping the exporter guesses well.
    """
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
# 3. a zoomed-in brand camera, so the .blend previews what the web scene shows
# --------------------------------------------------------------------------

def add_brand_camera():
    coll = bpy.data.collections["11 Cameras"]
    cam_data = bpy.data.cameras.new("Cam Brand")
    cam_data.lens = 50.0
    cam_data.sensor_width = 36.0
    cam_data.clip_end = 30000.0
    cam = bpy.data.objects.new("Cam Brand", cam_data)
    # three-quarter view from the decal side, level with the lettering
    cam.location = (9.0, -26.0, 31.0)
    coll.objects.link(cam)

    tgt = bpy.data.objects.new("Cam Brand Target", None)
    tgt.location = (0.0, 0.0, 34.0)
    coll.objects.link(tgt)
    con = cam.constraints.new("TRACK_TO")
    con.target = tgt
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"

    bpy.context.scene.camera = cam
    return cam


def render_preview():
    """Cheap Cycles still of the rebranded hull (sanity check, not a beauty shot)."""
    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    scn.cycles.samples = 64
    scn.cycles.use_denoising = True
    scn.render.resolution_x = 1000
    scn.render.resolution_y = 1400
    scn.render.filepath = RENDER_OUT
    bpy.ops.render.render(write_still=True)


# --------------------------------------------------------------------------
# 4/5. strip render-only geometry, then export
# --------------------------------------------------------------------------

# Objects/collections that exist purely for the Cycles still and would only
# bloat the GLB: the 12 km ocean disc, studio lights, cameras and their empties.
DROP_COLLECTIONS = ("11 Cameras", "12 Lights")
DROP_OBJECTS = ("Ocean",)


def strip_for_web():
    for name in DROP_OBJECTS:
        obj = bpy.data.objects.get(name)
        if obj:
            bpy.data.objects.remove(obj, do_unlink=True)

    for coll_name in DROP_COLLECTIONS:
        coll = bpy.data.collections.get(coll_name)
        if not coll:
            continue
        for obj in list(coll.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(coll)

    # glTF has no curve primitive — bake the umbilical hoses/conduits to mesh.
    for obj in [o for o in bpy.data.objects if o.type == "CURVE"]:
        activate(obj)
        bpy.ops.object.convert(target="MESH")


def bake_modifiers_preserving_instances():
    """Apply live modifiers once per *shared* mesh, not once per object.

    Most of the rocket is instanced: the 9 engine bells, the tower ribs and the
    fairing blisters are `obj.copy()` duplicates that share one mesh datablock.
    Exporting with `export_apply=True` would evaluate every object separately,
    so glTF would see 9 distinct engine meshes and the file triples in size.

    Instead we evaluate each unique mesh once, write the result back over the
    shared datablock, and clear the (now redundant) modifier stacks — leaving
    the exporter free to emit one mesh and reference it from many nodes.
    """
    deps = bpy.context.evaluated_depsgraph_get()
    handled = set()

    for obj in [o for o in bpy.data.objects if o.type == "MESH" and o.modifiers]:
        original = obj.data
        if original.name in handled:
            obj.modifiers.clear()      # already baked via a sibling instance
            continue
        handled.add(original.name)

        baked = bpy.data.meshes.new_from_object(obj.evaluated_get(deps))
        baked.name = original.name + " baked"
        # repoint every object sharing the original at the baked result
        for other in [o for o in bpy.data.objects
                      if o.type == "MESH" and o.data is original]:
            other.modifiers.clear()
            other.data = baked


def export_glb():
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=False,
        # Modifiers are already baked above; leaving this off is what lets the
        # exporter reuse one glTF mesh across all instanced copies.
        export_apply=False,
        export_yup=True,          # Blender Z-up -> three.js Y-up
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_materials="EXPORT",
    )


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

rebrand()
flatten_materials()
add_brand_camera()
render_preview()
print(f"[ROCKET] preview -> {RENDER_OUT}")

# keep an editable, project-local copy *before* stripping the studio rig
bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
print(f"[ROCKET] blend   -> {BLEND_OUT}")

strip_for_web()
bake_modifiers_preserving_instances()
export_glb()

size_mb = os.path.getsize(GLB_OUT) / 1e6
unique = {o.data.name: len(o.data.polygons)
          for o in bpy.data.objects if o.type == "MESH"}
print(f"[ROCKET] glb     -> {GLB_OUT} "
      f"({size_mb:.2f} MB, {sum(unique.values())} unique polys)")
