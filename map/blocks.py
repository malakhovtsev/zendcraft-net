"""Top colours of 1.13+ blocks, by name, from Minecraft's own textures.

  colours = block_colours("client-1.17.1.jar")   # {"minecraft:stone": (r, g, b), ...}

Each block's blockstate points at a model, the model (through its parents)
at textures; we take the one Minecraft puts on the block's top face and
average its visible pixels. Textures that are mostly see-through (flowers,
torches, rails...) mark blocks the map looks past, like the old SKIP list.
Grass, leaves and water are grey in the textures and tinted by biome in the
game; they get a fixed, typical tint here.

Only colours come out of this; no textures are copied anywhere.
"""

import hashlib
import io
import json
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ASSETS = "assets/minecraft/"

# Biome-tinted textures, in a typical temperate biome.
GRASS = (145, 189, 89)
FOLIAGE = (72, 181, 24)
WATER = (63, 118, 228)
TINTS = {
    "grass_block": GRASS,
    "grass": GRASS,
    "tall_grass": GRASS,
    "fern": GRASS,
    "large_fern": GRASS,
    "sugar_cane": GRASS,
    "vine": FOLIAGE,
    "lily_pad": (32, 128, 48),
    "oak_leaves": FOLIAGE,
    "jungle_leaves": FOLIAGE,
    "acacia_leaves": FOLIAGE,
    "dark_oak_leaves": FOLIAGE,
    "birch_leaves": (128, 167, 85),
    "spruce_leaves": (97, 153, 97),
    "water": WATER,
    "bubble_column": WATER,
}

# Drawn as water: water itself and what only grows in it.
WATER_BLOCKS = {"water", "bubble_column", "kelp", "kelp_plant", "seagrass", "tall_seagrass"}

# Never drawn, whatever their texture says.
INVISIBLE = {"air", "cave_air", "void_air", "barrier", "structure_void", "light", "fire", "soul_fire"}

# Looked past like on Classic's map (render.py's SKIP), even where the
# texture is mostly solid: rails, signs, doors, buttons, plates, crops...
LOOK_PAST = ("rail", "_sign", "_door", "_button", "_pressure_plate", "_trapdoor", "ladder", "lever",
             "tripwire", "repeater", "comparator", "lily_pad", "sugar_cane", "vine", "_stem", "wheat",
             "carrots", "potatoes", "beetroots", "nether_wart", "cobweb", "torch", "sapling")

# The land itself in Classic's colours (render.py's COLOURS), so both maps
# read the same; everything else comes from the textures.
CLASSIC = {
    "stone": (125, 125, 125), "grass_block": (106, 158, 66), "dirt": (134, 96, 67), "coarse_dirt": (134, 96, 67),
    "bedrock": (84, 84, 84), "water": (52, 92, 196), "lava": (207, 92, 20), "sand": (218, 210, 158),
    "gravel": (136, 126, 126), "oak_log": (102, 81, 51), "snow": (240, 251, 251), "snow_block": (240, 251, 251),
    "ice": (125, 173, 255), "oak_leaves": (60, 110, 40), "birch_leaves": (88, 128, 60), "spruce_leaves": (55, 95, 55),
    "jungle_leaves": (60, 110, 40), "acacia_leaves": (60, 110, 40), "dark_oak_leaves": (50, 95, 35),
}

# Faces to prefer, in order: what a model calls the texture seen from above.
TOP_FACES = ["top", "end", "up", "all", "texture", "cross", "plant", "crop", "rail", "fan", "particle", "side"]


def _model_textures(jar, name, seen=None):
    """A block model's texture variables, its parents' merged in."""
    seen = seen or set()
    name = name.removeprefix("minecraft:").removeprefix("block/")
    if name in seen:
        return {}
    seen.add(name)
    try:
        model = json.loads(jar.read(f"{ASSETS}models/block/{name}.json"))
    except KeyError:
        return {}
    textures = {}
    parent = model.get("parent")
    if parent and not parent.startswith("builtin/"):
        textures.update(_model_textures(jar, parent, seen))
    textures.update(model.get("textures", {}))
    return textures


