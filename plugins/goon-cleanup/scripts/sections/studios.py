"""
studios.py - Cleanup's Studios section, server side.
Called by backend.py for mode "studios.<action>".

  ping         health check
  log          add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list   { text (lowercase): [identifiers] } of the studio lines in query_me.txt
  query_entries  the studio lines with one identifier   args: ident -> {entries: [{text, ids}]}
  query_set    add / take off one identifier   args: name, ident (empty = studio's lowest), on
  cover_*      Coverart's saved earlier images (see common.py "Coverart history")
"""
import common


def handle(action, args, ctx):
    if action == "ping":
        return {"ok": True, "section": "studios"}
    if action == "log":
        line = str(args.get("line") or "").replace("\n", " ").strip()
        if not line:
            raise RuntimeError("Nothing to log")
        common.write_log("STUDIOS  " + line)
        return {"ok": True}
    if action == "query_list":
        return common.list_queries("studio")
    if action == "query_entries":
        return common.query_entries("studio", args.get("ident"))
    if action == "query_set":
        return common.query_set("studio", args.get("name") or "", args.get("ident"), str(args.get("on")).lower() in ("true", "1", "yes"), "STUDIOS")
    if action.startswith("cover_"):
        return common.cover_action("studios", action[6:], args)
    raise RuntimeError(f"Unknown studios action: {action}")
