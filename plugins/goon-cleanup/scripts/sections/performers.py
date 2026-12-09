"""
performers.py - Cleanup's Performers section, server side.
Called by backend.py for mode "performers.<action>".

  ping   health check
  log          add a line to the Cleanup log (common.LOG_FILE)   args: line
  query_list   { name (lowercase): [identifiers] } of the performer lines in query_me.txt
  query_set    tick / untick one identifier for a performer   args: name, ident, label, on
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
    if action == "query_set":
        name, ident = args.get("name") or "", args.get("ident") or ""
        on = str(args.get("on")).lower() in ("true", "1", "yes")
        if on:
            r = common.add_query("performer", name, ident, args.get("label") or "")
            if r["status"] != "exists":
                common.write_log(f"PERFORMERS  QUERY+  {r['line']}")
        else:
            r = common.remove_query("performer", name, ident)
            if r["status"] != "missing":
                common.write_log(f"PERFORMERS  QUERY-  {ident} from: {r['line'] or name}" + (" (line removed)" if r["status"] == "line removed" else ""))
        return dict(r, ids=common.list_queries("performer").get(" ".join(str(name).split()).lower(), []))
    if action.startswith("cover_"):
        return common.cover_action("performers", action[6:], args)
    raise RuntimeError(f"Unknown performers action: {action}")
