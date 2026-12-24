"""blender -b --factory-startup --python campus.py -- <osm.json> <assets>

National Taiwan University from OpenStreetMap (ODbL, (c) OpenStreetMap
contributors): building outlines, roads, lawns, water, trees. Heights that the
map does not give are estimates. Writes ntu.json, whole decimetres, x east,
z south, origin = launch pad between the main library and Royal Palm Boulevard.
"""
import json, math, sys, collections, heapq
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

src, out = sys.argv[sys.argv.index('--') + 1:]
E = json.load(open(src))['elements']
LA, LO, HOME = 25.01713, 121.53677, (242, -26)
KX = 111320 * math.cos(math.radians(LA))
pt = lambda p: ((p['lon'] - LO) * KX - HOME[0], -(p['lat'] - LA) * 110770 - HOME[1])
MID, HALF = (34, 13), 780
rnd = np.random.default_rng(7)

def area(p):
    return sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p))) / 2
def tidy(p, tol=.25, ring=True):
    q = [p[0]]
    for a in p[1:]:
        if math.dist(a, q[-1]) > .3: q.append(a)
    if ring and len(q) > 1 and math.dist(q[0], q[-1]) < .3: q.pop()
    go = True
    while go and len(q) > 4:
        go = False
        for i in range(0 if ring else 1, len(q) - (0 if ring else 1)):
            a, b, c = q[i - 1], q[i], q[(i + 1) % len(q)]
            L = math.dist(a, c)
            if L and abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / L < tol:
                del q[i]; go = True; break
    return q
def rings(e, role):
    """closed rings of a relation, joined from its pieces"""
    left = [[pt(p) for p in m['geometry'] if p] for m in e['members'] if m.get('geometry') and (m['role'] or 'outer') == role]
    done = []
    while left:
        a = left.pop()
        while math.dist(a[0], a[-1]) > .05:
            for i, b in enumerate(left):
                if math.dist(a[-1], b[0]) < .05: a += b[1:]
                elif math.dist(a[-1], b[-1]) < .05: a += b[-2::-1]
                else: continue
                del left[i]; break
            else: break
        if len(a) > 3: done.append(a)
    return done
def inside(p, q):
    odd = False
    for i in range(len(q)):
        a, b = q[i - 1], q[i]
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]: odd = not odd
    return odd
mid = lambda p: (sum(a[0] for a in p) / len(p), sum(a[1] for a in p) / len(p))
def shapes(e):
    """[(outer, holes)] of a way or relation"""
    if e['type'] == 'way':
        p = [pt(q) for q in e['geometry']]
        return [(p, [])] if len(p) > 3 and math.dist(p[0], p[-1]) < .05 else []
    o, h = rings(e, 'outer'), rings(e, 'inner')
    return [(a, [b for b in h if inside(b[0], a) or inside(mid(b), a)]) for a in o]
near = lambda p: max(abs(p[0] - MID[0]) - HALF, abs(p[1] - MID[1]) - HALF) < 0
dm = lambda p: [round(v * 10) for a in p for v in a]

campus = [tidy(r) for e in E if e['id'] == 4007738 for r in rings(e, 'outer')]
on = lambda p: any(inside(p, c) for c in campus)

