import os
import json
import math
import subprocess
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SHOTS_DIR = os.path.join(REPO_ROOT, "shots")
os.makedirs(SHOTS_DIR, exist_ok=True)

# Read the real accepted circuit e024 (~neon-ground-b2)
with open(os.path.join(REPO_ROOT, "circuits", "e024.json"), "r") as f:
    circuit = json.load(f)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Cycles on Metal GPU
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    has_gpu = False
    for d in prefs.devices:
        if d.type == "METAL":
            d.use = True
            has_gpu = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if has_gpu else "CPU"
except Exception:
    scene.cycles.device = "CPU"

scene.cycles.samples = 180
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.cycles.diffuse_bounces = 4
scene.cycles.glossy_bounces = 5

scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    scene.view_settings.look = "None"
scene.view_settings.exposure = -0.85

scene.render.resolution_x = 1600
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 94


def srgb_to_linear(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    def conv(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (conv(r), conv(g), conv(b), 1.0)


def make_mat(name, hex_color, roughness=0.4, metallic=0.0, coat=0.0, coat_rough=0.15, bump_scale=0.0, bump_str=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if bump_scale > 0 and bump_str > 0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = bump_scale
        noise.inputs["Detail"].default_value = 6.0
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_str
        bump.inputs["Distance"].default_value = 0.0003
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# Materials
mat_mat = make_mat("WorkMat", "#14191D", roughness=0.76, bump_scale=240.0, bump_str=0.06)
mat_pcb = make_mat("PCB_SolderMask", "#093626", roughness=0.26, coat=0.45, coat_rough=0.14, bump_scale=320.0, bump_str=0.025)
mat_pcb_trace = make_mat("PCB_TraceGreen", "#13593E", roughness=0.20, coat=0.55, coat_rough=0.10)
mat_fr4 = make_mat("FR4_Edge", "#8A7A52", roughness=0.62, bump_scale=180.0, bump_str=0.05)
mat_gold = make_mat("ENIG_Gold", "#E0B44C", roughness=0.16, metallic=1.0)
mat_solder = make_mat("SolderTin", "#CFD6DC", roughness=0.13, metallic=1.0)
mat_lead = make_mat("TinnedLead", "#BFC7CE", roughness=0.18, metallic=1.0)
mat_copper_enamel = make_mat("EnamelCopper", "#C95A2B", roughness=0.17, metallic=0.96, coat=0.4, coat_rough=0.08)
mat_ferrite = make_mat("FerriteCore", "#23262A", roughness=0.52, metallic=0.18, bump_scale=400.0, bump_str=0.05)
mat_res_body = make_mat("ResistorBeige", "#D6B786", roughness=0.32, coat=0.35, coat_rough=0.12)
mat_cap_film = make_mat("CapFilmOrange", "#C84B28", roughness=0.20, coat=0.65, coat_rough=0.08)
mat_cap_ceramic = make_mat("CapCeramicOchre", "#D18D2F", roughness=0.24, coat=0.55, coat_rough=0.10)
mat_cap_elec = make_mat("CapElecNavy", "#1A334D", roughness=0.22, coat=0.55, coat_rough=0.10)
mat_cap_stripe = make_mat("CapElecStripe", "#C7CFD6", roughness=0.30, metallic=0.2)
mat_alum = make_mat("BrushedAlum", "#D4D9DE", roughness=0.22, metallic=1.0)
mat_housing = make_mat("TerminalHousing", "#181C20", roughness=0.42)
mat_brass = make_mat("BrassStandoff", "#D4A346", roughness=0.20, metallic=1.0)

BAND_COLORS = {
    "black": make_mat("BandBlack", "#161618", roughness=0.30),
    "brown": make_mat("BandBrown", "#5C3317", roughness=0.30),
    "red": make_mat("BandRed", "#B82222", roughness=0.28),
    "orange": make_mat("BandOrange", "#D9661A", roughness=0.28),
    "yellow": make_mat("BandYellow", "#DFB822", roughness=0.28),
    "green": make_mat("BandGreen", "#217A3B", roughness=0.28),
    "blue": make_mat("BandBlue", "#224FA8", roughness=0.28),
    "violet": make_mat("BandViolet", "#6D3396", roughness=0.28),
    "gold": make_mat("BandGold", "#D9A83B", roughness=0.20, metallic=0.92),
}


def add_box(name, size, loc, mat, bevel=0.0004):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        m = obj.modifiers.new("Bevel", "BEVEL")
        m.width = bevel
        m.segments = 3
    obj.data.materials.append(mat)
    return obj


def add_cyl(name, r, h, loc, mat, rot=(0, 0, 0), verts=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    bpy.ops.object.shade_smooth()
    obj.data.materials.append(mat)
    return obj


def add_tube(name, points, radius, mat, bevel_res=10):
    curve_data = bpy.data.curves.new(name, type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = bevel_res
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for i, pt in enumerate(points):
        spline.points[i].co = (pt[0], pt[1], pt[2], 1.0)
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


# Dark anti-static electronics bench mat
add_box("BenchMat", (0.45, 0.35, 0.004), (0.0, 0.0, -0.002), mat_mat, bevel=0.0)

# Custom PCB: 78mm x 48mm x 1.6mm lifted on 4mm brass corner standoffs
PCB_W = 0.078
PCB_H = 0.048
PCB_T = 0.0016
PCB_Z = 0.0045  # bottom of PCB
TOP_Z = PCB_Z + PCB_T

# Inner FR-4 slab + emerald solder mask shell
add_box("PCB_FR4", (PCB_W, PCB_H, PCB_T), (0, 0, PCB_Z + PCB_T / 2), mat_fr4, bevel=0.00025)
add_box("PCB_MaskTop", (PCB_W - 0.0006, PCB_H - 0.0006, 0.00018), (0, 0, TOP_Z + 0.00005), mat_pcb, bevel=0.0001)

# 4 brass corner standoffs + gold mounting rings + screws
for sx in (-1, 1):
    for sy in (-1, 1):
        mx = sx * (PCB_W / 2 - 0.0042)
        my = sy * (PCB_H / 2 - 0.0042)
        add_cyl(f"Standoff_{sx}_{sy}", 0.0025, PCB_Z, (mx, my, PCB_Z / 2), mat_brass, verts=6)
        add_cyl(f"MountPad_{sx}_{sy}", 0.0028, 0.00022, (mx, my, TOP_Z + 0.00012), mat_gold, verts=28)
        add_cyl(f"ScrewHead_{sx}_{sy}", 0.0020, 0.0011, (mx, my, TOP_Z + 0.00075), mat_alum, verts=24)

# Helper: plated gold pad + concave solder fillet
def add_pad_and_solder(name, x, y):
    add_cyl(f"{name}_pad", 0.00115, 0.00022, (x, y, TOP_Z + 0.00012), mat_gold, verts=24)
    # Solder fillet cone
    bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.00098, radius2=0.00036, depth=0.00085, location=(x, y, TOP_Z + 0.00055))
    c = bpy.context.active_object
    c.name = f"{name}_solder"
    bpy.ops.object.shade_smooth()
    c.data.materials.append(mat_solder)


def add_trace(name, pts_2d, width=0.0009):
    # Raised copper trace under solder mask
    for i in range(len(pts_2d) - 1):
        x1, y1 = pts_2d[i]
        x2, y2 = pts_2d[i + 1]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy)
        if L < 1e-6:
            continue
        ang = math.atan2(dy, dx)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=((x1 + x2) / 2, (y1 + y2) / 2, TOP_Z + 0.00017), rotation=(0, 0, ang))
        t = bpy.context.active_object
        t.name = f"{name}_{i}"
        t.scale = (L + width * 0.4, width, 0.00012)
        bpy.ops.object.transform_apply(scale=True)
        t.data.materials.append(mat_pcb_trace)


# Component builders (authentic real-world dimensions in meters)
def add_resistor(name, p1, p2, bands, lift=0.0026):
    # p1, p2 are (x, y) hole centers
    x1, y1 = p1
    x2, y2 = p2
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy)
    ang = math.atan2(dy, dx)
    ux, uy = dx / L, dy / L

    add_pad_and_solder(f"{name}_p1", x1, y1)
    add_pad_and_solder(f"{name}_p2", x2, y2)

    # Bent tinned copper leads
    z_top = TOP_Z + lift
    pts_l = [
        (x1, y1, TOP_Z - 0.0004),
        (x1, y1, z_top - 0.0007),
        (x1 + ux * 0.0007, y1 + uy * 0.0007, z_top),
        (x2 - ux * 0.0007, y2 - uy * 0.0007, z_top),
        (x2, y2, z_top - 0.0007),
        (x2, y2, TOP_Z - 0.0004),
    ]
    add_tube(f"{name}_lead", pts_l, 0.00032, mat_lead, bevel_res=8)

    # Ceramic body (slightly dog-bone shaped via two end caps + center cylinder)
    body_len = min(0.0076, L * 0.62)
    r_mid = 0.00135
    r_cap = 0.00155
    rot_body = (0, math.pi / 2, ang)
    add_cyl(f"{name}_body", r_mid, body_len * 0.68, (cx, cy, z_top), mat_res_body, rot=rot_body, verts=28)
    for sgn in (-1, 1):
        ex = cx + sgn * ux * (body_len * 0.36)
        ey = cy + sgn * uy * (body_len * 0.36)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=14, radius=r_cap, location=(ex, ey, z_top))
        sp = bpy.context.active_object
        sp.name = f"{name}_cap_{sgn}"
        sp.scale = (1.15, 1.0, 1.0)
        sp.rotation_euler = (0, 0, ang)
        bpy.ops.object.shade_smooth()
        sp.data.materials.append(mat_res_body)

    # 4 color code bands
    offsets = [-0.28, -0.10, 0.08, 0.28]
    for b_idx, (off, col_name) in enumerate(zip(offsets, bands)):
        bx = cx + ux * (body_len * off)
        by = cy + uy * (body_len * off)
        r_b = r_mid + 0.000045 if abs(off) < 0.2 else r_cap * 0.96
        add_cyl(f"{name}_band_{b_idx}", r_b, body_len * 0.085, (bx, by, z_top), BAND_COLORS[col_name], rot=rot_body, verts=28)


