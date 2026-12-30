#!/usr/bin/env python3
"""Lifecycle of a ZendCraft game server that only exists while it's played.

  restore     fetch the latest world from S3 into the server folder (at boot)
  backup      archive the server folder to S3 and read it back to verify it;
              while Minecraft runs, saving pauses around the copy (nightly timer)
  ddns        point the play hostname at this server's public IPv4
  announce-up check Minecraft answers after a wake; warn the admins if not
  agent       follow the Minecraft log and report joins, leaves and stops to
              the site's API, and while anyone is online publish where they
              are (no names) for the site's map (a service while it runs)
  idle-check  run by a timer; puts the server to sleep after IDLE_SECONDS
              without players
  sleep       stop Minecraft, back up, verify, then delete this server

Settings come from /etc/zendcraft/env (root-only), written by cloud-init.
"""

import base64
import datetime
import fcntl
import gzip
import hashlib
import io
import json
import math
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

ENV_FILE = Path("/etc/zendcraft/env")
STATE = Path("/var/lib/zendcraft")
RESTORED = STATE / "restored"  # present only if the world came from S3
LAST_ACTIVE = STATE / "last-active"  # mtime = last time players were seen
SERVER_DIR = Path("/srv/minecraft")
METADATA = "http://169.254.169.254/hetzner/v1/metadata"
CONSOLE = Path("/run/minecraft.stdin")  # the server console (minecraft.socket)
LOCK = Path("/run/zendcraft.lock")  # one backup, sleep or restart at a time
SLEEP_REPLY = Path("/run/zendcraft-sleep-reply")  # an admin's /sleep reply, for sleep() to edit
# A wake lasts at most this long, players or not, so a forgotten session (or
# a stuck timer) can't bill for days. Players get a warning first.
MAX_SESSION = 12 * 3600
SESSION_WARNED = STATE / "session-warned"
OLD_LOG = SERVER_DIR / "server.log"  # before 1.7
MODERN_LOG = SERVER_DIR / "logs" / "latest.log"  # 1.7 on; rotated at each start
LOG_OFFSET = STATE / "log-offset"  # how far into server.log has been reported
EVENTS_URL = "https://zendcraft.net/api/game-events"
# Which server this is (servers.json's id and label); set from
# /etc/zendcraft/env by load_env().
SERVER_ID = "java-1.5.2"
LABEL = "Classic"
LIVE_KEY = "live/java-1.5.2.json"  # in SITE_BUCKET, read by the site's map
INFO_KEY = "info/java-1.5.2.json"  # in SITE_BUCKET: version, difficulty... for the site
LIVE_EVERY = 15  # seconds between looks at the player files (they change at autosave:
#   ~45 s on 1.5.2, every 5 minutes on modern versions)
# The live file is published again at least this often even when nothing moved,
# a heartbeat: the map hides heads from a file older than 2 minutes, taking it
# for a server that stopped updating it.
LIVE_HEARTBEAT = 60
NICKNAME = re.compile(r"[A-Za-z0-9_]{1,16}")  # all a console command ever gets from Discord
# Who's on, from server.log as the agent reads it; shared with the command
# listener, which needs it for /kick.
ONLINE = set()


def load_env():
    for line in ENV_FILE.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            key, _, value = line.partition("=")
            os.environ.setdefault(key, value)
    global SERVER_ID, LABEL, LIVE_KEY, INFO_KEY
    SERVER_ID = os.environ.get("SERVER_ID", SERVER_ID)
    LABEL = os.environ.get("SERVER_LABEL", LABEL)
    LIVE_KEY = f"live/{SERVER_ID}.json"
    INFO_KEY = f"info/{SERVER_ID}.json"


def env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"{name} is not set in {ENV_FILE}")
    return value


def log(message):
    print(message, flush=True)


def announce(message):
    """Posts a warning to the admins' Discord channel behind
    DISCORD_ADMIN_WEBHOOK_URL, if one is set. Never fails the caller.
    (Players learn the server is up from their /wake-up reply, which the
    wake workflow edits.)"""
    url = os.environ.get("DISCORD_ADMIN_WEBHOOK_URL")
    if not url:
        return
    request = urllib.request.Request(
        url,
        data=json.dumps({"content": message, "allowed_mentions": {"parse": []}}).encode(),
        # Discord turns away urllib's default user agent.
        headers={"Content-Type": "application/json", "User-Agent": "zendcraft (https://zendcraft.net)"},
        method="POST",
    )
    try:
        urllib.request.urlopen(request, timeout=10).close()
    except Exception as e:  # noqa: BLE001 - see docstring
        log(f"Discord warning failed: {e}")


def s3():
    import boto3  # only needed by restore/backup

    return boto3.client("s3", region_name=env("AWS_REGION"))


def backup_key():
    return env("BACKUP_PREFIX").rstrip("/") + "/world.tar.gz"


# Distant Horizons' cache of far-away terrain (DistantHorizons.sqlite, with
# its -wal/-shm files, in each dimension's data folder) isn't backed up: the
# mod rebuilds it from the world's chunks and seed, so nothing unique is lost,
# and it's by far the world's biggest part (1.4 GB of Creative's 1.6 GB).
# After a wake the far view fills in again as the server rebuilds it.
def is_cache(name):
    return Path(name).name.startswith("DistantHorizons.sqlite")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


# Archives go through files on disk, never whole into memory: a world is
# hundreds of MB, and holding it (twice, while checking) next to Minecraft once
# ran a 4 GB machine out of memory, which killed Minecraft mid-session.
CHUNK = 1 << 20


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def check_archive(path):
    """The archive must open and contain a world, or it's not a backup.
    Reads it through to the end, so a cut-off archive fails too."""
    found = False
    with tarfile.open(path, mode="r:gz") as tar:
        for member in tar:
            found = found or member.name.lstrip("./") == "world/level.dat"
    if not found:
        raise RuntimeError("archive has no world/level.dat")


def get_to(path, **request):
    """Downloads an S3 object into a file, a chunk at a time."""
    obj = s3().get_object(**request)
    with open(path, "wb") as f:
        for chunk in obj["Body"].iter_chunks(CHUNK):
            f.write(chunk)
    return obj


def workdir():
    """A scratch folder on disk for archives, removed after use."""
    STATE.mkdir(parents=True, exist_ok=True)
    return tempfile.TemporaryDirectory(dir=STATE, prefix="archive-")


# --- crashes -------------------------------------------------------------------

CRASH_DIR = SERVER_DIR / "crash-reports"
# systemd's reason when Minecraft died without a crash report of its own
STOP_REASONS = {"oom-kill": "out of memory", "exit-code": "an error", "signal": "killed", "core-dump": "Java crashed"}


def crash_summary(text):
    """A crash report's description and the first lines of its error."""
    lines = text.splitlines()
    at = next((n for n, line in enumerate(lines) if line.startswith("Description:")), None)
    if at is None:
        return "", []
    trace = []
    for line in lines[at + 1 :]:
        if not line.strip():
            if trace:
                break
            continue
        trace.append(line.strip()[:160].replace("`", "'"))
        if len(trace) == 4:
            break
    return lines[at].split(":", 1)[1].strip()[:160], trace


def minecraft_restarts():
    """How often systemd has restarted Minecraft since boot, and why it last
    died (from the unit's journal)."""
    count = subprocess.run(
        ["systemctl", "show", "minecraft.service", "-p", "NRestarts", "--value"], capture_output=True, text=True
    ).stdout.strip()
    journal = subprocess.run(
        ["journalctl", "-u", "minecraft.service", "-n", "50", "-o", "cat", "--no-pager"], capture_output=True, text=True
    ).stdout
    reasons = re.findall(r"Failed with result '([\w-]+)'", journal)
    return int(count or 0), (reasons[-1] if reasons else "")


class CrashWatch:
    """Tells the admins when Minecraft crashes: the key lines of a crash
    report, or why systemd had to restart it. Stops on purpose (sleep,
    /restart) count as neither."""

    def __init__(self):
        self.started = time.time()
        self.seen = set()
        self.restarts = None
        self.last_report = 0.0

    def check(self):
        for report in sorted(CRASH_DIR.glob("crash-*.txt")) if CRASH_DIR.is_dir() else []:
            if report.name in self.seen or report.stat().st_mtime < self.started:
                continue  # old ones came with the backup
            self.seen.add(report.name)
            description, trace = crash_summary(report.read_text(errors="replace"))
            message = f"⚠️ **{LABEL} crashed:** {description or 'see its crash report'}"
            if trace:
                message += "\n```\n" + "\n".join(trace) + "\n```"
            announce(message)
            self.last_report = time.time()
        count, reason = minecraft_restarts()
        # A crash report already said it; the restart that follows needn't.
        if self.restarts is not None and count > self.restarts and time.time() - self.last_report > 120:
            announce(f"⚠️ **{LABEL}'s Minecraft stopped** ({STOP_REASONS.get(reason, reason or 'unknown')}) and restarted itself.")
        self.restarts = count


