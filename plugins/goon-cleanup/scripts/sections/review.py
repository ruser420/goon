"""
review.py - the shared "needs review" list (common.REVIEW_FILE, review_me.txt).
Called by backend.py for mode "review.<action>".

  list   names listed for one type             args: kind (scene | performer | tag | studio)
  set    add / remove one line                 args: kind, name, on
"""
import common


def handle(action, args, ctx):
    kind = str(args.get("kind") or "").strip().lower()
    if kind not in common.REVIEW_KINDS:
        raise RuntimeError(f"Unknown review type: {kind}")
    if action == "list":
        return common.review_list(kind)
    if action == "set":
        on = str(args.get("on")).lower() in ("true", "1", "yes")
        r = common.review_set(kind, args.get("name") or "", on)
        if r["status"] in ("added", "removed"):
            name = " ".join(str(args.get("name")).split())
            common.write_log(f"REVIEW{'+' if on else '-'}  {kind} | {name}")
        return r
    raise RuntimeError(f"Unknown review action: {action}")
