"""Buildings and everything that stands around the field.
Buildings are made for the exact sizes the simulator uses, so what you see is
what you can hit. x = east, y = north (the simulator's -z), front = -y."""
import math, random
from mathutils import Vector, Matrix
import kit
from kit import *
from cars import resample

kit.LOOKS.update({
    'wood': ((.20, .115, .06), .55, 0, 0, 0), 'darkwood': ((.075, .04, .022), .5, 0, 0, 0), 'galv': ((.42, .43, .44), .5, .6, 0, 0),
    'black': ((.015, .015, .017), .5, 0, 0, 0), 'grey': ((.22, .23, .24), .6, 0, 0, 0), 'cream': ((.62, .58, .49), .7, 0, 0, 0),
    'skin': ((.45, .24, .15), .6, 0, 0, 0), 'hair': ((.03, .018, .012), .7, 0, 0, 0), 'denim': ((.045, .075, .16), .8, 0, 0, 0),
    'khaki': ((.25, .20, .12), .8, 0, 0, 0), 'cloth': ((1, 1, 1), .85, 0, 1, 0), 'hay': ((.42, .30, .11), .95, 0, 0, 0), 'hay2': ((.30, .20, .07), .95, 0, 0, 0),
    'clay': ((.32, .11, .05), .8, 0, 0, 0), 'yellow': ((.62, .36, .02), .5, 0, 0, 0), 'orange': ((.72, .13, .01), .5, 0, 0, 0), 'blue': ((.03, .10, .32), .5, 0, 0, 0),
    'book1': ((.25, .05, .04), .7, 0, 0, 0), 'book2': ((.05, .12, .2), .7, 0, 0, 0), 'book3': ((.35, .28, .14), .7, 0, 0, 0), 'sofa': ((.09, .14, .22), .9, 0, 0, 0),
    'rug': ((.30, .05, .04), .95, 0, 0, 0), 'rug2': ((.55, .45, .32), .95, 0, 0, 0), 'bulb': ((1, .88, .62), .4, 0, 0, .8), 'sign': ((.55, .02, .02), .4, 0, 0, 0),
    'porcelain': ((.12, .06, .04), .15, 0, 0, 0), 'shade': ((.30, .33, .36), .7, 0, 0, 0),
})
Rz = lambda a: Matrix.Rotation(a, 3, 'Z')
Rx = lambda a: Matrix.Rotation(a, 3, 'X')
Ry = lambda a: Matrix.Rotation(a, 3, 'Y')


def slab(P, mats, name='slab'):
    """Quads given as corner lists."""
    v, f = [], []
    for q in P:
        k = len(v)
        v += q
        f.append(tuple(range(k, k + len(q))))
    return mesh(name, v, f, mats, False)


def wall(run, c, a0, a1, z0, z1, t, holes, m, inward=0):
    """Wall with openings. run 'x': along x at y = c, else along y at x = c."""
    out = []
    cuts = sorted({a0, a1, *[h[0] for h in holes], *[h[1] for h in holes]})
    for u0, u1 in zip(cuts, cuts[1:]):
        if u1 - u0 < 1e-4:
            continue
        mid = (u0 + u1) / 2
        hs = sorted((h for h in holes if h[0] < mid < h[1]), key=lambda h: h[2])
        z = z0
        spans = []
        for h in hs:
            spans.append((z, h[2]))
            z = h[3]
        spans.append((z, z1))
        for b, e in spans:
            if e - b < 1e-3:
                continue
            s = (u1 - u0, t, e - b) if run == 'x' else (t, u1 - u0, e - b)
            p = (mid, c, (b + e) / 2) if run == 'x' else (c, mid, (b + e) / 2)
            out.append(box('w', p, s, m))
    return out


def on(run, c, out, a, z, off):
    """Point beside a wall: a along it, off metres outside its face."""
    return Vector((a, c + out * off, z)) if run == 'x' else Vector((c + out * off, a, z))


def size(run, along, deep, high):
    return (along, deep, high) if run == 'x' else (deep, along, high)


def casing(run, c, out, h, m, sill=True):
    """Boards around an opening, all outside it."""
    a0, a1, z0, z1 = h
    P = []
    mid = (a0 + a1) / 2
    for a in (a0 - .05, a1 + .05):
        P.append(box('c', on(run, c, out, a, (z0 + z1) / 2, .012), size(run, .10, .055, z1 - z0), m, .008, 1))
    P.append(box('c', on(run, c, out, mid, z1 + .07, .02), size(run, a1 - a0 + .26, .075, .14), m, .01, 1))
    P.append(box('c', on(run, c, out, mid, z1 + .15, .035), size(run, a1 - a0 + .34, .11, .03), m, .008, 1))
    if sill:
        P.append(box('c', on(run, c, out, mid, z0 - .015, .05), size(run, a1 - a0 + .30, .17, .06), m, .012, 1))
    return P


def sash(run, c, out, h, side, m):
    """A window wing, open and folded back against the wall outside."""
    a0, a1, z0, z1 = h
    w = (a1 - a0) / 2 - .01
    H = z1 - z0 - .02
    P = [box('s', (w / 2, 0, z), (w, .035, .055), m) for z in (.0275, H / 2, H - .0275)]
    P += [box('s', (x, 0, H / 2), (.05, .035, H), m) for x in (.025, w - .025)]
    P.append(box('s', (w / 2, 0, H / 2), (w - .06, .008, H - .06), 'glass'))
    o = join('sash', P)
    hinge = on(run, c, out, a0 if side < 0 else a1, z0 + .01, .05)
    # local +x points away from the opening, tilted off the wall
    along = Vector((side, 0, 0)) if run == 'x' else Vector((0, side, 0))
    outw = Vector((0, out, 0)) if run == 'x' else Vector((out, 0, 0))
    x = (along * math.cos(.16) + outw * math.sin(.16)).normalized()
    z = Vector((0, 0, 1))
    y = z.cross(x)
    R = Matrix((x, y, z)).transposed()
    o.data.transform(Matrix.Translation(hinge) @ R.to_4x4())
    return o


def shutter(run, c, out, h, side, m):
    a0, a1, z0, z1 = h
    w = .46
    H = z1 - z0 + .04
    a = (a0 - .12 - w / 2) if side < 0 else (a1 + .12 + w / 2)
    P = []
    for d in (-1, 1):
        P.append(box('s', on(run, c, out, a + d * (w / 2 - .035), (z0 + z1) / 2, .03), size(run, .07, .04, H), m))
    for z in (z0 + .01, (z0 + z1) / 2, z1 - .01):
        P.append(box('s', on(run, c, out, a, z, .03), size(run, w, .04, .07), m))
    n = 11
    for i in range(n):
        z = z0 + .05 + (H - .12) * (i + .5) / n
        rot = Rx(.6 * out) if run == 'x' else Ry(-.6 * out)
        P.append(box('l', on(run, c, out, a, z, .026), size(run, w - .13, .012, .10), m, rot=rot))
    return P


