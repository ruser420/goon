"""
tags.py - Cleanup's Tags section, server side.
Called by backend.py for mode "tags.<action>".

  ping   health check
  log    add a line to the Cleanup log (common.LOG_FILE)   args: line
  cover_*  Coverart's saved earlier images (see common.py "Coverart history")
"""
import common


def handle(action, args, ctx):
    if action == "ping":
        return {"ok": True, "section": "tags"}
    if action == "log":
        line = str(args.get("line") or "").replace("\n", " ").strip()
        if not line:
            raise RuntimeError("Nothing to log")
        common.write_log("TAGS  " + line)
        return {"ok": True}
    if action.startswith("cover_"):
        return common.cover_action("tags", action[6:], args)
    raise RuntimeError(f"Unknown tags action: {action}")
