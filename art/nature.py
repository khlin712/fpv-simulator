"""Trees, shrubs and rocks. Scanned plants come from polyhaven.com (CC0)."""
import math, os, random
import numpy as np
from mathutils import Vector, Matrix, noise
from kit import *


def fetch(src, plant, names):
    p = f'{src}/{plant}/{plant}.blend'
    with bpy.data.libraries.load(p) as (a, b):
        b.objects = [n for n in a.objects if n in names]
    for o in b.objects:
        bpy.context.scene.collection.objects.link(o)
        o.location = (0, 0, 0)
        o.modifiers.clear()
    return [bpy.data.objects[n] for n in names]


def pixels(path, raw=True):
    i = bpy.data.images.load(path)
    if raw:
        i.colorspace_settings.name = 'Non-Color'
    a = np.empty(i.size[0] * i.size[1] * i.channels, np.float32)
    i.pixels.foreach_get(a)
    return a.reshape(i.size[1], i.size[0], i.channels)


def bleed(rgb, a, n=5):
    """Spread colour into the transparent part so edges and mip levels stay clean."""
    c, w = rgb * a[..., None], a.copy()
    out = rgb.copy()
    C, W = c, w
    levels = []
    while min(C.shape[:2]) > 2:
        levels.append((C, W))
        C = (C[::2, ::2] + C[1::2, ::2] + C[::2, 1::2] + C[1::2, 1::2]) / 4
        W = (W[::2, ::2] + W[1::2, ::2] + W[::2, 1::2] + W[1::2, 1::2]) / 4
    f = C / np.maximum(W, 1e-4)[..., None]
    for C, W in reversed(levels):
        f = f.repeat(2, 0).repeat(2, 1)
        k = np.clip(W * 4, 0, 1)[..., None]
        f = f * (1 - k) + C / np.maximum(W, 1e-4)[..., None] * k
    k = np.clip(a * 3, 0, 1)[..., None]
    return out * k + f * (1 - k)