def add_film_capacitor(name, p1, p2, mat_body, width=0.0078, thickness=0.0036, height=0.0072):
    x1, y1 = p1
    x2, y2 = p2
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    ang = math.atan2(y2 - y1, x2 - x1)
    add_pad_and_solder(f"{name}_p1", x1, y1)
    add_pad_and_solder(f"{name}_p2", x2, y2)

    # Radial leads entering cleanly inside the capacitor body
    for k, (lx, ly) in enumerate([(x1, y1), (x2, y2)]):
        add_tube(f"{name}_lead_{k}", [(lx, ly, TOP_Z - 0.0003), (lx, ly, TOP_Z + 0.0034)], 0.00032, mat_lead, bevel_res=6)

    # Glossy pillowed dipped film body
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, TOP_Z + 0.0018 + height / 2), rotation=(0, 0, ang))
    body = bpy.context.active_object
    body.name = f"{name}_body"
    body.scale = (width, thickness, height)
    bpy.ops.object.transform_apply(scale=True)
    m = body.modifiers.new("Bevel", "BEVEL")
    m.width = 0.0014
    m.segments = 4
    bpy.ops.object.shade_smooth()
    body.data.materials.append(mat_body)


def add_electrolytic_cap(name, p1, p2, radius=0.0044, height=0.0115):
    x1, y1 = p1
    x2, y2 = p2
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    add_pad_and_solder(f"{name}_p1", x1, y1)
    add_pad_and_solder(f"{name}_p2", x2, y2)
    for k, (lx, ly) in enumerate([(x1, y1), (x2, y2)]):
        add_tube(f"{name}_lead_{k}", [(lx, ly, TOP_Z - 0.0003), (lx, ly, TOP_Z + 0.0018)], 0.00032, mat_lead, bevel_res=6)

    z_mid = TOP_Z + 0.0006 + height / 2
    # Main blue sleeve
    body = add_cyl(f"{name}_can", radius, height, (cx, cy, z_mid), mat_cap_elec, verts=40)
    # Brushed aluminum top disk recessed slightly
    add_cyl(f"{name}_top", radius * 0.90, 0.0004, (cx, cy, TOP_Z + 0.0006 + height + 0.00005), mat_alum, verts=40)
    # Subtle relief score lines on top aluminum vent (pure geometry, no text)
    add_box(f"{name}_vent1", (radius * 1.3, 0.00022, 0.00018), (cx, cy, TOP_Z + 0.0006 + height + 0.00028), mat_housing, bevel=0.0)
    add_box(f"{name}_vent2", (0.00022, radius * 1.3, 0.00018), (cx, cy, TOP_Z + 0.0006 + height + 0.00028), mat_housing, bevel=0.0)
    # Cathode side stripe (clean geometric silver band, no text)
    stripe = add_cyl(f"{name}_stripe", radius + 0.00006, height * 0.88, (cx, cy, z_mid), mat_cap_stripe, verts=40)
    # Keep only a narrow arc of stripe via simple curved patch box
    bpy.data.objects.remove(stripe, do_unlink=True)
    add_box(f"{name}_stripe_bar", (0.0018, 0.00025, height * 0.88), (cx, cy - radius + 0.00004, z_mid), mat_cap_stripe, bevel=0.00008)


