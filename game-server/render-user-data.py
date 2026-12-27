#!/usr/bin/env python3
"""Print the cloud-init user data that turns a fresh Ubuntu server into one
of the game servers in servers.json: its Java, Minecraft as a locked-down
service, firewall, the world restored from S3, DNS pointed at the new
address, and the idle timer.

Usage: render-user-data.py <server>   (a key of servers.json, e.g. classic)

Secrets come from the environment and end up only in the user data, which on
the server is readable by root alone.

The agent (zendcraft.py) isn't embedded: Hetzner caps user data at 32 KiB and
the agent keeps growing. The server downloads it from GitHub at AGENT_COMMIT
(the commit the wake runs from) and checks it against the SHA-256 computed
here, so it runs exactly the code that was reviewed.
"""

import base64
import gzip
import hashlib
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent

SETTINGS = {
    # name in the server's /etc/zendcraft/env: environment variable here
    "AWS_REGION": "BACKUP_REGION",
    "AWS_ACCESS_KEY_ID": "BACKUP_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY": "BACKUP_SECRET_ACCESS_KEY",
    "BACKUP_BUCKET": "BACKUP_BUCKET",
    "HCLOUD_TOKEN": "HCLOUD_TOKEN",
    "DDNS_DOMAIN": "DDNS_DOMAIN",
    "DDNS_PASSWORD": "DDNS_PASSWORD",
}

# Passed on when set, skipped when not.
OPTIONAL_SETTINGS = {
    "DISCORD_ADMIN_WEBHOOK_URL": "DISCORD_ADMIN_WEBHOOK_URL",  # warnings for admins
    "GAME_EVENTS_TOKEN": "GAME_EVENTS_TOKEN",  # play events for the site
    "SITE_BUCKET": "SITE_BUCKET",  # live player positions for the site's map
}

# Keeps Minecraft (and anything that takes it over) away from the metadata
# service, which serves this user data, secrets included. A separate table so
# ufw's own rules are left alone.
GUARD_NFT = """\
table inet zendcraft_guard
delete table inet zendcraft_guard
table inet zendcraft_guard {
  chain output {
    type filter hook output priority 0; policy accept;
    ip daddr 169.254.169.254 meta skuid "minecraft" reject
  }
}
"""

GUARD_UNIT = """\
[Unit]
Description=Block the minecraft user from the metadata service
Before=minecraft.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/zendcraft/guard.nft

[Install]
WantedBy=multi-user.target
"""


REPO = "malakhovtsev/zendcraft-net"

# Downloads the agent and checks it. If that fails, nothing has been restored
# yet and the agent that would delete this server isn't there, so it deletes
# itself here rather than bill forever; the world in S3 is untouched.
FETCH_AGENT = """\
#!/bin/sh
url="https://raw.githubusercontent.com/@REPO@/@COMMIT@/game-server/zendcraft.py"
if curl -fsSL --retry 5 --retry-all-errors --max-time 60 -o /usr/local/bin/zendcraft.new "$url" &&
   echo "@SHA256@  /usr/local/bin/zendcraft.new" | sha256sum -c --quiet -; then
  install -m 0700 /usr/local/bin/zendcraft.new /usr/local/bin/zendcraft
  rm -f /usr/local/bin/zendcraft.new
  # The ZendCraft icon in Minecraft's server list; nice to have, so a failed
  # download changes nothing (the restore copies it in if it's there).
  icon=/etc/zendcraft/server-icon.png
  if curl -fsSL --retry 3 --max-time 30 -o "$icon.new" \
       "https://raw.githubusercontent.com/@REPO@/@COMMIT@/game-server/server-icon.png" &&
     echo "@ICON_SHA256@  $icon.new" | sha256sum -c --quiet -; then
    mv "$icon.new" "$icon"
  else
    rm -f "$icon.new"
  fi
  exit 0
fi
echo "Couldn't get the agent; deleting this server" >&2
. /etc/zendcraft/env
id=$(curl -fsS http://169.254.169.254/hetzner/v1/metadata/instance-id)
curl -fsS -X DELETE -H "Authorization: Bearer $HCLOUD_TOKEN" "https://api.hetzner.cloud/v1/servers/$id"
exit 1
"""


# Hetzner takes at most 32 KiB of user data, so files go in gzipped.
USER_DATA_LIMIT = 32 * 1024


def file(path, content, mode="0644"):
    return {
        "path": path,
        "permissions": mode,
        "encoding": "gz+b64",
        "content": base64.b64encode(gzip.compress(content.encode(), mtime=0)).decode(),
    }


def load_server(slug):
    servers = json.loads((HERE / "servers.json").read_text())
    if slug not in servers:
        sys.exit(f"unknown server {slug!r}; servers.json has: {', '.join(servers)}")
    return servers[slug]


def unit(path, server):
    """A systemd unit with this server's values in its @PLACEHOLDERS@."""
    text = path.read_text()
    for key, value in {
        "DESCRIPTION": server["description"],
        "MEMORY_MIN": memory(server, "min"),
        "MEMORY_MAX": memory(server, "max"),
    }.items():
        text = text.replace(f"@{key}@", value)
    return text


