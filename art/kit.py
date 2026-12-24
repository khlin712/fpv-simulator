"""Shared helpers for the Blender model scripts.

Models are plain meshes whose material names say how a part looks. export()
writes them to one compact binary the simulator reads (js/kit.js).
Axes: x forward, y left, z up in Blender; x, up, -y in the simulator.
"""
import bpy, bmesh, json, math, os, random
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

# name: (colour in linear light, roughness, metalness, tint, glow)
# tint 1: the simulator multiplies in its own colour (car paint, cloth...)
LOOKS = {
    'paint': ((1, 1, 1), .30, 0, 1, 0),
    'paint2': ((.8, .8, .8), .32, 0, 0, 0),
    'glass': ((.012, .016, .02), .05, 0, 0, 0),
    'trim': ((.018, .018, .02), .55, 0, 0, 0),
    'gap': ((.004, .004, .005), .9, 0, 0, 0),
    'rubber': ((.014, .014, .015), .85, 0, 0, 0),
    'alloy': ((.62, .63, .65), .28, .9, 0, 0),
    'darkalloy': ((.06, .06, .065), .35, .8, 0, 0),
    'steel': ((.35, .35, .36), .45, .8, 0, 0),
    'chrome': ((.8, .8, .82), .1, 1, 0, 0),
    'carbon': ((.02, .021, .023), .35, .2, 0, 0),
    'lamp': ((.75, .77, .8), .08, .3, 0, .12),
    'led': ((1, 1, 1), .2, 0, 0, 1),
    'tail': ((.35, .008, .01), .15, 0, 0, .35),
    'amber': ((.7, .22, .02), .2, 0, 0, .1),
    'white': ((.75, .75, .73), .5, 0, 0, 0),
    'red': ((.55, .03, .025), .5, 0, 0, 0),
}


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name):
    m = bpy.data.materials.get(name)
    if not m:
        m = bpy.data.materials.new(name)
        hexa = name.partition('#')[2]
        flat = tuple((int(hexa[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)) if hexa else (.5, .5, .5)
        look = LOOKS.get(name.split('.')[0], (flat, .8, 0, 0, 0))
        m.diffuse_color = (*look[0], 1)
        m.roughness, m.metallic = look[1], look[2]
        m.use_nodes = True
        b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        c = (.03, .09, .45) if look[3] else look[0]
        b.inputs['Base Color'].default_value = (*c, 1)
        b.inputs['Roughness'].default_value = look[1]
        b.inputs['Metallic'].default_value = look[2]
        if look[4]:
            b.inputs['Emission Color'].default_value = (*c, 1)
            b.inputs['Emission Strength'].default_value = look[4]
    return m


def mesh(name, verts, faces, mats='paint', smooth=True):
    """mats: one name, or a list with one name per face."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    names = [mats] if isinstance(mats, str) else list(dict.fromkeys(mats))
    for n in names:
        me.materials.append(mat(n))
    if not isinstance(mats, str):
        me.polygons.foreach_set('material_index', [names.index(m) for m in mats])
    me.polygons.foreach_set('use_smooth', [smooth] * len(me.polygons))
    me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def apply(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    o.modifiers.clear()
    old = o.data
    o.data = me
    bpy.data.meshes.remove(old)
    return o


def mod(o, kind, **kw):
    m = o.modifiers.new(kind, kind)
    for k, v in kw.items():
        setattr(m, k, v)
    return o


def box(name, c, s, m='trim', bevel=0.0, seg=2, rot=None):
    x, y, z = (v / 2 for v in s)
    v = [(i * x, j * y, k * z) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    o = mesh(name, v, f, m, smooth=bevel > 0)
    if bevel:
        mod(o, 'BEVEL', width=bevel, segments=seg, limit_method='NONE', harden_normals=True)
        apply(o)
    M = Matrix.Translation(c)
    if rot is not None:
        M = M @ rot.to_4x4()
    o.data.transform(M)
    return o


def lathe(name, prof, n=24, m='trim', axis='z', c=(0, 0, 0), close=False):
    """Spin a list of (radius, height[, material]) around an axis."""
    v, f, mats = [], [], []
    k = len(prof)
    for i in range(n):
        a = i / n * math.tau
        for p in prof:
            v.append((p[0] * math.cos(a), p[0] * math.sin(a), p[1]))
    for i in range(n):
        for j in range(k if close else k - 1):
            a, b = i * k + j, i * k + (j + 1) % k
            c2, d = ((i + 1) % n) * k + (j + 1) % k, ((i + 1) % n) * k + j
            f.append((a, d, c2, b))
            mats.append(prof[j][2] if len(prof[j]) > 2 else m)
    o = mesh(name, v, f, mats)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bm.to_mesh(o.data)
    bm.free()
    R = {'z': Matrix(), 'y': Matrix.Rotation(-math.pi / 2, 4, 'X'), 'x': Matrix.Rotation(math.pi / 2, 4, 'Y')}[axis]
    o.data.transform(Matrix.Translation(c) @ R)
    return o


def tube(name, pts, r, m='trim', n=8, closed=False):
    """Round bar through a list of points."""
    pts = [Vector(p) for p in pts]
    v, f = [], []
    k = len(pts)
    side = None
    for i, p in enumerate(pts):
        a = pts[(i - 1) % k] if closed or i else p
        b = pts[(i + 1) % k] if closed or i < k - 1 else p
        t = (b - a).normalized()
        if side is None:
            side = t.cross(Vector((0, 0, 1)) if abs(t.z) < .9 else Vector((1, 0, 0))).normalized()
        side = (side - t * side.dot(t)).normalized()
        up = t.cross(side)
        rr = r[i] if isinstance(r, (list, tuple)) else r
        for j in range(n):
            q = j / n * math.tau
            v.append(p + side * math.cos(q) * rr + up * math.sin(q) * rr)
    for i in range(k if closed else k - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            c, d = ((i + 1) % k) * n + (j + 1) % n, ((i + 1) % k) * n + j
            f.append((a, b, c, d))
    if not closed:
        f.append(tuple(reversed(range(n))))
        f.append(tuple((k - 1) * n + j for j in range(n)))
    return mesh(name, v, f, m)


def tree(objs):
    """Ray casting target made of several objects."""
    v, f = [], []
    for o in objs:
        b = len(v)
        v += [x.co.copy() for x in o.data.vertices]
        f += [tuple(i + b for i in p.vertices) for p in o.data.polygons]
    return BVHTree.FromPolygons(v, f)


def project(bvh, p, d, far=6):
    d = Vector(d)
    hit = bvh.ray_cast(Vector(p) - d * far, d)
    return (hit[0], hit[1]) if hit[0] else (None, None)


def _frame(d):
    d = Vector(d).normalized()
    if abs(d.x) > .9:  # seen along x: across = y
        return lambda a, b: (0, a, b)
    if abs(d.y) > .9:  # seen from the side: across = x
        return lambda a, b: (a, 0, b)
    return lambda a, b: (a, b, 0)  # from above


def patch(name, bvh, quad, d, m, nx=8, ny=4, lift=.004, edge=None):
    """A panel that lies on the surface: a four-corner outline (bilinear) in
    the view along d, dropped onto the model."""
    at = _frame(d)
    a, b, c, e = [Vector(q) for q in quad]
    v, ok = [], []
    for j in range(ny + 1):
        for i in range(nx + 1):
            s, t = i / nx, j / ny
            q = a.lerp(b, s).lerp(e.lerp(c, s), t)
            p, n = project(bvh, at(q.x, q.y), d)
            if p is None:
                v.append(Vector((0, 0, 0)))
                ok.append(False)
            else:
                v.append(p + n * lift)
                ok.append(True)
    f = []
    for j in range(ny):
        for i in range(nx):
            k = j * (nx + 1) + i
            q = (k, k + 1, k + nx + 2, k + nx + 1)
            if all(ok[x] for x in q):
                f.append(q)
    o = mesh(name, v, f, m)
    o.data.validate()
    # face the viewer
    s = sum(p.normal.dot(Vector(d)) for p in o.data.polygons)
    if s > 0:
        o.data.flip_normals()
    return o


def line(name, bvh, pts, d, w=.006, m='gap', step=.05, lift=.0025):
    """A panel gap: a thin dark ribbon along a polyline on the surface."""
    at = _frame(d)
    d = Vector(d)
    P = []
    for a, b in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b)
        n = max(1, round((b - a).length / step))
        P += [a.lerp(b, i / n) for i in range(n)]
    P.append(Vector(pts[-1]))
    H = [project(bvh, at(p.x, p.y), d) for p in P]
    v, f = [], []
    prev = None
    for i, (p, n) in enumerate(H):
        if p is None:
            prev = None
            continue
        q = [h[0] for h in H[max(0, i - 1):i + 2] if h[0]]
        t = (q[-1] - q[0]).normalized() if len(q) > 1 else Vector((1, 0, 0))
        s = t.cross(n).normalized() * w / 2
        k = len(v)
        v += [p + s + n * lift, p - s + n * lift]
        if prev is not None and (p - prev).length < step * 4:
            f.append((k - 2, k - 1, k + 1, k))
        prev = p
    o = mesh(name, v, f, m)
    if sum(p.normal.dot(d) for p in o.data.polygons) > 0:
        o.data.flip_normals()
    return o


def join(name, objs):
    objs = [o for o in objs if o]
    names = []
    v, f, mi, sm = [], [], [], []
    uv = []
    for o in objs:
        b = len(v)
        me = o.data
        v += [tuple(o.matrix_world @ x.co) for x in me.vertices]
        ms = [m.name for m in me.materials]
        l = me.uv_layers.active
        for p in me.polygons:
            uv += [tuple(l.data[i].uv) if l else (0, 0) for i in p.loop_indices]
            f.append(tuple(i + b for i in p.vertices))
            n = ms[p.material_index] if ms else 'trim'
            if n not in names:
                names.append(n)
            mi.append(names.index(n))
            sm.append(p.use_smooth)
        bpy.data.objects.remove(o)
    out = mesh(name, v, f, 'trim')
    out.data.materials.clear()
    for n in names:
        out.data.materials.append(mat(n))
    out.data.polygons.foreach_set('material_index', mi)
    out.data.polygons.foreach_set('use_smooth', sm)
    if any(a or b for a, b in uv):
        out.data.uv_layers.new(name='uv').data.foreach_set('uv', [x for q in uv for x in q])
    out.data.update()
    return out


def mirror(o):
    """Copy across the centre plane (y = 0)."""
    c = o.copy()
    c.data = o.data.copy()
    bpy.context.scene.collection.objects.link(c)
    c.data.transform(Matrix.Scale(-1, 4, (0, 1, 0)))
    c.data.flip_normals()
    return c


def sharp(o, deg=35):
    o.data.set_sharp_from_angle(angle=math.radians(deg))
    return o


def lod(o, ratio, name):
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    bpy.context.scene.collection.objects.link(c)
    mod(c, 'DECIMATE', ratio=ratio, use_collapse_triangulate=True)
    apply(c)
    return c


def occlusion(o, others=(), rays=40, reach=1.2, ground=True):
    """Share of the sky each vertex sees, for soft shade in gaps and wells."""
    bvh = tree([o, *others])
    rnd = random.Random(3)
    dirs = []
    for i in range(rays):
        z = 1 - (i + .5) / rays
        a = i * 2.39996
        s = math.sqrt(1 - z * z)
        dirs.append(Vector((math.cos(a) * s, math.sin(a) * s, z)))
    out = np.ones(len(o.data.vertices), np.float32)
    for i, v in enumerate(o.data.vertices):
        n = v.normal
        q = Vector((0, 0, 1)).rotation_difference(n)
        p = v.co + n * .012
        seen = tot = 0
        for d in dirs:
            w = d.z
            r = q @ d
            tot += w
            if ground and r.z < 0 and p.z / -r.z < reach * .6:
                seen += w * .35
                continue
            h = bvh.ray_cast(p, r, reach)
            if h[0] is None:
                seen += w
            else:
                seen += w * (h[3] / reach) ** 1.5
        out[i] = seen / tot
    return out


PICTURED = ('fir', 'leaf', 'shrub', 'number')  # parts that carry picture coordinates


class Pack:
    def __init__(self):
        self.items = {}
        self.blobs = []
        self.size = 0

    def put(self, a):
        b = a.tobytes()
        b += b'\0' * (-len(b) % 4)
        at = self.size
        self.blobs.append(b)
        self.size += len(b)
        return [at, int(a.size)]

    def add(self, o, name=None, ao=None, colors=None):
        """One entry per object; 'look' parts share a vertex-coloured material,
        every other material name becomes its own part."""
        me = o.data
        me.calc_loop_triangles()
        nt = len(me.loop_triangles)
        loops = np.empty(nt * 3, np.int32)
        me.loop_triangles.foreach_get('loops', loops)
        vi = np.empty(nt * 3, np.int32)
        me.loop_triangles.foreach_get('vertices', vi)
        mi = np.empty(nt, np.int32)
        me.loop_triangles.foreach_get('material_index', mi)
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        nn = np.empty(len(me.loops) * 3, np.float32)
        me.corner_normals.foreach_get('vector', nn)
        nn = nn.reshape(-1, 3)[loops]
        p = co[vi]
        mats = [m.name for m in me.materials] or ['trim']
        uv = None
        if me.uv_layers:
            uv = np.empty(len(me.loops) * 2, np.float32)
            me.uv_layers.active.data.foreach_get('uv', uv)
            uv = uv.reshape(-1, 2)[loops]
        elif 'UVMap' in me.attributes:  # some scans keep it as a plain 3D attribute
            uv = np.empty(len(me.loops) * 3, np.float32)
            me.attributes['UVMap'].data.foreach_get('vector', uv)
            uv = uv.reshape(-1, 3)[loops, :2]
        shade = (ao if ao is not None else np.ones(len(me.vertices), np.float32))[vi]
        groups = {}
        for k, m in enumerate(mats):
            groups.setdefault('look' if m.split('.')[0] in LOOKS else m, []).append(k)
        lo, hi = co.min(0), co.max(0)
        span = np.maximum(hi - lo, 1e-6)
        parts = []
        for g, ks in groups.items():
            sel = np.repeat(np.isin(mi, ks), 3)
            if not sel.any():
                continue
            q = np.round((p[sel] - lo) / span * 65535).astype(np.uint16)
            n = nn[sel]
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
            n = np.round(n * 127).astype(np.int8)
            a = np.round(np.clip(shade[sel], 0, 1) * 255).astype(np.uint8)
            cols = np.zeros((len(q), 8), np.uint8)
            cols[:, 3] = a
            if g == 'look':
                km = np.repeat(mi, 3)[sel]
                for k in ks:
                    c, ro, me_, ti, gl = LOOKS[mats[k].split('.')[0]]
                    row = [round(math.sqrt(x) * 255) for x in c]
                    cols[km == k, 0:3] = row
                    cols[km == k, 4:8] = [round(x * 255) for x in (ro, me_, ti, gl)]
            rec = [q.view(np.uint8).reshape(len(q), -1), n.view(np.uint8), cols]
            if uv is not None and g in PICTURED:
                rec.append(np.round(np.clip(uv[sel], 0, 1) * 65535).astype(np.uint16).view(np.uint8).reshape(len(q), -1))
                print('uv range', name or o.name, uv[sel].min(0), uv[sel].max(0))
            full = np.concatenate(rec, 1)
            un, inv = np.unique(full, axis=0, return_inverse=True)
            inv = inv.reshape(-1)
            # order vertices by first use: compresses and caches better
            first = np.full(len(un), len(inv), np.int64)
            np.minimum.at(first, inv, np.arange(len(inv)))
            order = np.argsort(first)
            rank = np.empty_like(order)
            rank[order] = np.arange(len(order))
            un, idx = un[order], rank[inv]
            part = {'m': g, 'p': self.put(un[:, 0:6].copy().view(np.uint16)), 'n': self.put(un[:, 6:9].copy().view(np.int8)),
                    'c': self.put(un[:, 9:13].copy())}
            if g == 'look':
                part['s'] = self.put(un[:, 13:17].copy())
            if un.shape[1] > 17:
                part['uv'] = self.put(un[:, 17:21].copy().view(np.uint16))
            part['i'] = self.put(idx.astype(np.uint32 if len(un) > 65535 else np.uint16))
            part['wide'] = int(len(un) > 65535)
            parts.append(part)
        self.items[name or o.name] = {'lo': [round(float(x), 5) for x in lo], 'span': [round(float(x), 5) for x in span], 'parts': parts}
        print('packed', name or o.name, nt, 'tris', [x['m'] for x in parts], flush=True)

    def save(self, path):
        head = json.dumps(self.items, separators=(',', ':')).encode()
        head += b' ' * (-(len(head) + 8) % 4)
        with open(path, 'wb') as f:
            f.write(b'KIT1' + len(head).to_bytes(4, 'little') + head + b''.join(self.blobs))
        print('saved', path, round((self.size + len(head)) / 1e6, 2), 'MB')


def studio(path, objs=None, at=(5, -4.5, 2.2), to=(0, 0, .5), w=1000, h=560, lens=50, samples=24, sky=None):
    """Quick look at the models under a real sky."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = w, h
    if not sc.world:
        sc.world = bpy.data.worlds.new('w')
        sc.world.use_nodes = True
        nt = sc.world.node_tree
        env = nt.nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(sky)
        bg = next(n for n in nt.nodes if n.type == 'BACKGROUND')
        nt.links.new(env.outputs['Color'], bg.inputs['Color'])
        bg.inputs['Strength'].default_value = .7
        g = mesh('floor', [(-60, -60, 0), (60, -60, 0), (60, 60, 0), (-60, 60, 0)], [(0, 1, 2, 3)], 'floor')
    cam = bpy.data.objects.get('cam')
    if not cam:
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
        sc.collection.objects.link(cam)
        sc.camera = cam
    cam.data.lens = lens
    cam.location = at
    cam.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
