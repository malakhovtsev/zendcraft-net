#!/usr/bin/env python3
"""Top-down map of a Minecraft Java world (Anvil: 1.2 on, numeric block IDs
before 1.13, block names after), cut into Leaflet tiles.

  render.py WORLD_DIR OUT_DIR [--radius BLOCKS] [--client-jar CLIENT.jar]

A 1.13+ world needs the matching Minecraft client jar, which the block
colours are worked out from (blocks.py). Worlds upgraded from older versions
mix both formats; both are drawn.

Draws every explored chunk (or only a radius around spawn). Player files are
never read: where online players are comes live from the game server.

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
import sys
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


LEGACY_IDS = 4096  # numeric IDs take 0..4095; 1.13+ block names get IDs from here


class Blocks:
    """One ID space for both formats: legacy numeric IDs as they are, 1.13+
    block names numbered from LEGACY_IDS as they turn up."""

    def __init__(self, modern_colours=None, modern_water=()):
        self.modern = modern_colours or {}
        self.modern_water = set(modern_water)
        self.names = {}
        self.colours = [np.array(DEFAULT, dtype=np.float32)] * LEGACY_IDS
        for block, rgb in COLOURS.items():
            self.colours[block] = np.array(rgb, dtype=np.float32)
        self.skip = [False] * LEGACY_IDS
        for block in SKIP:
            self.skip[block] = True
        self.water = [False] * LEGACY_IDS
        for block in WATER:
            self.water[block] = True
        self.unknown = set()
        self._tables = None

    def id(self, name):
        if name not in self.names:
            self._tables = None
            self.names[name] = len(self.colours)
            rgb = self.modern.get(name, DEFAULT)
            if name not in self.modern:
                self.unknown.add(name)
            self.colours.append(np.array(DEFAULT if rgb is None else rgb, dtype=np.float32))
            self.skip.append(rgb is None)
            self.water.append(name in self.modern_water)
        return self.names[name]

    def tables(self):
        """(colours, skip, water) arrays indexed by ID; rebuilt only when new names turned up."""
        if self._tables is None:
            self._tables = np.array(self.colours), np.array(self.skip), np.array(self.water)
        return self._tables


# --- rendering -----------------------------------------------------------------


def unpack_states(data, palette_size, spanning):
    """1.13+ block state indices of one section (4096, in y/z/x order) from
    its packed longs: since 1.16 values don't cross longs, before they do."""
    if data is None or palette_size <= 1:
        return np.zeros(4096, dtype=np.uint16)
    bits = max(4, (palette_size - 1).bit_length())
    mask = np.uint64((1 << bits) - 1)
    words = np.asarray(data).view(">u8").astype(np.uint64)
    if not spanning:
        per = 64 // bits
        shifts = (np.arange(per, dtype=np.uint64) * np.uint64(bits))[None, :]
        return ((words[:, None] >> shifts) & mask).reshape(-1)[:4096].astype(np.uint16)
    start = np.arange(4096, dtype=np.uint64) * np.uint64(bits)
    word, offset = start // np.uint64(64), start % np.uint64(64)
    words = np.append(words, np.uint64(0))
    low = words[word] >> offset
    # The rest from the next long, where the value runs over (no shift by 64)
    spill = offset + np.uint64(bits) > np.uint64(64)
    high = np.where(spill, words[word + np.uint64(1)] << ((np.uint64(64) - offset) % np.uint64(64)), np.uint64(0))
    return ((low | high) & mask).astype(np.uint16)


def palette_name(entry):
    """A palette entry's block name: {"Name": ...} before 26.x; from 26.x a
    bare name, {"id": ..., "properties": ...}, or {"": name} (how a list
    of mixed types stores its strings)."""
    if isinstance(entry, str):
        return entry
    return entry.get("Name") or entry.get("id") or entry.get("", "minecraft:air")


def chunk_sections(nbt, blocks):
    """{section Y: [y][z][x] block IDs} of a chunk in any Anvil format, or
    None for a 1.13+ chunk the game hasn't finished generating."""
    sections, packed = {}, []  # packed: (Y, palette names, longs, spanning)
    if "sections" in nbt:  # 1.18 on: no Level, palettes under block_states
        # "status" from 26.x
        if nbt.get("Status", nbt.get("status", "full")).removeprefix("minecraft:") != "full":
            return None
        for s in nbt["sections"]:
            if states := s.get("block_states"):
                names = [palette_name(p) for p in states["palette"]]
                packed.append((s["Y"], names, states.get("data"), False))
    else:
        level = nbt.get("Level", {})
        if "Status" in level and level["Status"].removeprefix("minecraft:") not in ("full", "postprocessed"):
            return None
        spanning = nbt.get("DataVersion", 0) < 2529  # 1.16 (20w17a) stopped values crossing longs
        for s in level.get("Sections", []):
            if "Blocks" in s:  # before 1.13: numeric IDs, plus 4 more bits in Add
                ids = np.frombuffer(s["Blocks"], dtype=np.uint8).astype(np.uint16)
                if "Add" in s:
                    add = np.frombuffer(s["Add"], dtype=np.uint8)
                    nibbles = np.empty(4096, dtype=np.uint16)
                    nibbles[0::2] = add & 0x0F
                    nibbles[1::2] = add >> 4
                    ids = ids | (nibbles << 8)
                sections[s["Y"]] = ids.reshape(16, 16, 16)
            elif "Palette" in s:
                packed.append((s["Y"], [p["Name"] for p in s["Palette"]], s.get("BlockStates"), spanning))
    for y, names, data, spanning in packed:
        lookup = np.array([blocks.id(n) for n in names], dtype=np.uint16)
        sections[y] = lookup[unpack_states(data, len(names), spanning)].reshape(16, 16, 16)
    return sections or None