def gable_roof(w, d, h, rh, kind, col, trim, over=.4, ribs=False):
    P = []
    hw = w / 2 + over
    hd = d / 2 + over
    n = Vector((rh, 0, hw)).normalized()  # normal of the +x slope
    up = .13
    m = f'{kind}#{col}'
    for s in (-1, 1):
        e, r = Vector((s * hw, 0, h)), Vector((0, 0, h + rh))
        nn = Vector((s * n.x, 0, n.z)) * up
        for y0, y1 in ((-hd, hd),):
            Y0, Y1 = Vector((0, y0, 0)), Vector((0, y1, 0))
            a, b, c, d2 = e + Y0, e + Y1, r + Y1, r + Y0
            top = [a + nn, b + nn, c + Vector((0, 0, up / n.z)), d2 + Vector((0, 0, up / n.z))]
            if s < 0:
                top.reverse()
            P.append(slab([top], m))
            und = [a, b, c, d2]
            if s > 0:
                und.reverse()
            P.append(slab([und], 'white' if trim == 'white' else trim))
        # barge boards and gutter
        L = (r - e).length
        mid = (e + r) / 2 + nn * .35
        ang = math.atan2(rh, hw)
        for y in (-hd, hd):
            P.append(box('barge', mid + Vector((0, y + .012 * (1 if y > 0 else -1), 0)), (L + .02, .035, .20), trim, rot=Ry(s * ang)))
        P.append(box('fascia', (s * (hw - .012), 0, h + .05), (.03, 2 * hd - .02, .17), trim))
        g = []
        for i in range(7):
            q = math.pi + math.pi * i / 6
            g.append((math.cos(q) * .065, math.sin(q) * .065))
        v = [(s * (hw + .07) + a, y, h + .10 + b) for y in (-hd, hd) for a, b in g]
        f = [(i, i + 1, i + 8, i + 7) for i in range(6)] + [(i + 7, i + 8, i + 1, i) for i in range(6)]
        P.append(mesh('gutter', v, [f_ for f_ in f[:6]], 'galv'))
        if ribs:
            k = int(2 * hd / .55)
            for i in range(k + 1):
                y = -hd + .04 + (2 * hd - .08) * i / k
                P.append(box('rib', (e + r) / 2 + nn * 1.15 + Vector((0, y, 0)), (L, .035, .045), m, rot=Ry(s * ang)))
    # ridge tiles
    top = h + rh + up / n.z
    if ribs:
        P.append(box('ridge', (0, 0, top + .01), (.34, 2 * hd, .03), m))
    else:
        k = int(2 * hd / .42)
        for i in range(k):
            y0 = -hd + 2 * hd * i / k
            y1 = y0 + 2 * hd / k + .035
            v = []
            for y, r in ((y0, .115), (y1, .135)):
                for j in range(7):
                    q = math.pi * j / 6
                    v.append((math.cos(q) * r, y, top - .055 + math.sin(q) * r))
            P.append(mesh('cap', v, [(j, j + 1, j + 8, j + 7) for j in range(6)], 'clay' if kind == 'tile' else 'shade'))
    for o in P:
        if o.name.startswith('cap'):
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(o.data)
            bm.free()
    return P


def downpipe(x, y, h, s):
    return tube('pipe', [(x + s * .47, y, h + .06), (x + s * .30, y, h - .16), (x + s * .07, y, h - .34), (x + s * .07, y, .22), (x + s * .20, y, .10)], .04, 'galv', 8)


def chimney(x, z0, z1):
    P = [box('ch', (x, 0, (z0 + z1) / 2), (.7, .7, z1 - z0), 'brick#d8c8bc'), box('ch', (x, 0, z1 - .22), (.80, .80, .09), 'brick#d8c8bc'), box('ch', (x, 0, z1 + .03), (.86, .86, .08), 'concrete#b9b4aa')]
    for s in (-.17, .17):
        P.append(lathe('pot', [(.10, z1 + .06), (.115, z1 + .10), (.085, z1 + .13), (.08, z1 + .36), (.10, z1 + .38), (.10, z1 + .42), (.065, z1 + .42), (.06, z1 + .30)], 12, 'clay', 'z', (x + s, 0, 0)))
    return P


STYLES = [  # wall, roof, trim, shutters or open wings, door
    ('plaster#e2d6bd', ('tile', 'e8dcd0'), 'white', 'blue', 'blue'),
    ('brick#ffffff', ('slate', '5b626b'), 'white', None, 'black'),
    ('siding#c9d3d6', ('slate', '4d545c'), 'white', 'black', 'red'),
    ('plaster#d8b48c', ('tile', 'd8cabe'), 'cream', None, 'wood'),
    ('siding#d9cfae', ('tile', 'c9b6a8'), 'white', 'shade', 'wood'),
    ('plaster#dcdcd6', ('slate', '6a5a50'), 'darkwood', 'darkwood', 'darkwood'),
]


