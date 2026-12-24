"""blender -b --factory-startup --python circuit.py -- <f1-circuits.geojson> <assets>

Interlagos at full size: centre line from github.com/bacinger/f1-circuits (MIT),
heights from the open terrain tiles on AWS (NASA SRTM).
Writes interlagos.bin: Int16 centimetres, see js/circuit.js for the layout.
"""
import bpy, json, math, os, sys, tempfile, urllib.request
import numpy as np

src, out = sys.argv[sys.argv.index('--') + 1:]
f = next(f for f in json.load(open(src))['features'] if 'Interlagos' in f['properties']['Name'])
c = np.array(f['geometry']['coordinates'], float)[:-1]
lon0, lat0 = -46.69804186549709, -23.700953163742682
KX, KY = 111320 * math.cos(math.radians(lat0)), 110770
HOME = np.array([-60., 300.])  # launch pad: grass above the infield bends
P = np.stack([(c[:, 0] - lon0) * KX, -(c[:, 1] - lat0) * KY], 1) - HOME  # x east, z south

# ---- heights
Z, n, tiles = 14, 2 ** 14, {}
def tile(k):
    if k not in tiles:
        b = urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{k[0]}/{k[1]}.png', timeout=30).read()
        path = os.path.join(tempfile.mkdtemp(), 'tile.png')
        open(path, 'wb').write(b)
        im = bpy.data.images.load(path)
        im.colorspace_settings.name = 'Non-Color'
        a = np.round(np.array(im.pixels[:]).reshape(256, 256, 4)[::-1] * 255)
        tiles[k] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return tiles[k]
