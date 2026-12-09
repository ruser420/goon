#!/usr/bin/env python3
"""Build the Stash plugin source for this repo.

Every folder plugins/<id>/ that contains <id>.yml becomes one package:
  <out>/<id>.zip     the folder's files at the zip's root
  <out>/index.yml    one entry per package (the list Stash reads)

Run by .github/workflows/build.yml on every push; GitHub Pages serves <out>.
Local test:  python3 build.py _site

The version Stash sees is "<version from <id>.yml>-<short commit>", so every push
that changes a plugin shows up in Stash as an update, even without a version bump.
A line "# requires: other-id, another-id" in <id>.yml lists dependencies.
"""
import hashlib
import os
import re
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
PLUGINS = os.path.join(ROOT, "plugins")
SKIP_DIRS = {"__pycache__", ".git"}
SKIP_FILES = {".DS_Store", "cookies.txt", "login.conf"}
SKIP_EXT = (".pyc", ".log", ".tmp", ".bak")


def top_level(yml_text, key):
    """Value of a top-level 'key: value' line (quotes stripped), or ''."""
    m = re.search(r"^" + key + r":[ \t]*(.*?)\s*$", yml_text, re.M)
    if not m:
        return ""
    v = m.group(1)
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    return v


def git(*args):
    try:
        return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return ""


def quote(s):
    """YAML double-quoted string."""
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def plugin_files(folder):
    for base, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for f in sorted(files):
            if f in SKIP_FILES or f.endswith(SKIP_EXT):
                continue
            yield os.path.join(base, f)


def build(out):
    os.makedirs(out, exist_ok=True)
    entries = []
    ids = sorted(os.listdir(PLUGINS)) if os.path.isdir(PLUGINS) else []
    for pid in ids:
        folder = os.path.join(PLUGINS, pid)
        yml = os.path.join(folder, pid + ".yml")
        if not os.path.isfile(yml):
            continue
        text = open(yml, encoding="utf-8").read()
        if re.search(r"^#pkgignore", text, re.M):
            continue

        rel = os.path.relpath(folder, ROOT)
        commit = git("log", "-n", "1", "--pretty=format:%h", "--", rel) or "local"
        date = git("log", "-n", "1", "--date=format-local:%Y-%m-%d %H:%M:%S",
                   "--pretty=format:%ad", "--", rel)
        version = (top_level(text, "version") or "0.0.0") + "-" + commit

        zpath = os.path.join(out, pid + ".zip")
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
            for f in plugin_files(folder):
                z.write(f, os.path.relpath(f, folder))
        sha = hashlib.sha256(open(zpath, "rb").read()).hexdigest()

        lines = [
            "- id: " + pid,
            "  name: " + quote(top_level(text, "name") or pid),
            "  metadata:",
            "    description: " + quote(top_level(text, "description")),
            "  version: " + quote(version),
        ]
        if date:
            lines.append("  date: " + quote(date))
        lines += ["  path: " + pid + ".zip", "  sha256: " + sha]
        m = re.search(r"^# requires:(.*)$", text, re.M)
        reqs = [r.strip() for r in m.group(1).split(",") if r.strip()] if m else []
        if reqs:
            lines.append("  requires:")
            lines += ["    - " + r for r in reqs]
        entries.append("\n".join(lines))
        print(f"{pid}: {version}  ({sha[:12]})")

    with open(os.path.join(out, "index.yml"), "w", encoding="utf-8") as f:
        f.write("\n\n".join(entries) + "\n" if entries else "[]\n")
    print(f"index.yml: {len(entries)} plugin(s)")


if __name__ == "__main__":
    os.environ["TZ"] = "UTC"
    build(sys.argv[1] if len(sys.argv) > 1 else "_site")