def cottage(i, w, d, h):
    wm, (rk, rc), trim, wings, dm = STYLES[i % len(STYLES)]
    t = .22
    P = []
    ww = 1.4
    z0 = min(1.0, h - 1.6)
    z1 = z0 + 1.1
    door = (-w / 4 - .55, -w / 4 + .55, 0, 2.1)
    win = lambda a: (a - ww / 2, a + ww / 2, z0, z1)
    F, B = d / 2 - t / 2, d / 2 - t / 2
    front, back, side = [door, win(w / 4)], [win(-w / 4), win(w / 4)], [win(0)]
    P += wall('x', -F, -w / 2, w / 2, 0, h, t, front, wm)
    P += wall('x', B, -w / 2, w / 2, 0, h, t, back, wm)
    for s in (-1, 1):
        P += wall('y', s * (w / 2 - t / 2), -d / 2 + t, d / 2 - t, 0, h, t, side, wm)
    # plaster lining inside
    g = t + .015
    lin = 'plaster#e9e3d6'
    P += wall('x', -d / 2 + g, -w / 2 + t, w / 2 - t, 0, h, .03, front, lin)
    P += wall('x', d / 2 - g, -w / 2 + t, w / 2 - t, 0, h, .03, back, lin)
    for s in (-1, 1):
        P += wall('y', s * (w / 2 - g), -d / 2 + t, d / 2 - t, 0, h, .03, side, lin)
    # stone foot, corner boards
    for a0, a1 in ((-w / 2 - .035, door[0] - .10), (door[1] + .10, w / 2 + .035)):
        P.append(box('foot', ((a0 + a1) / 2, -d / 2 - .015, .17), (a1 - a0, .05, .38), 'rock#a9a498', .01, 1))
    P.append(box('foot', (0, d / 2 + .015, .17), (w + .07, .05, .38), 'rock#a9a498', .01, 1))
    for s in (-1, 1):
        P.append(box('foot', (s * (w / 2 + .015), 0, .17), (.05, d + .02, .38), 'rock#a9a498', .01, 1))
        if wm.startswith('siding'):
            for q in (-1, 1):
                P.append(box('corner', (s * (w / 2 - .045), q * (d / 2 + .012), h / 2 + .18), (.13, .035, h - .36), trim))
                P.append(box('corner', (s * (w / 2 + .012), q * (d / 2 - .045), h / 2 + .18), (.035, .13, h - .36), trim))
    # openings
    spots = [('x', -d / 2, -1, front[1])] + [('x', d / 2, 1, q) for q in back] + [('y', s * w / 2, s, side[0]) for s in (-1, 1)]
    for run, c, o, q in spots:
        P += casing(run, c, o, q, trim)
        for s in (-1, 1):
            if wings:
                P += shutter(run, c, o, q, s, wings)
            else:
                P.append(sash(run, c, o, q, s, trim))
    P += casing('x', -d / 2, -1, door, trim, sill=False)
    # door folded open against the wall inside, step, lantern
    dw = 1.04
    dx = door[0] - dw / 2 - .02
    dy = -d / 2 + t + .06
    leaf = [box('door', (dx, dy, 1.04), (dw, .045, 2.04), dm)]
    for zc, zh in ((.55, .75), (1.5, .85)):
        for s in (-1, 1):
            leaf.append(box('panel', (dx + s * .24, dy + .025, zc), (.36, .02, zh), dm, .012, 1))
    leaf.append(tube('knob', [(dx - .42, dy + .02, 1.0), (dx - .42, dy + .07, 1.0), (dx - .32, dy + .07, 1.0)], .011, 'chrome', 6))
    P += leaf
    P.append(box('step', (-w / 4, -d / 2 - .22, .05), (1.5, .44, .12), 'concrete#b5b0a6', .015, 1))
    lx = door[1] + .32
    P.append(box('lan', (lx, -d / 2 - .03, 1.95), (.07, .05, .16), 'black', .006, 1))
    P.append(tube('lan', [(lx, -d / 2 - .04, 2.02), (lx, -d / 2 - .13, 2.05), (lx, -d / 2 - .13, 1.99)], .008, 'black', 5))
    P.append(lathe('lan', [(0, 2.01, 'black'), (.07, 1.97, 'black'), (.055, 1.965, 'bulb'), (.042, 1.80, 'black'), (0, 1.79)], 6, 'black', 'z', (lx, -d / 2 - .13, 0)))
    # gable ends
    rh = min(w, d) * .45
    k = (w / 2) / (w / 2 + .4)
    zt = h + rh
    ze = h + rh * (1 - k)
    for s in (-1, 1):
        for q, mm in ((s * d / 2, wm),):
            tri = [Vector((-w / 2, q, h)), Vector((w / 2, q, h)), Vector((w / 2, q, ze)), Vector((0, q, zt)), Vector((-w / 2, q, ze))]
            if s > 0:
                tri.reverse()
            P.append(slab([tri], mm))
        vz = h + rh * .42
        P.append(lathe('vent', [(.30, .0), (.30, .06), (.22, .06), (.22, .02)], 20, trim, 'y', (0, s * (d / 2 + (0 if s > 0 else -.06)), vz)))
        for j in range(5):
            P.append(box('lv', (0, s * (d / 2 + .02), vz - .16 + j * .08), (.42 if 0 < j < 4 else .30, .03, .045), 'shade', rot=Rx(.5 * s)))
    P += gable_roof(w, d, h, rh, rk, rc, trim)
    for s in (-1, 1):
        P.append(downpipe(s * w / 2, -d / 2 + .10, h, s))
        P.append(downpipe(s * w / 2, d / 2 - .10, h, s))
    P += chimney(w * .25, h + .1, h + rh * .6 + .8)
    # ---- room
    P.append(box('floor', (0, 0, .015), (w - 2 * t - .02, d - 2 * t - .02, .03), 'planks#b98d5f'))
    P.append(box('ceil', (0, 0, h - .03), (w - 2 * t - .02, d - 2 * t - .02, .02), 'plaster#ece7dc'))
    n = int(w / 1.1)
    for j in range(n):
        x = -w / 2 + t + (w - 2 * t) * (j + .5) / n
        P.append(box('beam', (x, 0, h - .11), (.13, d - 2 * t, .15), 'darkwood', .012, 1))
    sk = [('x', d / 2 - t - .045, -w / 2 + t, w / 2 - t), ('x', -d / 2 + t + .045, door[1], w / 2 - t)]
    for run, c, a0, a1 in sk:
        P.append(box('sk', ((a0 + a1) / 2, c, .09), (a1 - a0, .03, .12), trim))
    P.append(box('rug', (0, -.4, .034), (2.2, 1.5, .012), 'rug'))
    P.append(box('rug', (0, -.4, .048), (1.9, 1.2, .012), 'rug2'))
    P.append(box('rug', (0, -.4, .062), (1.7, 1.0, .012), 'rug'))
    # table and chairs
    tx, ty = w * .18, .2
    P.append(box('top', (tx, ty, .73), (1.4, .8, .04), 'wood', .01, 2))
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('leg', (tx + sx * .62, ty + sy * .33, .355), (.06, .06, .71), 'wood', .006, 1))
    P.append(box('apron', (tx, ty, .67), (1.2, .62, .08), 'wood'))
    P.append(lathe('bowl', [(.05, .75), (.12, .78), (.15, .83), (.14, .83), (.10, .79), (0, .775)], 18, 'cream', 'z', (tx - .1, ty, 0)))
    for j in range(3):
        P.append(lathe('fruit', [(0, .78), (.03, .79), (.042, .825), (.03, .86), (0, .87)], 10, ('red', 'yellow', 'red')[j], 'z', (tx - .1 + .05 * math.cos(j * 2.1), ty + .05 * math.sin(j * 2.1), 0)))
    for s in (-1, 1):
        cy = ty + s * .42
        P.append(box('seat', (tx, cy, .45), (.42, .40, .035), 'wood', .01, 1))
        for sx in (-1, 1):
            P.append(box('l', (tx + sx * .18, cy + s * .17, .46), (.035, .035, .92), 'wood'))
            P.append(box('l', (tx + sx * .18, cy - s * .17, .22), (.035, .035, .44), 'wood'))
        for zz in (.62, .74, .88):
            P.append(box('l', (tx, cy + s * .175, zz), (.36, .02, .07), 'wood', .005, 1))
    # book shelf on the left wall
    sx, sy = -w / 2 + t + .25, d / 4
    for zz in (.03, .45, .87, 1.29, 1.77):
        P.append(box('sh', (sx, sy, zz), (.38, 1.17, .035), 'wood'))
    for s in (-1, 1):
        P.append(box('sh', (sx, sy + s * .59, .9), (.40, .03, 1.8), 'wood'))
    P.append(box('sh', (sx - .19, sy, .9), (.012, 1.2, 1.8), 'darkwood'))
    rnd = random.Random(i)
    for zz in (.05, .47, .89, 1.31):
        a = -.54
        while a < .45:
            bw = .025 + rnd.random() * .035
            bh = .20 + rnd.random() * .12
            if rnd.random() < .82:
                P.append(box('b', (sx + .02, sy + a + bw / 2, zz + bh / 2), (.20, bw - .003, bh), rnd.choice(('book1', 'book2', 'book3', 'cream', 'darkwood'))))
            a += bw
    # armchair in the corner
    ax, ay = w / 2 - t - .5, d / 2 - t - .5
    P.append(box('ch', (ax, ay, .27), (.86, .84, .22), 'sofa', .05, 3))
    P.append(box('ch', (ax, ay - .04, .43), (.58, .66, .14), 'sofa', .05, 3))
    P.append(box('ch', (ax, ay + .34, .66), (.80, .18, .56), 'sofa', .06, 3, Rx(-.12)))
    for s in (-1, 1):
        P.append(box('ch', (ax + s * .36, ay - .02, .44), (.15, .78, .28), 'sofa', .05, 3))
        P.append(box('ch', (ax + s * .34, ay - .34, .08), (.05, .05, .16), 'darkwood'))
    # lamp and pictures
    P.append(tube('cord', [(tx, ty, h - .04), (tx, ty, h - .75 if h > 4.4 else h - .45)], .006, 'black', 4))
    lz = h - .75 if h > 4.4 else h - .45
    P.append(lathe('lampshade', [(.03, lz), (.05, lz - .02), (.20, lz - .16), (.195, lz - .165), (.04, lz - .03)], 18, 'cream', 'z', (tx, ty, 0)))
    P.append(lathe('bulb', [(0, lz - .15), (.035, lz - .12), (.03, lz - .06), (0, lz - .05)], 10, 'bulb', 'z', (tx, ty, 0)))
    for a, col in ((-w * .02, 'book2'), (w * .0 + .55, 'rug2')):
        P.append(box('pic', (a, d / 2 - t - .045, 1.65), (.46, .025, .36), 'darkwood', .006, 1))
        P.append(box('pic', (a, d / 2 - t - .065, 1.65), (.38, .03, .28), col))
    return join(f'house_{i}', P)


