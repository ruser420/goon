#!/usr/bin/env python3
"""
backend.py - Stash entry point for Cleanup. A small dispatcher only.

Stash passes JSON on stdin: {"server_connection": {...}, "args": {"mode": ..., ...}}
  mode "ping"              -> quick health check
  mode "<section>.<action>" -> scripts/sections/<section>.py  handle(action, args, ctx)

Writes {"output": ...} or {"error": "..."} on stdout.
"""
import importlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

# sections that have server-side code (add "scenes", "performers", "studios" when they do)
SECTIONS = ("tags", "scenes", "performers", "studios", "review", "web", "files")


def handle(args, conn):
    mode = str(args.get("mode") or "")
    if mode == "ping":
        return {"ok": True, "version": common.version(), "sections": list(SECTIONS)}
    section, _, action = mode.partition(".")
    if section not in SECTIONS or not action:
        raise RuntimeError(f"Unknown mode: {mode}")
    module = importlib.import_module("sections." + section)
    return module.handle(action, args, common.Context(conn))


def main():
    try:
        data = json.loads(sys.stdin.read() or "{}")
        result = handle(data.get("args") or {}, data.get("server_connection") or {})
        sys.stdout.write(json.dumps({"output": result}))
    except Exception as e:  # report every failure back to the page
        common.log("e", str(e))
        sys.stdout.write(json.dumps({"error": str(e)}))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