def add_toroidal_inductor(name, p1, p2, major_r=0.0056, minor_r=0.0023, turns=26):
    # Hero upright copper-wound ferrite toroid!
    x1, y1 = p1
    x2, y2 = p2
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    ang = math.atan2(y2 - y1, x2 - x1)
    add_pad_and_solder(f"{name}_p1", x1, y1)
    add_pad_and_solder(f"{name}_p2", x2, y2)

    cz = TOP_Z + major_r + minor_r + 0.0012
    # Ferrite torus standing upright aligned along p1->p2
    bpy.ops.mesh.primitive_torus_add(
        major_segments=48,
        minor_segments=24,
        major_radius=major_r,
        minor_radius=minor_r,
        location=(cx, cy, cz),
        rotation=(math.pi / 2, 0, ang),
    )
    core = bpy.context.active_object
    core.name = f"{name}_core"
    bpy.ops.object.shade_smooth()
    core.data.materials.append(mat_ferrite)

    # Helical enameled copper winding around the torus!
    wire_r = 0.00038
    wrap_r = minor_r + wire_r * 0.92
    pts = []
    # Lead in from p1
    pts.append((x1, y1, TOP_Z - 0.0003))
    pts.append((x1, y1, TOP_Z + 0.0022))

    # Start and end angle on torus (leave small gap at bottom for clean lead exit)
    ca, sa = math.cos(ang), math.sin(ang)
    n_steps = turns * 18
    t_start = -math.pi * 0.42
    t_end = math.pi * 1.42
    for i in range(n_steps + 1):
        u = i / n_steps
        theta = t_start + u * (t_end - t_start)  # angle around major ring
        phi = u * turns * 2.0 * math.pi          # angle around minor cross-section
        # Local torus frame (lying in local X-Z plane)
        rad = major_r + wrap_r * math.cos(phi)
        lx = rad * math.cos(theta)
        ly = wrap_r * math.sin(phi)
        lz = rad * math.sin(theta)
        # Rotate by ang around Z
        wx = cx + lx * ca - ly * sa
        wy = cy + lx * sa + ly * ca
        wz = cz + lz
        pts.append((wx, wy, wz))

    # Lead out to p2
    pts.append((x2, y2, TOP_Z + 0.0022))
    pts.append((x2, y2, TOP_Z - 0.0003))
    add_tube(f"{name}_winding", pts, wire_r, mat_copper_enamel, bevel_res=8)