# ---------- buildings
OLD = '文學院 行政大樓 舊總圖書館 一號館 二號館 三號館 五號館 樂學館 總圖書館 植物標本館 森林系館 保管組倉庫 動物標本館 漁業陳列館 女二舍 田心房 舊高等農林學校作業室 農業試驗場辦公室 考種館 鹿鳴堂 昆蟲館 伯公亭 斯年堂'.split()
# storeys the map leaves out, from general knowledge of the campus (estimates)
FLOORS = {'文學院': 2, '總圖書館': 5, '四號館': 3, '共同教學館': 4, '生命科學大樓': 7, '圖資系系館': 3, '農業綜合大樓': 5, '土木系館': 3, '化工館': 4,
          '思亮館': 4, '資訊工程館': 6, '博理館': 7, '明達館': 7, '德田館': 6, '電機二館': 7, '應用力學館': 5, '工學院綜合大樓': 9, '社會社工系館': 4,
          '霖澤館': 7, '萬才館': 5, '海洋研究所': 5, '全球變遷研究中心': 4, '次震宇宙館': 10, '積學館': 5, '原分所': 7, '新生教學館': 3, '綜合教學館': 8,
          '計算機及網路資訊中心': 4, '心理系南館': 4, '心理系北館': 4, '管理學院一號館': 6, '管理學院二號館': 9, '管理學院教研館': 8, '地質系館': 4, '地理系館': 5,
          '大氣系館': 4, '食品科技館': 4, '臺大癌醫中心醫院': 13, '輻射科學暨質子治療中心': 4, '生物技術研究中心': 6, '台大動物醫院': 5, '生機系館': 3, '機械系館': 5,
          '工程科學及海洋工程學系館': 5, '慶齡工業研究中心': 4, '昆蟲館': 3, '環境大樓': 6, '漁業科學館': 5, '綜合體育館': 6, '臺大體育館': 4, '男六舍': 5, '男八舍': 5,
          '太子學舍長興舍區A棟': 12, '太子學舍長興舍區B棟': 12, '捷絲旅': 10, '研揚大樓': 10, '圖書館': 6}
WALL = {'總圖書館': 'library', '台大正門': 'gate', '綜合體育館': 'metal', '湖心亭': 'skip', '公館站': 'skip'}
parts_of = {m['ref'] for e in E if e['type'] == 'relation' and 'building' in e.get('tags', {}) for m in e['members'] if m['role'] != 'inner'}
B, solid = [], []
def num(v):
    try: return float(str(v).split(';')[0].split()[0].replace('m', ''))
    except (ValueError, IndexError): return None
def hip(poly, holes, slope, over):
    """tiled roof: planes rising from every eave, meeting on the ridges"""
    def grow(p, d):
        s, n, q = 1 if area(p) > 0 else -1, len(p), []
        for i in range(n):
            a, b, c = p[i - 1], p[i], p[(i + 1) % n]
            u = ((b[0] - a[0]) / math.dist(a, b), (b[1] - a[1]) / math.dist(a, b)); v = ((c[0] - b[0]) / math.dist(b, c), (c[1] - b[1]) / math.dist(b, c))
            m = (u[1] + v[1], -u[0] - v[0]); k = (m[0] * u[1] - m[1] * u[0]) or 1
            k = max(-1.6, min(1.6, d * s / k * math.hypot(*m))) / (math.hypot(*m) or 1)
            q.append((b[0] + m[0] * k, b[1] + m[1] * k))
        return q
    rs = [grow(tidy(poly, 1.0), over)] + [grow(tidy(h, 1.0), -over) for h in holes]
    A = np.array([a for r in rs for a in r]); Bb = np.array([r[(i + 1) % len(r)] for r in rs for i in range(len(r))])
    D = Bb - A; L2 = (D ** 2).sum(1)
    def dist(P):
        t = np.clip(((P[:, None] - A) * D).sum(2) / L2, 0, 1)
        return np.sqrt(((P[:, None] - A - t[..., None] * D) ** 2).sum(2))
    lo, hi = A.min(0), A.max(0)
    gap = max(1.3, math.sqrt(abs(area(poly)) / 700))
    G = np.stack(np.meshgrid(np.arange(lo[0], hi[0], gap), np.arange(lo[1], hi[1], gap)), -1).reshape(-1, 2)
    isin = lambda p: inside(p, rs[0]) and not any(inside(p, h) for h in rs[1:])
    G = np.array([g for g in G if isin(g)])
    step = gap / 2
    for _ in range(40):  # climb to the ridge
        d = dist(G).min(1); best = G.copy(); top = d.copy()
        for a in np.arange(0, 2 * math.pi, math.pi / 8):
            q = G + step * np.array([math.cos(a), math.sin(a)]); e = dist(q).min(1)
            m = e > top + step * .55; best[m] = q[m]; top[m] = e[m]
        if (best == G).all():
            if step < .08: break
            step /= 2
        G = best
    away = dist(G).min(1); G, away = G[away > .8], away[away > .8]
    keep = []
    for g in G[np.argsort(-away)]:
        if isin(g) and all((g[0] - k[0]) ** 2 + (g[1] - k[1]) ** 2 > 1.7 ** 2 for k in keep): keep.append(g)
    n, edges = 0, []
    for r in rs: edges += [(n + i, n + (i + 1) % len(r)) for i in range(len(r))]; n += len(r)
    V = [Vector(a) for a in A] + [Vector(k) for k in keep]
    vs, _, fs, *_ = delaunay_2d_cdt(V, edges, [], 0, 1e-4)
    P = np.array([v[:] for v in vs]); H = dist(P).min(1) * slope
    tri = []
    for f in fs:
        c = P[list(f)].mean(0)
        if isin(c): tri += [f[0], f[1], f[2]] if np.cross(P[f[1]] - P[f[0]], P[f[2]] - P[f[0]]) < 0 else [f[0], f[2], f[1]]
    return [[round(v * 10) for p, h in zip(P, H) for v in (p[0], h, p[1])], tri]