def _first_model(blockstate):
    if "variants" in blockstate:
        variant = next(iter(blockstate["variants"].values()))
    elif "multipart" in blockstate:
        variant = blockstate["multipart"][0]["apply"]
    else:
        return None
    if isinstance(variant, list):
        variant = variant[0]
    return variant.get("model")


def _top_texture(textures):
    def resolve(ref, depth=0):
        while depth < 10:
            if isinstance(ref, dict):  # 26.x: {"sprite": ..., "force_translucent": ...}
                ref = ref.get("sprite")
            if not (isinstance(ref, str) and ref.startswith("#")):
                break
            ref, depth = textures.get(ref[1:]), depth + 1
        return ref

    for face in TOP_FACES:
        if face in textures and (path := resolve(textures[face])) and not str(path).startswith("#"):
            return path
    for value in textures.values():
        if (path := resolve(value)) and not str(path).startswith("#"):
            return path
    return None


def _texture_colour(jar, path):
    """(average RGB of the visible pixels, fraction of pixels visible)."""
    path = path.removeprefix("minecraft:")
    try:
        image = Image.open(io.BytesIO(jar.read(f"{ASSETS}textures/{path}.png"))).convert("RGBA")
    except KeyError:
        return None
    pixels = np.asarray(image, dtype=np.float32)
    pixels = pixels[: pixels.shape[1]]  # animated textures are strips of frames; take the first
    alpha = pixels[..., 3] / 255
    visible = alpha > 0.1
    if not visible.any():
        return (0.0, 0.0, 0.0), 0.0
    rgb = (pixels[..., :3][visible] * alpha[visible, None]).sum(axis=0) / alpha[visible].sum()
    return tuple(rgb), float(visible.mean())


def block_colours(client_jar):
    """{block name: (r, g, b) or None for blocks the map looks past}, plus the
    set of names drawn as water."""
    colours = {}
    with zipfile.ZipFile(client_jar) as jar:
        for entry in jar.namelist():
            if not (entry.startswith(f"{ASSETS}blockstates/") and entry.endswith(".json")):
                continue
            short = entry.rsplit("/", 1)[1][:-5]
            name = f"minecraft:{short}"
            if short in INVISIBLE or any(part in short for part in LOOK_PAST):
                colours[name] = None
                continue
            if short in CLASSIC:
                colours[name] = CLASSIC[short]
                continue
            model = _first_model(json.loads(jar.read(entry)))
            path = model and _top_texture(_model_textures(jar, model))
            found = path and _texture_colour(jar, path)
            if not found:
                continue  # left to the default grey
            rgb, coverage = found
            if short in TINTS:
                tint = np.array(TINTS[short]) / 255
                rgb = tuple(np.array(rgb) * tint)
            if short in WATER_BLOCKS:
                colours[name] = CLASSIC["water"]
                continue
            # Mostly see-through and not a solid block: plants, torches, rails,
            # redstone, signs... the map shows what's beneath. Glass stays.
            if coverage < 0.5 and "glass" not in short:
                colours[name] = None
                continue
            colours[name] = tuple(int(round(c)) for c in rgb)
    return colours, {f"minecraft:{n}" for n in WATER_BLOCKS}


MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"


def fetch_client(version, folder):
    """Mojang's client jar for a version (e.g. "1.17.1"), downloaded once into
    folder and checked against the SHA-1 Mojang publishes."""
    folder = Path(folder)
    jar = folder / f"client-{version}.jar"

    def get(url):
        with urllib.request.urlopen(url, timeout=60) as r:
            return r.read()

    versions = json.loads(get(MANIFEST))["versions"]
    entry = next((v for v in versions if v["id"] == version), None)
    if not entry:
        raise SystemExit(f"Mojang lists no version {version!r}")
    client = json.loads(get(entry["url"]))["downloads"]["client"]
    if not jar.exists() or hashlib.sha1(jar.read_bytes()).hexdigest() != client["sha1"]:
        data = get(client["url"])
        if hashlib.sha1(data).hexdigest() != client["sha1"]:
            raise SystemExit(f"client {version} doesn't match Mojang's checksum")
        folder.mkdir(parents=True, exist_ok=True)
        jar.write_bytes(data)
    return jar