def add_input_terminal(name, p_sig, p_gnd):
    # 2-pin dark polymer screw terminal block on left edge (V source, nodes 1 & 0)
    x = (p_sig[0] + p_gnd[0]) / 2
    y = (p_sig[1] + p_gnd[1]) / 2
    add_pad_and_solder(f"{name}_p1", p_sig[0], p_sig[1])
    add_pad_and_solder(f"{name}_p2", p_gnd[0], p_gnd[1])
    add_box(f"{name}_body", (0.0074, 0.0115, 0.0085), (x, y, TOP_Z + 0.0043), mat_housing, bevel=0.0004)
    for k, py in enumerate([p_sig[1], p_gnd[1]]):
        # Brass screw head recessed on top
        add_cyl(f"{name}_screw_{k}", 0.0017, 0.0012, (x, py, TOP_Z + 0.0083), mat_brass, verts=24)
        add_box(f"{name}_slot_{k}", (0.0026, 0.00045, 0.0004), (x, py, TOP_Z + 0.0089), mat_housing, bevel=0.0)
        # Side wire cage port
        add_box(f"{name}_port_{k}", (0.0025, 0.0026, 0.0026), (x - 0.0029, py, TOP_Z + 0.0038), mat_brass, bevel=0.0001)


def add_turret_post(name, p):
    # Gold-plated brass output test turret post
    x, y = p
    add_pad_and_solder(f"{name}_pad", x, y)
    add_cyl(f"{name}_base", 0.0012, 0.0022, (x, y, TOP_Z + 0.0012), mat_gold, verts=24)
    add_cyl(f"{name}_neck", 0.00075, 0.0048, (x, y, TOP_Z + 0.0040), mat_gold, verts=24)
    add_cyl(f"{name}_collar", 0.00115, 0.0011, (x, y, TOP_Z + 0.0064), mat_gold, verts=24)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=0.00085, location=(x, y, TOP_Z + 0.0074))
    sp = bpy.context.active_object
    sp.data.materials.append(mat_gold)
    bpy.ops.object.shade_smooth()