def raw(x, z):
    x, z = x + HOME[0], z + HOME[1]
    lat, lon = np.radians(lat0 - z / KY), lon0 + x / KX
    X = (lon + 180) / 360 * n * 256 - .5
    Y = (1 - np.arcsinh(np.tan(lat)) / math.pi) / 2 * n * 256 - .5
    x0, y0 = int(X.min()) - 1, int(Y.min()) - 1
    x1, y1 = int(X.max()) + 3, int(Y.max()) + 3
    big = np.block([[tile((i, j)) for i in range(x0 // 256, x1 // 256 + 1)] for j in range(y0 // 256, y1 // 256 + 1)])
    X, Y = X - x0 // 256 * 256, Y - y0 // 256 * 256
    i, j = X.astype(int), Y.astype(int)
    u, v = X - i, Y - j
    return (big[j, i] * (1 - u) + big[j, i + 1] * u) * (1 - v) + (big[j + 1, i] * (1 - u) + big[j + 1, i + 1] * u) * v
def blur(a, s):
    k = np.exp(-np.arange(-3 * math.ceil(s), 3 * math.ceil(s) + 1) ** 2 / (2 * s * s)); k /= k.sum()
    for ax in (0, 1):
        a = np.apply_along_axis(lambda r: np.convolve(np.pad(r, len(k) // 2, mode='edge'), k, 'valid'), ax, a)
    return a
smooth = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))

# ---- centre line: smooth curve through the surveyed points, 2400 even steps
def catmull(P, k=24):
    q = [np.roll(P, s, 0) for s in (1, 0, -1, -2)]
    d = [np.linalg.norm(q[i + 1] - q[i], axis=1)[:, None] ** .5 for i in range(3)]
    t = np.linspace(0, 1, k, endpoint=False)[None, :, None]
    p0, p1, p2, p3 = [a[:, None] for a in q]; a, b, e = [x[:, None] for x in d]
    m1 = b * ((p1 - p0) / a - (p2 - p0) / (a + b) + (p2 - p1) / b)
    m2 = b * ((p2 - p1) / b - (p3 - p1) / (b + e) + (p3 - p2) / e)
    return ((2 * t**3 - 3 * t**2 + 1) * p1 + (t**3 - 2 * t**2 + t) * m1 + (3 * t**2 - 2 * t**3) * p2 + (t**3 - t**2) * m2).reshape(-1, 2)
N = 2400
def even(C, *more):
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.roll(C, -1, 0) - C, axis=1))])
    g = np.arange(N) * s[-1] / N
    return np.stack([np.interp(g, s, np.append(C[:, i], C[0, i])) for i in (0, 1)], 1), s[-1]
def ring(v, sigma):
    k = np.exp(-.5 * (np.minimum(np.arange(N), N - np.arange(N)) / sigma) ** 2)
    return np.real(np.fft.ifft(np.fft.fft(v) * np.fft.fft(k / k.sum())))
T, L = even(catmull(P))
T = np.stack([ring(T[:, i], 4) for i in (0, 1)], 1)
T, L = even(T)
ds = L / N

# ---- terrain: 5 m grid around the circuit, real heights, shaped to the track
MID, CELL, SIDE = np.array([137., -218.]), 5, 305
ax = (np.arange(SIDE) - (SIDE - 1) / 2) * CELL
gx, gz = np.meshgrid(ax + MID[0], ax + MID[1])
H = blur(raw(gx, gz), 4)
def pick(x, z):
    u, v = (x - gx[0, 0]) / CELL, (z - gz[0, 0]) / CELL
    i, j = u.astype(int), v.astype(int); u, v = u - i, v - j
    return (H[j, i] * (1 - u) + H[j, i + 1] * u) * (1 - v) + (H[j + 1, i] * (1 - u) + H[j + 1, i + 1] * u) * v
E = ring(pick(T[:, 0], T[:, 1]), 38 / ds)
E = E.max() - (E.max() - E) * 43 / (E.max() - E.min())  # official height difference
base = pick(np.array([0.]), np.array([0.]))[0]
s = np.minimum(np.arange(N), N - np.arange(N)) * ds
shelf = np.where((np.arange(N) * ds < 170) | (np.arange(N) * ds > L - 260), 50, 19).astype(float)  # pits and paddock
shelf = ring(shelf, 8)
top, wsum, near, edge = np.zeros_like(H), np.zeros_like(H), np.full(H.shape, 1e9), np.full(H.shape, 1e9)
for i in range(0, N, 2):
    d = np.hypot(gx - T[i, 0], gz - T[i, 1])
    w = 1 / (d + 1.5) ** 5
    top += w * E[i]; wsum += w
    edge = np.minimum(edge, d - shelf[i]); near = np.minimum(near, d)
H += (top / wsum - H) * (1 - smooth(edge / 48))
# launch pad lawn
d = np.hypot(gx, gz)
H += (base - H) * (1 - smooth((d - 26) / 40))
# lake in the low ground beside the "Descida do Lago"
free = near - 1e4 * (np.hypot(gx - 120, gz + 370) > 110)
j, i = np.unravel_index(np.argmax(free), free.shape)
R = min(48, free[j, i] - 26); lake = np.array([gx[j, i], gz[j, i]])
d = np.hypot(gx - lake[0], gz - lake[1])
level = H[d < R].min() - .3
H = np.where(d < R + 30, (level + .5 + (H - level - .5) * smooth((d - R - 2) / 28)), H)
H = np.where(d < R + 2, level - 1.6 * (1 - smooth((d - R + 6) / 8)) + .5 * smooth((d - R + 1) / 3), H)
H -= base; E = E - base; level -= base
# wide surroundings, 60 m grid
WS, WC = 61, 60
ax = (np.arange(WS) - (WS - 1) / 2) * WC
F = blur(raw(*np.meshgrid(ax + MID[0], ax + MID[1])), 1) - base
k = np.linalg.norm((lambda a, b: a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0])(np.roll(T, -4, 0) - T, T - np.roll(T, 4, 0))[:, None], axis=1) / (4 * ds) ** 3
grade = np.gradient(E, ds)
print(f'length {L:.0f} (official 4309), min radius {1 / k.max():.1f}, height {E.min():.1f}..{E.max():.1f}, steepest {100 * abs(grade).max():.1f}%')
print('lake', lake, R, level, 'terrain', H.min(), H.max(), 'start', T[0], E[0])
head = np.array([N, SIDE, CELL, MID[0], MID[1], WS, WC, 0]) 
data = np.concatenate([head, np.array([*lake, R, level]) * 10, T.ravel() * 20, E * 100, H.ravel() * 100, F.ravel() * 10])
assert abs(data).max() < 32767
np.round(data).astype('<i2').tofile(out + '/interlagos.bin')
