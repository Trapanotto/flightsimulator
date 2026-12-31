"""Raster stage of the elevation bake: Copernicus GLO-30 -> z13 grid of src/world/FORMAT.md.

usage: python -I scripts/bake_heights.py DEM_DIR LAKES_BIN BORDER_GEOJSON WORK_DIR
then:  node scripts/bake_heights.ts WORK_DIR

Writes heights.f32 (12289 x 16385), shore.i16 (decimetres, positive = water), fixes.u32
(grid indices of runway samples) and cover.u8 (z12 parents: 1 = detail area, 2 = always keep).
LAKES_BIN: gzip JSON [[id, name, level, [[ring deltas in 1e-6 deg]]]]. Source: BAFU.
BORDER_GEOJSON: swisstopo ch.swisstopo.swissboundaries3d-land-flaeche.fill, feature CH, as delivered by
the identify service of api3.geo.admin.ch in WGS 84. Needs numpy scipy rasterio pillow.
"""

import glob
import gzip
import json
import math
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import rasterio
from PIL import Image, ImageDraw
from scipy import ndimage as nd

DEM, LAKES, BORDER, WORK = sys.argv[1:5]
W, H = 4 * 32 * 128 + 1, 3 * 32 * 128 + 1
N13 = 2**13 * 128
X0, Y0 = 132 * 32 * 128, 89 * 32 * 128
LAT0 = 46.8
CELL = 40075016.68557849 * math.cos(math.radians(LAT0)) / N13
WEST, NORTH = 5, 48
DW, DH = 7 * 3600, 3 * 3600
BLOCK, PAD, SS = 1024, 44, 2

MEASURED = {17: 270.58, 24: 372.13, 60: 405.94, 64: 557.67, 66: 563.78}
PEAKS = [
    ("Matterhorn", 7.6586, 45.9764, 4478, 350),
    ("Eiger", 8.0053, 46.5776, 3967, 350),
    ("Moench", 7.9973, 46.5585, 4110, 350),
    ("Jungfrau", 7.9626, 46.5368, 4158, 350),
    ("Weisshorn", 7.7161, 46.1014, 4506, 350),
    ("Piz Bernina", 9.9081, 46.3825, 4049, 350),
    ("Titlis", 8.4377, 46.7720, 3238, 350),
    ("Saentis", 9.3433, 47.2494, 2502, 350),
    ("Pilatus", 8.2430, 46.9786, 2128, 900),
]


def to_px(lon, lat):
    lon, lat = np.asarray(lon, float), np.asarray(lat, float)
    x = (lon + 180) / 360 * N13 - X0
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * N13 - Y0
    return x, y


def to_dem(x, y):
    lon = (np.asarray(x, float) + X0) / N13 * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (np.asarray(y, float) + Y0) / N13))))
    return (lon - WEST) * 3600, (NORTH - lat) * 3600


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def dem():
    return np.memmap(f"{WORK}/dem.f32", np.float32, "r", shape=(DH, DW))


def sample(d, x, y):
    u, v = to_dem(x, y)
    c0, r0 = max(0, int(u.min()) - 8), max(0, int(v.min()) - 8)
    part = np.array(d[r0 : int(v.max()) + 10, c0 : int(u.max()) + 10])
    return nd.map_coordinates(part, [v - r0, u - c0], order=3, mode="nearest")


def read_dem(path):
    lat, lon = (int(v) for v in re.search(r"_N(\d+)_00_E(\d+)_00", path).groups())
    a = rasterio.open(path).read(1)
    r, c = (NORTH - 1 - lat) * 3600, (lon - WEST) * 3600
    np.memmap(f"{WORK}/dem.f32", np.float32, "r+", shape=(DH, DW))[r : r + 3600, c : c + 3600] = a
    # Water bodies are edited to one exact value per lake or river reach.
    flat = nd.maximum_filter(a, 3) == nd.minimum_filter(a, 3)
    label, n = nd.label(flat)
    size = np.bincount(label.ravel())
    size[0] = 0
    water = nd.binary_dilation((size > 380)[label], np.ones((3, 3)))
    np.memmap(f"{WORK}/water.u8", np.uint8, "r+", shape=(DH, DW))[r : r + 3600, c : c + 3600] = water