# Layout of real circuit e024 (nodes: 0=GND bus along y=-0.015, signal path along y=+0.010)
# V (1,0): left terminal block
p_v1 = (-0.030, 0.005)
p_v0 = (-0.030, -0.001)
add_input_terminal("V_in", p_v1, p_v0)

# R1: 100 ohm (1 -> 2): brown, black, brown, gold
p_r1a = (-0.021, 0.011)
p_r1b = (-0.009, 0.011)
add_resistor("R1_100", p_r1a, p_r1b, ["brown", "black", "brown", "gold"], lift=0.0024)

# C1: 220 nF (2 -> 0): dipped film orange capacitor (5mm lead spacing inside 8.6mm body)
p_c1a = (-0.0085, -0.001)
p_c1b = (-0.0085, -0.0065)
add_film_capacitor("C1_220n", p_c1a, p_c1b, mat_cap_film, width=0.0086, thickness=0.0040, height=0.0076)

# R2: 220 ohm (2 -> 3): red, red, brown, gold
p_r2a = (-0.003, 0.011)
p_r2b = (0.009, 0.011)
add_resistor("R2_220", p_r2a, p_r2b, ["red", "red", "brown", "gold"], lift=0.0024)

# C2: 47 nF (3 -> 0): dipped ochre ceramic capacitor (4mm lead spacing inside 6.8mm body)
p_c2a = (0.003, -0.0015)
p_c2b = (0.003, -0.0060)
add_film_capacitor("C2_47n", p_c2a, p_c2b, mat_cap_ceramic, width=0.0068, thickness=0.0032, height=0.0064)

# L1: 100 uH (3 -> 4): HERO upright copper-wound ferrite toroid unobstructed at center-right!
p_l1a = (0.011, 0.000)
p_l1b = (0.020, 0.000)
add_toroidal_inductor("L1_100uH", p_l1a, p_l1b, major_r=0.0060, minor_r=0.0024, turns=26)

# C3: 470 nF (4 -> 0): tall glossy navy electrolytic cylinder to the back-right so it frames without occluding L1
p_c3a = (0.025, 0.010)
p_c3b = (0.025, 0.005)
add_electrolytic_cap("C3_470n", p_c3a, p_c3b, radius=0.0043, height=0.0115)

# R3: 4.7k ohm (4 -> 0): yellow, violet, red, gold
p_r3a = (0.026, -0.002)
p_r3b = (0.026, -0.014)
add_resistor("R3_4k7", p_r3a, p_r3b, ["yellow", "violet", "red", "gold"], lift=0.0024)

# Output node 4 & GND test turrets on right
p_out4 = (0.0335, 0.011)
p_out0 = (0.0335, -0.014)
add_turret_post("Out_4", p_out4)
add_turret_post("Out_0", p_out0)

