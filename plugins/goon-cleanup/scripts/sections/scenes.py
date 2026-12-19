"""
scenes.py - Cleanup's Scenes section, server side.
Called by backend.py for mode "scenes.<action>".

  ping   health check
  log    add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list   { text (lowercase): [identifiers] } of the scene lines in query_me.txt
  query_set    add / take off one identifier   args: text, ident (empty = scene's lowest), on
  query_entries  the scene lines with one identifier   args: ident -> {entries: [{text, ids}]}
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
    if action == "query_entries":
        return common.query_entries("scene", args.get("ident"))
    if action == "query_set":
        return common.query_set("scene", args.get("text") or args.get("name") or "", args.get("ident"), str(args.get("on")).lower() in ("true", "1", "yes"), "SCENES")
    raise RuntimeError(f"Unknown scenes action: {action}")