def memory(server, which):
    """Java's heap: servers.json's, unless the wake passes the setup's
    (MEMORY_MIN/MEMORY_MAX, from /modern setup's machine)."""
    value = os.environ.get(f"MEMORY_{which.upper()}") or server["memory"][which]
    if not re.fullmatch(r"[1-9][0-9]?G", value):
        sys.exit(f"not a heap size: {value!r}")
    return value


def location(server):
    """Where it's created: servers.json's, or the setup's (SERVER_LOCATION)."""
    value = os.environ.get("SERVER_LOCATION") or server["hetzner"]["location"]
    if not re.fullmatch(r"[a-z]{3}[0-9]?", value):
        sys.exit(f"not a Hetzner location: {value!r}")
    return value


def java_package(server):
    """servers.json's, unless the wake passes the one its setup needs
    (JAVA_PACKAGE, from /modern setup)."""
    package = os.environ.get("JAVA_PACKAGE") or server["javaPackage"]
    if not re.fullmatch(r"openjdk-[0-9]{1,2}-jre-headless", package):
        sys.exit(f"not a Java package: {package!r}")
    return package


def fetch_agent():
    commit = os.environ["AGENT_COMMIT"]
    if len(commit) != 40 or any(c not in "0123456789abcdef" for c in commit):
        sys.exit(f"AGENT_COMMIT must be a full commit SHA, not {commit!r}")
    sha256 = hashlib.sha256((HERE / "zendcraft.py").read_bytes()).hexdigest()
    icon = hashlib.sha256((HERE / "server-icon.png").read_bytes()).hexdigest()
    return (
        FETCH_AGENT.replace("@REPO@", REPO)
        .replace("@COMMIT@", commit)
        .replace("@SHA256@", sha256)
        .replace("@ICON_SHA256@", icon)
    )


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    server = load_server(sys.argv[1])
    missing = [var for var in [*SETTINGS.values(), "AGENT_COMMIT"] if not os.environ.get(var)]
    if missing:
        sys.exit(f"missing environment variables: {', '.join(missing)}")
    env_file = "".join(f"{name}={os.environ[var]}\n" for name, var in SETTINGS.items())
    env_file += "".join(f"{name}={os.environ[var]}\n" for name, var in OPTIONAL_SETTINGS.items() if os.environ.get(var))
    # This server's own values
    env_file += "".join(
        f"{name}={value}\n"
        for name, value in {
            "SERVER_ID": server["id"],
            "SERVER_LABEL": server["label"],
            "BACKUP_PREFIX": server["id"],
            "DDNS_HOST": server["dnsHost"],
            "GAME_PORT": server["port"],
            "IDLE_SECONDS": server["idleSeconds"],
            # Published for the site (its region and ping)
            "SERVER_LOCATION": location(server),
            # Admin commands from Discord (/whitelist, /kick)
            "COMMAND_QUEUE": f"zendcraft-{sys.argv[1]}-commands",
        }.items()
    )

    units = sorted((HERE / "systemd").iterdir())
    write_files = [
        file("/etc/zendcraft/env", env_file, "0600"),
        file("/etc/zendcraft/guard.nft", GUARD_NFT, "0600"),
        file("/etc/systemd/system/zendcraft-guard.service", GUARD_UNIT),
        file("/etc/zendcraft/fetch-agent", fetch_agent(), "0700"),
        *(file(f"/etc/systemd/system/{u.name}", unit(u, server)) for u in units),
    ]

    port = server["port"]
    config = {
        "package_update": True,
        "packages": [java_package(server), "python3-boto3", "ufw", "nftables"],
        "write_files": write_files,
        "runcmd": [
            "chmod 0700 /etc/zendcraft",
            # Nothing else runs without the agent.
            "/etc/zendcraft/fetch-agent || exit 1",
            "useradd --system --home-dir /srv/minecraft --shell /usr/sbin/nologin minecraft",
            "install -d -o minecraft -g minecraft -m 0750 /srv/minecraft",
            "ufw default deny incoming",
            "ufw allow OpenSSH",
            f"ufw allow {port}/tcp",
            "ufw --force enable",
            "systemctl daemon-reload",
            "systemctl enable --now zendcraft-guard.service",
            "zendcraft restore",
            "systemctl enable --now minecraft.socket minecraft.service zendcraft-agent.service zendcraft-idle.timer zendcraft-backup.timer",
            "zendcraft ddns",
            "zendcraft announce-up",
        ],
    }
    # JSON is valid YAML, and needs no YAML library.
    user_data = "#cloud-config\n" + json.dumps(config, separators=(",", ":")) + "\n"
    if len(user_data.encode()) > USER_DATA_LIMIT:
        sys.exit(f"user data is {len(user_data.encode())} bytes; Hetzner takes at most {USER_DATA_LIMIT}")
    sys.stdout.write(user_data)


if __name__ == "__main__":
    main()