# Authentic raised PCB copper traces matching the exact netlist of e024!
# Net 1: V1 -> R1a
add_trace("Net1", [p_v1, (-0.025, 0.005), (-0.021, 0.009), p_r1a])
# Net 2: R1b -> R2a & C1a
add_trace("Net2_a", [p_r1b, p_r2a])
add_trace("Net2_b", [p_r1b, (-0.0085, 0.009), p_c1a])
# Net 3: R2b -> L1a & C2a
add_trace("Net3_a", [p_r2b, (0.011, 0.007), p_l1a])
add_trace("Net3_b", [p_r2b, (0.003, 0.007), p_c2a])
# Net 4 (output): L1b -> C3a, R3a, Out4
add_trace("Net4_a", [p_l1b, (0.021, 0.010), p_c3a, p_out4])
add_trace("Net4_b", [p_l1b, (0.026, 0.000), p_r3a])
# Net 0 (ground return bus): V0 -> C1b -> C2b -> R3b -> Out0 + return to C3b
add_trace("Net0_bus", [p_v0, (-0.024, -0.007), (-0.018, -0.014), (-0.0085, -0.014), (0.003, -0.014), (0.026, -0.014), p_out0], width=0.0015)
add_trace("Net0_c1", [p_c1b, (-0.0085, -0.014)], width=0.0011)
add_trace("Net0_c2", [p_c2b, (0.003, -0.014)], width=0.0011)
add_trace("Net0_c3", [p_c3b, (0.0305, 0.005), (0.0305, -0.014)], width=0.0011)

# Add subtle unused gold via grid dots for authentic engineering PCB craft
for vx in (-0.022, -0.014, -0.002, 0.011, 0.019):
    add_cyl(f"Via_{vx:.3f}", 0.00052, 0.00022, (vx, -0.0178, TOP_Z + 0.00012), mat_gold, verts=16)

# Subtle workshop studio lighting for macro electronics photography
world = bpy.data.worlds.new("MacroWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = srgb_to_linear("#10161B")
bg.inputs["Strength"].default_value = 0.22


def add_area_light(name, loc, target, energy, sx, sy, color):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = sx
    ld.size_y = sy
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


# Warm-white softbox key grazing across copper toroid, color bands & solder fillets
add_area_light("MacroKey", (-0.15, -0.12, 0.16), (0.002, 0.0, 0.008), 5.0, 0.16, 0.12, (1.0, 0.96, 0.89))
# Cool blue-white fill from right to separate specular reflections on dark blue cap & green solder mask
add_area_light("MacroFill", (0.18, -0.06, 0.12), (0.002, 0.0, 0.008), 2.0, 0.14, 0.10, (0.80, 0.90, 1.0))
# Crisp warm rim light from behind to ignite the copper windings and gold turrets
add_area_light("MacroRim", (0.02, 0.17, 0.095), (0.002, 0.0, 0.008), 4.5, 0.18, 0.07, (1.0, 0.92, 0.80))

# Macro 72mm lens at f/14 — crisp across the entire PCB with gentle bokeh off the far corners
cam_data = bpy.data.cameras.new("MacroCam")
cam_data.lens = 72.0
cam_data.dof.use_dof = True
cam_data.dof.aperture_fstop = 14.0
cam_obj = bpy.data.objects.new("MacroCam", cam_data)
bpy.context.collection.objects.link(cam_obj)
scene.camera = cam_obj

cam_pos = Vector((0.036, -0.132, 0.092))
cam_target = Vector((0.002, 0.000, 0.008))
cam_obj.location = cam_pos
cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
focus_pt = Vector((0.004, 0.001, 0.010))
cam_data.dof.focus_distance = (focus_pt - cam_pos).length

blend_path = os.path.join(SCRIPT_DIR, "cover.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)

cover_path = os.path.join(SHOTS_DIR, "cover.jpg")
scene.render.filepath = cover_path
bpy.ops.render.render(write_still=True)

small_path = os.path.join(SHOTS_DIR, "cover-small.jpg")
subprocess.run(["sips", "-z", "600", "800", "-s", "format", "jpeg", "-s", "formatOptions", "90", cover_path, "--out", small_path], check=True)
print(f"Rendered {cover_path} and {small_path}")