def crash_watch():
    watch = CrashWatch()
    while True:
        try:
            watch.check()
        except Exception as e:  # noqa: BLE001 - next round
            log(f"Checking for crashes failed: {e}")
        time.sleep(30)


# --- setup (/modern setup) ---------------------------------------------------

# What's installed, in the server folder so it travels with the backup.
INSTALLED_SETUP = SERVER_DIR / "zendcraft-setup.json"
# A setup only ever points at these (Mojang, Fabric, Modrinth).
DOWNLOAD_HOSTS = {"piston-data.mojang.com", "meta.fabricmc.net", "cdn.modrinth.com"}
JAR_NAME = re.compile(r"[A-Za-z0-9._+-]{1,120}\.jar")
MINECRAFT_VERSION = re.compile(r"[A-Za-z0-9._-]{1,20}")


def download(url, algorithm, digest):
    """Downloads a file from an allowed host and checks its hash."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in DOWNLOAD_HOSTS:
        raise RuntimeError(f"not an allowed download: {parsed.hostname}")
    request = urllib.request.Request(url, headers={"User-Agent": "zendcraft (https://zendcraft.net)"})
    with urllib.request.urlopen(request, timeout=120) as r:
        data = r.read()
    if hashlib.new(algorithm, data).hexdigest() != digest:
        raise RuntimeError(f"{parsed.path.rsplit('/', 1)[-1]} doesn't match its {algorithm}")
    return data


def apply_setup():
    """Before Minecraft starts: if <prefix>/setup.json (saved by /modern setup)
    differs from what's installed, downloads its jars and mods, checks each
    one, and swaps them in. If anything fails, nothing changes: the server
    runs its previous setup and the admins are told."""
    try:
        obj = s3().get_object(Bucket=env("BACKUP_BUCKET"), Key=env("BACKUP_PREFIX").rstrip("/") + "/setup.json")
        setup = json.loads(obj["Body"].read())
    except Exception as e:  # noqa: BLE001 - none saved (most servers), or S3 down: keep what's there
        if "NoSuchKey" not in repr(e):
            log(f"Couldn't read the setup: {e}")
        return
    installed = json.loads(INSTALLED_SETUP.read_text()) if INSTALLED_SETUP.exists() else {}
    if installed.get("id") == setup.get("id"):
        return
    minecraft = str(setup.get("minecraft", ""))
    try:
        if not MINECRAFT_VERSION.fullmatch(minecraft):
            raise RuntimeError("no Minecraft version")
        server = download(setup["server"]["url"], "sha1", setup["server"]["sha1"])
        fabric = setup.get("fabric")
        launcher = download(fabric["url"], "sha256", fabric["sha256"]) if fabric else None
        mods = {}
        for mod in setup.get("mods", []):
            if not JAR_NAME.fullmatch(mod["file"]):
                raise RuntimeError(f"bad mod file name {mod['file']!r}")
            mods[mod["file"]] = download(mod["url"], "sha512", mod["sha512"])
    except Exception as e:  # noqa: BLE001 - reported; the old setup stays
        log(f"Setup not applied: {e}")
        announce(f"⚠️ **{LABEL}** couldn't switch to {minecraft or 'its new setup'} ({e}), so it runs its previous setup.")
        return

    for old in SERVER_DIR.glob("vanilla-*.jar"):
        old.unlink()
    if launcher:
        # Fabric's launcher starts the vanilla jar named in its properties.
        (SERVER_DIR / f"vanilla-{minecraft}.jar").write_bytes(server)
        (SERVER_DIR / "minecraft_server.jar").write_bytes(launcher)
        (SERVER_DIR / "fabric-server-launcher.properties").write_text(f"serverJar=vanilla-{minecraft}.jar\n")
    else:
        (SERVER_DIR / "minecraft_server.jar").write_bytes(server)
        (SERVER_DIR / "fabric-server-launcher.properties").unlink(missing_ok=True)
    mods_dir = SERVER_DIR / "mods"
    mods_dir.mkdir(exist_ok=True)
    for old in mods_dir.glob("*.jar"):  # the setup owns this folder
        old.unlink()
    for name, data in mods.items():
        (mods_dir / name).write_bytes(data)
    INSTALLED_SETUP.write_text(json.dumps(setup))
    log(f"Setup applied: {minecraft}, {'Fabric' if launcher else 'vanilla'}, {len(mods)} mod(s)")


# --- restore -----------------------------------------------------------------


def restore():
    if RESTORED.exists():
        log("World already restored")
        return

    with workdir() as work:
        local = Path(work) / "world.tar.gz"
        obj = get_to(local, Bucket=env("BACKUP_BUCKET"), Key=backup_key())
        if obj["Metadata"].get("sha256") != sha256_file(local):
            raise RuntimeError("downloaded backup doesn't match its recorded checksum")
        check_archive(local)
        size = local.stat().st_size

        SERVER_DIR.mkdir(parents=True, exist_ok=True)
        if any(SERVER_DIR.iterdir()):
            raise RuntimeError(f"{SERVER_DIR} is not empty; refusing to restore over it")
        with tarfile.open(local, mode="r:gz") as tar:
            tar.extractall(SERVER_DIR, filter="data")
    # The ZendCraft icon in the server list, unless the world brings its own
    # (1.7+ shows it; older versions ignore the file).
    if (SERVER_DIR / "server.properties").exists():
        # Backups pause saving with console commands; operators needn't see them.
        write_property("broadcast-console-to-ops", "false")
        # The same description in everyone's server list: "ZendCraft.net - Creative".
        write_property("motd", f"ZendCraft.net - {LABEL}")
    icon = Path("/etc/zendcraft/server-icon.png")
    if icon.exists() and not (SERVER_DIR / "server-icon.png").exists():
        shutil.copyfile(icon, SERVER_DIR / "server-icon.png")
    apply_setup()
    subprocess.run(["chown", "-R", "minecraft:minecraft", str(SERVER_DIR)], check=True)

    STATE.mkdir(parents=True, exist_ok=True)
    # The restored log is history (already imported); report only what's new.
    # A modern server starts a new latest.log anyway, and its lines carry no
    # date, so the old one goes rather than be read as today's.
    MODERN_LOG.unlink(missing_ok=True)
    LOG_OFFSET.write_text(str(OLD_LOG.stat().st_size if OLD_LOG.exists() else 0))
    RESTORED.touch()
    LAST_ACTIVE.touch()
    log(f"Restored version {obj.get('VersionId')} ({size} bytes)")


# --- backup ------------------------------------------------------------------


def minecraft_running():
    return subprocess.run(["systemctl", "is-active", "--quiet", "minecraft.service"]).returncode == 0


def console(command):
    with CONSOLE.open("w") as fifo:
        fifo.write(command + "\n")


def archive(path):
    with tarfile.open(path, mode="w:gz") as tar:
        tar.add(SERVER_DIR, arcname=".", filter=lambda m: None if m.name.endswith(".lck") or is_cache(m.name) else m)


def backup():
    if not RESTORED.exists():
        # A server that never got its world must not overwrite the real one.
        raise RuntimeError("world was never restored on this server; not backing up")

    with workdir() as work:
        local, stored = Path(work) / "world.tar.gz", Path(work) / "stored.tar.gz"
        if minecraft_running():
            # Flush the world to disk and stop writing it while it's copied.
            console("save-off")
            console("save-all")
            time.sleep(15)
            try:
                archive(local)
            finally:
                console("save-on")
        else:
            archive(local)

        check_archive(local)
        digest = sha256_file(local)
        bucket, key = env("BACKUP_BUCKET"), backup_key()
        with local.open("rb") as body:  # streamed from disk
            put = s3().put_object(
                Bucket=bucket,
                Key=key,
                Body=body,
                ChecksumSHA256=base64.b64encode(bytes.fromhex(digest)).decode(),
                Metadata={"sha256": digest, "host": socket.gethostname()},
            )

        # Read back exactly the version just written.
        get_to(stored, Bucket=bucket, Key=key, VersionId=put["VersionId"])
        if sha256_file(stored) != digest:
            raise RuntimeError("backup read back from S3 doesn't match what was uploaded")
        check_archive(stored)
        log(f"Backed up and verified version {put['VersionId']} ({local.stat().st_size} bytes)")


# --- dns ---------------------------------------------------------------------


def metadata(path):
    with urllib.request.urlopen(f"{METADATA}/{path}", timeout=5) as r:
        return r.read().decode().strip()


# Where a sleeping server's name points: an address reserved for
# documentation (RFC 5737), never anyone's machine. Hetzner hands freed
# addresses to new servers, so a name left on its last address could lead
# players into another server's world (it once sent modern.zendcraft.net
# and java.zendcraft.net to Creative).
PARKED_IP = "192.0.2.1"


def ddns(ip=None):
    ip = ip or metadata("public-ipv4")
    query = urllib.parse.urlencode(
        {
            "host": env("DDNS_HOST"),
            "domain": env("DDNS_DOMAIN"),
            "password": env("DDNS_PASSWORD"),
            "ip": ip,
        }
    )
    url = f"https://dynamicdns.park-your-domain.com/update?{query}"
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=15) as r:
                body = r.read().decode()
            if "<ErrCount>0</ErrCount>" in body:
                log(f"{env('DDNS_HOST')}.{env('DDNS_DOMAIN')} -> {ip}")
                return
            raise RuntimeError("Namecheap refused the update")
        except Exception as e:  # noqa: BLE001 - retried, then reported
            log(f"DNS update failed ({e}); attempt {attempt + 1}/5")
            time.sleep(10)
    raise RuntimeError("could not update DNS")


# --- agent: play events ------------------------------------------------------
# Same rules as the site's import (backend/src/sessions/serverLog.ts):
#   2025-07-11 01:50:39 [INFO] Name[/1.2.3.4:5678] logged in with entity id 4329 at (...)
#   2025-07-11 01:50:45 [INFO] Name lost connection: disconnect.quitting
#   2025-07-11 03:00:00 [INFO] Stopping server

LOG_LINE = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) \[INFO\] (.*)$")
JOIN = re.compile(r"^([A-Za-z0-9_]{1,16})\[/[^\]]+\] logged in with entity id")
LEAVE = re.compile(r"^([A-Za-z0-9_]{1,16}) lost connection: (.*)$")


# 1.7 on, logs/latest.log, time only:
#   [01:50:39] [Server thread/INFO]: Name joined the game
#   [01:50:45] [Server thread/INFO]: Name left the game
#   [03:00:00] [Server thread/INFO]: Stopping server
#   26.x prefixes messages shown to everyone (joins, leaves, deaths):
#   [01:50:39] [Server thread/INFO]: System chat: Name joined the game
MODERN_LINE = re.compile(r"^\[(\d\d:\d\d:\d\d)\] \[Server thread/INFO\]: (.*)$")
SYSTEM_CHAT = "System chat: "  # only the server writes it: players' chat starts with <name>
MODERN_JOIN = re.compile(r"^([A-Za-z0-9_]{1,16}) joined the game$")
MODERN_LEAVE = re.compile(r"^([A-Za-z0-9_]{1,16}) left the game$")

# Death messages, the same in both formats: "Name was slain by Zombie",
# "Name fell from a high place", "Name drowned"... Chat lines start with "<".
DEATH = re.compile(
    r"^([A-Za-z0-9_]{1,16}) ((?:was|were|fell|drowned|died|blew up|burned|went up|went off|tried to swim"
    r"|hit the ground|starved|suffocated|withered|walked into|experienced|froze|discovered|didn't want"
    r"|got finished|left the confines|was squashed)\b.*)$"
)
NOT_DEATH = re.compile(r"^was (kicked|banned)\b")


def server_log():
    """The log being written: server.log on an old server, latest.log on a modern one."""
    return OLD_LOG if OLD_LOG.exists() else MODERN_LOG


def modern_time(clock, now=None):
    """A time-only log line, read as it's written: today in UTC, or
    yesterday if that time hasn't come yet today (just past midnight)."""
    import datetime

    now = now or datetime.datetime.now(datetime.timezone.utc)
    h, m, sec = map(int, clock.split(":"))
    at = now.replace(hour=h, minute=m, second=sec, microsecond=0)
    if at > now + datetime.timedelta(minutes=5):
        at -= datetime.timedelta(days=1)
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_log_line(line, now=None):
    """One log line to a play event, or None. The server runs in UTC."""
    line = line.rstrip("\n")
    if m := LOG_LINE.match(line):
        at, msg = m.group(1).replace(" ", "T") + "Z", m.group(2)
        if j := JOIN.match(msg):
            return {"type": "join", "player": j.group(1), "at": at}
        if l := LEAVE.match(msg):
            return {"type": "leave", "player": l.group(1), "at": at, "reason": l.group(2).strip()[:200]}
    elif m := MODERN_LINE.match(line):
        at, msg = modern_time(m.group(1), now), m.group(2).removeprefix(SYSTEM_CHAT)
        if j := MODERN_JOIN.match(msg):
            return {"type": "join", "player": j.group(1), "at": at}
        if l := MODERN_LEAVE.match(msg):
            return {"type": "leave", "player": l.group(1), "at": at, "reason": "left the game"}
    else:
        return None
    if msg == "Stopping server":
        return {"type": "stop", "at": at}
    # Minecraft finished starting: after a wake, a /restart, or a sleep whose
    # backup failed. (Chat can't fake it: player lines start with <name>.)
    if msg.startswith("Done (") and "For help" in msg:
        return {"type": "up", "at": at}
    if (d := DEATH.match(msg)) and not NOT_DEATH.match(d.group(2)):
        return {"type": "death", "player": d.group(1), "at": at, "cause": d.group(2).strip()[:200]}
    return None


