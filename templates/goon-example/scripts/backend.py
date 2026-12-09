#!/usr/bin/env python3
"""
backend.py - Stash entry point for Goon Example.

Stash runs this for every call from the page and passes JSON on stdin:
  {"server_connection": {...}, "args": {"mode": ..., ...}}
Writes {"output": ...} or {"error": "..."} on stdout.

Modes:
  ping    quick health check (returns the version)
"""
import json
import os
import re
import sys

PLUGIN_ID = "goon-example"
PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Private data, outside the plugin folder so updates and reinstalls never touch it
# (paths inside the Stash container) - the ONE place to change it.
DATA_DIR = os.environ.get("GOON_EXAMPLE_DATA", "/plugins/data/goon/goon-example")
# Shared search list (see the repo README for its format). Delete if unused.
QUERY_FILE = os.environ.get("GOON_QUERY_FILE", "/plugins/data/global/query_me.txt")


def log(level, message):
    """A line in Stash's log. level: d, i, w or e."""
    sys.stderr.write(f"\x01{level}\x02[Goon Example] {message}\n")
    sys.stderr.flush()


def version():
    """The plugin's version - kept ONLY in goon-example.yml."""
    try:
        with open(os.path.join(PLUGIN_DIR, PLUGIN_ID + ".yml"), encoding="utf-8") as f:
            m = re.search(r"^version:\s*(\S+)", f.read(), re.M)
        return m.group(1).strip("\"'") if m else "?"
    except OSError:
        return "?"


def handle(args, conn):
    mode = str(args.get("mode") or "")
    if mode == "ping":
        return {"ok": True, "version": version()}
    raise RuntimeError(f"Unknown mode: {mode}")


def main():
    try:
        data = json.loads(sys.stdin.read() or "{}")
        result = handle(data.get("args") or {}, data.get("server_connection") or {})
        sys.stdout.write(json.dumps({"output": result}))
    except Exception as e:  # report every failure back to the page
        log("e", str(e))
        sys.stdout.write(json.dumps({"error": str(e)}))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
