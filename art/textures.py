"""Packs the photographed CC0 materials (polyhaven.com) for the simulator.
blender -b --factory-startup --python textures.py -- <source folder> <assets folder>
name_c.webp  colour, evened out so tiles do not show
name_n.webp  R,G slope   B roughness x cavity"""
import bpy, sys, os
import numpy as np
SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
os.makedirs(OUT, exist_ok=True)
ONLY = sys.argv[sys.argv.index('--') + 3:]
SETS = {  # out name: (source, colour size, relief size, evening-out)
    'grass': ('leafy_grass', 1024, 512, .8), 'dry': ('sparse_grass', 512, 512, .8), 'gravel': ('gravelly_sand', 512, 512, .8),
    'asphalt': ('asphalt_track', 1024, 512, .7), 'rock': ('rock_face_03', 1024, 1024, .5), 'tile': ('clay_roof_tiles_02', 1024, 512, .5),
    'slate': ('grey_roof_tiles_02', 512, 512, .5), 'plaster': ('painted_plaster_wall', 512, 512, .6), 'brick': ('red_brick_03', 1024, 512, .5),
    'planks': ('weathered_planks', 512, 512, .5), 'bark': ('pine_bark', 512, 512, .4), 'concrete': ('concrete_floor_worn_001', 512, 512, .6),
    'metal': ('container_side', 512, 512, .5), 'soil': ('farm_soil', 512, 512, .7),
}


def load(f, raw=False):
    i = bpy.data.images.load(f)
    if raw:
        i.colorspace_settings.name = 'Non-Color'
    a = np.empty(i.size[0] * i.size[1] * 4, np.float32)
    i.pixels.foreach_get(a)
    return a.reshape(i.size[1], i.size[0], 4)[..., :3]


def half(a):
    return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4


def blur(a, r):
    f = np.fft.fft2(a, axes=(0, 1))
    y = np.fft.fftfreq(a.shape[0])[:, None]
    x = np.fft.fftfreq(a.shape[1])[None]
    return np.real(np.fft.ifft2(f * np.exp(-2 * (np.pi * r) ** 2 * (x * x + y * y))[..., None], axes=(0, 1)))


def save(a, path, q):
    h, w = a.shape[:2]
    i = bpy.data.images.new('o', w, h, float_buffer=False)
    i.colorspace_settings.name = 'Non-Color'
    b = np.ones((h, w, 4), np.float32)
    b[..., :a.shape[2]] = np.clip(a, 0, 1)
    i.pixels.foreach_set(b.ravel())
    i.filepath_raw = path
    i.file_format = 'WEBP'
    i.save(filepath=path, quality=q)
    print(os.path.basename(path), w, h, os.path.getsize(path) // 1024, 'kB', flush=True)


info = []
for out, (src, cs, ns, even) in SETS.items():
    if ONLY and out not in ONLY:
        continue
    c = load(f'{SRC}/{src}_Diffuse.jpg', True)  # stay in sRGB numbers
    n = load(f'{SRC}/{src}_nor_gl.jpg', True)
    arm = f'{SRC}/{src}_arm.jpg'
    if os.path.exists(arm):
        a = load(arm, True)
        ao, ro = a[..., 0], a[..., 1]
    else:
        ro = load(f'{SRC}/{src}_Rough.jpg', True)[..., 0]
        ao = load(f'{SRC}/{src}_AO.jpg', True)[..., 0]
    mean = c.mean((0, 1))
    c = c - (blur(c, 90) - mean) * even
    c = c * (.55 + .45 * ao[..., None])
    n = np.dstack([n[..., 0], n[..., 1], ro])
    while c.shape[0] > cs:
        c = half(c)
    while n.shape[0] > ns:
        n = half(n)
    save(c, f'{OUT}/{out}_c.webp', 82)
    save(n, f'{OUT}/{out}_n.webp', 84)
    info.append((out, (c.mean((0, 1)) ** 2.2).round(4).tolist()))
print('MEAN', dict(info))

if ONLY and 'sky' not in ONLY:
    sys.exit()
# sky: upper half only, sun removed (the simulator draws it)
s = load(f'{SRC}/sky.hdr', True)
h, w = s.shape[:2]
lum = s @ np.array([.2126, .7152, .0722])
j, i = np.unravel_index(lum.argmax(), lum.shape)
print('SUN azimuth u', (i + .5) / w, 'elevation', ((j + .5) / h - .5) * 180, 'peak', lum.max())
up = s[h // 2:]
print('horizon', up[4:30].mean((0, 1)), 'zenith', up[-60:].mean((0, 1)), 'mean', up.mean((0, 1)))
save((np.clip(up, 0, 4) / 4) ** (1 / 2.6), f'{OUT}/sky.webp', 97)