# --- live positions -----------------------------------------------------------


def read_nbt(data):
    """Just enough NBT to read a player file's position and dimension."""
    buf = io.BytesIO(data)

    def u(fmt):
        return struct.unpack(">" + fmt, buf.read(struct.calcsize(fmt)))[0]

    def string():
        return buf.read(u("H")).decode("utf-8", "replace")

    def payload(tag):
        sizes = {1: "b", 2: "h", 3: "i", 4: "q", 5: "f", 6: "d"}
        if tag in sizes:
            return u(sizes[tag])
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
            return [u("i") for _ in range(u("i"))]
        if tag == 12:
            return [u("q") for _ in range(u("i"))]
        raise ValueError(f"unknown NBT tag {tag}")

    tag = u("b")
    string()
    return payload(tag)


def player_folder(kind):
    """Where a world keeps player files of a kind ("data", "stats" or
    "advancements"): world/players/<kind> from 26.x, world/playerdata,
    world/stats and world/advancements before."""
    new = SERVER_DIR / "world" / "players" / kind
    return new if new.is_dir() else SERVER_DIR / "world" / ("playerdata" if kind == "data" else kind)


def player_positions(names):
    """{name: (dimension, x, z)} from the player files, as of the server's
    last save of each; players without a readable file are left out."""
    # 1.7 on, player files are named by account UUID, which usercache.json maps names to.
    uuids = {}
    try:
        uuids = {p["name"]: p["uuid"] for p in json.loads((SERVER_DIR / "usercache.json").read_text())}
    except Exception:  # noqa: BLE001 - an old server has none
        pass
    found = {}
    for name in names:
        if name in uuids:
            path = player_folder("data") / f"{uuids[name]}.dat"
        else:
            path = SERVER_DIR / "world" / "players" / f"{name}.dat"
        try:
            data = read_nbt(gzip.decompress(path.read_bytes()))
        except Exception:  # noqa: BLE001 - not saved yet, or mid-write
            continue
        found[name] = (data.get("Dimension", 0), data["Pos"][0], data["Pos"][2])
    return found


def live_positions(online):
    """Overworld positions of the players online now, as shuffled whole-block
    [x, z] pairs: where people are, never who."""
    import random

    # The overworld: 0 before 1.16, "minecraft:overworld" since
    spots = [
        [math.floor(x), math.floor(z)]
        for dim, x, z in player_positions(online).values()
        if dim in (0, "minecraft:overworld")
    ]
    random.shuffle(spots)
    return spots


# --- distance travelled ---------------------------------------------------------

# Between two samples (the server saves player files every ~45 s on 1.5.2), a
# move longer than this is a teleport, not travel.
TELEPORT_BLOCKS = 1500


class Travel:
    """Distance each online player has travelled this session, from their
    saved positions: straight lines between samples, so a little under the
    real path. Changing dimension or teleporting adds nothing."""

    def __init__(self):
        self.blocks = {}
        self.last = {}

    def join(self, name):
        self.blocks[name] = 0.0
        self.last.pop(name, None)

    def sample(self, names):
        for name, (dim, x, z) in player_positions([n for n in names if n in self.blocks]).items():
            prev = self.last.get(name)
            self.last[name] = (dim, x, z)
            if prev and prev[0] == dim:
                step = math.hypot(x - prev[1], z - prev[2])
                if step <= TELEPORT_BLOCKS:
                    self.blocks[name] += step

    def leave(self, name):
        """The session's total, or None if it wasn't followed from its start."""
        if name not in self.blocks:
            return None
        self.sample([name])  # the server saves a player's file as they leave
        self.last.pop(name, None)
        return round(self.blocks.pop(name))

    def stop(self):
        self.sample(list(self.blocks))  # Minecraft saves everyone as it stops
        totals = {n: round(b) for n, b in self.blocks.items()}
        self.blocks.clear()
        self.last.clear()
        return totals