for e in E:
    t = e.get('tags', {})
    k = t.get('building')
    if not k or e['type'] == 'node' or e['id'] in parts_of or num(t.get('layer')) == -1 or k == 'construction' and not t.get('building:levels'): continue
    name = t.get('name', '')
    for poly, holes in shapes(e):
        poly = tidy(poly); holes = [tidy(h) for h in holes if abs(area(h)) > 6]
        c = mid(poly)
        if not near(c) or abs(area(poly)) < 4 or len(poly) < 3: continue
        A, uni = abs(area(poly)), on(c)
        fl = num(t.get('building:levels')) or FLOORS.get(name)
        if name in FLOORS and uni: fl = num(t.get('building:levels')) or FLOORS[name]
        look = WALL.get(name) or ('roof' if k == 'roof' else 'glass' if k == 'greenhouse' or '溫室' in name else 'old' if name in OLD else None)
        if not fl:
            fl = {'residential': 5, 'apartments': 7, 'dormitory': 5, 'house': 2, 'commercial': 8, 'office': 10, 'warehouse': 1, 'service': 1, 'roof': 1, 'greenhouse': 1, 'university': 4, 'school': 4, 'industrial': 2, 'church': 3}.get(k)
            if not fl: fl = 1 if A < 90 or '配電' in name else 2 if A < 220 else 3 if uni else 5
        h = num(t.get('height')) or fl * (3.8 if uni and fl > 1 else 3.3) + (.4 if fl > 1 else .6)
        look = look or ('tower' if h > 45 or k in ('office', 'commercial') and h > 24 else ['tile', 'tile', 'lab'][e['id'] % 3] if uni else 'flat')
        base = (num(t.get('building:min_level')) or 0) * 3.4
        if look == 'gate': h = 5.2
        if look == 'library': h = 20
        if look == 'glass': h = max(3, min(h, 5))
        if look == 'roof': base, h = (h if num(t.get('height')) else max(2.8, min(h, 4.5))), 0
        roof = None
        if look in ('old', 'library') or t.get('roof:shape') in ('hipped', 'gabled') and A < 900:
            if look == 'old': h = max(h - .6, 3.6)
            try: roof = hip(poly, holes, .55, .8 if look != 'library' else 1.1)
            except Exception as x: print('flat roof for', name, x)
        solid.append((poly, holes))
        if look == 'skip': continue
        if area(poly) < 0: poly = poly[::-1]
        holes = [q[::-1] if area(q) > 0 else q for q in holes]
        B.append([look, round(h * 10), round(base * 10), e['id'] % 997, name if uni else '', dm(poly), [dm(q) for q in holes], *([roof] if roof else [])])