def block(i, w, d, h, style):
    """A flat-roofed building with recessed windows on every floor."""
    wm, band, frame = [('plaster#cbbfa6', 'concrete#d2cabb', 'white'), ('brick#e8ddd4', 'concrete#c9c4b8', 'black'), ('plaster#c9a981', 'concrete#d8cfbd', 'white'), ('concrete#aaa69c', 'concrete#8f8c84', 'black')][style]
    n = max(1, round(h / 3.1))
    fh = h / n
    t, inset = .3, .17
    P = []
    P.append(box('core', (0, 0, h / 2), (w - 2 * t, d - 2 * t, h - .02), 'gap'))
    rnd = random.Random(i + 5)
    for run, c, o, L in (('x', -d / 2, -1, w), ('x', d / 2, 1, w), ('y', -w / 2, -1, d), ('y', w / 2, 1, d)):
        k = max(2, round(L / 2.35))
        holes = []
        ww = min(1.35, L / k * .58)
        for f in range(n):
            for j in range(k):
                a = -L / 2 + L * (j + .5) / k
                z = f * fh + fh * .30
                if f == 0 and run == 'x' and o < 0 and j == k // 2:
                    holes.append((a - .62, a + .62, 0.02, min(2.35, fh * .82), 'door'))
                else:
                    holes.append((a - ww / 2, a + ww / 2, z, f * fh + fh * .84, 'win'))
        a0, a1 = (-L / 2, L / 2) if run == 'x' else (-L / 2 + t, L / 2 - t)
        P += wall(run, c - o * t / 2, a0, a1, 0, h, t, holes, wm)
        for x0, x1, z0, z1, what in holes:
            mid, W, H = (x0 + x1) / 2, x1 - x0, z1 - z0
            at = lambda a, z, off: on(run, c, o, a, z, off)
            q = H * (.25 + .5 * rnd.random()) if what == 'win' and rnd.random() < .45 else 0  # how far the blind is down
            P.append(box('g', at(mid, (z0 + z1 - q) / 2, -inset - .02), size(run, W, .02, H - q), 'glass'))
            if q:
                P.append(box('blind', at(mid, z1 - q / 2, -inset - .02), size(run, W, .02, q), rnd.choice(('cream', 'white', 'shade'))))
            for a in (x0 + .03, x1 - .03):
                P.append(box('f', at(a, (z0 + z1) / 2, -inset + .01), size(run, .06, .06, H), frame))
            for z in (z0 + .03, z1 - .03):
                P.append(box('f', at(mid, z, -inset + .01), size(run, W, .06, .06), frame))
            if what == 'win':
                P.append(box('f', at(mid, (z0 + z1) / 2, -inset + .01), size(run, .045, .05, H), frame))
                P.append(box('f', at(mid, z0 + H * .68, -inset + .01), size(run, W, .05, .04), frame))
                P.append(box('sill', at(mid, z0 - .02, .03), size(run, W + .16, .22, .07), band))
            else:
                P.append(box('f', at(mid, z1 - .42, -inset + .01), size(run, W, .05, .05), frame))
                P.append(box('f', at(mid, (z0 + z1) / 2 - .2, -inset + .01), size(run, .07, .055, H - .4), frame))
                P.append(box('hood', at(mid, z1 + .12, .09), size(run, W + .5, .18, .08), 'grey', .01, 1))
        for f in range(1, n):
            P.append(box('band', on(run, c, o, 0, f * fh, .02), size(run, L + (.08 if run == 'x' else 0), .10, .16), band))
        P.append(box('plinth', on(run, c, o, 0, .22, .015) if run == 'y' or o > 0 else (-L / 4 - .36, c - .015, .22), size(run, L + .06, .05, .46) if run == 'y' or o > 0 else (L / 2 - .7, .05, .46), band))
        P.append(box('cornice', on(run, c, o, 0, h + .10, .05), size(run, L + (.32 if run == 'x' else .1), .24, .20), band, .02, 1))
        P.append(box('parapet', on(run, c, o, 0, h + .27, -.08), size(run, L if run == 'x' else L - .5, .22, .22), wm))
        P.append(box('coping', on(run, c, o, 0, h + .39, -.08), size(run, L + .08 if run == 'x' else L - .4, .30, .04), band))
    P.append(box('roof', (0, 0, h + .04), (w - .3, d - .3, .08), 'dirt#8d8a84'))
    for j in range(2):
        P.append(box('ac', (-w * .2 + j * w * .32, d * .12, h + .23), (.9, .7, .32), 'galv', .02, 1))
        P.append(lathe('fan', [(.26, h + .395), (.24, h + .40), (0, h + .397)], 20, 'black', 'z', (-w * .2 + j * w * .32, d * .12, 0)))
    for s in (-1, 1):
        P.append(tube('pipe', [(s * (w / 2 - .25), -d / 2 - .06, h), (s * (w / 2 - .25), -d / 2 - .06, .1)], .05, 'galv', 8))
    return join(f'block_{i}', P)


def barn(w=12, d=9, h=6):
    red, t = 'planks#a5402c', .2
    P = []
    hf = [(-1.9, 1.9, 0, 3.6)]
    win = lambda a, z: (a - .55, a + .55, z, z + 1.1)
    front = hf + [win(-4, 1.4), win(4, 1.4), (-.7, .7, 4.3, 5.7)]
    side = [win(a, 1.4) for a in (-3, 0, 3)]
    back = [win(a, 1.4) for a in (-4, -1.4, 1.4, 4)]
    P.append(box('core', (0, 0, h / 2), (w - .5, d - .5, h), 'gap'))
    P += wall('x', -d / 2 + t / 2, -w / 2, w / 2, 0, h, t, front, red)
    P += wall('x', d / 2 - t / 2, -w / 2, w / 2, 0, h, t, back, red)
    for s in (-1, 1):
        P += wall('y', s * (w / 2 - t / 2), -d / 2 + t, d / 2 - t, 0, h, t, side, red)
    for run, c, o, H in [('x', -d / 2, -1, q) for q in front[1:3]] + [('x', d / 2, 1, q) for q in back] + [('y', s * w / 2, s, q) for s in (-1, 1) for q in side]:
        P += casing(run, c, o, H, 'white')
        m = (H[0] + H[1]) / 2
        zm = (H[2] + H[3]) / 2
        P.append(box('g', on(run, c, o, m, zm, -.10), size(run, 1.1, .02, 1.1), 'glass'))
        P.append(box('g', on(run, c, o, m, zm, -.08), size(run, .04, .03, 1.1), 'white'))
        P.append(box('g', on(run, c, o, m, zm, -.08), size(run, 1.1, .03, .04), 'white'))
    # double doors with cross braces
    def leaf(cx, cz, lw, lh):
        y = -d / 2 - .02
        Q = [box('d', (cx, y + .05, cz), (lw, .05, lh), red)]
        for s in (-1, 1):
            Q.append(box('d', (cx + s * (lw / 2 - .07), y, cz), (.14, .05, lh), 'white'))
        for z in (cz - lh / 2 + .07, cz, cz + lh / 2 - .07):
            Q.append(box('d', (cx, y, z), (lw, .05, .14), 'white'))
        L = math.hypot(lw, lh / 2)
        for zc, s in ((cz - lh / 4, 1), (cz + lh / 4, -1)):
            Q.append(box('d', (cx, y, zc), (L - .16, .04, .12), 'white', rot=Ry(-s * math.atan2(lh / 2, lw))))
        return Q
    P += leaf(-.95, 1.8, 1.88, 3.56) + leaf(.95, 1.8, 1.88, 3.56) + leaf(0, 5.0, 1.38, 1.38)
    P.append(box('rail', (0, -d / 2 - .06, 3.86), (7.4, .06, .10), 'black'))
    P += casing('x', -d / 2, -1, front[0], 'white', False)
    for s in (-1, 1):
        for q in (-1, 1):
            P.append(box('corner', (s * (w / 2 - .06), q * (d / 2 + .012), h / 2), (.18, .035, h), 'white'))
            P.append(box('corner', (s * (w / 2 + .012), q * (d / 2 - .06), h / 2), (.035, .18, h), 'white'))
    rh = min(w, d) * .45
    ze = h + rh * (1 - (w / 2) / (w / 2 + .4))
    for s in (-1, 1):
        tri = [Vector((-w / 2, s * d / 2, h)), Vector((w / 2, s * d / 2, h)), Vector((w / 2, s * d / 2, ze)), Vector((0, s * d / 2, h + rh)), Vector((-w / 2, s * d / 2, ze))]
        if s > 0:
            tri.reverse()
        P.append(slab([tri], red))
        P.append(box('trim', (0, s * (d / 2 + .02), h), (w, .04, .16), 'white'))
        P += casing('x', s * d / 2, s, (-.4, .4, h + 1.0, h + 1.9), 'white')
        P.append(box('lv', (0, s * (d / 2 + .005), h + 1.45), (.8, .02, .9), 'shade'))
    P += gable_roof(w, d, h, rh, 'metal', '7f868c', 'white', ribs=True)
    return join('barn', P)