# --- Minecraft's own stats (1.7+) ------------------------------------------------

# Item uses that aren't placing a block, so "placed" counts blocks only.
NOT_PLACING = (
    "_sword", "_pickaxe", "_axe", "_shovel", "_hoe", "bow", "trident", "shield", "flint_and_steel",
    "ender_pearl", "ender_eye", "snowball", "egg", "potion", "bucket", "fishing_rod", "shears",
    "elytra", "firework_rocket", "spawn_egg", "experience_bottle", "bone_meal", "boat", "minecart",
    "apple", "bread", "beef", "porkchop", "chicken", "mutton", "rabbit", "cod", "salmon", "potato",
    "carrot", "melon_slice", "cookie", "pie", "stew", "soup", "berries", "_helmet", "_chestplate",
    "_leggings", "_boots", "map", "book", "name_tag", "lead", "saddle", "totem",
)
STAT_NAMES = STATE / "stat-names.json"  # UUID -> name, looked up once per wake


def stat_summary(data):
    """Play time, distance, deaths, mob kills and blocks placed from one
    stats file: the 1.13+ format, or the flat one from before."""
    if "stats" in data:
        s = data["stats"]
        c = s.get("minecraft:custom", {})
        ticks = c.get("minecraft:play_time", c.get("minecraft:play_one_minute", 0))
        cm = sum(v for k, v in c.items() if k.endswith("_one_cm") and k != "minecraft:fall_one_cm")
        uses = s.get("minecraft:used", {}).items()
        placed = sum(v for k, v in uses if not k.endswith(NOT_PLACING))
        deaths, kills = c.get("minecraft:deaths", 0), c.get("minecraft:mob_kills", 0)
    else:
        ticks = data.get("stat.playOneMinute", 0)
        cm = sum(v for k, v in data.items() if k.endswith("OneCm") and k != "stat.fallOneCm")
        uses = [(k[len("stat.useItem."):].replace(".", ":", 1), v) for k, v in data.items() if k.startswith("stat.useItem.")]
        placed = sum(v for k, v in uses if not k.endswith(NOT_PLACING))
        deaths, kills = data.get("stat.deaths", 0), data.get("stat.mobKills", 0)
    return {"seconds": ticks // 20, "blocks": cm // 100, "deaths": deaths, "mobKills": kills, "placed": placed}


def stat_names(uuids):
    """Names for stats files (named by UUID): from usercache.json, else, on
    a server that checks accounts, Mojang's profile lookup, remembered."""
    names = {}
    try:
        names = json.loads(STAT_NAMES.read_text())
    except Exception:  # noqa: BLE001 - none yet
        pass
    try:
        for p in json.loads((SERVER_DIR / "usercache.json").read_text()):
            names[p["uuid"]] = p["name"]
    except Exception:  # noqa: BLE001
        pass
    if accounts_checked():
        for uuid in uuids:
            if uuid in names:
                continue
            try:
                url = "https://sessionserver.mojang.com/session/minecraft/profile/" + uuid.replace("-", "")
                with urllib.request.urlopen(url, timeout=5) as r:
                    names[uuid] = json.load(r)["name"]
            except Exception:  # noqa: BLE001 - unknown for now; tried next time
                pass
    STAT_NAMES.write_text(json.dumps(names))
    return names


def offline_uuid(name):
    """The UUID a server without account checks gives a name (Java's
    UUID.nameUUIDFromBytes of "OfflinePlayer:<name>")."""
    import uuid

    digest = bytearray(hashlib.md5(("OfflinePlayer:" + name).encode()).digest())
    digest[6] = (digest[6] & 0x0F) | 0x30
    digest[8] = (digest[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(digest)))


def read_stats():
    """{name: summary} for everyone with a stats file; empty on 1.5.2, which
    keeps stats on the player's computer. A world can hold three kinds of
    file: by account UUID, by offline-mode UUID (from a time it ran without
    account checks) and, oldest, by name. One player's files from different
    eras are added up."""
    files = sorted(player_folder("stats").glob("*.json"))
    if not files:
        return {}
    names = stat_names([f.stem for f in files if not NICKNAME.fullmatch(f.stem)])
    # Offline-mode UUIDs: match them against every name this server knows.
    known = set(names.values()) | {f.stem for f in files if NICKNAME.fullmatch(f.stem)}
    try:
        known |= set(whitelist()) | set(read_names("ops.txt", "ops.json"))
    except Exception:  # noqa: BLE001
        pass
    for name in known:
        names.setdefault(offline_uuid(name), name)
    out, spelling = {}, {}
    for f in files:
        name = f.stem if NICKNAME.fullmatch(f.stem) else names.get(f.stem)
        if not name or not NICKNAME.fullmatch(name):
            continue
        try:
            summary = stat_summary(json.loads(f.read_text()))
        except Exception:  # noqa: BLE001 - mid-write: next time
            continue
        key = name.lower()
        spelling.setdefault(key, name)
        out[key] = {k: out.get(key, {}).get(k, 0) + v for k, v in summary.items()}
    return {spelling[k]: v for k, v in out.items()}


def publish_stats(stats):
    at = now_iso()
    events = [{"type": "stats", "player": n, "at": at, "stats": v} for n, v in sorted(stats.items())]
    for i in range(0, len(events), 100):
        send_events(events[i : i + 100])


# --- server info -------------------------------------------------------------

DIFFICULTIES = {"0": "PEACEFUL", "1": "EASY", "2": "NORMAL", "3": "HARD"}
GAME_MODES = {"0": "SURVIVAL", "1": "CREATIVE", "2": "ADVENTURE", "3": "SPECTATOR"}


def read_properties():
    props = {}
    for line in (SERVER_DIR / "server.properties").read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            props[key.strip()] = value.strip()
    return props


def server_version(port):
    """The version string the server answers the server list ping with."""
    with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
        sock.sendall(b"\xfe\x01")
        data = b""
        while chunk := sock.recv(1024):
            data += chunk
    fields = data[3:].decode("utf-16-be").split("\x00")
    if fields[0] != "\xa71":
        raise RuntimeError("server list ping without a version")
    return fields[2]


# --- gamerules (shown on the site) --------------------------------------------
# A fresh 26.4.1 world's gamerules (world/data/minecraft/game_rules.dat, the
# file worlds keep them in from 26.x): the site lists only rules a world
# changed. Older worlds (Classic) keep theirs elsewhere and show none.
GAME_RULES_ON = set("""
    advance_time advance_weather allow_entering_nether_using_portals block_drops
    block_explosion_drop_decay command_block_output command_blocks_work drowning_damage
    elytra_movement_check ender_pearls_vanish_on_death entity_drops fall_damage
    fire_damage forgive_dead_players freeze_damage global_sound_events locator_bar
    log_admin_commands mob_drops mob_explosion_drop_decay mob_griefing
    natural_health_regeneration player_movement_check projectiles_can_break_blocks pvp
    raids send_command_feedback show_advancement_messages show_death_messages spawn_mobs
    spawn_monsters spawn_patrols spawn_phantoms spawn_wandering_traders spawn_wardens
    spawner_blocks_work spectators_generate_chunks spread_vines tnt_explodes
    water_source_conversion
""".split())
GAME_RULES_OFF = set("""
    immediate_respawn keep_inventory lava_source_conversion limited_crafting
    reduced_debug_info tnt_explosion_drop_decay universal_anger
""".split())
GAME_RULE_NUMBERS = {"fire_spread_radius_around_player": 128, "max_block_modifications": 32768, "max_command_forks": 65536, "max_command_sequence_length": 65536, "max_entity_cramming": 24, "max_snow_accumulation_height": 1, "players_nether_portal_creative_delay": 0, "players_nether_portal_default_delay": 80, "players_sleeping_percentage": 100, "random_tick_speed": 3, "respawn_radius": 10}


def changed_game_rules():
    """The world's gamerules that differ from a new world's, e.g.
    {"tnt_explodes": False, "fire_spread_radius_around_player": 0}."""
    path = SERVER_DIR / "world" / "data" / "minecraft" / "game_rules.dat"
    if not path.exists():
        return {}
    rules = read_nbt(gzip.decompress(path.read_bytes())).get("data", {})
    changed = {}
    for key, value in rules.items():
        name = key.removeprefix("minecraft:")
        if name in GAME_RULE_NUMBERS:
            if value != GAME_RULE_NUMBERS[name]:
                changed[name] = int(value)
        elif name in GAME_RULES_ON or name in GAME_RULES_OFF:
            if bool(value) != (name in GAME_RULES_ON):
                changed[name] = bool(value)
    return changed


def server_info(port):
    """What the site shows about this server, read from the server itself:
    the version it reports, and difficulty and game mode from its settings
    (newer versions write names, older ones numbers), and the player limit.
    Mods, if any."""
    props = read_properties()
    difficulty = props.get("difficulty", "")
    game_mode = props.get("gamemode", "")
    info = {
        "updatedAt": now_iso(),
        "version": server_version(port),
        "difficulty": DIFFICULTIES.get(difficulty, difficulty.upper()),
        "gameMode": GAME_MODES.get(game_mode, game_mode.upper()),
    }
    # max-players, for the Discord status message's "Players: 1/10"
    if props.get("max-players", "").isdigit() and 0 < int(props["max-players"]) <= 1000:
        info["maxPlayers"] = int(props["max-players"])
    jars = sorted(p.stem for p in (SERVER_DIR / "mods").glob("*.jar")) if (SERVER_DIR / "mods").is_dir() else []
    # Their names from the setup that installed them ("Distant Horizons"),
    # file names otherwise
    try:
        installed = json.loads(INSTALLED_SETUP.read_text()).get("mods", [])
    except Exception:  # noqa: BLE001 - no setup (hand-installed mods)
        installed = []
    titles = {Path(m["file"]).stem: m["title"] for m in installed}
    client = {Path(m["file"]).stem: m for m in installed if m.get("clientToo")}
    mods = sorted((titles.get(j) or j for j in jars), key=str.lower)
    if mods:
        info["mods"] = mods
        # The ones players need too (Modrinth's client_side, saved at setup),
        # with their Modrinth slug and the day they were added;
        # only when every jar came from the setup, so it's never a guess.
        if all(j in titles for j in jars):
            info["clientMods"] = sorted(
                (
                    {"title": client[j]["title"], "slug": client[j].get("slug", "")}
                    | ({"added": client[j]["added"]} if client[j].get("added") else {})
                    for j in jars
                    if j in client
                ),
                key=lambda m: m["title"].lower(),
            )
    try:
        if rules := changed_game_rules():
            info["gameRules"] = rules
    except Exception as e:  # noqa: BLE001 - the rest is still worth publishing
        log(f"Couldn't read the gamerules: {e}")
    if os.environ.get("SERVER_LOCATION"):  # Hetzner's, e.g. fsn1
        info["location"] = os.environ["SERVER_LOCATION"]
    return info


def publish_info(info):
    s3().put_object(
        Bucket=env("SITE_BUCKET"),
        Key=INFO_KEY,
        Body=json.dumps(info).encode(),
        ContentType="application/json",
        CacheControl="max-age=60",
    )


def publish_live(spots):
    s3().put_object(
        Bucket=env("SITE_BUCKET"),
        Key=LIVE_KEY,
        Body=json.dumps({"updatedAt": now_iso(), "players": spots}).encode(),
        ContentType="application/json",
        CacheControl="max-age=10",
    )


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


ALIVE_EVERY = 60  # seconds between "alive" events (the Discord timer's minutes)
IDLE_CHECK_EVERY = 300  # zendcraft-idle.timer's OnUnitActiveSec


def sleeps_at():
    """When the idle check will put an empty server to sleep, as the status
    message's countdown: the first check at or after the last time it saw a
    player plus the idle limit (checks run every 5 minutes, so not exactly
    then). Now if it's already going to sleep (sleep() stops the check's
    timer); None if it can't tell, and the bot estimates instead."""
    def systemctl(*args):
        return subprocess.run(["systemctl", *args], capture_output=True, text=True, timeout=5).stdout.strip()

    try:
        if systemctl("is-active", "zendcraft-idle.timer") != "active":
            return time.time()
        due = LAST_ACTIVE.stat().st_mtime + int(env("IDLE_SECONDS"))
        # The timer counts from boot, so only list-timers gives its next run as
        # a real time (microseconds since 1970); show's Realtime field is empty.
        timers = json.loads(systemctl("list-timers", "zendcraft-idle.timer", "--all", "-o", "json"))
        next_check = timers[0]["next"] / 1_000_000
    except Exception:  # noqa: BLE001 - an older systemd, or mid-change
        return None
    if next_check <= 0:
        return None
    return next_check + max(0, math.ceil((due - next_check) / IDLE_CHECK_EVERY)) * IDLE_CHECK_EVERY


def send_events(events):
    """POSTs events to the site. CloudFront signs the request on to Lambda,
    which needs the body's SHA-256 from us. Raises if it isn't accepted."""
    body = json.dumps({"server": SERVER_ID, "events": events}).encode()
    request = urllib.request.Request(
        EVENTS_URL,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            # Not Authorization: CloudFront puts its own signature there.
            "X-Game-Events-Token": env("GAME_EVENTS_TOKEN"),
            "x-amz-content-sha256": sha256(body),
            "User-Agent": "zendcraft-agent (https://zendcraft.net)",
        },
    )
    with urllib.request.urlopen(request, timeout=15) as r:
        r.read()