def save_rgba(rgb, a, path, q=84):
    h, w = a.shape
    i = bpy.data.images.new('o', w, h, alpha=True)
    i.colorspace_settings.name = 'Non-Color'
    i.alpha_mode = 'CHANNEL_PACKED'
    i.pixels.foreach_set(np.clip(np.dstack([bleed(rgb, a), a]), 0, 1).astype(np.float32).ravel())
    i.filepath_raw = path
    i.file_format = 'WEBP'
    i.save(filepath=path, quality=q)
    print(os.path.basename(path), w, h, os.path.getsize(path) // 1024, 'kB', flush=True)


def unlit(o, alpha_is_mask=True):
    """Show plain colour only, for baking pictures of plants."""
    for m in o.data.materials:
        nt = m.node_tree
        b = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if not b or m.get('unlit'):
            continue
        m['unlit'] = True
        out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
        em = nt.nodes.new('ShaderNodeEmission')
        c = b.inputs['Base Color']
        if c.links:
            nt.links.new(c.links[0].from_socket, em.inputs['Color'])
        else:
            em.inputs['Color'].default_value = c.default_value
        end = em.outputs[0]
        a = b.inputs['Alpha']
        if a.links:
            tr, mx = nt.nodes.new('ShaderNodeBsdfTransparent'), nt.nodes.new('ShaderNodeMixShader')
            nt.links.new(a.links[0].from_socket, mx.inputs[0])
            nt.links.new(tr.outputs[0], mx.inputs[1])
            nt.links.new(em.outputs[0], mx.inputs[2])
            end = mx.outputs[0]
        nt.links.new(end, out.inputs['Surface'])


def picture(objs, w, h, width, at, rot=(math.pi / 2, 0, 0), samples=16):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    sc.cycles.transparent_max_bounces = 24
    sc.cycles.max_bounces = 0
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y = w, h
    for o in sc.objects:
        o.hide_render = o not in objs
    cam = bpy.data.objects.new('ortho', bpy.data.cameras.new('ortho'))
    sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = width if w >= h else width * h / w
    cam.location, cam.rotation_euler = at, rot
    sc.camera = cam
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    f = f'{bpy.app.tempdir}pic{random.random()}.png'
    sc.render.filepath = f
    bpy.ops.render.render(write_still=True)
    p = pixels(f)
    os.remove(f)
    return p[..., :3], p[..., 3]


def retag(o, table):
    for i, m in enumerate(o.data.materials):
        o.data.materials[i] = mat(next(v for k, v in table if k in m.name))


def round_normals(o, only, centre, flat=.45):
    """Foliage is lit like one soft volume, not like single cards."""
    me = o.data
    names = [m.name for m in me.materials]
    N = [tuple(n.vector) for n in me.corner_normals]
    for p in me.polygons:
        if names[p.material_index] != only:
            continue
        for l in p.loop_indices:
            c = me.vertices[me.loops[l].vertex_index].co - Vector(centre)
            c.z *= flat
            n = c.normalized() if c.length > .01 else Vector((0, 0, 1))
            n = (n + Vector((0, 0, .45)) + p.normal * .25 * (1 if p.normal.dot(n) > 0 else -1)).normalized()
            N[l] = tuple(n)
    me.normals_split_custom_set(N)


def canopy_shade(o, H, R):
    """Darker towards the trunk and the underside."""
    out = np.empty(len(o.data.vertices), np.float32)
    for i, v in enumerate(o.data.vertices):
        r = math.hypot(v.co.x, v.co.y)
        edge = R * max(.1, 1 - v.co.z / H)
        out[i] = .30 + .70 * min(1, (r / edge)) ** 1.1
    return out


def firs(pack, src, out):
    names = [f'fir_sapling_medium_{k}_LOD{l}' for k in 'abc' for l in (1, 2)]
    O = dict(zip(names, fetch(src, 'fir_sapling_medium', names)))
    t = f'{src}/fir_sapling_medium/textures/fir_sapling_medium_twigs_'
    save_rgba(pixels(t + 'diff_1k.png')[..., :3], pixels(t + 'alpha_1k.png')[..., 0], out + '/fir.webp')
    cards = []
    for k in 'abc':
        o = O[f'fir_sapling_medium_{k}_LOD2']
        co = np.array([v.co for v in o.data.vertices])
        H = co[:, 2].max()
        # clear stem below the crown, as in the simulator's trunk collider
        bm = bmesh.new()
        bm.from_mesh(o.data)
        kill = [f for f in bm.faces if f.calc_center_median().z < H * .16 and math.hypot(*f.calc_center_median().xy) > .22]
        bmesh.ops.delete(bm, geom=kill, context='FACES')
        # the scan is a thin young tree: a second, turned set of branches fills the crown
        extra = bmesh.ops.duplicate(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:])['geom']
        turn = Matrix.Rotation(1.9, 4, 'Z') @ Matrix.Diagonal((.94, .94, .965, 1))
        bmesh.ops.transform(bm, matrix=turn, verts=[g for g in extra if isinstance(g, bmesh.types.BMVert)])
        bm.to_mesh(o.data)
        bm.free()
        co = np.array([v.co for v in o.data.vertices])
        R = np.percentile(np.hypot(co[:, 0], co[:, 1]), 97)
        print('FIR', k, 'H', round(float(H), 2), 'R', round(float(R), 2), len(o.data.polygons))
        c = o.copy()
        c.data = o.data.copy()
        bpy.context.scene.collection.objects.link(c)
        unlit(c)
        W = 6.0
        for a in (0, math.pi / 2):
            c.rotation_euler = (0, 0, a)
            cards.append(picture([c], 256, 512, W, (0, -20, 4.62 + .0)))  # 6 m x 12 m? scaled below
        bpy.data.objects.remove(c)
        retag(o, [('branches', 'bark'), ('twigs', 'fir')])
        round_normals(o, 'fir', (0, 0, H * .35))
        pack.add(o, 'fir_' + k, canopy_shade(o, H, R))
        # middle distance: fewer, larger twigs
        m = o.copy()
        m.data = o.data.copy()
        bpy.context.scene.collection.objects.link(m)
        bm = bmesh.new()
        bm.from_mesh(m.data)
        rnd = random.Random(4)
        fi = [x.name for x in m.data.materials].index('fir')
        seen, isl = set(), []
        for f in bm.faces:
            if f in seen:
                continue
            st, g = [f], []
            seen.add(f)
            while st:
                q = st.pop()
                g.append(q)
                for e in q.edges:
                    for n in e.link_faces:
                        if n not in seen:
                            seen.add(n)
                            st.append(n)
            isl.append(g)
        kill = []
        for g in isl:
            size = sum(f.calc_area() for f in g)
            if g[0].material_index != fi:
                if max(v.co.z for f in g for v in f.verts) < H * .5 or size < .15:
                    kill += g
            elif rnd.random() < .60:
                kill += g
            else:
                vs = {v for f in g for v in f.verts}
                c0 = sum((v.co for v in vs), Vector()) / len(vs)
                for v in vs:
                    v.co = c0 + (v.co - c0) * 1.42
        bmesh.ops.delete(bm, geom=kill, context='FACES')
        bm.to_mesh(m.data)
        bm.free()
        s = lathe('stem', [(.13, 0), (.10, H * .4), (.02, H * .95)], 5, 'bark')
        m = join('m', [m, s]) if False else m
        round_normals(m, 'fir', (0, 0, H * .35))
        pack.add(m, f'fir_{k}m', canopy_shade(m, H, R))
        st = s
        pack.add(st, f'fir_{k}s')
    return cards