def shed(w=7, d=14, h=7):
    """Industrial hall: ribbed cladding, roller doors on the yard side (-x)."""
    P = [box('body', (0, 0, h / 2), (w, d, h), 'metal#b7bdc2')]
    for run, c, o, L in (('x', -d / 2, -1, w), ('x', d / 2, 1, w), ('y', -w / 2, -1, d), ('y', w / 2, 1, d)):
        n = int(L / .4)
        for j in range(n):
            a = -L / 2 + L * (j + .5) / n
            P.append(box('rib', on(run, c, o, a, h / 2 + .4, .012), size(run, .14, .05, h - .8), 'metal#b7bdc2'))
        P.append(box('base', on(run, c, o, 0, .4, .025), size(run, L + .06, .07, .8), 'concrete#a5a29a'))
        P.append(box('eave', on(run, c, o, 0, h - .15, .04), size(run, L + .1, .10, .34), 'blue'))
    P.append(box('roof', (0, 0, h + .2), (w + .4, d + .4, .4), 'metal#59616a'))
    for y, dw in ((-2, 4.0), (3.4, 3.0)):
        P.append(box('fr', (-w / 2 - .045, y, 2.3), (.10, dw + .3, 4.6), 'grey'))
        n = 26
        for j in range(n):
            P.append(box('sl', (-w / 2 - .10, y, 4.4 * (j + .5) / n), (.05, dw, 4.4 / n - .015), 'galv', .012, 1))
        P.append(box('hz', (-w / 2 - .11, y, .12), (.06, dw, .2), 'yellow'))
    for y in (-5.4, -4.6, 5.9):
        P.append(box('win', (-w / 2 - .04, y, 5.4), (.06, .7, .9), 'glass'))
        P.append(box('win', (-w / 2 - .035, y, 5.4), (.05, .82, 1.02), 'white'))
    P.append(box('dr', (-w / 2 - .05, -5.6, 1.1), (.08, 1.0, 2.2), 'blue', .01, 1))
    return join('shed', P)


def pit():
    """Pit building, 28 x 6 m, garages towards the front."""
    w, d, h = 28, 6, 4
    P = []
    wm = 'plaster#dfe1e2'
    k = 6
    holes = [(-12 + j * 4.6 - 1.7, -12 + j * 4.6 + 1.7, 0.0, 2.75) for j in range(k)]
    P += wall('x', -d / 2 + .15, -w / 2, w / 2, 0, h, .3, holes, wm)
    P.append(box('b', (0, d / 2 - .15, h / 2), (w, .3, h), wm))
    for s in (-1, 1):
        P.append(box('b', (s * (w / 2 - .15), 0, h / 2), (.3, d - .6, h), wm))
    P.append(box('fl', (0, 0, .02), (w - .6, d - .1, .04), 'concrete#9a9a98'))
    P.append(box('bk', (0, d / 2 - .4, h / 2), (w - .6, .1, h), 'plaster#c9cccd'))
    P.append(box('ce', (0, 0, 3.0), (w - .6, d - .6, .1), 'plaster#d8dadb'))
    rnd = random.Random(2)
    for j, q in enumerate(holes):
        m = (q[0] + q[1]) / 2
        if j < k - 1:
            P.append(box('dv', (m + 2.3, .3, 1.5), (.12, d - 1.2, 3), 'plaster#cfd2d3'))
        P.append(box('fr', (m, -d / 2 - .02, 2.81), (3.7, .10, .16), 'grey'))
        for s in (-1, 1):
            P.append(box('fr', (m + s * 1.74, -d / 2 - .02, 1.4), (.12, .10, 2.8), 'grey'))
        down = (0, .5, 0, 1, .25, 0)[j]
        n = max(2, round(24 * down))
        for i in range(n):
            P.append(box('sl', (m, -d / 2 + .10, 2.75 - (i + .5) * .115), (3.4, .035, .10), 'galv', .012, 1))
        if down < 1:
            P.append(box('tool', (m - .9, d / 2 - .75, .5), (1.3, .5, 1.0), ('red', 'blue', 'red', 'red', 'black', 'blue')[j], .02, 1))
            for z in (.25, .5, .75):
                P.append(box('dr', (m - .9, d / 2 - 1.01, z), (1.2, .02, .03), 'galv'))
            for i in range(3):
                P.append(lathe('ty', [(.20, 0), (.34, .02), (.35, .06), (.35, .20), (.34, .24), (.20, .26)], 18, 'rubber', 'z', (m + 1.0, d / 2 - .85, .03 + i * .27)))
            P.append(box('led', (m, 0, 2.92), (1.6, .12, .05), 'led'))
    P.append(box('sign', (0, -d / 2 - .06, 3.45), (w - .4, .10, .7), 'sign', .01, 1))
    for i in range(int(w / .7)):
        if i % 2 == 0:
            P.append(box('ck', (-w / 2 + .55 + i * .7, -d / 2 - .115, 3.86), (.70, .02, .10), 'white'))
    P.append(box('roof', (0, 0, h + .12), (w + .6, d + .6, .24), 'concrete#b9bbbb'))
    P.append(box('fas', (0, 0, h + .36), (w + .6, d + .6, .06), 'red'))
    for s in (-1, 1):
        P.append(tube('r', [(-w / 2 - .2, s * 3.2, h + .5), (w / 2 + .2, s * 3.2, h + .5)], .02, 'galv', 6))
    return join('pit', P)


# ------------------------------------------------------------------ small things
def lamp_post():
    P = [lathe('b', [(.17, 0), (.17, .04), (.12, .06), (.10, .30), (.075, .34), (.055, 5.6), (.05, 5.75)], 14, 'grey'),
         tube('arm', [(0, 0, 5.5), (0, -.05, 5.86), (0, -.45, 6.0), (0, -1.05, 6.0)], .035, 'grey', 8),
         box('head', (0, -1.40, 5.97), (.24, .72, .07), 'grey', .025, 2), box('lens', (0, -1.42, 5.93), (.18, .56, .02), 'bulb')]
    return join('lamp', P)


def power_pole():
    P = [lathe('p', [(.22, 0), (.20, 3), (.16, 10), (.0, 10.03)], 14, 'beam#8d7a66'), box('bar', (0, 0, 9.4), (.12, 3.2, .16), 'beam#7d6b58', .012, 1)]
    for s in (-1, 1):
        P.append(tube('br', [(.0, s * .02, 8.7), (.0, s * .95, 9.34)], .022, 'galv', 6))
    for y in (-1.4, 0, 1.4):
        z = 9.48
        P.append(lathe('ins', [(.02, z - .06), (.05, z), (.055, z + .02), (.03, z + .03), (.05, z + .045), (.03, z + .06), (.045, z + .075), (.02, z + .10), (0, z + .105)], 12, 'porcelain', 'z', (0, y, 0)))
    P.append(box('plate', (.21, 0, 1.8), (.01, .16, .22), 'yellow'))
    return sharp(join('pole', P), 40)


