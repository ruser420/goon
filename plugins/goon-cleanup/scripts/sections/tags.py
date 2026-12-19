"""
tags.py - Cleanup's Tags section, server side.
Called by backend.py for mode "tags.<action>".

  ping   health check
  log    add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list     { text (lowercase): [identifiers] } of the tag lines in query_me.txt
  query_entries  the tag lines in query_me.txt with one identifier (42)   args: ident
  query_set      add / take off one identifier   args: name, ident (empty = 42), on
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
    if action == "query_list":
        return common.list_queries("tag")
    if action == "query_entries":
        return common.query_entries("tag", args.get("ident"))
    if action == "query_set":
        return common.query_set("tag", args.get("name") or "", args.get("ident"), str(args.get("on")).lower() in ("true", "1", "yes"), "TAGS")
    if action.startswith("cover_"):
        return common.cover_action("tags", action[6:], args)
    raise RuntimeError(f"Unknown tags action: {action}")