def load_lakes():
    lakes = []
    d = dem()
    for id_, name, alt, shapes in json.loads(gzip.open(LAKES).read()):
        for shape in shapes:
            rings = []
            for deltas in shape:
                p = np.cumsum(np.array(deltas, float).reshape(-1, 2), axis=0) * 1e-6
                rings.append(np.stack(to_px(p[:, 0], p[:, 1]), 1))
            lo, hi = rings[0].min(0), rings[0].max(0)
            w, h = (np.ceil(hi - lo).astype(int) + 2) * 2
            im = Image.new("L", (int(w), int(h)))
            g = ImageDraw.Draw(im)
            for k, r in enumerate(rings):
                g.polygon([tuple(v) for v in (r - lo) * 2], fill=0 if k else 1)
            m = np.asarray(im)
            core = nd.binary_erosion(m, iterations=3)
            r, c = np.nonzero(core if core.sum() > 20 else m)
            if not len(r):
                continue
            pick = slice(None, None, max(1, len(r) // 20000))
            u, v = to_dem(c[pick] / 2 + lo[0], r[pick] / 2 + lo[1])
            med = float(np.median(d[v.round().astype(int), u.round().astype(int)]))
            level = MEASURED.get(id_, med if alt == 0 or med > alt - 3 else float(alt))
            lakes.append((level, rings, lo, hi))
    return lakes


def load_runways():
    src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../src/core/places.ts")).read()
    out = []
    d = dem()
    for code, a, b, c, e in re.findall(r"\['(LS\w\w)', '[^']+', '\d+', ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+), \d+\]", src):
        p = np.array(to_px(float(a), float(b))) * CELL
        q = np.array(to_px(float(c), float(e))) * CELL
        length = float(np.hypot(*(q - p)))
        t = (q - p) / length
        s = np.arange(0, length + 1, 25.0)
        o = np.arange(-30, 31, 10.0)
        P = p + s[:, None, None] * t + o[None, :, None] * np.array([-t[1], t[0]])
        prof = np.median(sample(d, P[..., 0] / CELL, P[..., 1] / CELL), 1)
        k = [(prof[j] - prof[i]) / (s[j] - s[i]) for i in range(len(s)) for j in range(i + 8, len(s))]
        slope = float(np.median(k))
        base = float(np.median(prof - slope * s))
        print(f"runway {code} {length:.0f} m, {base:.1f} -> {base + slope * length:.1f} m", flush=True)
        out.append((p, t, length, base, slope))
    return out


def load_peaks():
    d = dem()
    out = []
    for name, lon, lat, top, radius in PEAKS:
        x, y = to_px(lon, lat)
        r = int(radius / CELL)
        xs, ys = np.meshgrid(np.arange(round(float(x)) - r, round(float(x)) + r + 1), np.arange(round(float(y)) - r, round(float(y)) + r + 1))
        h = sample(d, xs, ys)
        i = int(np.argmax(h))
        print(f"peak {name}: {h.flat[i]:.0f} -> {top}", flush=True)
        out.append((int(xs.flat[i]), int(ys.flat[i]), top - float(h.flat[i])))
    return out


def block(job):
    bx, by = job
    x0, y0 = bx * BLOCK - PAD, by * BLOCK - PAD
    n = BLOCK + 2 * PAD + 1
    xs, ys = np.meshgrid(np.arange(x0, x0 + n), np.arange(y0, y0 + n))
    h = sample(dem(), xs, ys).astype(np.float32)

    # The source is a surface model: open away small bumps where the wider terrain is flat.
    wide = nd.gaussian_filter(h, 7)
    gy, gx = np.gradient(wide, CELL)
    weight = 1 - smooth(0.05, 0.16, np.hypot(gx, gy))
    if weight.max() > 0:
        ground = nd.gaussian_filter(nd.grey_opening(h, (7, 7)), 1.5)
        # Keep steps that are real terrain: the correction fades out beyond tree height.
        diff = np.abs(h - ground)
        h -= (h - ground) * weight * 0.9 * (1 - smooth(25, 45, diff))

    for px, py, delta in PEAKDATA:
        if x0 - 20 < px < x0 + n + 20 and y0 - 20 < py < y0 + n + 20:
            h += delta * np.exp(-((xs - px) ** 2 + (ys - py) ** 2) * (CELL / (70 + delta)) ** 2)

    fixed = np.zeros(h.shape, bool)
    for p, t, length, base, slope in RUNWAYS:
        qx, qy = xs * CELL - p[0], ys * CELL - p[1]
        s = qx * t[0] + qy * t[1]
        o = np.abs(-qx * t[1] + qy * t[0])
        dist = np.hypot(np.maximum(o - 90, 0), np.maximum(np.maximum(-250 - s, s - length - 250), 0))
        if dist.min() > 200:
            continue
        w = 1 - smooth(0, 200, dist)
        h += (base + slope * np.clip(s, 0, length) - h) * w
        fixed |= dist <= 0

    # Shore distance on a supersampled raster.
    m = n * SS
    level = Image.new("F", (m, m), -1e9)
    draw = ImageDraw.Draw(level)
    for z, rings, lo, hi in LAKEDATA:
        if hi[0] < x0 or hi[1] < y0 or lo[0] > x0 + n or lo[1] > y0 + n:
            continue
        for k, r in enumerate(rings):
            q = (r - (x0, y0) + 0.5) * SS - 0.5
            draw.polygon([tuple(v) for v in q], fill=-1e9 if k else z)
    lv = np.asarray(level)
    swiss = lv > -1e8
    u, v = to_dem(xs[0], ys[:, 0])
    c0, r0 = max(0, int(u[0]) - 2), max(0, int(v[0]) - 2)
    raw = np.array(np.memmap(f"{WORK}/water.u8", np.uint8, "r", shape=(DH, DW))[r0 : int(v[-1]) + 4, c0 : int(u[-1]) + 4])
    shore = np.full(h.shape, -1e4, np.float32)
    lakeh = np.full(h.shape, -1e9, np.float32)
    if raw.any() or swiss.any():
        extra = np.zeros((m, m), bool)
        if raw.any():
            f = (np.arange(m) + 0.5) / SS - 0.5
            uu, vv = to_dem(x0 + f, y0 + f)
            grid = np.meshgrid(vv - r0, uu - c0, indexing="ij")
            extra = nd.map_coordinates(nd.gaussian_filter(raw.astype(np.float32), 1.0), grid, order=1, mode="nearest") > 0.5
            # The outlines win around mapped lakes.
            if swiss.any():
                extra &= nd.distance_transform_edt(~swiss) > 180 / CELL * SS
        water = swiss | extra
        if water.any():
            dist = nd.distance_transform_edt(water).astype(np.float32) - 0.5
            if not water.all():
                dist[~water] = 0.5 - nd.distance_transform_edt(~water)[~water]
            else:
                dist[:] = 1e4
            dist *= CELL / SS
            at = np.arange(n) * SS + SS // 2 - 0.5
            g = np.meshgrid(at, at, indexing="ij")
            shore = nd.map_coordinates(dist, g, order=1, mode="nearest").astype(np.float32)
            i = np.minimum((at + 0.5).astype(int), m - 1)
            # Highest level within one sample, so that samples right on the outline find theirs.
            top = np.maximum.reduce([lv[np.ix_(np.clip(i + a, 0, m - 1), np.clip(i + b, 0, m - 1))] for a in (-2, 0, 2) for b in (-2, 0, 2)])
            wet = shore > 0
            river = wet & (top < -1e8)
            if river.any():
                du, dv = to_dem(xs[river], ys[river])
                d = dem()
                r, c = dv.round().astype(int), du.round().astype(int)
                rl = np.min([d[np.clip(r + a, 0, DH - 1), np.clip(c + b, 0, DW - 1)] for a in (-1, 0, 1) for b in (-1, 0, 1)], 0)
                top[river] = rl
            lakeh = np.where(wet, top, -1e9)
            h = np.where(wet, top, h)
            band = nd.maximum_filter(lakeh, 5)
            dry = ~wet & (band > -1e8) & (shore > -60)
            h = np.where(dry, np.maximum(h, band + 0.4 - shore * 0.02), h)
            fixed &= ~wet

    s = slice(PAD, PAD + BLOCK)
    hs, ss, fs = h[s, s], shore[s, s], fixed[s, s]
    r0, c0 = by * BLOCK, bx * BLOCK
    hs, ss, fs = (a[: H - r0, : W - c0] for a in (hs, ss, fs))
    sh = (slice(r0, r0 + hs.shape[0]), slice(c0, c0 + hs.shape[1]))
    np.memmap(f"{WORK}/heights.f32", np.float32, "r+", shape=(H, W))[sh] = hs
    np.memmap(f"{WORK}/shore.i16", np.int16, "r+", shape=(H, W))[sh] = np.clip(np.where(ss > 0, np.ceil(ss * 10), np.floor(ss * 10)), -20000, 20000)
    fy, fx = np.nonzero(fs)
    return (((fy + r0) * W + fx + c0)).astype(np.uint32)


def cover(fixes):
    geo = json.load(open(BORDER))["feature"]["geometry"]["coordinates"]
    s = 32  # samples of the z13 grid per pixel
    im = Image.new("L", (W // s, H // s))
    g = ImageDraw.Draw(im)
    for poly in geo:
        x, y = to_px(*np.array(poly[0]).T[:2])
        g.polygon(list(zip(x / s, y / s)), fill=1)
    d = nd.distance_transform_edt(np.asarray(im) == 0) * s * CELL
    out = np.zeros((48, 64), np.uint8)
    shore = np.memmap(f"{WORK}/shore.i16", np.int16, "r", shape=(H, W))
    fy, fx = np.divmod(fixes.astype(np.int64), W)
    for y in range(48):
        for x in range(64):
            if d[y * 8 : y * 8 + 8, x * 8 : x * 8 + 8].min() > 8000:
                continue
            out[y, x] = 1
            if (np.asarray(shore[y * 256 : y * 256 + 257, x * 256 : x * 256 + 257]) > -1270).any():
                out[y, x] = 3
    for a in (0, 1):  # a runway on a shared edge needs both files
        for b in (0, 1):
            out[np.clip((fy - a) // 256, 0, 47), np.clip((fx - b) // 256, 0, 63)] = 3
    out.tofile(f"{WORK}/cover.u8")
    print("detail tiles", int((out > 0).sum()), "always", int((out > 1).sum()))


def init(l, r, p):
    global LAKEDATA, RUNWAYS, PEAKDATA
    LAKEDATA, RUNWAYS, PEAKDATA = l, r, p


if __name__ == "__main__":
    for name, bytes_ in [("dem.f32", DW * DH * 4), ("water.u8", DW * DH), ("heights.f32", W * H * 4), ("shore.i16", W * H * 2)]:
        with open(f"{WORK}/{name}", "wb") as f:
            f.truncate(bytes_)
    with ProcessPoolExecutor(4) as pool:
        list(pool.map(read_dem, sorted(glob.glob(f"{DEM}/*.tif"))))
    data = (load_lakes(), load_runways(), load_peaks())
    jobs = [(x, y) for y in range(H // BLOCK + 1) for x in range(W // BLOCK + 1)]
    with ProcessPoolExecutor(4, initializer=init, initargs=data) as pool:
        fixes = np.sort(np.concatenate(list(pool.map(block, jobs))))
    fixes.tofile(f"{WORK}/fixes.u32")
    print("runway samples", len(fixes))
    cover(fixes)
