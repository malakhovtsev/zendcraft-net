#!/usr/bin/env python3
"""Top-down map of a Minecraft Java 1.2-1.12 (Anvil, numeric block IDs) world,
cut into Leaflet tiles.

  render.py WORLD_DIR OUT_DIR [--radius BLOCKS]

Only an area around spawn is drawn, and nothing about players is read, so the
map shows the land without giving away bases far out or anyone's position.

Region files hold 32x32 chunks; each chunk has a height map (the first block
from the top that lets no sky light through) and 16-block sections of block
IDs. For every column we take the topmost block worth drawing, colour it by
ID and shade it by height against its northern neighbour.
"""

import argparse
import gzip
import io
import json
import math
import struct
import time
import zlib
from pathlib import Path

import numpy as np
from PIL import Image

TILE = 256

# --- NBT ----------------------------------------------------------------------


def read_nbt(data):
    """Minimal NBT reader: returns the root compound as nested dicts/lists."""
    buf = io.BytesIO(data)

    def u(fmt):
        return struct.unpack(">" + fmt, buf.read(struct.calcsize(fmt)))[0]

    def string():
        return buf.read(u("H")).decode("utf-8", "replace")

    def payload(tag):
        if tag == 1:
            return u("b")
        if tag == 2:
            return u("h")
        if tag == 3:
            return u("i")
        if tag == 4:
            return u("q")
        if tag == 5:
            return u("f")
        if tag == 6:
            return u("d")
        if tag == 7:
            return buf.read(u("i"))
        if tag == 8:
            return string()
        if tag == 9:
            item, n = u("b"), u("i")
            return [payload(item) for _ in range(n)]
        if tag == 10:
            out = {}
            while (t := u("b")) != 0:
                name = string()
                out[name] = payload(t)
            return out
        if tag == 11:
            n = u("i")
            return np.frombuffer(buf.read(4 * n), dtype=">i4")
        if tag == 12:
            n = u("i")
            return np.frombuffer(buf.read(8 * n), dtype=">i8")
        raise ValueError(f"unknown NBT tag {tag}")

    tag = u("b")
    string()
    return payload(tag)


def region_chunks(path):
    """Yields (chunk_x_in_region, chunk_z_in_region, chunk NBT)."""
    data = path.read_bytes()
    if len(data) < 8192:
        return
    for i in range(1024):
        loc = struct.unpack(">I", data[i * 4 : i * 4 + 4])[0]
        offset, sectors = (loc >> 8) * 4096, loc & 0xFF
        if not offset or not sectors:
            continue
        length, kind = struct.unpack(">IB", data[offset : offset + 5])
        raw = data[offset + 5 : offset + 4 + length]
        try:
            body = zlib.decompress(raw) if kind == 2 else gzip.decompress(raw)
            yield i % 32, i // 32, read_nbt(body)
        except Exception:  # noqa: BLE001 - a broken chunk is left blank
            continue


# --- colours -------------------------------------------------------------------

