"""Road cars and the GT race car."""
import math
import numpy as np
from mathutils import Vector, Matrix
from kit import *
import kit

LOOKS['accent'] = ((1, 1, 1), .3, 0, .5, 0)
LOOKS['rubber'] = ((.030, .030, .031), .82, 0, 0, 0)
LOOKS['ringed'] = ((.62, .47, .05), .7, 0, 0, 0)


def curve(xs, ys, sigma=.09):
    """Smooth function through (roughly) the given points; xs may descend."""
    o = np.argsort(xs)
    xs, ys = np.array(xs, float)[o], np.array(ys, float)[o]
    g = np.linspace(xs[0] - .6, xs[-1] + .6, 1600)
    s = (g[1] - g[0])
    # straight continuation past both ends keeps the ends where they are
    y = np.interp(g, xs, ys)
    y = np.where(g < xs[0], ys[0] + (g - xs[0]) * (ys[1] - ys[0]) / (xs[1] - xs[0]), y)
    y = np.where(g > xs[-1], ys[-1] + (g - xs[-1]) * (ys[-1] - ys[-2]) / (xs[-1] - xs[-2]), y)
    k = np.arange(-int(3 * sigma / s), int(3 * sigma / s) + 1) * s
    w = np.exp(-k * k / (2 * sigma * sigma))
    y = np.convolve(np.pad(y, len(k) // 2, mode='edge'), w / w.sum(), 'valid')
    return lambda x: float(np.interp(x, g, y))


def bspline(P, n):
    """Quadratic B-spline through a control polygon (clamped ends)."""
    P = np.array(P, float)
    m = len(P)
    mids = [P[0]] + [(P[i] + P[i + 1]) / 2 for i in range(1, m - 2)] + [P[-1]]
    out = []
    segs = m - 2
    for s in range(segs):
        a, b, c = mids[s], P[s + 1], mids[s + 1]
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append((1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c)
    out.append(P[-1])
    return np.array(out)


def loft(name, xs, section, m='paint', cap=True):
    """Sections are half profiles (y, z), centre bottom to centre top."""
    rows = [section(x) for x in xs]
    k = len(rows[0])
    ring = 2 * k - 2
    v = []
    for x, r in zip(xs, rows):
        dx = [q[2] if len(q) > 2 else 0 for q in r]
        v += [(x + d, y, z) for (y, z, *_), d in zip(r, dx)]
        v += [(x + d, -y, z) for (y, z, *_), d in zip(r[-2:0:-1], dx[-2:0:-1])]
    f = []
    for i in range(len(xs) - 1):
        for j in range(ring):
            a, b = i * ring + j, i * ring + (j + 1) % ring
            f.append((a, b, b + ring, a + ring))
    if cap:
        for i, flip in ((0, True), (len(xs) - 1, False)):
            b = i * ring
            for j in range(k - 1):
                L0, L1 = b + j, b + j + 1
                R0 = b + (ring - j) % ring
                R1 = b + (ring - j - 1) % ring
                q = [L0, L1, R1, R0]
                q = list(dict.fromkeys(q))
                f.append(tuple(reversed(q)) if flip else tuple(q))
    o = mesh(name, v, f, m)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    return o


def resample(P, n):
    P = [Vector(p) for p in P]
    d = [0]
    for a, b in zip(P, P[1:]):
        d.append(d[-1] + (b - a).length)
    out = []
    for i in range(n + 1):
        t = d[-1] * i / n
        k = next((k for k in range(len(d) - 1) if t <= d[k + 1] + 1e-9), len(d) - 2)
        out.append(P[k].lerp(P[k + 1], (t - d[k]) / max(d[k + 1] - d[k], 1e-9)))
    return out


def sheet(name, bvh, low, top, d, m, nx=12, ny=5, lift=.004, uv=False, rim=0):
    """A panel between two outlines, laid on the surface along d."""
    at = kit._frame(d)
    d = Vector(d)
    A, B = resample(low, nx), resample(top, nx)
    if rim:
        c = sum((p for p in A + B), Vector((0, 0))) / (len(A) + len(B))
        grow = lambda p: p + (p - c).normalized() * rim
        A, B = [grow(p) for p in A], [grow(p) for p in B]
    v, ok, tex = [], [], []
    for j in range(ny + 1):
        for i in range(nx + 1):
            q = A[i].lerp(B[i], j / ny)
            p, n = project(bvh, at(q.x, q.y), d)
            ok.append(p is not None)
            v.append(p + n * lift if p else Vector((0, 0, -9)))
            tex.append((i / nx, j / ny))
    f = []
    for j in range(ny):
        for i in range(nx):
            k = j * (nx + 1) + i
            q = (k, k + 1, k + nx + 2, k + nx + 1)
            if all(ok[x] for x in q) and max((v[q[0]] - v[x]).length for x in q) < .5:
                f.append(q)
    o = mesh(name, v, f, m)
    if uv:
        l = o.data.uv_layers.new(name='uv')
        for lp in o.data.loops:
            l.data[lp.index].uv = tex[lp.vertex_index]
    if sum(p.normal.dot(d) for p in o.data.polygons) > 0:
        o.data.flip_normals()
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[x for x in bm.verts if not x.link_faces], context='VERTS')
    bm.to_mesh(o.data)
    bm.free()
    return o


def facing(o, way):
    """Turn the faces so that they look the way they should: way(centre) gives it for some of them."""
    score = 0
    for p in o.data.polygons:
        d = way(p.center)
        if d is not None:
            score += p.normal.dot(d) * p.area
    if score < 0:
        o.data.flip_normals()
    return o


def wheel(name, r, w, rim, style):
    """Outer face towards +y; spins around y."""
    h = w / 2
    slick = style == 'race'
    # outer bead, side wall (with a coloured ring on racing tyres), round shoulder, tread, and back
    side = [(rim - .008, h - .03), (rim + .012, h - .010)]
    if slick:
        a0, a1 = rim + (r - rim) * .42, rim + (r - rim) * .60
        side += [(a0, h - .001, 'ringed'), (a1, h - .001)]
    else:
        side += [((rim + r) / 2, h)]
    R = min(.045, (r - rim) * .4)
    side += [(r - R + R * math.sin(t), h - R - .004 + R * math.cos(t)) for t in np.linspace(.35, math.pi / 2, 5)]
    tread = [] if slick else [(r, w / 6 + .005), (r - .007, w / 6 + .003), (r - .007, w / 6 - .003), (r, w / 6 - .005)]
    back = [(q[0], -q[1]) for q in reversed(side)]
    mid = tread + [(q[0], -q[1]) for q in reversed(tread)]
    tyre = facing(lathe('tyre', side + mid + back, 48, 'rubber', 'y'), lambda c: Vector((c.x, 0, c.z)) if math.hypot(c.x, c.z) > r - .02 else None)
    a = 'darkalloy' if style == 'race' else 'alloy'
    barrel = lathe('barrel', [(rim - .012, -h + .03), (rim - .03, 0), (rim - .026, h - .06), (rim - .02, h - .03), (rim + .004, h - .014), (rim + .004, h - .03)], 40, a, 'y')
    facing(barrel, lambda c: Vector((-c.x, 0, -c.z)) if abs(c.y) < h - .07 else None)
    disc = lathe('disc', [(.02, h - .10, 'steel'), (rim * .72, h - .10, 'steel'), (rim * .72, h - .125, 'steel'), (.02, h - .125)], 28, 'steel', 'y')
    hub = lathe('hub', [(0, h - .028, 'trim'), (.028, h - .028, 'trim'), (.034, h - .034), (.062, h - .046), (.075, h - .09)], 20, a, 'y')
    facing(disc, lambda c: Vector((0, 1, 0)) if c.y > h - .102 else None)
    facing(hub, lambda c: Vector((0, 1, 0)))
    parts = [tyre, barrel, disc, hub]
    n = 10 if style == 'race' else 5
    for i in range(n):
        t = i / n * math.tau
        for off in ((0,) if style == 'race' else (-.17, .17)):
            # each spoke is a tapered bar that sweeps out to the rim
            v = []
            for rr, hw, y in ((.045, .017, h - .045), (rim * .55, .0125, h - .040), (rim - .014, .015, h - .030)):
                q = t + off * (rr / rim) ** .5
                c, s = math.cos(q), math.sin(q)
                for sx, dy in ((-1, -.03), (-.65, 0), (.65, 0), (1, -.03)):
                    v.append((c * rr - s * hw * sx, y + dy, s * rr + c * hw * sx))
            f = [(k * 4 + j, k * 4 + j + 1, k * 4 + j + 5, k * 4 + j + 4) for k in range(2) for j in range(3)]
            o = mesh('spoke', v, f, a)
            if sum(p.normal.y for p in o.data.polygons) < 0:
                o.data.flip_normals()
            parts.append(o)
    if style == 'race':
        nut = facing(lathe('nut', [(0, h - .008, 'red'), (.02, h - .008, 'red'), (.026, h - .03, 'red')], 6, 'red', 'y'), lambda c: Vector((0, 1, 0)))
        parts.append(nut)
    o = join(name, parts)
    return sharp(o, 40)


def arches(body, axles, r, depth, y):
    for x in axles:
        for s in (-1, 1):
            c = lathe('cut', [(0, -depth / 2), (r, -depth / 2), (r, depth / 2), (0, depth / 2)], 56, 'gap', 'y', (x, s * (y + .1 - depth / 2 + .1), .36))
            bm = bmesh.new()
            bm.from_mesh(c.data)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(c.data)
            bm.free()
            m = body.modifiers.new('b', 'BOOLEAN')
            m.operation, m.object, m.solver = 'DIFFERENCE', c, 'EXACT'
            m.material_mode = 'TRANSFER'
            apply(body)
            bpy.data.objects.remove(c)
    return sharp(body, 50)


def lip(bvh, x, r, m='paint', rad=.013, a0=-4, a1=184, zc=.36):
    P = []
    for i in range(29):
        t = math.radians(a0 + (a1 - a0) * i / 28)
        p, n = project(bvh, (x + math.cos(t) * (r + .012), 0, zc + math.sin(t) * (r + .012)), (0, -1, 0))
        if p:
            P.append(p - n * .003)
    return tube('lip', P, rad, m, 8)


# ------------------------------------------------------------------ road cars
def road(name, S):
    X = S['x']
    W, ZB, ZS, ZD = (curve(X, S[k], S.get('soft', .10)) for k in ('w', 'zb', 'zs', 'zd'))
    front, back = X[0], X[-1]

    def section(x):
        w, b, s, d = W(x), ZB(x), ZS(x), ZD(x)
        h = s - b
        # round the bumpers in plan view: the outer part of a section trails
        end = max(0, 1 - (front - x) / .5) - max(0, 1 - (x - back) / .5)
        P = [(0, b), (w * .70, b), (w * .93, b + .01), (w * .975, b + .10), (w * 1.0, b + h * .46), (w * .985, b + h * .62),
             (w * 1.0, b + h * .74), (w * .975, s - .035), (w * .925, s + .004), (w * .72, s + (d - s) * .72), (w * .38, d - .002), (0, d)]
        Q = bspline(P, 3)
        return [(y, z, -end * .13 * (y / max(w, .01)) ** 2.4) for y, z in Q]

    xs = np.concatenate([[front], front - np.array([.012, .035, .07, .12]), np.linspace(front - .19, back + .19, 46), back + np.array([.12, .07, .035, .012, 0])])
    body = loft('body', xs, section)
    ax = S['axles']
    R = .405
    arches(body, ax, R, .34, .88)

    # glasshouse: the roof line in side view, narrowing towards the roof
    c = S['cabin']
    Zr = curve([p[0] for p in c], [p[1] for p in c], .055)
    cx = np.linspace(c[0][0], c[-1][0], 44)
    top = max(p[1] for p in c)

    def cabin(x):
        z0 = ZS(x) - .06
        zr = max(Zr(x), z0 + .02)
        k = (zr - z0) / (top - z0)
        wb = W(x) * .915
        wt = wb - (wb - S['roofw']) * min(1, k)
        P = [(0, z0), (wb * .8, z0), (wb, z0), (wb - (wb - wt) * .5, z0 + (zr - z0) * .52), (wt, zr - .075 * k), (wt - .07, zr - .012 * k), (wt * .55, zr), (0, zr + .006)]
        return bspline(P, 4)

    house = loft('house', cx, cabin)
    sharp(house, 50)
    hull = tree([body, house])
    parts = [body, house]
    side = (0, -1, 0)

    def both(o):
        parts.append(o)
        parts.append(mirror(o))

    # windows, each with a dark seal around it
    for low, up in S['windows']:
        both(sheet('seal', hull, low, up, side, 'trim', 14, 5, .003, rim=.022))
        both(sheet('glass', hull, low, up, side, 'glass', 14, 5, .007))
    for (low, up), d in ((S['windshield'], (-1, 0, 0)), (S['rearglass'], (1, 0, 0))):
        parts.append(sheet('seal', hull, low, up, d, 'trim', 18, 8, .003, rim=.022))
        parts.append(sheet('glass', hull, low, up, d, 'glass', 18, 8, .007))
    # panel gaps
    for P in S['gaps']:
        both(line('gap', hull, P, side, .007))
    for P in S['topgaps']:
        both(line('gap', hull, P, (0, 0, -1), .007))
    for P in S['reargaps']:
        parts.append(line('gap', hull, P, (1, 0, 0), .007))
    # handles, mirrors, sills
    for x, z in S['handles']:
        p, n = project(hull, (x, 0, z), side)
        both(box('handle', p + n * .012, (.19, .022, .028), S.get('handle', 'paint'), .009))
    p, n = project(hull, (S['mirror'][0], 0, S['mirror'][1]), side)
    both(box('mirror', p + Vector((-.01, .115, .035)), (.11, .19, .125), 'paint', .035, 3))
    both(box('mirrorglass', p + Vector((-.066, .115, .035)), (.006, .155, .092), 'chrome', .002, 1))
    both(box('mirrorarm', p + Vector((0, .03, -.01)), (.06, .09, .04), 'trim', .012))
    both(sheet('sill', hull, [(ax[1] + R + .03, .20), (ax[0] - R - .03, .20)], [(ax[1] + R + .03, .285), (ax[0] - R - .03, .285)], side, 'trim', 12, 2, .008))
    for x in ax:
        both(lip(hull, x, R, S.get('lip', 'paint')))
    # face: grille, intake, lamps, badge, plates
    for low, up, m, d, lift in S['face']:
        o = sheet('face', hull, low, up, d, m, 14, 5, lift)
        both(o) if min(q[0] for q in low) > .02 or m in ('lamp', 'tail', 'led') else parts.append(o)
    for z0, z1, n, w in S['slats']:
        for i in range(n):
            z = z0 + (z1 - z0) * (i + .5) / n
            parts.append(line('slat', hull, [(-w, z), (w, z)], (-1, 0, 0), .010, 'steel', .06, .012))
    p, n = project(hull, (0, 0, S['badge'][0]), (-1, 0, 0))
    parts.append(lathe('badge', [(0, .006), (.045, .006), (.052, 0)], 20, 'chrome', 'x', p + n * .004))
    for x, z, d in ((9, S['plate'][0], (-1, 0, 0)), (9, S['plate'][1], (1, 0, 0))):
        parts.append(sheet('plate', hull, [(-.25, z - .055), (.25, z - .055)], [(-.25, z + .055), (.25, z + .055)], d, 'white', 6, 2, .012))
    # underside, wipers, exhaust, aerial
    parts.append(box('floor', (0, 0, .25), (abs(front - back) - .5, 1.3, .08), 'gap', .02, 1))
    for s in (-.05, .42):
        P = [project(hull, (0, y, S['wiper'][0]), (-1, 0, 0)) for y in np.linspace(s, s - .52, 6)]
        P = [(q[0] + q[1] * .012 + Vector((0, 0, .02 * i))) for i, q in enumerate(P) if q[0]]
        parts.append(tube('wiper', P, .007, 'trim', 5))
    parts.append(tube('exhaust', [(back + .12, .5, .27), (back - .012, .5, .27)], .034, 'steel', 12))
    for x in ax:
        both(box('caliper', (x + .15, .72, .36), (.07, .06, .16), 'steel', .015, 1))
    o = join(name, parts)
    return o


def specs():
    base = dict(
        x=[2.17, 2.13, 2.02, 1.75, 1.3, .9, .5, 0, -.6, -1.3, -1.75, -2.05, -2.16, -2.19],
        w=[.70, .76, .82, .865, .885, .885, .88, .88, .885, .895, .88, .84, .79, .72],
        zb=[.30, .25, .20, .19, .20, .20, .20, .20, .20, .20, .22, .26, .33, .40],
        zs=[.56, .64, .69, .745, .80, .85, .885, .905, .925, .94, .94, .93, .89, .80],
        zd=[.58, .68, .75, .835, .90, .955, .985, .985, .985, .99, 1.0, .985, .94, .84],
        axles=(1.3, -1.3), roofw=.60,
        cabin=[(1.02, .90), (.92, .965), (.18, 1.385), (-.10, 1.445), (-.45, 1.45), (-.80, 1.40), (-1.50, 1.03), (-1.62, .95)],
        windows=[([(.74, .965), (-.27, .995)], [(.60, 1.03), (.10, 1.305), (-.27, 1.345)]),
                 ([(-.35, .998), (-1.12, 1.03)], [(-.35, 1.345), (-.66, 1.318), (-1.12, 1.10)])],
        windshield=([(-.68, .995), (0, .985), (.68, .995)], [(-.50, 1.355), (0, 1.375), (.50, 1.355)]),
        rearglass=([(-.60, 1.075), (0, 1.075), (.60, 1.075)], [(-.47, 1.345), (0, 1.36), (.47, 1.345)]),
        gaps=[[(.86, .33), (.84, .70), (.80, .93)], [(-.31, .30), (-.31, .97)], [(-1.0, .78), (-1.16, .90), (-1.20, 1.02)], [(-.90, .33), (-.885, .60), (-1.0, .78)],
              [(.86, .33), (-.90, .33)], [(1.71, .30), (1.72, .74)], [(-1.72, .34), (-1.74, .90)]],
        topgaps=[[(1.86, .60), (1.0, .755)], [(-1.62, .0), (-1.62, .66), (-2.0, .64)]],
        reargaps=[[(-.62, .60), (.62, .60)]],
        handles=[(-.18, .80), (-1.0, .825)], mirror=(.70, .955), badge=(.625,), plate=(.36, .69), wiper=(1.0,),
        face=[([(-.42, .53), (0, .515), (.42, .53)], [(-.50, .635), (0, .65), (.50, .635)], 'gap', (-1, 0, 0), .003),
              ([(-.58, .265), (.58, .265)], [(-.52, .40), (.52, .40)], 'gap', (-1, 0, 0), .003),
              ([(.52, .575), (.775, .60)], [(.50, .66), (.80, .715)], 'gap', (-1, 0, 0), .004),
              ([(.535, .585), (.765, .61)], [(.52, .652), (.785, .705)], 'lamp', (-1, 0, 0), .010),
              ([(.535, .572), (.77, .597)], [(.535, .582), (.77, .607)], 'led', (-1, 0, 0), .016),
              ([(.60, .32), (.72, .33)], [(.60, .37), (.73, .38)], 'lamp', (-1, 0, 0), .006),
              ([(.46, .74), (.80, .73)], [(.46, .845), (.795, .84)], 'gap', (1, 0, 0), .004),
              ([(.475, .752), (.79, .742)], [(.475, .833), (.785, .828)], 'tail', (1, 0, 0), .010),
              ([(-.55, .40), (.55, .40)], [(-.60, .47), (.60, .47)], 'trim', (1, 0, 0), .006)],
        slats=[(.545, .635, 4, .43), (.28, .39, 4, .50)])
    hatch = dict(base)
    hatch.update(
        x=[2.03, 1.99, 1.90, 1.68, 1.3, .9, .5, 0, -.6, -1.3, -1.65, -1.88, -1.96, -1.99],
        zs=[.60, .69, .74, .79, .85, .89, .92, .94, .96, .98, .985, .97, .92, .82],
        zd=[.62, .73, .80, .885, .955, 1.0, 1.02, 1.02, 1.02, 1.03, 1.03, 1.01, .96, .86],
        cabin=[(1.10, .95), (1.0, 1.01), (.32, 1.43), (.02, 1.50), (-.55, 1.515), (-1.25, 1.475), (-1.60, 1.40), (-1.86, 1.02), (-1.92, .96)],
        windows=[([(.80, 1.015), (-.22, 1.04)], [(.68, 1.07), (.22, 1.35), (-.22, 1.40)]),
                 ([(-.30, 1.043), (-1.10, 1.07)], [(-.30, 1.405), (-1.10, 1.385)]),
                 ([(-1.18, 1.08), (-1.46, 1.13)], [(-1.18, 1.38), (-1.50, 1.33)])],
        windshield=([(-.69, 1.04), (0, 1.03), (.69, 1.04)], [(-.51, 1.405), (0, 1.425), (.51, 1.405)]),
        rearglass=([(-.60, 1.09), (0, 1.09), (.60, 1.09)], [(-.50, 1.36), (0, 1.375), (.50, 1.36)]),
        gaps=[[(.92, .33), (.90, .72), (.86, .97)], [(-.26, .30), (-.26, 1.02)], [(-1.0, .80), (-1.14, .94), (-1.14, 1.05)], [(-.90, .33), (-.885, .60), (-1.0, .80)],
              [(.92, .33), (-.90, .33)], [(1.70, .32), (1.70, .79)], [(-1.70, .36), (-1.72, .93)]],
        topgaps=[[(1.78, .60), (1.08, .755)]], reargaps=[[(-.70, .56), (.70, .56)], [(-.70, .56), (-.68, 1.0)], [(.70, .56), (.68, 1.0)]],
        handles=[(-.13, .84), (-.98, .87)], mirror=(.76, 1.0), badge=(.665,), plate=(.37, .70), wiper=(1.045,),
        face=[([(-.40, .575), (0, .56), (.40, .575)], [(-.46, .675), (0, .69), (.46, .675)], 'gap', (-1, 0, 0), .003),
              ([(-.60, .27), (.60, .27)], [(-.50, .43), (.50, .43)], 'gap', (-1, 0, 0), .003),
              ([(.48, .62), (.76, .65)], [(.47, .72), (.79, .79)], 'gap', (-1, 0, 0), .004),
              ([(.495, .632), (.75, .66)], [(.488, .71), (.775, .778)], 'lamp', (-1, 0, 0), .010),
              ([(.50, .62), (.755, .647)], [(.50, .63), (.755, .657)], 'led', (-1, 0, 0), .016),
              ([(.55, .80), (.80, .79)], [(.60, .96), (.79, .95)], 'gap', (1, 0, 0), .004),
              ([(.565, .81), (.79, .80)], [(.61, .95), (.78, .94)], 'tail', (1, 0, 0), .010),
              ([(-.62, .38), (.62, .38)], [(-.66, .48), (.66, .48)], 'trim', (1, 0, 0), .006)],
        slats=[(.59, .675, 3, .40), (.285, .42, 4, .50)])
    suv = dict(base)
    suv.update(
        x=[2.15, 2.11, 2.02, 1.78, 1.3, .9, .5, 0, -.6, -1.3, -1.75, -2.02, -2.11, -2.14],
        w=[.74, .80, .85, .885, .91, .905, .90, .90, .905, .915, .90, .87, .82, .76],
        zb=[.38, .33, .28, .27, .27, .27, .27, .27, .27, .27, .29, .33, .40, .46],
        zs=[.70, .82, .87, .92, .97, 1.0, 1.02, 1.035, 1.045, 1.055, 1.05, 1.03, .98, .88],
        zd=[.72, .87, .95, 1.02, 1.07, 1.10, 1.11, 1.11, 1.11, 1.11, 1.10, 1.08, 1.02, .92],
        roofw=.66,
        cabin=[(1.02, 1.04), (.92, 1.09), (.36, 1.50), (.06, 1.585), (-.55, 1.60), (-1.40, 1.565), (-1.76, 1.50), (-2.0, 1.10), (-2.06, 1.02)],
        windows=[([(.72, 1.095), (-.24, 1.115)], [(.62, 1.14), (.22, 1.42), (-.24, 1.475)]),
                 ([(-.32, 1.117), (-1.14, 1.135)], [(-.32, 1.48), (-1.14, 1.465)]),
                 ([(-1.22, 1.14), (-1.64, 1.17)], [(-1.22, 1.46), (-1.66, 1.42)])],
        windshield=([(-.71, 1.125), (0, 1.115), (.71, 1.125)], [(-.56, 1.475), (0, 1.495), (.56, 1.475)]),
        rearglass=([(-.62, 1.17), (0, 1.17), (.62, 1.17)], [(-.55, 1.455), (0, 1.47), (.55, 1.455)]),
        gaps=[[(.86, .40), (.84, .80), (.80, 1.05)], [(-.28, .38), (-.28, 1.09)], [(-1.0, .84), (-1.18, 1.0), (-1.18, 1.11)], [(-.90, .40), (-.885, .64), (-1.0, .84)],
              [(.86, .40), (-.90, .40)], [(1.73, .40), (1.74, .92)], [(-1.76, .44), (-1.78, 1.0)]],
        topgaps=[[(1.92, .64), (1.0, .79)]], reargaps=[[(-.72, .60), (.72, .60)], [(-.72, .60), (-.70, 1.06)], [(.72, .60), (.70, 1.06)]],
        handles=[(-.15, .90), (-1.0, .92)], mirror=(.68, 1.08), badge=(.80,), plate=(.46, .78), wiper=(1.13,), lip='trim', handle='trim',
        face=[([(-.44, .68), (0, .665), (.44, .68)], [(-.52, .85), (0, .865), (.52, .85)], 'gap', (-1, 0, 0), .003),
              ([(-.62, .35), (.62, .35)], [(-.56, .53), (.56, .53)], 'trim', (-1, 0, 0), .003),
              ([(.55, .77), (.82, .79)], [(.54, .855), (.84, .90)], 'gap', (-1, 0, 0), .004),
              ([(.565, .78), (.81, .80)], [(.555, .846), (.825, .888)], 'lamp', (-1, 0, 0), .010),
              ([(.565, .768), (.81, .788)], [(.565, .778), (.81, .798)], 'led', (-1, 0, 0), .016),
              ([(.62, .84), (.84, .83)], [(.64, 1.05), (.83, 1.04)], 'gap', (1, 0, 0), .004),
              ([(.632, .852), (.83, .842)], [(.65, 1.04), (.82, 1.03)], 'tail', (1, 0, 0), .010),
              ([(-.68, .42), (.68, .42)], [(-.72, .56), (.72, .56)], 'trim', (1, 0, 0), .006)],
        slats=[(.695, .845, 5, .46)])
    return {'sedan': base, 'hatch': hatch, 'suv': suv}


# ------------------------------------------------------------------ race car
def gt():
    X = [2.42, 2.38, 2.27, 2.0, 1.45, .95, .5, 0, -.5, -1.0, -1.45, -1.9, -2.2, -2.32, -2.36]
    W = curve(X, [.74, .82, .90, .965, 1.0, .955, .93, .925, .935, .975, 1.01, 1.0, .965, .92, .86], .10)
    ZB = curve(X, [.16, .13, .11, .11, .11, .11, .11, .11, .11, .11, .12, .16, .24, .32, .38], .10)
    ZS = curve(X, [.40, .475, .55, .65, .745, .73, .72, .735, .76, .80, .84, .85, .83, .79, .70], .10)
    ZD = curve(X, [.41, .50, .57, .64, .715, .775, .82, .85, .87, .885, .89, .88, .86, .82, .73], .10)
    front, back = X[0], X[-1]

    def section(x):
        w, b, s, d = W(x), ZB(x), ZS(x), ZD(x)
        h = s - b
        end = max(0, 1 - (front - x) / .6) - .7 * max(0, 1 - (x - back) / .45)
        waist = math.exp(-((x + .05) / .75) ** 2) * .05  # scooped doors
        P = [(0, b), (w * .72, b), (w * .95, b), (w * .985, b + .07), (w - waist * .5, b + h * .40), (w - waist, b + h * .62), (w * .995, b + h * .80),
             (w * .975, s - .03), (w * .92, s + .006), (w * .74, s + (d - s) * .62 - .012), (w * .40, d - .004), (0, d)]
        return [(y, z, -end * .22 * (y / max(w, .01)) ** 2.6) for y, z in bspline(P, 3)]

    xs = np.concatenate([[front], front - np.array([.01, .03, .06, .11]), np.linspace(front - .17, back + .17, 54), back + np.array([.11, .06, .03, .01, 0])])
    body = loft('body', xs, section)
    R = .385
    arches(body, (1.45, -1.45), R, .38, 1.0)
    C = [(1.16, .74), (1.02, .80), (.22, 1.165), (-.05, 1.205), (-.40, 1.205), (-.85, 1.13), (-1.55, .925), (-1.75, .86)]
    Zr = curve([p[0] for p in C], [p[1] for p in C], .06)

    def cabin(x):
        z0 = ZS(x) - .05
        zr = max(Zr(x), z0 + .015)
        k = (zr - z0) / (1.205 - z0)
        wb = W(x) * (.86 if x > -.6 else .86 - .12 * min(1, (-.6 - x) / .9))
        wt = wb - (wb - .52) * min(1, k)
        P = [(0, z0), (wb * .8, z0), (wb, z0), (wb - (wb - wt) * .48, z0 + (zr - z0) * .52), (wt, zr - .07 * k), (wt - .07, zr - .01 * k), (wt * .5, zr), (0, zr + .004)]
        return bspline(P, 4)

    house = loft('house', np.linspace(C[0][0], C[-1][0], 46), cabin)
    sharp(house, 50)
    hull = tree([body, house])
    parts = [body, house]
    side, top, fr, re = (0, -1, 0), (0, 0, -1), (-1, 0, 0), (1, 0, 0)

    def both(o):
        parts.append(o)
        parts.append(mirror(o))

    for low, up in (([(.80, .80), (-.28, .85)], [(.62, .87), (.15, 1.075), (-.28, 1.10)]), ([(-.36, .855), (-.98, .90)], [(-.36, 1.095), (-.62, 1.065), (-.98, .945)])):
        both(sheet('seal', hull, low, up, side, 'carbon', 14, 5, .003, rim=.022))
        both(sheet('glass', hull, low, up, side, 'glass', 14, 5, .007))
    ws = ([(-.70, .815), (0, .80), (.70, .815)], [(-.44, 1.135), (0, 1.15), (.44, 1.135)])
    parts.append(sheet('seal', hull, *ws, fr, 'carbon', 20, 9, .003, rim=.02))
    parts.append(sheet('glass', hull, *ws, fr, 'glass', 20, 9, .007))
    parts.append(sheet('visor', hull, [(-.46, 1.085), (.46, 1.085)], [(-.42, 1.15), (.42, 1.15)], fr, 'accent', 14, 3, .011))
    parts.append(sheet('rearglass', hull, [(-1.02, -.44), (-1.02, .44)], [(-.52, -.42), (-.52, .42)], top, 'glass', 10, 8, .006))
    # rear deck louvres
    for i in range(6):
        x = -1.12 - i * .085
        parts.append(box('louvre', (x, 0, Zr(x) + .012), (.07, .74, .008), 'carbon', .003, 1, Matrix.Rotation(-.02, 3, 'Y')))
    # stripes in the second colour, over the bonnet, roof and tail
    for y in (.20,):
        for x0, x1 in ((2.24, 1.10), (.12, -.44), (-1.66, -2.22)):
            both(sheet('stripe', hull, [(x0, y - .10), (x1, y - .10)], [(x0, y + .10), (x1, y + .10)], top, 'accent', 24, 3, .0035))
    both(sheet('flash', hull, [(1.02, .20), (-1.02, .20)], [(.98, .30), (.2, .33), (-1.02, .47)], side, 'accent', 26, 3, .0035))
    # number panels
    for o in (sheet('n', hull, [(.30, .35), (-.14, .35)], [(.30, .66), (-.14, .66)], side, 'number', 10, 6, .006, uv=True),):
        parts.append(o)
    parts.append(sheet('n', hull, [(-.14, .35), (.30, .35)], [(-.14, .66), (.30, .66)], (0, 1, 0), 'number', 10, 6, .006, uv=True))
    parts.append(sheet('n', hull, [(-.46, .24), (-.46, -.24)], [(.02, .24), (.02, -.24)], top, 'number', 8, 8, .006, uv=True))
    # gaps
    for P in ([(.86, .24), (.90, .60), (.80, .78)], [(-.62, .24), (-.50, .60), (-.32, .83)], [(.86, .24), (-.62, .24)], [(2.06, .30), (2.02, .63)], [(-1.94, .34), (-1.98, .83)]):
        both(line('gap', hull, P, side, .007))
    both(line('gap', hull, [(2.16, .0), (2.12, .60), (1.12, .70)], top, .007))
    both(line('gap', hull, [(-1.80, 0), (-1.80, .74), (-2.16, .74)], top, .007))
    # bonnet and wing vents
    for y in (.38,):
        for i in range(5):
            x = 1.62 - i * .075
            both(sheet('vent', hull, [(x, y - .15), (x - .042, y - .15)], [(x, y + .15), (x - .042, y + .15)], top, 'gap', 2, 6, .004))
    for i in range(5):
        x = 1.60 - i * .075
        both(sheet('vent', hull, [(x, .80), (x - .045, .80)], [(x, .93), (x - .045, .93)], top, 'gap', 2, 4, .004))
    both(sheet('scoop', hull, [(-.72, .47), (-.98, .47)], [(-.66, .66), (-.92, .70)], side, 'gap', 5, 4, .004))
    # face
    for low, up, m, d, lift, two in (
        ([(-.60, .19), (.60, .19)], [(-.52, .36), (.52, .36)], 'gap', fr, .003, 0),
        ([(.64, .19), (.82, .20)], [(.60, .33), (.80, .35)], 'gap', fr, .003, 1),
        ([(.56, .42), (.84, .46)], [(.55, .52), (.86, .60)], 'gap', fr, .004, 1),
        ([(.575, .432), (.83, .472)], [(.568, .51), (.845, .585)], 'lamp', fr, .010, 1),
        ([(.575, .418), (.83, .458)], [(.575, .428), (.83, .468)], 'led', fr, .016, 1),
        ([(-.86, .60), (.86, .60)], [(-.86, .74), (.86, .74)], 'carbon', re, .004, 0),
        ([(.42, .635), (.86, .635)], [(.42, .705), (.86, .705)], 'tail', re, .010, 1),
        ([(-.72, .33), (.72, .33)], [(-.80, .55), (.80, .55)], 'gap', re, .003, 0),
    ):
        o = sheet('face', hull, low, up, d, m, 16, 5, lift)
        both(o) if two else parts.append(o)
    for i in range(4):
        z = .205 + .042 * i
        parts.append(line('mesh', hull, [(-.55, z), (.55, z)], fr, .008, 'steel', .06, .010))
    # aero: splitter, canards, skirts, diffuser, rear wing
    v, k = [], 24
    for z in (.075, .097):
        for i in range(k + 1):
            y = -1 + 2 * i / k
            v.append((2.52 - .30 * abs(y) ** 2.6, y * .98, z))
        v += [(1.85, .98, z), (1.85, -.98, z)]
    n = k + 3
    f = [tuple(range(n))[::-1], tuple(range(n, 2 * n))] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    sp = mesh('splitter', v, f, 'carbon', False)
    bm = bmesh.new()
    bm.from_mesh(sp.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(sp.data)
    bm.free()
    parts.append(sp)
    for z, l in ((.33, .30), (.45, .22)):
        p, _ = project(hull, (2.10, 0, z), side)
        both(box('canard', p + Vector((-.02, .02, 0)), (l, .10, .008), 'carbon', .003, 1, Matrix.Rotation(.22, 3, 'Y')))
    both(box('skirt', (0, .955, .115), (2.02, .10, .03), 'carbon', .01, 1))
    parts.append(box('floor', (0, 0, .15), (4.3, 1.5, .05), 'gap', .01, 1))
    parts.append(box('diffuser', (-2.17, 0, .20), (.42, 1.5, .02), 'carbon', .006, 1, Matrix.Rotation(.24, 3, 'Y')))
    for y in (-.6, -.36, -.12, .12, .36, .6):
        parts.append(box('fin', (-2.22, y, .19), (.40, .012, .15), 'carbon', .004, 1))
    for y in (.30, .42):
        both(tube('exhaust', [(-2.1, y, .44), (-2.40, y, .44)], .048, 'steel', 14))
        both(lathe('in', [(0, 0), (.04, 0)], 12, 'gap', 'x', (-2.395, y, .44)))
    # rear wing: a cambered blade on two swan necks
    prof = [(0, 0), (.02, .022), (.10, .040), (.22, .034), (.36, -.006), (.44, -.05), (.36, -.018), (.22, .010), (.10, .012), (.02, -.004)]
    v = []
    for y in np.linspace(-.93, .93, 9):
        for a, b in prof:
            v.append((-1.98 - a, y, 1.155 - b * 1.15 + .02 * (1 - (y / .93) ** 2)))
    q = len(prof)
    f = [(i * q + j, i * q + (j + 1) % q, (i + 1) * q + (j + 1) % q, (i + 1) * q + j) for i in range(8) for j in range(q)]
    wing = mesh('wing', v, f, 'carbon')
    bm = bmesh.new()
    bm.from_mesh(wing.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(wing.data)
    bm.free()
    parts.append(sharp(wing, 40))
    both(box('endplate', (-2.20, .938, 1.10), (.52, .014, .26), 'accent', .004, 1))
    for y in (.34,):
        both(tube('neck', [(-1.86, y, .86), (-1.88, y, 1.06), (-1.95, y, 1.20), (-2.06, y, 1.20), (-2.12, y, 1.14)], .016, 'steel', 8))
    p, _ = project(hull, (.72, 0, .82), side)
    both(box('mirror', p + Vector((-.02, .16, .045)), (.09, .17, .10), 'paint', .03, 3))
    both(tube('arm', [p, p + Vector((-.01, .12, .03))], .012, 'carbon', 6))
    # tow hook, roof scoop, aerial, wiper
    parts.append(tube('hook', [(2.36, .30, .37), (2.46, .30, .37)], .012, 'red', 6))
    parts.append(tube('aerial', [(-.56, .22, 1.18), (-.60, .22, 1.40)], .005, 'trim', 5))
    P = [project(hull, (0, y, .84), fr) for y in np.linspace(.12, -.42, 6)]
    parts.append(tube('wiper', [a + b * .012 + Vector((0, 0, .025 * i)) for i, (a, b) in enumerate(P)], .008, 'trim', 5))
    for x in (1.45, -1.45):
        both(lip(hull, x, R, 'paint', .012, 0, 180, .36))
        both(box('caliper', (x + .15, .80, .36), (.08, .07, .20), 'red', .015, 1))
    return join('gt', parts)

# --------------------------------------------------------------- formula car
def blade(name, chord, y0, y1, x, z, m='carbon', sweep=0, rise=0, tilt=0, n=14):
    """A cambered wing element spanning y0..y1, trailing edge backwards."""
    prof = [(0, 0), (.05, .055), (.3, .10), (.65, .07), (1, -.02), (.65, .02), (.3, .035), (.05, -.02)]
    v = []
    for y in np.linspace(y0, y1, n):
        t = abs(y) / max(abs(y0), abs(y1))
        for a, b in prof:
            a, b = a * chord, b * chord * -1
            v.append((x - sweep * t ** 2 - a, y, z + rise * t ** 2 + b + a * tilt))
    q = len(prof)
    f = [(i * q + j, i * q + (j + 1) % q, (i + 1) * q + (j + 1) % q, (i + 1) * q + j) for i in range(n - 1) for j in range(q)]
    f += [tuple(range(q))[::-1], tuple(range((n - 1) * q, n * q))]
    o = mesh(name, v, f, m)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    return sharp(o, 40)


def formula():
    """Open-wheel car, 5.6 m long; no real team or maker."""
    X = [2.72, 2.60, 2.2, 1.6, 1.0, .5, .1, -.4, -1.0, -1.6, -2.1, -2.45]
    W = curve(X, [.07, .10, .145, .21, .29, .36, .39, .37, .30, .20, .12, .08], .08)
    ZB = curve(X, [.20, .17, .16, .15, .11, .09, .09, .09, .10, .13, .20, .27], .08)
    ZD = curve(X, [.27, .33, .43, .55, .64, .67, .66, .70, .66, .55, .44, .38], .08)

    def tub(x):
        w, b, d = W(x), ZB(x), ZD(x)
        h = d - b
        return [(y, z) for y, z in bspline([(0, b), (w * .7, b), (w, b), (w, b + h * .5), (w * .96, d - h * .12), (w * .7, d), (0, d)], 3)]

    body = loft('tub', np.linspace(X[0], X[-1], 60), tub)
    # engine cover with the air intake above the driver's head
    TX = [-.36, -.42, -.7, -1.1, -1.6, -2.1, -2.35]
    TH = curve(TX, [.99, 1.0, .97, .86, .70, .54, .47], .06)
    TW = curve(TX, [.13, .15, .19, .20, .15, .09, .06], .06)

    def spine(x):
        t, w = TH(x), TW(x)
        return [(y, z) for y, z in bspline([(0, .4), (w * 1.5, .4), (w * 1.5, .55), (w * 1.05, .55 + (t - .55) * .55), (w * .7, t), (0, t)], 3)]

    cover = loft('cover', np.linspace(TX[0], TX[-1], 34), spine)
    # sidepods: wide at the intake, undercut below, drawn in at the back
    SX = [.62, .56, .3, -.2, -.8, -1.3, -1.75]
    PW = curve(SX, [.17, .20, .22, .22, .18, .12, .06], .07)
    PT = curve(SX, [.60, .625, .64, .60, .50, .38, .28], .07)
    PB = curve(SX, [.34, .30, .22, .16, .13, .12, .12], .07)

    def pod(x):
        w, t, b = PW(x), PT(x), PB(x)
        return [(y, z) for y, z in bspline([(0, b), (w * .7, b), (w, b + (t - b) * .45), (w, t - (t - b) * .15), (w * .75, t), (0, t)], 3)]

    side_pod = loft('pod', np.linspace(SX[0], SX[-1], 34), pod)
    PY = curve(SX, [.54, .53, .52, .50, .42, .32, .24], .07)
    for q in side_pod.data.vertices:
        q.co.y += PY(q.co.x)
    pods = [side_pod, mirror(side_pod)]
    hull = tree([body, cover, *pods])
    parts = [body, cover, *pods]
    side, top, fr, re = (0, -1, 0), (0, 0, -1), (-1, 0, 0), (1, 0, 0)

    def both(o):
        parts.append(o)
        parts.append(mirror(o))

    # cockpit, driver, halo
    t = np.linspace(0, 2 * math.pi, 28, endpoint=False)
    rim = [(.10 + .44 * math.cos(a), .235 * math.sin(a) * (1 - .12 * math.cos(a)), .695) for a in t]
    parts.append(mesh('hole', rim, [tuple(range(28))], 'gap', False))
    parts.append(tube('rim', rim, .028, 'carbon', 8, True))
    parts.append(lathe('helmet', [(0, -.14), (.10, -.13), (.135, -.05), (.14, .02), (.115, .09), (.06, .13), (0, .14)], 20, 'accent', 'z', (-.06, 0, .82)))
    parts.append(box('visor', (.045, 0, .835), (.07, .19, .055), 'glass', .02, 2))
    parts.append(box('rest', (-.27, 0, .78), (.14, .34, .16), 'carbon', .04, 2))
    parts.append(tube('halo', [(-.30, .26, .80), (-.12, .29, .90), (.18, .26, .93), (.44, .13, .92), (.52, 0, .915), (.44, -.13, .92), (.18, -.26, .93), (-.12, -.29, .90), (-.30, -.26, .80)], .028, 'carbon', 10))
    parts.append(tube('post', [(.52, 0, .915), (.60, 0, .80), (.66, 0, .66)], .022, 'carbon', 8))
    parts.append(sheet('intake', hull, [(-.09, .86), (.09, .86)], [(-.07, .96), (.07, .96)], re if False else fr, 'gap', 6, 4, .006))
    both(sheet('mouth', hull, [(.42, .38), (.70, .40)], [(.42, .57), (.70, .57)], fr, 'gap', 8, 4, .006))
    parts.append(box('camera', (-.40, 0, 1.05), (.16, .24, .05), 'accent', .015, 1))
    # colours: stripe on the nose, flank, engine cover; numbers
    parts.append(sheet('nose', hull, [(2.55, -.07), (.80, -.15)], [(2.55, .07), (.80, .15)], top, 'accent', 24, 4, .004))
    parts.append(sheet('n', hull, [(1.62, .11), (1.62, -.11)], [(1.88, .10), (1.88, -.10)], top, 'number', 6, 6, .009, uv=True))
    both(sheet('flash', hull, [(.40, .24), (-1.15, .20)], [(.40, .34), (-1.15, .27)], side, 'accent', 24, 3, .004))
    parts.append(sheet('n', hull, [(-.76, .60), (-1.10, .60)], [(-.76, .84), (-1.10, .80)], side, 'number', 6, 6, .005, uv=True))
    parts.append(sheet('n', hull, [(-1.10, .60), (-.76, .60)], [(-1.10, .80), (-.76, .84)], (0, 1, 0), 'number', 6, 6, .005, uv=True))
    # shark fin, floor with turned-up edge, diffuser
    parts.append(mesh('fin', [(-1.0, -.006, .86), (-1.55, -.006, .86), (-2.15, -.006, .78), (-2.2, -.006, .50), (-1.0, -.006, .80), (-1.0, .006, .86), (-1.55, .006, .86), (-2.15, .006, .78), (-2.2, .006, .50), (-1.0, .006, .80)],
                      [(0, 1, 2, 3, 4), (9, 8, 7, 6, 5), (0, 5, 6, 1), (1, 6, 7, 2), (2, 7, 8, 3)], 'paint', False))
    fl = [(1.15, .30), (.95, .62), (.45, .80), (-1.15, .80), (-1.35, .50), (-2.0, .50)]
    v = [(x, y, z) for z in (.055, .08) for x, y in fl + [(x, -y) for x, y in fl[::-1]]]
    k = len(v) // 2
    parts.append(mesh('floor', v, [tuple(range(k))[::-1], tuple(range(k, 2 * k))] + [(i, (i + 1) % k, (i + 1) % k + k, i + k) for i in range(k)], 'carbon', False))
    both(box('edge', (-.35, .795, .105), (1.5, .012, .07), 'carbon', .004, 1))
    parts.append(box('diffuser', (-2.12, 0, .16), (.50, .96, .015), 'carbon', .004, 1, Matrix.Rotation(.34, 3, 'Y')))
    for y in (-.46, -.2, .2, .46):
        parts.append(box('strake', (-2.12, y, .15), (.46, .010, .17), 'carbon', .003, 1))
    # front wing: four elements hanging from the nose
    parts.append(blade('fw1', .30, -.95, .95, 2.86, .10, 'carbon', .16, .02, .02, 21))
    for i, (x, z, a) in enumerate(((2.66, .125, .16), (2.54, .165, .30), (2.43, .215, .44))):
        both(blade('fw', .17, .17, .93, x, z, 'accent' if i == 2 else 'paint', .16, .02, a))
    both(box('endplate', (2.52, .955, .185), (.56, .012, .24), 'paint', .004, 1))
    both(box('pylon', (2.66, .055, .16), (.22, .014, .12), 'carbon', .004, 1))
    # rear wing
    parts.append(blade('rw1', .34, -.49, .49, -2.36, .88, 'carbon', 0, .02, .10, 13))
    parts.append(blade('rw2', .20, -.49, .49, -2.63, .955, 'accent', 0, .02, .55, 13))
    both(box('rearplate', (-2.55, .497, .74), (.58, .012, .58), 'paint', .01, 1))
    parts.append(blade('beam', .20, -.46, .46, -2.46, .46, 'carbon', 0, 0, .3, 9))
    both(tube('neck', [(-2.18, .05, .46), (-2.30, .05, .80), (-2.42, .05, .93), (-2.50, .05, .92)], .014, 'carbon', 8))
    parts.append(box('crash', (-2.58, 0, .335), (.34, .10, .10), 'carbon', .02, 1))
    parts.append(box('light', (-2.757, 0, .335), (.012, .08, .09), 'tail', .003, 1))
    both(box('light', (-2.842, .497, .78), (.010, .016, .30), 'tail', .002, 1))
    parts.append(tube('exhaust', [(-2.2, 0, .50), (-2.46, 0, .52)], .05, 'steel', 14))
    # suspension, brake ducts, mirrors
    for x, w, z in ((1.75, .16, .40), (-1.75, .15, .36)):
        for dx, z1, z2 in ((.30, z, .50), (-.28, z, .50), (.26, .20, .24), (-.26, .20, .24)):
            both(tube('arm', [(x + dx, w, z1), (x, .66, z2)], .013, 'carbon', 6))
        both(tube('rod', [(x, w, z + .04), (x, .66, .24)], .010, 'carbon', 6))
        both(box('duct', (x, .655, .36), (.26, .05, .34), 'carbon', .03, 2))
    both(box('mirror', (.62, .50, .74), (.05, .20, .07), 'paint', .02, 2))
    both(box('glass', (.592, .50, .74), (.006, .17, .05), 'chrome', .002, 1))
    both(tube('arm', [(.60, .30, .64), (.62, .45, .72)], .009, 'carbon', 6))
    return join('formula', parts)


def build(pack):
    for n, s in specs().items():
        o = road(n, s)
        pack.add(o, n, occlusion(o))
        l = lod(o, .16, n + '1')
        pack.add(l, None, occlusion(l, rays=24))
        o.hide_render = l.hide_render = True
    g = gt()
    pack.add(g, 'gt', occlusion(g))
    l = lod(g, .16, 'gt1')
    pack.add(l, None, occlusion(l, rays=24))
    for n, a in (('wheel', (.35, .215, .235, 'road')), ('gtwheel', (.36, .29, .25, 'race')), ('fwheel', (.36, .36, .23, 'race'))):
        w = wheel(n, *a)
        pack.add(w, n, occlusion(w, rays=24, ground=False))
        l2 = lod(w, .25, n + '1')
        pack.add(l2, None)
        w.hide_render = l2.hide_render = True
    l.hide_render = g.hide_render = True
    g = formula()
    pack.add(g, 'formula', occlusion(g))
    l = lod(g, .2, 'formula1')
    pack.add(l, None, occlusion(l, rays=24))
    l.hide_render = g.hide_render = True
