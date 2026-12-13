"""
scenes.py - Cleanup's Scenes section, server side.
Called by backend.py for mode "scenes.<action>".

  ping   health check
  log    add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list   [search texts (lowercase)] of the scene lines in /plugins/data/global/query_me.txt
  query_set    Query button: add / remove "scene | text"   args: text, on
"""
import common


def handle(action, args, ctx):
    if action == "ping":
        return {"ok": True, "section": "scenes"}
    if action == "log":
        line = str(args.get("line") or "").replace("\n", " ").strip()
        if not line:
            raise RuntimeError("Nothing to log")
        common.write_log("SCENES  " + line)
        return {"ok": True}
    if action == "query_list":
        return common.list_queries("scene")
    if action == "query_set":
        return common.query_set("scene", args.get("text") or "", str(args.get("on")).lower() in ("true", "1", "yes"), "SCENES")
    raise RuntimeError(f"Unknown scenes action: {action}")
