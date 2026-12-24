"""blender -b --factory-startup --python build.py -- <scans> <assets> <cars|nature|...>"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
src, out, *what = sys.argv[sys.argv.index('--') + 1:]
for w in what:
    clear()
    p = Pack()
    m = __import__(w)
    m.build(p, src, out) if w == 'nature' else m.build(p)
    p.save(f'{out}/{w}.bin')
