"""
scenes.py - Cleanup's Scenes section, server side.
Called by backend.py for mode "scenes.<action>".

  ping   health check
  log    add a line to the Cleanup log (common.LOG_FILE)   args: line
  query  add "scene | text | ident" to /plugins/data/global/query_me.txt   args: text, ident, label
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
    if action == "query":
        r = common.add_query("scene", args.get("text") or "", args.get("ident") or "", args.get("label") or "")
        if r["status"] != "exists":
            common.write_log(f"SCENES  QUERY   {r['line']}")
        return r
    raise RuntimeError(f"Unknown scenes action: {action}")
