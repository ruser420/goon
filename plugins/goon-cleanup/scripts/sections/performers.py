"""
performers.py - Cleanup's Performers section, server side.
Called by backend.py for mode "performers.<action>".

  ping   health check
  log          add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list   { text (lowercase): [identifiers] } of the performer lines in query_me.txt
  query_entries  the performer lines with one identifier   args: ident -> {entries: [{text, ids}]}
  query_set    add / take off one identifier   args: name, ident (empty = performer's lowest), on
  cover_*      Coverart's saved earlier images (see common.py "Coverart history")
"""
import common


def handle(action, args, ctx):
    if action == "ping":
        return {"ok": True, "section": "performers"}
    if action == "log":
        line = str(args.get("line") or "").replace("\n", " ").strip()
        if not line:
            raise RuntimeError("Nothing to log")
        common.write_log("PERFORMERS  " + line)
        return {"ok": True}
    if action == "query_list":
        return common.list_queries("performer")
    if action == "query_entries":
        return common.query_entries("performer", args.get("ident"))
    if action == "query_set":
        return common.query_set("performer", args.get("name") or "", args.get("ident"), str(args.get("on")).lower() in ("true", "1", "yes"), "PERFORMERS")
    if action.startswith("cover_"):
        return common.cover_action("performers", action[6:], args)
    raise RuntimeError(f"Unknown performers action: {action}")