# --- admin commands from Discord ---------------------------------------------
# The bot leaves /whitelist and /kick on this server's SQS queue; they're run
# on the console here, and the result edited into the admin's Discord reply.


def read_names(text_file, json_file):
    """Names in a player list: modern servers keep JSON, old ones text."""
    path = SERVER_DIR / json_file
    if path.exists():
        return sorted({p["name"] for p in json.loads(path.read_text() or "[]")}, key=str.lower)
    path = SERVER_DIR / text_file
    if not path.exists():
        return []
    lines = (line.strip() for line in path.read_text(errors="replace").splitlines())
    # banned-players.txt: name|created|source|expires|reason
    return sorted({line.split("|")[0] for line in lines if line and not line.startswith("#")}, key=str.lower)


def whitelist():
    return read_names("white-list.txt", "whitelist.json")


def players_lists():
    return {
        "whitelist": whitelist(),
        "ops": read_names("ops.txt", "ops.json"),
        "banned": read_names("banned-players.txt", "banned-players.json"),
        "at": now_iso(),
    }


def publish_players():
    """For /whitelist show and /check while the server sleeps. Kept with the
    backups, which are private: these are real names."""
    s3().put_object(
        Bucket=env("BACKUP_BUCKET"),
        Key=env("BACKUP_PREFIX").rstrip("/") + "/players.json",
        Body=json.dumps(players_lists()).encode(),
        ContentType="application/json",
    )


def wait_for(check, seconds=10):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if check():
            return True
        time.sleep(0.5)
    return check()


def send_until(command, check, tries=4):
    """Sends a console command until `check` holds. Adding a name to a list
    makes Minecraft look the account up with Mojang, which sometimes answers
    with an error page (seen right after a new server starts); Minecraft then
    says the player doesn't exist. So it's tried again, 20 s apart."""
    for attempt in range(tries):
        if attempt:
            time.sleep(20)
        console(command)
        if wait_for(check, 15):
            return True
    return False