# Approximate top colours of 1.5.2 blocks by ID. Unknown IDs get a neutral grey.
COLOURS = {
    1: (125, 125, 125),  # stone
    2: (106, 158, 66),  # grass
    3: (134, 96, 67),  # dirt
    4: (115, 115, 115),  # cobblestone
    5: (157, 128, 79),  # planks
    7: (84, 84, 84),  # bedrock
    8: (52, 92, 196), 9: (52, 92, 196),  # water
    10: (207, 92, 20), 11: (207, 92, 20),  # lava
    12: (218, 210, 158),  # sand
    13: (136, 126, 126),  # gravel
    14: (143, 140, 125), 15: (136, 130, 127), 16: (115, 115, 115),  # ores
    17: (102, 81, 51),  # log
    18: (60, 110, 40),  # leaves
    19: (194, 194, 76),  # sponge
    20: (190, 220, 230),  # glass
    21: (102, 112, 134), 22: (38, 67, 137),  # lapis
    24: (216, 203, 155),  # sandstone
    35: (221, 221, 221),  # wool
    41: (249, 236, 78), 42: (219, 219, 219),  # gold, iron blocks
    43: (159, 159, 159), 44: (159, 159, 159),  # slabs
    45: (146, 99, 86),  # bricks
    46: (219, 68, 26),  # TNT
    47: (107, 88, 57),  # bookshelf
    48: (103, 121, 103),  # mossy cobblestone
    49: (20, 18, 29),  # obsidian
    53: (157, 128, 79),  # oak stairs
    54: (164, 116, 42),  # chest
    56: (129, 140, 143), 57: (97, 219, 213),  # diamond
    58: (107, 71, 42),  # crafting table
    60: (115, 75, 45),  # farmland
    61: (96, 96, 96), 62: (96, 96, 96),  # furnace
    67: (115, 115, 115),  # cobblestone stairs
    73: (132, 107, 107), 74: (132, 107, 107),  # redstone ore
    78: (240, 251, 251), 80: (240, 251, 251),  # snow
    79: (125, 173, 255),  # ice
    81: (13, 99, 24),  # cactus
    82: (158, 164, 176),  # clay
    85: (157, 128, 79),  # fence
    86: (227, 144, 29),  # pumpkin
    87: (111, 54, 52),  # netherrack
    88: (84, 64, 51),  # soul sand
    89: (249, 212, 156),  # glowstone
    98: (122, 122, 122),  # stone bricks
    99: (141, 106, 83), 100: (182, 37, 36),  # mushroom blocks
    103: (151, 153, 36),  # melon
    108: (146, 99, 86), 109: (122, 122, 122),  # stairs
    110: (111, 99, 107),  # mycelium
    112: (44, 22, 26), 114: (44, 22, 26),  # nether brick
    121: (221, 223, 165),  # end stone
    125: (157, 128, 79), 126: (157, 128, 79),  # wooden slabs
    128: (216, 203, 155),  # sandstone stairs
    133: (81, 217, 117),  # emerald block
    134: (102, 81, 51), 135: (195, 179, 123), 136: (154, 110, 77),  # wood stairs
    152: (171, 27, 9),  # redstone block
    155: (236, 233, 226), 156: (236, 233, 226),  # quartz
    159: (161, 83, 37),  # stained clay
}
DEFAULT = (140, 140, 140)

# Small or see-through things the map looks past to the block underneath:
# air, saplings, flowers, grass and plants, torches, rails, redstone dust,
# signs, doors, ladders, levers, buttons, crops, sugar cane, vines and such.
SKIP = {0, 6, 27, 28, 30, 31, 32, 37, 38, 39, 40, 50, 51, 55, 59, 63, 64, 65, 66, 68, 69,
        70, 71, 72, 75, 76, 77, 83, 90, 93, 94, 96, 104, 105, 106, 111, 115, 131, 132,
        141, 142, 143, 147, 148, 149, 150, 157}
WATER = {8, 9}


def build_palette():
    palette = np.zeros((4096, 3), dtype=np.float32)
    palette[:] = DEFAULT
    for block, rgb in COLOURS.items():
        palette[block] = rgb
    skip = np.zeros(4096, dtype=bool)
    skip[list(SKIP)] = True
    return palette, skip


# --- rendering -----------------------------------------------------------------


def chunk_top(level, skip):
    """Per column of a chunk: (top block ID, its height, water depth above it).
    Arrays are 16x16, indexed [z][x]."""
    sections = {}
    for s in level.get("Sections", []):
        blocks = np.frombuffer(s["Blocks"], dtype=np.uint8).astype(np.uint16)
        if "Add" in s:
            add = np.frombuffer(s["Add"], dtype=np.uint8)
            nibbles = np.empty(4096, dtype=np.uint16)
            nibbles[0::2] = add & 0x0F
            nibbles[1::2] = add >> 4
            blocks = blocks | (nibbles << 8)
        sections[s["Y"]] = blocks.reshape(16, 16, 16)  # [y][z][x]
    if not sections:
        return None

    column = np.zeros((256, 16, 16), dtype=np.uint16)  # [y][z][x]
    for y, blocks in sections.items():
        if 0 <= y < 16:
            column[y * 16 : y * 16 + 16] = blocks

    ids = np.zeros((16, 16), dtype=np.uint16)
    heights = np.zeros((16, 16), dtype=np.int16)
    depth = np.zeros((16, 16), dtype=np.int16)
    top = max(sections) * 16 + 15
    for z in range(16):
        for x in range(16):
            for y in range(top, -1, -1):
                b = column[y, z, x]
                if skip[b]:
                    continue
                ids[z, x], heights[z, x] = b, y
                if b in WATER:
                    # Drawn as water; count down to the floor for its shade.
                    floor = y
                    while floor > 0 and column[floor - 1, z, x] in WATER and y - floor < 30:
                        floor -= 1
                    depth[z, x] = y - floor + 1
                break
    return ids, heights, depth