def windmill():
    t = lathe('t', [(1.75, 0, 'grey'), (1.75, .15, 'grey'), (1.60, .15), (1.48, 4), (1.31, 9), (1.13, 14), (.92, 19.9), (.98, 19.95), (.98, 20.05), (.5, 20.05)], 32, 'white')
    d = box('door', (0, -1.60, 1.35), (.8, .08, 2.0), 'grey', .02, 1)
    st = [box('s', (0, -1.75 - .25 * i, .28 - .1 * i), (1.0, .28, .06), 'galv') for i in range(3)]
    tower = sharp(join('tower', [t, d, *st]), 40)
    n = box('n', (0, .15, 20.6), (1.75, 3.6, 1.55), 'white', .35, 5)
    v = box('v', (0, 1.4, 21.5), (.9, .7, .25), 'grey', .04, 1)
    nac = join('nacelle', [n, v])
    # blade along +z, thin aerofoil that narrows and twists
    S = []
    prof = [(0, 0), (.06, .055), (.22, .085), (.45, .07), (.75, .03), (1, .003), (.75, -.012), (.45, -.03), (.22, -.04), (.06, -.03)]
    v = []
    Z = [.35, .8, 1.6, 2.6, 4, 6, 8, 9.6, 10.6, 11]
    C = [.34, .36, .80, 1.05, .92, .72, .54, .40, .26, .08]
    T = [.9, .9, .5, .32, .22, .13, .07, .03, 0, 0]
    for z, c, a in zip(Z, C, T):
        k = max(0, 1 - (z - .35) / 1.0)
        for i, (x, y) in enumerate(prof):
            q = i / len(prof) * math.tau
            px, py = (x - .3) * c, y * c * 1.6
            rx, ry = -math.cos(q) * .17, math.sin(q) * .17
            px, py = px * (1 - k) + rx * k, py * (1 - k) + ry * k
            v.append((px * math.cos(a) - py * math.sin(a), px * math.sin(a) + py * math.cos(a), z))
    n = len(prof)
    f = [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(Z) - 1) for j in range(n)] + [tuple((len(Z) - 1) * n + j for j in range(n))]
    b = mesh('blade', v, f, ['red' if Z[k // n] >= 8 and Z[k // n] < 9.6 else 'white' for k in range(len(f) - 1)] + ['white'])
    bm = bmesh.new()
    bm.from_mesh(b.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(b.data)
    bm.free()
    hub = lathe('hub', [(0, .75), (.25, .68), (.42, .45), (.50, .1), (.50, -.45)], 22, 'white', 'y')
    hub.data.transform(Matrix.Scale(-1, 4, (0, 1, 0)))
    hub.data.flip_normals()
    hub.name = 'hub'
    return tower, nac, b, hub


def hay():
    rnd = random.Random(1)
    prof = []
    P = [lathe('h', [(0, -.70, 'hay2'), (.30, -.69, 'hay'), (.32, -.70, 'hay2'), (.58, -.69, 'hay'), (.60, -.70, 'hay2'), (.84, -.68), (.90, -.62), (.90, .62), (.84, .68, 'hay2'), (.60, .70, 'hay'), (.58, .69, 'hay2'), (.32, .70, 'hay'), (.30, .69, 'hay2'), (0, .70)], 40, 'hay', 'x')]
    o = P[0]
    for v in o.data.vertices:
        v.co *= 1 + (rnd.random() - .5) * .025
    for x in (-.45, -.15, .15, .45):
        P.append(lathe('n', [(.895, x - .012), (.915, x), (.895, x + .012)], 32, 'cream', 'x'))
    return join('hay', P)


def boat():
    L = [(-1.75, .52, .10, .48), (-1.2, .66, .04, .46), (-.4, .74, .0, .46), (.4, .70, .0, .48), (1.1, .50, .03, .54), (1.6, .24, .10, .62), (1.95, .02, .28, .70)]
    P = []
    for inner in (0, 1):
        v, f = [], []
        g = .035 * inner
        for y, w, b, t in L:
            w = max(.01, w - g)
            b += g
            pts = [(0, b), (w * .55, b + .02), (w * .85, b + (t - b) * .35), (w * .97, b + (t - b) * .7), (w, t)]
            ring = [(-a, c) for a, c in reversed(pts[1:])] + pts
            v += [(a, y - (g if y > 1.8 else 0), c) for a, c in ring]
        n = 9
        for i in range(len(L) - 1):
            for j in range(n - 1):
                q = (i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j)
                f.append(q if inner else q[::-1])
        f.append(tuple(range(n))[::-1] if inner else tuple(range(n)))
        P.append(mesh('hull', v, f, [('wood' if inner else ('blue' if (k % 8) in (0, 7) and k < 48 else 'white')) for k in range(len(f))]))
    for s in (-1, 1):
        P.append(tube('gun', [(s * w, y, t + .01) for y, w, b, t in L], .028, 'wood', 8))
    for y in (-1.25, -.35, .65):
        wd = .60 if y < 0 else .58
        P.append(box('seat', (0, y, .34), (wd * 2, .26, .035), 'wood', .008, 1))
    for i in range(5):
        P.append(box('rib', (0, -1.3 + i * .5, .09), (.9, .04, .03), 'darkwood'))
    for s in (-1, 1):
        a = Vector((s * .25, .3, .46))
        b = Vector((s * 1.75, -.75, .10))
        P.append(tube('oar', [a, b], .02, 'wood', 7))
        P.append(box('blade', b + (b - a).normalized() * .22, (.52, .13, .015), 'wood', .005, 1, Rz(math.atan2(b.y - a.y, b.x - a.x)) @ Ry(.19 * 1)))
    return join('boat', P)


def tyres():
    P = []
    for i in range(3):
        z = .30 * i
        c = 'white' if i == 1 else 'rubber'
        P.append(lathe('t', [(.22, z + .05), (.24, z + .02), (.36, z + .01), (.41, z + .05), (.42, z + .10), (.42, z + .20), (.41, z + .25), (.36, z + .29), (.24, z + .28), (.22, z + .25)], 20, c))
        P.append(lathe('d', [(.22, z + .15), (0, z + .15)], 20, 'gap'))
    return join('tyres', P)


def person(k):
    """Spectators: 0 standing, 1 arms up, 2 sitting, 3 filming."""
    legs = 'denim' if k % 2 == 0 else 'khaki'
    P = []
    sit = k == 2
    hz = .47 if sit else .90
    if sit:
        for s in (-1, 1):
            P.append(tube('l', [(s * .09, 0, hz), (s * .11, -.42, hz + .02), (s * .11, -.45, .06)], [.085, .065, .045], legs, 8))
            P.append(box('f', (s * .11, -.52, .04), (.09, .25, .08), 'black', .025, 2))
    else:
        for s in (-1, 1):
            P.append(tube('l', [(s * .085, 0, hz + .02), (s * .10, .0, .48), (s * .105, .015, .06)], [.09, .065, .05], legs, 8))
            P.append(box('f', (s * .105, -.05, .04), (.09, .26, .08), 'black', .025, 2))
    prof = [(.0, -.04), (.13, -.03), (.16, .06), (.15, .20), (.175, .38), (.17, .48), (.10, .555), (.055, .58)]
    t = lathe('t', [(r, z + hz) for r, z in prof], 12, 'cloth')
    t.data.transform(Matrix.Diagonal((1.08, .68, 1, 1)))
    P.append(t)
    P.append(lathe('n', [(.05, hz + .56), (.048, hz + .64)], 8, 'skin'))
    P.append(lathe('h', [(0, hz + .60), (.06, hz + .625), (.088, hz + .70), (.092, hz + .76), (.07, hz + .83), (0, hz + .86)], 12, 'skin'))
    hr = lathe('hr', [(.090, hz + .775), (.100, hz + .80), (.078, hz + .855), (0, hz + .885)], 12, 'hair' if k != 3 else 'red')
    hr.data.transform(Matrix.Translation((0, .018, 0)))
    P.append(hr)
    sh = hz + .47
    for s in (-1, 1):
        A = {0: [(.20, 0, 0), (.25, .02, -.27), (.24, -.05, -.52)], 1: [(.19, 0, 0), (.30, -.04, .20), (.27, -.02, .48)],
             2: [(.20, 0, 0), (.25, -.05, -.25), (.14, -.27, -.36)], 3: [(.20, 0, 0), (.23, -.16, -.20), (.06, -.32, .16)]}[k]
        q = [Vector((s * a, b, sh + c)) for a, b, c in A]
        P.append(tube('a', [q[0], q[1]], [.058, .046], 'cloth', 7))
        P.append(tube('a', [q[1], q[2]], [.040, .034], 'skin', 7))
        P.append(lathe('hd', [(0, -.045), (.036, -.02), (.036, .03), (0, .055)], 7, 'skin', 'z', q[2]))
    if k == 3:
        P.append(box('cam', (0, -.36, sh + .20), (.16, .02, .08), 'black'))
    return sharp(join(f'person_{k}', P), 60)


def cone():
    P = [box('b', (0, 0, .02), (.36, .36, .04), 'black', .012, 1)]
    r = lambda z: .135 - .115 * (z - .04) / .5
    P.append(lathe('c', [(r(.04), .04), (r(.22), .22, 'white'), (r(.33), .33), (r(.40), .40, 'white'), (r(.46), .46), (r(.54), .54), (0, .545)], 18, 'cloth'))
    return join('cone', P)


def tent():
    """3 m folding tent; the cloth takes the team colour."""
    P = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            P.append(box('leg', (sx * 1.42, sy * 1.42, 1.15), (.045, .045, 2.3), 'galv'))
            P.append(box('ft', (sx * 1.42, sy * 1.42, .02), (.16, .16, .03), 'grey'))
    n = 6
    v, f = [], []
    top = Vector((0, 0, 3.35))
    for side in range(4):
        a = Matrix.Rotation(side * math.pi / 2, 3, 'Z')
        k = len(v)
        for j in range(n + 1):
            for i in range(n + 1):
                s, t = i / n * 2 - 1, j / n
                x = s * 1.52 * (1 - t)
                y = -1.52 * (1 - t)
                z = 2.28 + (3.35 - 2.28) * t - .10 * math.sin(math.pi * t) * (1 - s * s * .5)
                v.append(a @ Vector((x, y, z)))
        for j in range(n):
            for i in range(n):
                q = k + j * (n + 1) + i
                f.append((q, q + 1, q + n + 2, q + n + 1))
        # valance with a soft wave
        k = len(v)
        for i in range(13):
            s = i / 12 * 2 - 1
            for z in (2.28, 2.02 + .035 * math.cos(i * math.pi)):
                v.append(a @ Vector((s * 1.52, -1.525, z)))
        for i in range(12):
            q = k + i * 2
            f.append((q + 1, q + 3, q + 2, q))
    P.append(mesh('roof', v, f, 'cloth'))
    P.append(mesh('under', [Vector(p) - Vector((0, 0, .01)) for p in v], [q[::-1] for q in f], 'cloth'))
    P.append(box('table', (0, -.6, .74), (2.0, .7, .035), 'white', .01, 1))
    for sx in (-1, 1):
        P.append(tube('tl', [(sx * .85, -.86, .72), (sx * .85, -.34, .02)], .014, 'galv', 6))
        P.append(tube('tl', [(sx * .85, -.34, .72), (sx * .85, -.86, .02)], .014, 'galv', 6))
    P.append(box('case', (-.5, -.6, .84), (.5, .36, .17), 'black', .02, 2))
    P.append(box('mon', (.35, -.55, .93), (.42, .03, .27), 'black', .01, 1))
    P.append(box('scr', (.35, -.568, .93), (.38, .005, .23), 'lamp'))
    P.append(box('cool', (.9, .4, .22), (.6, .38, .42), 'blue', .03, 2))
    P.append(box('cool', (.9, .4, .45), (.62, .40, .06), 'white', .02, 2))
    return join('tent', P)


def flag():
    """Feather flag, 4.5 m."""
    P = [tube('p', [(0, 0, 0), (0, 0, 2.9), (.03, 0, 3.7), (.16, 0, 4.25), (.36, 0, 4.48), (.5, 0, 4.42)], [.022, .02, .014, .010, .007, .005], 'galv', 7),
         lathe('b', [(.24, 0), (.24, .03), (.04, .06), (.04, .12)], 14, 'black')]
    v, f = [], []
    n = 14
    for j in range(n + 1):
        t = j / n
        z = 1.05 + 3.35 * t
        x0 = 0 if z < 2.9 else .03 * ((z - 2.9) / .8) ** 2 + (max(0, z - 3.6) ** 2) * .30
        w = .66 * min(1, (1 - t) * 3.2 + .10) * (.75 + .25 * min(1, t * 6))
        for i in range(6):
            s = i / 5
            v.append((x0 + .01 + s * w, .055 * math.sin(s * 5 + t * 6) * s, z + .10 * s * (1 - t)))
    for j in range(n):
        for i in range(5):
            q = j * 6 + i
            f.append((q, q + 1, q + 7, q + 6))
    P.append(mesh('c', v, f, 'cloth'))
    P.append(mesh('c', [Vector(p) + Vector((0, .003, 0)) for p in v], [q[::-1] for q in f], 'cloth'))
    return join('flag', P)


def container():
    """20-foot container, 6.1 x 2.4 x 2.6 m, long side along x."""
    L, W, H = 6.1, 2.4, 2.6
    P = []
    m = 'paint'
    def ribbed(a0, a1, run, c, o):
        n = round((a1 - a0) / .28)
        v, f = [], []
        for i in range(n):
            s = (a1 - a0) / n
            b = a0 + i * s
            for a, dp in ((b, 0), (b + s * .28, 0), (b + s * .5, -.036), (b + s * .78, -.036)):
                for z in (.16, H - .12):
                    v.append(on(run, c, o, a, z, dp - .02))
        for z in (.16, H - .12):
            v.append(on(run, c, o, a1, z, -.02))
        for i in range(len(v) // 2 - 1):
            f.append((i * 2, i * 2 + 2, i * 2 + 3, i * 2 + 1))
        ob = mesh('rib', v, f, m, False)
        d = Vector((0, o, 0)) if run == 'x' else Vector((o, 0, 0))
        if sum(p.normal.dot(d) for p in ob.data.polygons) < 0:
            ob.data.flip_normals()
        return ob
    P.append(ribbed(-L / 2 + .1, L / 2 - .1, 'x', -W / 2, -1))
    P.append(ribbed(-L / 2 + .1, L / 2 - .1, 'x', W / 2, 1))
    P.append(ribbed(-W / 2 + .1, W / 2 - .1, 'y', -L / 2, -1))
    P.append(box('top', (0, 0, H - .04), (L - .06, W - .06, .05), m))
    P.append(box('in', (0, 0, H / 2), (L - .16, W - .16, H - .2), m))
    for s in (-1, 1):
        for z, hh in ((.08, .16), (H - .06, .12)):
            P.append(box('rail', (0, s * (W / 2 - .04), z), (L, .08, hh), m))
            P.append(box('rail', (s * (L / 2 - .04), 0, z), (.08, W, hh), m))
        for q in (-1, 1):
            P.append(box('post', (s * (L / 2 - .06), q * (W / 2 - .06), H / 2), (.12, .12, H), m))
            for z in (.06, H - .06):
                P.append(box('cast', (s * (L / 2 - .09), q * (W / 2 - .08), z), (.19, .17, .125), 'steel', .01, 1))
    # doors
    for s in (-1, 1):
        P.append(box('d', (L / 2 - .02, s * .56, H / 2), (.05, 1.08, H - .32), m, .01, 1))
        for z in (.65, 1.3, 1.95):
            P.append(box('d', (L / 2 + .008, s * .56, z), (.02, .92, .42), m, .008, 1))
        for y in (.24, .82):
            P.append(tube('bar', [(L / 2 + .035, s * y, .12), (L / 2 + .035, s * y, H - .10)], .017, 'steel', 6))
            P.append(box('h', (L / 2 + .055, s * (y + .12), 1.15), (.02, .28, .03), 'steel'))
    P.append(box('lbl', (L / 2 + .012, .56, 2.32), (.014, .7, .16), 'white'))
    o = join('container', P)
    return o


def crane():
    """Tower crane: 24 m mast, jib 31 m to -x."""
    P = []
    m = 'yellow'
    H = 24
    def truss(a, b, w, h, n, tri=False):
        a, b = Vector(a), Vector(b)
        t = (b - a) / n
        d = t.normalized()
        s = d.cross(Vector((0, 0, 1)) if abs(d.z) < .5 else Vector((1, 0, 0))).normalized()
        u = s.cross(d)
        C = [s * w + u * -h, s * -w + u * -h, u * h] if tri else [s * w + u * w, s * -w + u * w, s * -w - u * w, s * w - u * w]
        out = [box_bar(a + c, b + c, .10) for c in C]
        for i in range(n):
            p, q = a + t * i, a + t * (i + 1)
            for j in range(len(C)):
                c, e = C[j], C[(j + 1) % len(C)]
                out.append(box_bar(p + c, (q + e) if i % 2 else (q + e), .05))
                out.append(box_bar(q + c, q + e, .05))
        return out
    def box_bar(a, b, t):
        d = (b - a)
        q = Vector((1, 0, 0)).rotation_difference(d.normalized()).to_matrix()
        return box('b', (a + b) / 2, (d.length, t, t), m, rot=q)
    P += truss((0, 0, 0), (0, 0, H), .8, .8, 12)
    P += truss((-.8, 0, H + .4), (-31, 0, H + .4), .55, .5, 20, True)
    P += truss((.8, 0, H + .4), (6.5, 0, H + .4), .55, .5, 4, True)
    P += truss((0, 0, H + .3), (0, 0, H + 4.2), .35, .35, 3)
    for x in (-24, -12, 5.5):
        P.append(tube('tie', [(0, 0, H + 4.2), (x, 0, H + .9)], .03, 'steel', 5))
    P.append(box('cw', (4.8, 0, H - .75), (2.6, 1.5, 1.5), 'concrete#8f8c86', .03, 1))
    P.append(box('cab', (-1.0, -1.15, H - .5), (1.5, 1.1, 1.7), 'white', .06, 2))
    P.append(box('cg', (-1.45, -1.16, H - .35), (.65, 1.14, 1.0), 'glass', .03, 1))
    P.append(box('base', (0, 0, .15), (3.2, 3.2, .3), 'concrete#a5a29a', .03, 1))
    P.append(box('tro', (-10, 0, H - .25), (1.0, 1.0, .22), 'grey', .03, 1))
    for y in (-.12, .12):
        P.append(tube('cab', [(-10, y, H - .3), (-10, y, 6.6)], .018, 'black', 4))
    P.append(box('blk', (-10, 0, 6.35), (.34, .42, .52), 'yellow', .05, 2))
    P.append(tube('hook', [(-10, 0, 6.1), (-10, 0, 5.92), (-9.88, 0, 5.80), (-9.98, 0, 5.68), (-10.12, 0, 5.78)], .035, 'steel', 7))
    return join('crane', P)


def floodlight():
    P = [lathe('p', [(.26, 0), (.26, .05), (.16, .07), (.14, 6), (.09, 14.2)], 14, 'galv'), box('bar', (0, 0, 14.1), (2.4, .10, .10), 'galv')]
    for z in (13.95, 14.55):
        for x in (-.85, -.28, .28, .85):
            P.append(box('l', (x, -.10, z), (.46, .20, .40), 'grey', .03, 1, Rx(-.35)))
            P.append(box('l', (x, -.205, z - .04), (.38, .02, .32), 'lamp', rot=Rx(-.35)))
    P.append(box('bar', (0, 0, 14.65), (2.4, .08, .08), 'galv'))
    for s in (-1, 1):
        P.append(box('v', (s * 1.1, 0, 14.35), (.07, .07, .7), 'galv'))
    return join('flood', P)


def drum():
    prof = [(0, .015, 'grey'), (.27, .015), (.28, 0), (.295, .02)]
    for z in (.30, .60):
        prof += [(.292, z - .03), (.302, z), (.292, z + .03)]
    prof += [(.295, .87), (.28, .89), (.27, .87), (0, .87)]
    return join('drum', [lathe('d', prof, 24, 'paint'), lathe('c', [(.03, .89), (0, .89)], 8, 'steel', 'z', (.15, .05, 0))])


def pallet():
    P = []
    for y in (-.44, 0, .44):
        P.append(box('b', (0, y, .06), (1.2, .10, .09), 'beam#b89568'))
    for i in range(6):
        P.append(box('t', (-.53 + i * .212, 0, .125), (.14, 1.0, .022), 'beam#c4a276'))
    for i in range(3):
        P.append(box('t', (-.53 + i * .53, 0, .01), (.12, 1.0, .02), 'beam#a98a60'))
    return join('pallet', P)


def seat():
    P = [box('s', (0, 0, .42), (.44, .40, .04), 'paint', .018, 2), box('b', (0, .20, .64), (.44, .04, .40), 'paint', .018, 2, Rx(-.15)), box('l', (0, .05, .2), (.05, .30, .40), 'grey')]
    return join('seat', P)


def fountain():
    P = [lathe('f', [(2.2, 0), (2.2, .10), (2.10, .13), (2.06, .50), (2.20, .54), (2.22, .60), (1.90, .60), (1.88, .30), (.30, .30)], 40, 'concrete#d6d0c2'),
         lathe('c', [(.30, .3), (.22, .5), (.14, .62), (.12, 1.05), (.20, 1.14), (.75, 1.28), (.80, 1.34), (.74, 1.36), (.16, 1.26), (.10, 1.34), (.07, 1.62), (.13, 1.70), (.09, 1.78), (0, 1.80)], 28, 'concrete#e0dbcf')]
    return sharp(join('fountain', P), 50)


def gantry(w=15.6):
    """Start gantry over the race track: truss with a banner. Along x."""
    P = []
    for s in (-1, 1):
        for a, b in ((-.17, -.17), (.17, -.17), (-.17, .17), (.17, .17)):
            P.append(tube('p', [(s * (w / 2 - .2) + a, b, 0), (s * (w / 2 - .2) + a, b, 6.9)], .03, 'galv', 6))
        for i in range(14):
            z = i * .5
            k = 1 if i % 2 else -1
            for b in (-.17, .17):
                P.append(tube('d', [(s * (w / 2 - .2) - .17 * k, b, z), (s * (w / 2 - .2) + .17 * k, b, z + .5)], .014, 'galv', 4))
        P.append(box('ft', (s * (w / 2 - .2), 0, .08), (1.0, 1.2, .16), 'concrete#b5b2ab', .02, 1))
    for b in (-.17, .17):
        for z in (5.92, 6.88):
            P.append(tube('h', [(-w / 2, b, z), (w / 2, b, z)], .03, 'galv', 6))
    P.append(box('ban', (0, 0, 6.4), (w - .9, .24, .92), 'sign', .01, 1))
    for s in (-1, 1):
        for i in range(24):
            for j in range(2):
                if (i + j) % 2:
                    P.append(box('ck', (-w / 2 + .75 + (w - 1.5) * (i + .5) / 24, s * .14, 6.03 + j * .16), ((w - 1.5) / 24, .01, .16), 'white'))
        for i in range(5):
            P.append(lathe('lt', [(0, 0), (.10, .0), (.11, .03)], 12, 'lamp', 'y', (-1.0 + i * .5, s * .15, 5.75)))
    P.append(box('lb', (0, 0, 5.75), (2.6, .26, .30), 'black', .02, 1))
    return join('gantry', P)


PLAN = {
    'block': [(8.0837, 12.4386, 9.4087, 2), (6.0091, 12.5403, 4.1135, 0), (9.1726, 11.3675, 7.6619, 1), (8.7109, 11.8113, 6.5305, 0), (9.6653, 12.1280, 8.9177, 3)],
    'house': [(7.6574, 6.4913, 5.3647), (8.0455, 7.1213, 4.2364), (9.7280, 7.6000, 5.0802), (9.6807, 6.2685, 4.1530), (7.2340, 7.2494, 5.5312), (9.6252, 6.4650, 4.7561),
              (9.4049, 6.5450, 5.5858), (8.8078, 7.7997, 4.2156), (9.0656, 6.5190, 5.8484), (7.4167, 6.5250, 5.9551), (8.7834, 6.9706, 4.7881), (8.3461, 7.5752, 5.2790)],
}


def build(pack):
    for i, s in enumerate(PLAN['house']):
        pack.add(cottage(i, *s))
    for i, s in enumerate(PLAN['block']):
        pack.add(block(i, *s))
    for f in (barn, shed, pit):
        pack.add(f())
    for o in windmill():
        pack.add(o)
    for f, shade in ((lamp_post, 0), (power_pole, 0), (hay, 1), (boat, 1), (tyres, 1), (cone, 0), (tent, 0), (flag, 0), (container, 0), (crane, 0), (floodlight, 0), (drum, 0), (pallet, 1), (seat, 0), (fountain, 1), (gantry, 0)):
        o = f()
        pack.add(o, None, occlusion(o, rays=24, reach=.5) if shade else None)
    for k in range(4):
        o = person(k)
        pack.add(o, None, occlusion(o, rays=24, reach=.4))
        l = lod(o, .22, f'person_{k}m')
        pack.add(l)