print('buildings done', flush=True)
# ---------- roads
WIDE = {'trunk': 9, 'trunk_link': 5.5, 'primary': 11, 'secondary': 10, 'secondary_link': 5, 'tertiary': 8, 'tertiary_link': 6, 'residential': 6, 'unclassified': 6, 'service': 4.6,
        'pedestrian': 5, 'footway': 2.4, 'cycleway': 2.6, 'path': 1.6, 'steps': 2.4, 'track': 3}
roads, decks, ways = [], [], []
for e in E:
    t = e.get('tags', {}); k = t.get('highway')
    if e['type'] != 'way' or k not in WIDE or t.get('tunnel') or t.get('indoor') == 'yes' or (num(t.get('layer')) or 0) < 0: continue
    w = num(t.get('width')) or (num(t.get('lanes')) * 3.3 + 1 if num(t.get('lanes')) and k not in ('service', 'footway') else WIDE[k])
    up = t.get('bridge') and (num(t.get('layer')) or 1) > 0
    if up and k not in ('footway', 'steps', 'cycleway', 'path', 'unclassified', 'service'):
        ways.append((e, w, num(t.get('layer')) or 1)); continue
    p = [pt(q) for q in e['geometry']]
    if not any(near(q) for q in p): continue
    if t.get('area') == 'yes' and len(p) > 3: roads.append(['area', 0, dm(p)]); continue
    paved = k in ('pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track')
    roads.append(['walk' if paved else 'main' if k in ('primary', 'secondary', 'trunk') else 'road', round(w * 10), dm(tidy(p, .15, False))])
# flyovers: rise from the street at 6 % to 6.5 m per level
ground = {n for e in E if e['type'] == 'way' and e.get('tags', {}).get('highway') and not e['tags'].get('bridge') and not e['tags'].get('tunnel') for n in e['nodes']}
links, level, at = collections.defaultdict(list), {}, {}
for e, w, l in ways:
    for i, n in enumerate(e['nodes']):
        at[n] = pt(e['geometry'][i]); level[n] = max(level.get(n, 0), l)
        if i: d = math.dist(at[n], at[e['nodes'][i - 1]]); links[n].append((e['nodes'][i - 1], d)); links[e['nodes'][i - 1]].append((n, d))
far = {n: 0. for n in at if n in ground}; heap = [(0., n) for n in far]
while heap:
    d, n = heapq.heappop(heap)
    if d > far[n]: continue
    for m, q in links[n]:
        if d + q < far.get(m, 1e9): far[m] = d + q; heapq.heappush(heap, (d + q, m))
for e, w, l in ways:
    p = [(*at[n], min(6.5 * level[n], far.get(n, 1e9) * .06)) for n in e['nodes']]
    fine = []
    for a, b in zip(p, p[1:]):
        n = max(1, round(math.dist(a[:2], b[:2]) / 14))
        fine += [tuple(a[i] + (b[i] - a[i]) * k / n for i in range(3)) for k in range(n)]
    fine.append(p[-1])
    if any(near(q) for q in fine): decks.append([round(w * 10), [round(v * 10) for q in fine for v in q]])