def render(world, radius):
    level = read_nbt(gzip.decompress((world / "level.dat").read_bytes()))["Data"]
    spawn_x, spawn_z = level["SpawnX"], level["SpawnZ"]
    # The area is snapped to whole tiles at full zoom.
    half = math.ceil(radius / TILE) * TILE
    x0, z0 = (spawn_x // TILE) * TILE - half, (spawn_z // TILE) * TILE - half
    size = 2 * half

    palette, skip = build_palette()
    ids = np.zeros((size, size), dtype=np.uint16)
    heights = np.zeros((size, size), dtype=np.int16)
    depth = np.zeros((size, size), dtype=np.int16)
    known = np.zeros((size, size), dtype=bool)

    for path in sorted((world / "region").glob("r.*.*.mca")):
        rx, rz = map(int, path.name.split(".")[1:3])
        if rx * 512 + 512 <= x0 or rx * 512 >= x0 + size or rz * 512 + 512 <= z0 or rz * 512 >= z0 + size:
            continue
        for cx, cz, nbt in region_chunks(path):
            bx, bz = rx * 512 + cx * 16 - x0, rz * 512 + cz * 16 - z0
            if not (0 <= bx < size and 0 <= bz < size):
                continue
            result = chunk_top(nbt["Level"], skip)
            if result is None:
                continue
            cids, ch, cd = result
            ids[bz : bz + 16, bx : bx + 16] = cids
            heights[bz : bz + 16, bx : bx + 16] = ch
            depth[bz : bz + 16, bx : bx + 16] = cd
            known[bz : bz + 16, bx : bx + 16] = True

    rgb = palette[ids]
    # Relief: lighter where the land rises to the north, darker where it falls.
    north = np.vstack([heights[:1], heights[:-1]])
    shade = np.clip(1 + (heights - north) * 0.08, 0.7, 1.25)
    shade = np.where(np.isin(ids, list(WATER)), 1.0, shade)
    # Deeper water is darker.
    shade = shade * np.where(np.isin(ids, list(WATER)), np.clip(1.15 - depth * 0.035, 0.7, 1.15), 1.0)
    rgb = np.clip(rgb * shade[..., None], 0, 255).astype(np.uint8)
    alpha = np.where(known, 255, 0).astype(np.uint8)
    image = Image.fromarray(np.dstack([rgb, alpha]), "RGBA")
    return image, {"spawn": [spawn_x, spawn_z], "origin": [x0, z0], "size": size}


def write_tiles(image, out, meta):
    """Leaflet tiles: the top zoom is 1 pixel per block, each zoom out halves it."""
    max_zoom = int(math.log2(image.width // TILE))
    for zoom in range(max_zoom, -1, -1):
        scale = 2 ** (max_zoom - zoom)
        level = image if scale == 1 else image.resize((image.width // scale,) * 2, Image.LANCZOS)
        for ty in range(level.height // TILE):
            for tx in range(level.width // TILE):
                tile = level.crop((tx * TILE, ty * TILE, tx * TILE + TILE, ty * TILE + TILE))
                if tile.getextrema()[3][1] == 0:
                    continue  # nothing explored here
                path = out / str(zoom) / str(tx) / f"{ty}.png"
                path.parent.mkdir(parents=True, exist_ok=True)
                tile.save(path, optimize=True)
    meta = {
        **meta,
        "maxZoom": max_zoom,
        "tileSize": TILE,
        "renderedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (out / "map.json").write_text(json.dumps(meta))
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("world", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--radius", type=int, default=1024, help="blocks around spawn (default 1024)")
    parser.add_argument("--preview", type=Path, help="also save the whole map as one PNG")
    parser.add_argument("--source", help="recorded in map.json, e.g. the backup's S3 version")
    args = parser.parse_args()

    image, meta = render(args.world, args.radius)
    if args.source:
        meta["source"] = args.source
    if args.preview:
        image.save(args.preview)
    meta = write_tiles(image, args.out, meta)
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