def start_sleep(reply):
    """/sleep: the same sleep as when idle, in its own unit, since this agent
    is stopped on the way. It edits the admin's reply itself when done."""
    SLEEP_REPLY.unlink(missing_ok=True)
    with os.fdopen(os.open(SLEEP_REPLY, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:  # root only from the start
        json.dump(reply, f)
    subprocess.run(["systemd-run", "--unit=zendcraft-sleep-now", "--collect", "/usr/local/bin/zendcraft", "sleep"], check=True)
    return f"💤 **{LABEL}** is saving its world and going to sleep…"


def restart():
    """/restart: Minecraft only, not the machine. Holds the lock, so it never
    lands in the middle of a backup (or a sleep, which it then leaves alone)."""
    with LOCK.open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return f"⚠️ **{LABEL}** is busy backing up or going to sleep. Try again in a couple of minutes."
        subprocess.run(["systemctl", "restart", "minecraft.service"], check=True)
    if answering_again():
        return f"🔄 **{LABEL}** restarted and is answering again."
    return f"⚠️ **{LABEL}** restarted but Minecraft hasn't answered within 5 minutes."


def answering_again():
    """Waits up to 5 minutes for a (re)started Minecraft to answer."""
    port = int(os.environ.get("GAME_PORT", "21337"))
    for _ in range(60):
        time.sleep(5)
        try:
            player_count(port)
            return True
        except Exception:  # noqa: BLE001 - still starting
            pass
    return False


# --- online-mode (/online-mode) -----------------------------------------------
# Modern servers key players by UUID: their Mojang account's when online-mode
# is on, one made from the name ("OfflinePlayer:<name>") when it's off. So a
# switch re-keys every known player, in the lists and in their own files,
# or the whitelist would turn them away and they'd start from nothing.

# Names' account UUIDs, saved when account checks go off, so going back needs
# no lookups (and a name someone else has taken since still maps to its owner).
ACCOUNTS = SERVER_DIR / "zendcraft-accounts.json"
PLAYER_LISTS = ("whitelist.json", "ops.json", "banned-players.json", "usercache.json")
UUID_TAG = b"\x0b\x00\x04UUID\x00\x00\x00\x04"  # an entity's own UUID in NBT: an int array of 4


def uuid_lists():
    """Player lists keyed by UUID (1.7.6 on); 1.5.2's are plain names."""
    return (SERVER_DIR / "whitelist.json").exists()


def account_uuid(name):
    """A name's Mojang account UUID, or None if there's no such account."""
    import uuid

    request = urllib.request.Request(
        "https://api.mojang.com/users/profiles/minecraft/" + urllib.parse.quote(name),
        headers={"User-Agent": "zendcraft (https://zendcraft.net)"},
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        if e.code in (204, 404):
            return None
        raise
    return str(uuid.UUID(json.loads(body)["id"])) if body else None


def move_player_files(old, new):
    """Moves one player's data, stats and advancements from one UUID to
    another, rewriting the UUID saved inside their data too. A file already
    at the new UUID is kept aside, never overwritten. True if any moved."""
    import uuid

    moved = False
    for kind, extensions in (("data", (".dat", ".dat_old")), ("stats", (".json",)), ("advancements", (".json",))):
        folder = player_folder(kind)
        for ext in extensions:
            src, dst = folder / f"{old}{ext}", folder / f"{new}{ext}"
            if not src.exists():
                continue
            if dst.exists():
                dst.rename(dst.with_name(f"{dst.name}.before-{int(time.time())}"))
            if kind == "data":
                nbt = gzip.decompress(src.read_bytes())
                nbt = nbt.replace(UUID_TAG + uuid.UUID(old).bytes, UUID_TAG + uuid.UUID(new).bytes)
                src.write_bytes(gzip.compress(nbt))
            src.rename(dst)
            moved = True
    return moved


def plan_accounts(on):
    """Works the switch out without changing anything: the player lists with
    every known name's new UUID, the (old, new) pairs whose files move, the
    account UUIDs to remember, and names left as they were (no account)."""
    known = json.loads(ACCOUNTS.read_text()) if ACCOUNTS.exists() else {}
    lists = {f: json.loads((SERVER_DIR / f).read_text() or "[]") for f in PLAYER_LISTS if (SERVER_DIR / f).exists()}
    target, moves, missing = {}, set(), set()
    for entries in lists.values():
        for entry in entries:
            name, old = str(entry.get("name", "")), str(entry.get("uuid", ""))
            if not NICKNAME.fullmatch(name) or not old:
                continue
            lower = name.lower()
            if lower not in target:
                target[lower] = (known.get(lower) or account_uuid(name)) if on else offline_uuid(name)
            new = target[lower]
            if not new:
                missing.add(name)
                continue
            if new != old:
                if not on:
                    known[lower] = old
                entry["uuid"] = new
                moves.add((old, new))
    return lists, moves, known, sorted(missing, key=str.lower)


def write_property(key, value):
    path = SERVER_DIR / "server.properties"
    lines = path.read_text().splitlines()
    for i, line in enumerate(lines):
        if line.split("=", 1)[0].strip() == key:
            lines[i] = f"{key}={value}"
            break
    else:
        lines.append(f"{key}={value}")
    path.write_text("\n".join(lines) + "\n")


def set_online_mode(on):
    """/online-mode: turns account checks on or off, moving every known
    player over, with Minecraft stopped (which saves the world first)."""
    if not uuid_lists():
        return f"⚠️ **{LABEL}** is too old to switch: it never checks accounts."
    if accounts_checked() == on:
        return f"**{LABEL}** already {'checks accounts' if on else 'lets players in without an account'}."
    if ONLINE:
        return f"⚠️ **{LABEL}** has {len(ONLINE)} on; switch when it's empty."
    with LOCK.open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return f"⚠️ **{LABEL}** is busy backing up or going to sleep. Try again in a couple of minutes."
        subprocess.run(["systemctl", "stop", "minecraft.service"], check=True)
        try:
            lists, moves, known, missing = plan_accounts(on)
            for name, entries in lists.items():
                (SERVER_DIR / name).write_text(json.dumps(entries, indent=2))
            moved = sum(move_player_files(old, new) for old, new in sorted(moves))
            if not on:
                ACCOUNTS.write_text(json.dumps(known))
            write_property("online-mode", "true" if on else "false")
        except Exception as e:  # noqa: BLE001 - reported; Minecraft starts again either way
            log(f"online-mode switch failed: {e}")
            return f"⚠️ **{LABEL}** couldn't switch ({e}). Check it before anyone plays; the last backup is in /rollback."
        finally:
            subprocess.run(["systemctl", "start", "minecraft.service"], check=True)
    note = f"{moved} player{'' if moved == 1 else 's'} moved over"
    if missing:
        note += f"; no account, so they can't join: {', '.join(missing)}"
    if not answering_again():
        note += "; Minecraft hasn't answered within 5 minutes"
    if on:
        return f"🔒 **{LABEL}** checks accounts again.\n-# {note}"
    return f"🔓 **{LABEL}** lets players in without an account.\n-# {note}; only the whitelist keeps others out"


def edit_whitelist(player, add):
    """Without account checks, Minecraft's own whitelist add would store an
    account's UUID (or a lower-cased name's), which the player wouldn't match:
    the entry is written here with the UUID they'll join with."""
    path = SERVER_DIR / "whitelist.json"
    entries = [e for e in json.loads(path.read_text() or "[]") if str(e.get("name", "")).lower() != player.lower()]
    if add:
        entries.append({"uuid": offline_uuid(player), "name": player})
    path.write_text(json.dumps(entries, indent=2))
    console("whitelist reload")


def seen(player):
    """Whether this server has seen the name (it's in its name cache, or on)."""
    lower = player.lower()
    try:
        cached = {str(p.get("name", "")).lower() for p in json.loads((SERVER_DIR / "usercache.json").read_text())}
    except Exception:  # noqa: BLE001 - none yet
        cached = set()
    return lower in cached or any(n.lower() == lower for n in ONLINE)


def unseen_offline(player, verb):
    """Without account checks, Minecraft can only find a name it has seen;
    any other would get an account's UUID the player doesn't join with."""
    if uuid_lists() and not accounts_checked() and not seen(player):
        return f"⚠️ **{player}** hasn't joined {LABEL} yet; without account checks it can only {verb} players it has seen."
    return None


def accounts_checked():
    """online-mode: whether Minecraft checks players' accounts. 1.5.2 doesn't,
    so there a name alone gets in, and as an op, takes full control."""
    try:
        return read_properties().get("online-mode", "true") == "true"
    except Exception:  # noqa: BLE001 - no properties: Minecraft's default
        return True


def set_op(player, on):
    lower = player.lower()
    is_op = lambda: lower in (n.lower() for n in read_names("ops.txt", "ops.json"))  # noqa: E731
    if is_op() == on:
        state = "was already" if on else "wasn't"
        return f"**{player}** {state} an operator on {LABEL}."
    if on and (refusal := unseen_offline(player, "make operators of")):
        return refusal
    if not send_until(("op " if on else "deop ") + player, lambda: is_op() == on):
        state = "isn't an operator yet" if on else "is still an operator"
        return f"⚠️ Sent to {LABEL}, but {player} {state}."
    if not on:
        return f"✅ **{player}** is no longer an operator on {LABEL}."
    warning = ""
    if not accounts_checked():
        warning = (
            f" ⚠️ {LABEL} doesn't check accounts, so anyone who joins as {player} gets full control:"
            " keep it to people you trust, and `/deop` when done."
        )
    return f"✅ **{player}** is an operator on {LABEL}.{warning}"


def set_ban(player, on):
    """Bans (which also kicks) or pardons a name."""
    lower = player.lower()
    banned = lambda: lower in (n.lower() for n in read_names("banned-players.txt", "banned-players.json"))  # noqa: E731
    if banned() == on:
        state = "was already" if on else "wasn't"
        return f"**{player}** {state} banned from {LABEL}."
    if on and (refusal := unseen_offline(player, "ban")):
        return refusal
    was_on = any(n.lower() == lower for n in ONLINE)
    if not send_until(("ban " if on else "pardon ") + player, lambda: banned() == on):
        state = "isn't banned yet" if on else "is still banned"
        return f"⚠️ Sent to {LABEL}, but {player} {state}."
    if not on:
        return f"✅ **{player}** is no longer banned from {LABEL}."
    return f"🔨 **{player}** is banned from {LABEL}" + (" and was kicked." if was_on else ".")


def run_command(message):
    command, player = message.get("command"), str(message.get("player", ""))
    if command == "sleep":
        return start_sleep(message.get("reply"))
    if command == "restart":
        return restart()
    if command == "online-mode":
        return set_online_mode(message.get("on") is True)
    if not NICKNAME.fullmatch(player):
        return "⚠️ That isn't a Minecraft nickname."
    lower = player.lower()
    listed = lambda: lower in (n.lower() for n in whitelist())  # noqa: E731
    if command in ("op", "deop"):
        return set_op(player, command == "op")
    if command in ("ban", "unban"):
        return set_ban(player, command == "ban")
    offline = uuid_lists() and not accounts_checked()
    if command == "whitelist-add":
        if listed():
            return f"**{player}** was already on {LABEL}'s whitelist."
        if offline:
            edit_whitelist(player, add=True)
            return f"✅ **{player}** is on {LABEL}'s whitelist."
        if send_until(f"whitelist add {player}", listed):
            return f"✅ **{player}** is on {LABEL}'s whitelist."
        return f"⚠️ {LABEL} couldn't add {player}: check the spelling, or try again later."
    if command == "whitelist-remove":
        if not listed():
            return f"**{player}** wasn't on {LABEL}'s whitelist."
        if offline:
            edit_whitelist(player, add=False)
        else:
            console(f"whitelist remove {player}")
        done = wait_for(lambda: not listed())
        on = any(n.lower() == lower for n in ONLINE)
        note = f" They're still on; `/kick` them to make them leave." if done and on else ""
        return (f"✅ **{player}** is off {LABEL}'s whitelist." + note) if done else f"⚠️ Sent to {LABEL}, but {player} is still on its whitelist."
    if command == "kick":
        name = next((n for n in list(ONLINE) if n.lower() == lower), None)
        if not name:
            return f"**{player}** isn't on {LABEL} right now."
        console(f"kick {name}")
        return f"👢 Kicked **{name}** from {LABEL}." if wait_for(lambda: name not in ONLINE) else f"⚠️ Sent to {LABEL}, but {name} still looks online."
    return "⚠️ The server doesn't know that command."


def edit_reply(reply, content):
    """Edits the admin's /whitelist or /kick reply (its token lasts 15 minutes)."""
    if not reply:
        return
    app, token = str(reply.get("applicationId", "")), str(reply.get("token", ""))
    if not re.fullmatch(r"[0-9]+", app) or not re.fullmatch(r"[A-Za-z0-9_.-]+", token):
        return
    request = urllib.request.Request(
        f"https://discord.com/api/v10/webhooks/{app}/{token}/messages/@original",
        data=json.dumps({"content": content, "allowed_mentions": {"parse": []}}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "zendcraft (https://zendcraft.net)"},
        method="PATCH",
    )
    try:
        urllib.request.urlopen(request, timeout=10).close()
    except Exception as e:  # noqa: BLE001 - the command ran; only the reply is lost
        log(f"Editing the Discord reply failed: {e}")


def command_listener():
    queue = os.environ.get("COMMAND_QUEUE")
    if not queue:
        log("No COMMAND_QUEUE; not taking admin commands")
        return
    import boto3

    sqs = boto3.client("sqs", region_name=env("AWS_REGION"))
    port = int(os.environ.get("GAME_PORT", "21337"))
    url = None
    published = False
    while True:
        try:
            # The console only works once Minecraft is up.
            player_count(port)
            if not published:
                publish_players()
                published = True
            url = url or sqs.get_queue_url(QueueName=queue)["QueueUrl"]
            for m in sqs.receive_message(QueueUrl=url, WaitTimeSeconds=20, MaxNumberOfMessages=1).get("Messages", []):
                # Deleted first: a command that crashes the agent mustn't run again and again.
                sqs.delete_message(QueueUrl=url, ReceiptHandle=m["ReceiptHandle"])
                message = json.loads(m["Body"])
                try:
                    result = run_command(message)
                except Exception as e:  # noqa: BLE001 - reported to the admin
                    result = f"⚠️ That failed on {LABEL}: {e}"
                log(f"Admin command {message.get('command')}: {result}")
                if str(message.get("command", "")).startswith(("whitelist", "op", "deop", "ban", "unban")):
                    publish_players()
                edit_reply(message.get("reply"), result)
        except Exception as e:  # noqa: BLE001 - Minecraft starting, network; tried again
            log(f"Command listener waiting: {e}")
            time.sleep(10)


def agent():
    """Follows server.log and reports play events. The offset only moves on
    once the site has accepted them, so nothing is lost across restarts or
    outages; the site ignores events it has already seen. Also takes admin
    commands from Discord, in a thread of its own."""
    threading.Thread(target=command_listener, daemon=True).start()
    threading.Thread(target=crash_watch, daemon=True).start()
    if not os.environ.get("GAME_EVENTS_TOKEN"):
        log("No GAME_EVENTS_TOKEN; not reporting play events")
        while True:  # stay up so systemd doesn't restart it in a loop
            time.sleep(3600)

    offset = int(LOG_OFFSET.read_text()) if LOG_OFFSET.exists() else 0
    pending = []
    retry_at = 0.0
    # Who's on, from the log as it's read. Live positions are only published
    # while this isn't empty; when it empties, once more to clear the map.
    online = ONLINE
    travel = Travel()
    next_travel = 0.0
    sent_stats = None
    # Once Minecraft answers: a small event a minute, so the Discord status
    # message's timer ("Online 1h 20m") moves.
    alive_from = None
    next_alive = 0.0
    next_stats = time.time() + 60  # once Minecraft is up
    live = bool(os.environ.get("SITE_BUCKET"))
    published = None
    published_at = 0.0
    next_live = 0.0
    # Published once per wake, when Minecraft first answers; stays while
    # it sleeps, so the site always has the last real values.
    info_done = not live
    next_info = 0.0
    info_tries = 0
    while True:
        log_file = server_log()
        if log_file.exists():
            size = log_file.stat().st_size
            if size < offset:  # replaced or truncated: start over
                offset = 0
            if size > offset and not pending:
                with log_file.open("rb") as f:
                    f.seek(offset)
                    chunk = f.read(256 * 1024)
                # Only whole lines; a half-written one waits for the next round.
                end = chunk.rfind(b"\n") + 1
                lines = chunk[:end].decode("utf-8", "replace").splitlines()
                pending = [e for e in map(parse_log_line, lines) if e][:100]
                for e in pending:
                    if e["type"] == "join":
                        online.add(e["player"])
                        travel.join(e["player"])
                    elif e["type"] == "leave":
                        online.discard(e["player"])
                        if (blocks := travel.leave(e["player"])) is not None:
                            e["blocks"] = blocks
                    elif e["type"] == "stop":
                        online.clear()
                        if totals := travel.stop():
                            e["blocks"] = totals
                next_offset = offset + end
                if not pending:
                    offset = next_offset
                    LOG_OFFSET.write_text(str(offset))
        if pending and time.time() >= retry_at:
            try:
                send_events(pending)
                log(f"Reported {len(pending)} event(s): " + ", ".join(e["type"] for e in pending))
                offset = next_offset
                LOG_OFFSET.write_text(str(offset))
                pending = []
            except Exception as e:  # noqa: BLE001 - retried
                log(f"Reporting events failed ({e}); retrying in 30 s")
                retry_at = time.time() + 30
        if not info_done and time.time() >= next_info:
            next_info = time.time() + 30
            info_tries += 1
            info_done = info_tries >= 20  # 10 minutes is long enough to start
            try:
                publish_info(server_info(int(os.environ.get("GAME_PORT", "21337"))))
                info_done = True
                alive_from = time.time()
                log("Published server info")
                # Minecraft's "Done" line (reported as up) usually comes first;
                # say it again so the Discord status message shows the version.
                try:
                    send_events([{"type": "up", "at": now_iso()}])
                except Exception as e:  # noqa: BLE001 - the next join redraws it too
                    log(f"Reporting up after the info failed: {e}")
            except Exception as e:  # noqa: BLE001 - Minecraft still starting; tried again
                log(f"Server info not published yet: {e}" + ("; giving up" if info_done else ""))
        if online and time.time() >= next_travel:
            next_travel = time.time() + LIVE_EVERY
            try:
                travel.sample(online)
            except Exception as e:  # noqa: BLE001 - next round
                log(f"Sampling positions failed: {e}")
        if alive_from and time.time() >= next_alive and time.time() - alive_from >= ALIVE_EVERY:
            next_alive = time.time() + ALIVE_EVERY
            try:
                # Not while going to sleep (it runs apart from this loop and
                # stops Minecraft first): the bot would show it up again.
                if subprocess.run(["systemctl", "is-active", "--quiet", "minecraft.service"], timeout=5).returncode != 0:
                    raise RuntimeError("Minecraft isn't running")
                alive = {"type": "alive", "at": now_iso()}
                when = None if online else sleeps_at()
                if when:
                    alive["sleepsAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(when))
                send_events([alive])
            except Exception as e:  # noqa: BLE001 - the next minute tries again
                log(f"Reporting alive failed: {e}")
        if time.time() >= next_stats:
            next_stats = time.time() + 600
            try:
                stats = read_stats()
                if stats and stats != sent_stats:
                    publish_stats(stats)
                    sent_stats = stats
                    log(f"Reported stats for {len(stats)} player(s)")
            except Exception as e:  # noqa: BLE001 - next round
                log(f"Reporting stats failed: {e}")
        if live and time.time() >= next_live and (online or published):
            next_live = time.time() + LIVE_EVERY
            spots = live_positions(online) if online else []
            if spots != published or (spots and time.time() - published_at >= LIVE_HEARTBEAT):
                try:
                    publish_live(spots)
                    published = spots
                    published_at = time.time()
                except Exception as e:  # noqa: BLE001 - tried again next round
                    log(f"Publishing live positions failed: {e}")
        time.sleep(2)


# --- idle / sleep ------------------------------------------------------------


def player_count(port):
    """Pre-1.7 server list ping; same protocol as the website's status check."""
    with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
        sock.sendall(b"\xfe\x01")
        data = b""
        while chunk := sock.recv(1024):
            data += chunk
    if not data or data[0] != 0xFF:
        raise RuntimeError("unexpected ping response")
    fields = data[3:].decode("utf-16-be").split("\x00")
    if fields[0] == "\xa71":  # 1.4+ format: §1, protocol, version, motd, players, max
        return int(fields[4])
    return int(fields[0].split("\xa7")[1])  # older: motd§players§max


def announce_up():
    if not RESTORED.exists():
        announce(f"⚠️ **{LABEL} woke up without its world** (restore failed). It will delete itself; nothing was lost.")
        return
    port = int(os.environ.get("GAME_PORT", "21337"))
    for _ in range(60):
        try:
            player_count(port)
            return
        except Exception:  # noqa: BLE001 - still starting
            time.sleep(5)
    announce(f"⚠️ **{LABEL}'s world was restored but Minecraft didn't answer within 5 minutes.** It deletes itself after the idle timeout.")


def idle_check():
    if not LAST_ACTIVE.exists():
        STATE.mkdir(parents=True, exist_ok=True)
        LAST_ACTIVE.touch()

    if not RESTORED.exists():
        # Restore failed at boot. Nothing to save, but a server left running
        # would bill forever, so it still deletes itself once the time is up.
        log("No world on this server")
        players = 0
    else:
        try:
            players = player_count(int(os.environ.get("GAME_PORT", "21337")))
        except Exception as e:  # noqa: BLE001 - a down server counts as empty
            log(f"Ping failed: {e}")
            players = 0
    if players > 0:
        LAST_ACTIVE.touch()

    idle = time.time() - LAST_ACTIVE.stat().st_mtime
    limit = int(env("IDLE_SECONDS"))
    log(f"{players} online, idle {int(idle // 60)} of {limit // 60} min")
    if idle >= limit:
        sleep()
        return

    # The session limit, counted from boot (this machine's whole life)
    awake = uptime()
    if awake >= MAX_SESSION:
        log(f"Awake {int(awake // 3600)} h: the session limit")
        announce(f"⏰ **{LABEL}** reached its {MAX_SESSION // 3600} h session limit and is going to sleep.")
        sleep()
    elif awake >= MAX_SESSION - 600 and players and not SESSION_WARNED.exists():
        SESSION_WARNED.touch()
        try:  # the idle check runs every 5 minutes, so this lands 5-10 minutes ahead
            console(f"say This server sleeps in about 10 minutes ({MAX_SESSION // 3600} h session limit). Wake it again from Discord.")
        except Exception as e:  # noqa: BLE001 - the sleep comes anyway
            log(f"Couldn't warn players: {e}")


def uptime():
    """Seconds since this machine booted."""
    return float(Path("/proc/uptime").read_text().split()[0])


def hetzner(method, path, body=None):
    request = urllib.request.Request(
        f"https://api.hetzner.cloud/v1/{path}",
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {env('HCLOUD_TOKEN')}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30) as r:
        return json.load(r)


def mark_sleeping(sleeping):
    """Labels this machine state=sleeping while it saves its world and
    deletes itself. A wake that comes in meanwhile sees the label, waits for
    the machine to be gone (so the world it restores is this last backup) and
    then builds a new one, instead of answering "already awake"."""
    server_id = metadata("instance-id")
    labels = hetzner("GET", f"servers/{server_id}")["server"]["labels"]
    if sleeping:
        labels["state"] = "sleeping"
    else:
        labels.pop("state", None)
    hetzner("PUT", f"servers/{server_id}", {"labels": labels})


def report_billing(server_id):
    """Tells the site how many hours Hetzner bills for this machine (each
    started hour, counted to a few minutes past now for the delete), for
    the monthly wake budget. Never holds up the delete."""
    if not os.environ.get("GAME_EVENTS_TOKEN"):
        return
    try:
        server = hetzner("GET", f"servers/{server_id}")["server"]
        created = datetime.datetime.fromisoformat(server["created"].replace("Z", "+00:00")).timestamp()
        hours = max(1, math.ceil((time.time() + 300 - created) / 3600))
        send_events([{"type": "billed", "at": now_iso(), "machine": str(server_id), "serverType": server["server_type"]["name"], "hours": hours}])
        log(f"Reported {hours} billed hour(s)")
    except Exception as e:  # noqa: BLE001 - the delete matters more
        log(f"Couldn't report billing: {e}")


def sleep():
    log("Going to sleep")
    # Started by an admin's /sleep: tell them how it went.
    reply = None
    if SLEEP_REPLY.exists():
        reply = json.loads(SLEEP_REPLY.read_text() or "null")
        SLEEP_REPLY.unlink()
    try:
        mark_sleeping(True)
    except Exception as e:  # noqa: BLE001 - a wake meanwhile just says "already awake"
        log(f"Couldn't label the server as going to sleep: {e}")
    subprocess.run(["systemctl", "stop", "zendcraft-idle.timer", "zendcraft-backup.timer"], check=False)
    subprocess.run(["systemctl", "stop", "minecraft.service"], check=True)
    try:
        if RESTORED.exists():
            backup()
    except Exception:
        # Never delete a server whose world isn't safely in S3.
        log("Backup failed; staying awake")
        announce(f"⚠️ **{LABEL} couldn't back up its world**, so it's staying awake until someone looks at it.")
        edit_reply(reply, f"⚠️ **{LABEL} couldn't back up**, so it stays awake. Nothing was lost.")
        subprocess.run(["systemctl", "start", "minecraft.service", "zendcraft-idle.timer", "zendcraft-backup.timer"])
        try:
            mark_sleeping(False)  # awake after all: a waiting wake stops waiting
        except Exception as e:  # noqa: BLE001
            log(f"Couldn't remove the going-to-sleep label: {e}")
        raise

    # Clear the live map: nobody's on a server that's about to disappear.
    if os.environ.get("SITE_BUCKET"):
        try:
            publish_live([])
        except Exception as e:  # noqa: BLE001 - not worth staying awake for
            log(f"Couldn't clear live positions: {e}")

    # Whoever was still on has left. The agent usually reports Minecraft's
    # own "Stopping server" line, but the server is about to disappear.
    if os.environ.get("GAME_EVENTS_TOKEN"):
        try:
            # Minecraft wrote everyone's final stats as it stopped.
            if stats := read_stats():
                publish_stats(stats)
        except Exception as e:  # noqa: BLE001 - not worth staying awake for
            log(f"Couldn't report stats: {e}")
        try:
            send_events([{"type": "stop", "at": now_iso()}])
        except Exception as e:  # noqa: BLE001 - not worth staying awake for
            log(f"Couldn't report the stop: {e}")

    # Its name stops pointing here before the address can go to someone else.
    try:
        ddns(PARKED_IP)
    except Exception as e:  # noqa: BLE001 - the next wake points it back anyway
        log(f"Couldn't park the DNS name: {e}")

    edit_reply(reply, f"😴 **{LABEL} is asleep.** World saved.")
    server_id = metadata("instance-id")
    report_billing(server_id)
    action = hetzner("DELETE", f"servers/{server_id}")["action"]
    log(f"Deleting server {server_id} (action {action['id']})")


COMMANDS = {
    "restore": restore,
    "backup": backup,
    "ddns": ddns,
    "announce-up": announce_up,
    "agent": agent,
    "idle-check": idle_check,
    "sleep": sleep,
}

if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in COMMANDS:
        sys.exit(f"usage: zendcraft {{{'|'.join(COMMANDS)}}}")
    load_env()
    with LOCK.open("w") as lock:
        if sys.argv[1] in ("backup", "sleep", "idle-check"):
            fcntl.flock(lock, fcntl.LOCK_EX)
        COMMANDS[sys.argv[1]]()