# ---------- lawns, water, pitches, walls
green, water, pitch, field, walls, bikes = [], [], [], [], [], []
woods = []
for e in E:
    t = e.get('tags', {})
    if e['type'] == 'node':
        continue
    if t.get('barrier') in ('wall', 'fence', 'hedge', 'retaining_wall') and e['type'] == 'way':
        p = tidy([pt(q) for q in e['geometry']], .2, False)
        if near(p[0]): walls.append([t['barrier'], round((num(t.get('height')) or {'wall': 1.9, 'fence': 1.7, 'hedge': 1.2, 'retaining_wall': .8}[t['barrier']]) * 10), dm(p)])
        continue
    if t.get('building'): continue
    for poly, holes in shapes(e):
        poly = tidy(poly, .15); c = mid(poly)
        if not near(c) or len(poly) < 3: continue
        s = [dm(poly), [dm(tidy(h, .15)) for h in holes]]
        if t.get('natural') == 'water' or t.get('landuse') == 'basin' or t.get('leisure') == 'swimming_pool':
            if not any(inside(c, b[0]) for b in solid): water.append(s)
        elif t.get('landuse') == 'farmland' or '農場' in t.get('name', '') and t.get('leisure') != 'park': field.append(s)
        elif t.get('leisure') == 'pitch' and t.get('surface') != 'grass':
            if not any(inside(c, b[0]) for b in solid): pitch.append([t.get('sport', ''), *s])
        elif t.get('landuse') in ('grass', 'forest', 'meadow', 'village_green') or t.get('leisure') in ('garden', 'park', 'pitch') or t.get('natural') in ('wood', 'scrub', 'grassland'):
            green.append(s); woods.append((poly, holes, 3 if t.get('landuse') == 'forest' or t.get('natural') == 'wood' else .25 if t.get('leisure') == 'pitch' else 1, on(c)))
        elif t.get('amenity') in ('bicycle_parking',) and on(c): bikes.append(dm([c]) + [round(math.degrees(max(((math.dist(a, b), math.atan2(b[1] - a[1], b[0] - a[0])) for a, b in zip(poly, poly[1:] + poly[:1])))[1])), round(max(math.dist(a, b) for a, b in zip(poly, poly[1:] + poly[:1])) * 10)])

print('ground done', flush=True)
# ---------- trees: mapped ones, rows, then groves on the lawns
size = 2 * HALF
taken = np.zeros((size, size), bool)  # one square metre each
gx, gz = np.meshgrid(np.arange(size) + .5 + MID[0] - HALF, np.arange(size) + .5 + MID[1] - HALF)
def box(p, m):
    a = np.array(p); lo, hi = a.min(0) - m, a.max(0) + m
    i0, i1 = [int(np.clip(v - MID[0] + HALF, 0, size)) for v in (lo[0], hi[0] + 1)]; j0, j1 = [int(np.clip(v - MID[1] + HALF, 0, size)) for v in (lo[1], hi[1] + 1)]
    return slice(j0, j1), slice(i0, i1)
def cover(p, holes=(), m=0.):
    s = box(p, m); X, Z = gx[s], gz[s]; hit = np.zeros(X.shape, bool)
    for q in (p, *holes):
        for i in range(len(q)):
            a, b = q[i - 1], q[i]
            if a[1] == b[1]: continue
            hit ^= ((a[1] > Z) != (b[1] > Z)) & (X < (b[0] - a[0]) * (Z - a[1]) / (b[1] - a[1]) + a[0])
    if m:
        for i in range(len(p)): hit |= along(p[i - 1], p[i], X, Z) < m
    return s, hit
def along(a, b, X, Z):
    dx, dz = b[0] - a[0], b[1] - a[1]; t = np.clip(((X - a[0]) * dx + (Z - a[1]) * dz) / (dx * dx + dz * dz or 1), 0, 1)
    return np.hypot(X - a[0] - t * dx, Z - a[1] - t * dz)
pairs = lambda v: list(zip(v[::2], v[1::2]))
for p, h in solid:
    s, hit = cover(p, h, 3.2); taken[s] |= hit
for k, w, p in roads:
    q = [(a / 10, b / 10) for a, b in pairs(p)]
    for a, b in zip(q, q[1:]):
        s = box([a, b], w / 20 + 2); taken[s] |= along(a, b, gx[s], gz[s]) < w / 20 + (1.2 if k == 'walk' else 1.8)
for w, p in decks:
    q = [(p[i] / 10, p[i + 2 - 1] / 10) for i in range(0, len(p), 3)]
    for a, b in zip(q, q[1:]): s = box([a, b], w / 20 + 6); taken[s] |= along(a, b, gx[s], gz[s]) < w / 20 + 5
for p, h in [((lambda f: [(a / 10, b / 10) for a, b in pairs(f)])(s[0]), 0) for s in water] + [([(a / 10, b / 10) for a, b in pairs(s[1])], 0) for s in pitch]:
    s, hit = cover(p, (), 2); taken[s] |= hit