def chunk_top(sections, skip, water):
    """Per column of a chunk: (top block ID, its height, water depth above it).
    Arrays are 16x16, indexed [z][x]."""
    y_min = min(sections) * 16
    column = np.zeros(((max(sections) - min(sections) + 1) * 16, 16, 16), dtype=np.uint16)  # [y][z][x]
    for y, ids in sections.items():
        column[y * 16 - y_min : y * 16 - y_min + 16] = ids

    solid = ~skip[column]
    found = solid.any(axis=0)
    top = column.shape[0] - 1 - solid[::-1].argmax(axis=0)  # index of the topmost drawn block
    zz, xx = np.indices((16, 16))
    ids = np.where(found, column[top, zz, xx], 0).astype(np.uint16)
    heights = np.where(found, top + y_min, 0).astype(np.int16)

    # Drawn as water: count down to the floor (at most 30 more) for its shade.
    wet = water[column]
    depth = np.where(found & wet[top, zz, xx], 1, 0).astype(np.int16)
    alive = depth.astype(bool)
    for k in range(1, 31):
        below = top - k
        alive &= (below >= 0) & wet[np.clip(below, 0, None), zz, xx]
        depth += alive
    return ids, heights, depth


def overworld_regions(world):
    """The overworld's region folder: world/region, or from 26.x,
    world/dimensions/minecraft/overworld/region."""
    new = world / "dimensions" / "minecraft" / "overworld" / "region"
    return new if new.is_dir() else world / "region"


def spawn_point(level):
    """(x, z) of the world spawn: SpawnX/SpawnZ, or from 26.x spawn.pos."""
    if "SpawnX" in level:
        return (level["SpawnX"], level["SpawnZ"])
    pos = level["spawn"]["pos"]
    return (int(pos[0]), int(pos[2]))