def leafy(pack, src, out):
    """A broadleaf tree: scanned trunk, crown of pictures of its real twigs."""
    names = [f'tree_small_02_leaves_{k}_LOD1' for k in 'abcd']
    twigs = fetch(src, 'tree_small_02', names)
    base = f'{src}/tree_small_02/textures/tree_small_02_leaves_'
    m = bpy.data.materials.new('plainleaf')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    N = lambda k: nt.nodes.new('ShaderNode' + k)
    col, alp, em, tr, mx, end = N('TexImage'), N('TexImage'), N('Emission'), N('BsdfTransparent'), N('MixShader'), N('OutputMaterial')
    col.image = bpy.data.images.load(base + 'diff_1k.png')
    alp.image = bpy.data.images.load(base + 'alpha_1k.png')
    alp.image.colorspace_settings.name = 'Non-Color'
    for a, b in ((col.outputs[0], em.inputs[0]), (alp.outputs[0], mx.inputs[0]), (tr.outputs[0], mx.inputs[1]), (em.outputs[0], mx.inputs[2]), (mx.outputs[0], end.inputs[0])):
        nt.links.new(a, b)
    for t in twigs:
        t.data.materials.clear()
        t.data.materials.append(m)
    # four pictures of dense sprays, laid out from its real leaf clusters
    tiles = []
    rnd = random.Random(12)
    for k in range(4):
        spray = []
        for i in range(44):
            t = twigs[rnd.randrange(3)].copy()
            bpy.context.scene.collection.objects.link(t)
            a = i * 2.39996 + k
            r = .30 * math.sqrt((i + .5) / 44) - .03
            t.location = (math.cos(a) * r, math.sin(a) * r, rnd.random() * .25 - r * .3)
            t.rotation_euler = ((rnd.random() - .5) * 1.0, (rnd.random() - .5) * 1.0, a - math.pi / 2 + (rnd.random() - .5) * 1.2)
            t.scale = [.62 + .3 * rnd.random()] * 3
            spray.append(t)
        tiles.append(picture(spray, 512, 512, 1.22, (0, 0, 5), (0, 0, 0), samples=12))
        for t in spray:
            bpy.data.objects.remove(t)
    A = np.vstack([np.hstack([tiles[0][0], tiles[1][0]]), np.hstack([tiles[2][0], tiles[3][0]])])
    M = np.vstack([np.hstack([tiles[0][1], tiles[1][1]]), np.hstack([tiles[2][1], tiles[3][1]])])
    print('leaf cover', M.mean())
    save_rgba(A, np.clip((M - .2) * 1.8, 0, 1), out + '/leaf.webp')
    made = []
    for ver, seed in (('a', 3), ('b', 8)):
        rnd = random.Random(seed)
        # crown: unit sphere at height 1 (scaled in the simulator)
        blobs = [(Vector((0, 0, .12)), .70)]
        for i in range(9):
            a = i * 2.4 + seed
            z = -.42 + .95 * i / 8
            r = .58 * math.sqrt(max(0, 1 - z * z * .9))
            blobs.append((Vector((math.cos(a) * r, math.sin(a) * r, z)), .36 + .10 * rnd.random()))
        for far, n in ((0, 230), (1, 64)):
            v, f, uv, nor, sh = [], [], [], [], []
            for i in range(n):
                c, br = blobs[(i * 7 + 3) % len(blobs)] if i % 5 else blobs[0]
                z = 1 - 2 * rnd.random()
                a = rnd.random() * math.tau
                s = math.sqrt(1 - z * z)
                d = Vector((math.cos(a) * s, math.sin(a) * s, z))
                p = c + d * br * (.75 + .25 * rnd.random())
                if p.length > .92:
                    p *= .92 / p.length
                size = (.25 if not far else .44) * (.8 + .4 * rnd.random())
                face = (d + Vector((rnd.random() - .5, rnd.random() - .5, rnd.random() - .5)) * 1.5).normalized()
                u = face.cross(Vector((0, 0, 1)) if abs(face.z) < .9 else Vector((1, 0, 0))).normalized()
                w = face.cross(u)
                roll = rnd.random() * math.tau
                u, w = u * math.cos(roll) + w * math.sin(roll), w * math.cos(roll) - u * math.sin(roll)
                tx, ty = (i % 2) * .5, (i // 2 % 2) * .5
                k = len(v)
                for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    q = p + u * size * sx + w * size * sy + face * (.05 if sx * sy > 0 else -.05)
                    v.append(q)
                    uv.append((tx + .25 + sx * .245, ty + .25 + sy * .245))
                    nor.append(((q - c).normalized() * .6 + q.normalized() + Vector((0, 0, .35))).normalized())
                    sh.append(min(1, .22 + .62 * min(1, p.length / .9) ** 1.6 + .22 * p.z))
                f.append((k, k + 1, k + 2, k + 3))
            o = mesh('crown', v, f, 'leaf')
            l = o.data.uv_layers.new(name='uv')
            for lp in o.data.loops:
                l.data[lp.index].uv = uv[lp.vertex_index]
            o.data.normals_split_custom_set_from_vertices(nor)
            pack.add(o, f'leaf_{ver}' + ('m' if far else ''), np.array(sh, np.float32))
            if not far:
                made.append(o)
        # limbs reaching into the crown (drawn with the trunk)
        parts = [tube('t', [(0, 0, -.02), (.012, 0, .25), (-.01, .012, .55), (.02, 0, .85), (.0, .01, 1.15)], [.034, .026, .022, .016, .008], 'bark', 9)]
        for i in range(8):
            a = i * 2.4 + seed
            z = .42 + .05 * i
            d = Vector((math.cos(a), math.sin(a), 0))
            parts.append(tube('b', [d * .01 + Vector((0, 0, z)), d * .11 + Vector((0, 0, z + .10)), d * .24 + Vector((0, 0, z + .17)), d * .36 + Vector((0, 0, z + .30))], [.013, .010, .007, .003], 'bark', 5))
        root = lathe('r', [(.075, -.02), (.05, .015), (.036, .06), (.031, .12)], 9, 'bark')
        t = join('limbs', parts + [root])
        pack.add(t, f'trunk_{ver}')
    return made


def shrubs(pack, src, out):
    names = [f'shrub_02_{k}_LOD2' for k in 'abc']
    t = f'{src}/shrub_02/textures/shrub_02_'
    save_rgba(pixels(t + 'diff_1k.jpg')[..., :3], pixels(t + 'alpha_1k.png')[..., 0], out + '/shrub.webp', 80)
    for k, o in zip('abc', fetch(src, 'shrub_02', names)):
        print('SHRUB', k, [round(x, 2) for x in o.dimensions], len(o.data.polygons))
        retag(o, [('', 'shrub')])
        round_normals(o, 'shrub', (0, 0, o.dimensions.z * .3), .8)
        pack.add(o, 'shrub_' + k, np.array([.35 + .65 * min(1, v.co.z / o.dimensions.z * 1.2) for v in o.data.vertices], np.float32))
        o.hide_render = True


def rocks(pack):
    """Boulders inside the unit sphere: broken faces, ledges, cracks."""
    for k in range(5):
        rnd = random.Random(40 + k)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=6, radius=1)
        o = bpy.context.object
        cuts = []
        for i in range(26):
            d = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, .75))).normalized()
            cuts.append((d, .70 + .22 * rnd.random()))
        off = Vector((rnd.random() * 50, rnd.random() * 50, 0))
        for v in o.data.vertices:
            d = v.co.normalized()
            r = .97
            for n, h in cuts:
                c = d.dot(n)
                if c > .05:
                    r = min(r, h / c)
            p = d * r
            # ledges that run round the rock, broken up by noise
            w = noise.noise(p * 1.7 + off)
            s = (p.z * 5.2 + 1.5 * w) % 1
            r += .030 * (min(1, s * 3.5) - .5) * (1 if p.z < .8 else .4)
            r += .035 * noise.fractal(p * 3 + off, .9, 2.1, 4)
            cell = noise.voronoi(p * 2.4 + off)[0]
            r -= .05 * max(0, 1 - (cell[1] - cell[0]) / .10)
            v.co = d * max(.45, min(.995, r))
        o.data.update()
        o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
        o.data.materials.append(mat('rock'))
        ao = None
        for name, ratio in ((f'rock_{k}', .055), (f'rock_{k}m', .009)):
            l = lod(o, ratio, name)
            src = o
            mod(l, 'DATA_TRANSFER', object=src, use_loop_data=True, data_types_loops={'CUSTOM_NORMAL'}, loop_mapping='POLYINTERP_NEAREST')
            apply(l)
            pack.add(l, name, occlusion(l, rays=40, reach=.7, ground=False))
            l.hide_render = True
        bpy.data.objects.remove(o)


def build(pack, src, out):
    cards = firs(pack, src, out)
    # far trees: pictures of each fir from two sides, side by side
    rgb = np.hstack([c[0] for c in cards])
    a = np.hstack([c[1] for c in cards])
    pad = 2048 - rgb.shape[1]
    leaf = leafy(pack, src, out)
    save_rgba(np.pad(rgb, ((0, 0), (0, pad), (0, 0))), np.clip(np.pad(a, ((0, 0), (0, pad))) * 1.3, 0, 1), out + '/fir_far.webp')
    shrubs(pack, src, out)
    rocks(pack)
