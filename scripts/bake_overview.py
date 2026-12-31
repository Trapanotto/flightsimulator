"""Colour base map public/overview.webp from swisstopo SWISSIMAGE (z10, halved).

usage: python -I scripts/bake_overview.py WORK_DIR OUT.webp   (WORK_DIR of bake_heights.py)
"""

import io
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy import ndimage as nd

WORK, OUT = sys.argv[1:3]
URL = "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/10/{}/{}.jpeg"


def tile(t):
    request = urllib.request.Request(URL.format(528 + t[0], 356 + t[1]), headers={"User-Agent": "heightbake/1.0"})
    return t, Image.open(io.BytesIO(urllib.request.urlopen(request, timeout=30).read())).convert("RGB")


full = Image.new("RGB", (4096, 3072))
with ThreadPoolExecutor(8) as pool:
    for (x, y), im in pool.map(tile, [(x, y) for y in range(12) for x in range(16)]):
        full.paste(im, (x * 256, y * 256))
a = np.asarray(full.resize((2048, 1536), Image.LANCZOS)).astype(np.float32)

# White or empty pixels well below the snow line are clouds or holes: fill them from around.
h = np.memmap(f"{WORK}/heights.f32", np.float32, "r", shape=(12289, 16385))[4:12288:8, 4:16384:8]
light, spread = a.mean(2), a.max(2) - a.min(2)
bad = ((light > 165) & (spread < 40) & (h < 1700)) | (light < 2)
bad = nd.binary_opening(bad, np.ones((2, 2)))
bad = nd.gaussian_filter(nd.binary_dilation(bad, iterations=2).astype(np.float32), 1)
good = (bad < 0.05).astype(np.float32)
fill = np.zeros_like(a)
weight = np.zeros(good.shape, np.float32)
for sigma in (4, 10, 30):
    w = nd.gaussian_filter(good, sigma)
    use = np.clip(1 - weight, 0, 1) * np.clip(w * 3, 0, 1)
    fill += np.stack([nd.gaussian_filter(a[..., c] * good, sigma) for c in range(3)], 2) / (w[..., None] + 1e-4) * use[..., None]
    weight += use
fill /= weight[..., None] + 1e-4
noise = nd.gaussian_filter(np.random.default_rng(1).normal(0, 14, good.shape), 0.8)[..., None]
m = np.clip(bad * 1.6, 0, 1)[..., None]
a = a * (1 - m) + (fill + noise) * m
print(f"filled {100 * float((bad > 0.5).mean()):.2f} %")

im = Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))
for quality in range(80, 5, -2):
    b = io.BytesIO()
    im.save(b, "WEBP", quality=quality, method=6)
    if b.tell() <= 258_000:
        break
open(OUT, "wb").write(b.getvalue())
print("quality", quality, b.tell(), "bytes")