def chunk_bounds(world, radius, spawn):
    """Block bounds (x0, z0, x1, z1) of every generated chunk, optionally
    limited to a radius around spawn. Reads only region headers."""
    xs, zs = [], []
    for path in overworld_regions(world).glob("r.*.*.mca"):
        rx, rz = map(int, path.name.split(".")[1:3])
        header = path.read_bytes()[:4096]
        for i in range(1024):
            if header[i * 4 : i * 4 + 4] != b"\0\0\0\0":
                xs.append(rx * 32 + i % 32)
                zs.append(rz * 32 + i // 32)
    if not xs:
        raise SystemExit("no chunks in this world")
    x0, x1 = min(xs) * 16, (max(xs) + 1) * 16
    z0, z1 = min(zs) * 16, (max(zs) + 1) * 16
    if radius:
        x0, x1 = max(x0, spawn[0] - radius), min(x1, spawn[0] + radius)
        z0, z1 = max(z0, spawn[1] - radius), min(z1, spawn[1] + radius)
    return x0, z0, x1, z1


def render(world, radius, blocks=None):
    blocks = blocks or Blocks()
    level = read_nbt(gzip.decompress((world / "level.dat").read_bytes()))["Data"]
    spawn = spawn_point(level)
    bx0, bz0, bx1, bz1 = chunk_bounds(world, radius, spawn)

    # Tiles at full zoom are 256 blocks; zoomed all the way out the whole map
    # fits in about one tile. The canvas is padded to whole tiles at every zoom.
    span = max(bx1 - bx0, bz1 - bz0)
    max_zoom = max(0, math.ceil(math.log2(span / TILE)))
    step = TILE * 2 ** max_zoom  # canvas size must divide into whole tiles at zoom 0
    x0 = math.floor(bx0 / TILE) * TILE
    z0 = math.floor(bz0 / TILE) * TILE
    width = math.ceil((bx1 - x0) / step) * step
    height = math.ceil((bz1 - z0) / step) * step

    ids = np.zeros((height, width), dtype=np.uint16)
    heights = np.zeros((height, width), dtype=np.int16)
    depth = np.zeros((height, width), dtype=np.int16)
    known = np.zeros((height, width), dtype=bool)

    for path in sorted(overworld_regions(world).glob("r.*.*.mca")):
        rx, rz = map(int, path.name.split(".")[1:3])
        if rx * 512 + 512 <= bx0 or rx * 512 >= bx1 or rz * 512 + 512 <= bz0 or rz * 512 >= bz1:
            continue
        for cx, cz, nbt in region_chunks(path):
            wx, wz = rx * 512 + cx * 16, rz * 512 + cz * 16
            if wx + 16 <= bx0 or wx >= bx1 or wz + 16 <= bz0 or wz >= bz1:
                continue
            sections = chunk_sections(nbt, blocks)
            if sections is None:
                continue
            _, skip, water = blocks.tables()
            result = chunk_top(sections, skip, water)
            px, pz = wx - x0, wz - z0
            cids, ch, cd = result
            ids[pz : pz + 16, px : px + 16] = cids
            heights[pz : pz + 16, px : px + 16] = ch
            depth[pz : pz + 16, px : px + 16] = cd
            known[pz : pz + 16, px : px + 16] = True
    if radius:  # chunks straddling the circle's square edge: cut them clean
        known[:, : max(0, bx0 - x0)] = False
        known[: max(0, bz0 - z0)] = False
        known[:, bx1 - x0 :] = False
        known[bz1 - z0 :] = False

    # Shade in strips of rows to keep memory down on big worlds.
    palette, _, water = blocks.tables()
    palette = palette.astype(np.uint8)
    image = np.zeros((height, width, 4), dtype=np.uint8)
    for r0 in range(0, height, 512):
        r1 = min(height, r0 + 512)
        h = heights[r0:r1].astype(np.float32)
        north = heights[max(0, r0 - 1) : r1 - 1].astype(np.float32)
        if r0 == 0:
            north = np.vstack([h[:1], north])
        is_water = water[ids[r0:r1]]
        # Relief: lighter where the land rises to the north, darker where it falls.
        shade = np.where(is_water, 1.0, np.clip(1 + (h - north) * 0.08, 0.7, 1.25))
        # Deeper water is darker.
        shade = shade * np.where(is_water, np.clip(1.15 - depth[r0:r1] * 0.035, 0.7, 1.15), 1.0)
        rgb = palette[ids[r0:r1]].astype(np.float32) * shade[..., None]
        image[r0:r1, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
        image[r0:r1, :, 3] = np.where(known[r0:r1], 255, 0)

    meta = {
        "spawn": list(spawn),
        "origin": [x0, z0],
        "width": width,
        "height": height,
        "maxZoom": max_zoom,
        "explored": [bx0, bz0, bx1, bz1],  # block bounds of the drawn land
    }
    return Image.fromarray(image, "RGBA"), meta


def write_tiles(image, out, meta):
    """Leaflet tiles: the top zoom is 1 pixel per block, each zoom out halves it."""
    max_zoom = meta["maxZoom"]
    for zoom in range(max_zoom, -1, -1):
        scale = 2 ** (max_zoom - zoom)
        level = image if scale == 1 else image.resize((image.width // scale, image.height // scale), Image.LANCZOS)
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
        "tileSize": TILE,
        "renderedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (out / "map.json").write_text(json.dumps(meta))
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("world", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--radius", type=int, default=0, help="only blocks this far from spawn (default: the whole explored world)")
    parser.add_argument("--preview", type=Path, help="also save the whole map as one PNG")
    parser.add_argument("--source", help="recorded in map.json, e.g. the backup's S3 version")
    parser.add_argument(
        "--client-jar",
        help="the world's Minecraft client jar, for 1.13+ block colours; 'auto' downloads the one level.dat names",
    )
    args = parser.parse_args()

    if args.client_jar == "auto":
        level = read_nbt(gzip.decompress((args.world / "level.dat").read_bytes()))["Data"]
        # 1451 is the first data version with block names (17w47a, before 1.13)
        if level.get("DataVersion", 0) >= 1451:
            from blocks import fetch_client

            args.client_jar = fetch_client(level["Version"]["Name"], args.out.parent / "clients")
        else:
            args.client_jar = None
    if args.client_jar:
        from blocks import block_colours

        blocks = Blocks(*block_colours(args.client_jar))
    else:
        blocks = Blocks()
    image, meta = render(args.world, args.radius, blocks)
    if blocks.names and not args.client_jar:
        print(f"warning: {len(blocks.names)} kinds of 1.13+ blocks drawn grey; pass --client-jar", file=sys.stderr)
    elif blocks.unknown:
        print(f"warning: no colour for {len(blocks.unknown)} block(s), drawn grey: {sorted(blocks.unknown)[:10]}", file=sys.stderr)
    if args.source:
        meta["source"] = args.source
    if args.preview:
        image.save(args.preview)
    meta = write_tiles(image, args.out, meta)
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