taken[np.hypot(gx, gz) < 24] = True
BELL = pt({'lat': 25.0171283, 'lon': 121.536774})
taken[np.hypot(gx - BELL[0], gz - BELL[1]) < 11] = True
trees = []
def plant(p, kind, tall, room, force=False):
    if not near(p): return False
    i, j = int(p[0] - MID[0] + HALF), int(p[1] - MID[1] + HALF)
    if not (0 <= i < size and 0 <= j < size) or taken[j, i] and not force: return False
    if math.hypot(p[0], p[1]) < 7: return False
    trees.append([kind, round(p[0] * 10), round(p[1] * 10), round(tall * 10)])
    s = box([p], room); taken[s] |= np.hypot(gx[s] - p[0], gz[s] - p[1]) < room
    return True
for e in E:
    t = e.get('tags', {})
    if t.get('natural') == 'tree' and e['type'] == 'node':
        n = t.get('species:zh', '') + t.get('name', '') + t.get('species', '')
        k = 'palm' if '椰子' in n or t.get('leaf_type') == 'palm' or 'Roystonea' in n + t.get('genus', '') else 'cone' if any(w in n for w in ('柏', '松', '杉')) or t.get('leaf_type') == 'needleleaved' else 'leaf'
        plant(pt(e), k, {'palm': 13.5, 'cone': 7, 'leaf': 10}[k] * rnd.uniform(.88, 1.14), 3, True)
    elif t.get('natural') == 'tree_row':
        p = [pt(q) for q in e['geometry']]
        for a, b in zip(p, p[1:]):
            n = max(1, round(math.dist(a, b) / 8))
            for i in range(n): plant((a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n), 'palm' if not t.get('leaf_type') and on(a) else 'leaf', rnd.uniform(9, 14), 3.4)
mapped = len(trees)
for poly, holes, dense, uni in sorted(woods, key=lambda w: -w[3]):
    a = np.array(poly)
    for _ in range(int(abs(area(poly)) / (75 if uni else 110) * dense) + 1):
        if len(trees) >= 1750: break
        p = rnd.uniform(a.min(0), a.max(0))
        if inside(p, poly) and not any(inside(p, h) for h in holes): plant(p, 'leaf', 5.5 + 8 * rnd.random() ** 1.3, 4.6)

spots = {'bell': pt({'lat': 25.0171283, 'lon': 121.536774}), 'tower': pt({'lat': 25.03396, 'lon': 121.56447})}
for e in E:
    n = e.get('tags', {}).get('name')
    if n not in ('湖心亭', '台大正門', '總圖書館') or not e.get('tags', {}).get('building'): continue
    q = [a for s in shapes(e) for a in s[0]]
    if n == '總圖書館': spots['library'] = (min(a[0] for a in q), (min(a[1] for a in q) + max(a[1] for a in q)) / 2)
    else: spots['pavilion' if n == '湖心亭' else 'gate'] = tuple((min(a[k] for a in q) + max(a[k] for a in q)) / 2 for k in (0, 1))
data = {'spots': {k: [round(v, 1) for v in p] for k, p in spots.items()}, 'note': '(c) OpenStreetMap contributors, ODbL 1.0', 'campus': [dm(c) for c in campus], 'buildings': B, 'roads': roads, 'decks': decks, 'green': green, 'water': water, 'pitch': pitch, 'field': field, 'walls': walls, 'bikes': bikes, 'trees': trees}
json.dump(data, open(out + '/ntu.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print('buildings', len(B), collections.Counter(b[0] for b in B), 'with tiled roof', sum(len(b) > 7 for b in B), 'roof triangles', sum(len(b[7][1]) // 3 for b in B if len(b) > 7))
print('roads', len(roads), 'decks', len(decks), 'green', len(green), 'water', len(water), 'pitch', len(pitch), 'field', len(field), 'walls', len(walls), 'bikes', len(bikes), 'trees', mapped, len(trees), collections.Counter(t[0] for t in trees))
print(data['spots'], 'bytes', len(open(out + '/ntu.json').read()))
