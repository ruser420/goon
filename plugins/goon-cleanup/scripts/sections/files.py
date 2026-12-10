"""
files.py - Cleanup's Scenes › Files, server side (renaming / moving scene files; replaces Librarian).
Called by backend.py for mode "files.<action>". Patterns and naming: naming.py.

Files are only ever moved through Stash's own moveFiles, so Stash and the disk always agree;
Stash refuses to overwrite, and a refused move is reported, never forced.

  settings     the Files settings in use (Cleanup settings + defaults)
  librarian    Librarian's scene settings mapped to ours (for "Copy from Librarian"), or null
  roots        Stash's library folders (video)
  plan         where scenes' files belong          args: ids [scene ids], settings (optional, unsaved)
  scan         every scene that needs moving       args: settings (optional)
  move         move scenes' files where they belong  args: ids, files (optional file ids), kind
  move_file    move / rename one file by hand      args: file, folder, basename, from, scene, run
  runs         recent moves, grouped by run (newest first)
  undo         move a run's files back             args: run
  hook         Scene.Update.Post: auto-rename one scene (when Auto-rename is on)
  empty_dirs   empty folders under a folder        args: folder
  remove_dirs  remove those empty folders          args: folder

Every move: a line in DATA_DIR/files/moves.jsonl (for Undo) and in the Cleanup log.
"""
import datetime
import json
import os
import random

import common
import naming

MOVES_FILE = os.path.join(common.DATA_DIR, "files", "moves.jsonl")
PAGE = 500


# ---------------------------------------------------------------- settings --

def _plugin_cfg(ctx, pid):
    d = ctx.gql("query($p: [ID!]) { configuration { plugins(include: $p) } }", {"p": [pid]})
    return ((d.get("configuration") or {}).get("plugins") or {}).get(pid) or {}


def _bool(v, d):
    if v is None or v == "":
        return d
    return v is True or str(v).lower() == "true"


def _adopt_librarian(ctx, raw):
    """First use with no Files settings saved: copy Librarian's into Cleanup's own settings and
    save them, so they stay when Librarian is uninstalled. Auto-rename stays off (turn it on in
    Settings › Files once Librarian is gone, so the two never both rename a scene)."""
    if any(k in raw for k in naming.DEFAULTS):
        return raw
    try:
        lib = librarian(ctx)
    except Exception:  # noqa: BLE001 - Librarian not installed / unreadable
        lib = None
    if not lib:
        return raw
    new = dict(raw)
    for k in naming.DEFAULTS:
        if k in lib:
            new[k] = lib[k]
    new["filesAutoRename"] = False
    ctx.gql("mutation($p: ID!, $i: Map!) { configurePlugin(plugin_id: $p, input: $i) }",
            {"p": common.PLUGIN_ID, "i": new})
    common.log("i", "Files settings copied from Librarian")
    return new


def settings(ctx, override=None):
    raw = _adopt_librarian(ctx, dict(_plugin_cfg(ctx, common.PLUGIN_ID)))
    if override:
        raw.update(override)
    out = {}
    for k, d in naming.DEFAULTS.items():
        v = raw.get(k)
        if isinstance(d, bool):
            out[k] = _bool(v, d)
        elif isinstance(d, int):
            try:
                out[k] = int(v) if v not in (None, "") and int(v) > 0 else d
            except (TypeError, ValueError):
                out[k] = d
        else:
            out[k] = d if v is None else str(v)
    return out


def librarian(ctx):
    lib = _plugin_cfg(ctx, "librarian")
    sc = lib.get("scenes") if isinstance(lib, dict) else None
    if not isinstance(sc, dict):
        return None
    dp = sc.get("defaultPattern") or {}
    san = lib.get("sanitize") or {}
    delim = lib.get("delimiters") or {}
    sort = dp.get("sortBy") or ["name"]
    if isinstance(sort, str):
        sort = {"favorite_first": ["favorite"], "rating": ["rating"]}.get(sort, [])
    return {
        "filesRoot": dp.get("libraryRoot") or "",
        "filesFolderPattern": dp.get("folderPattern") or "{current}",
        "filesFilenamePattern": dp.get("filenamePattern") or "{current}",
        "filesOnlyOrganized": bool(sc.get("onlyOrganized", True)),
        "filesSort": ",".join([s for s in sort if s in ("favorite", "rating")] + ["name"]),
        "filesStashBox": dp.get("stashBoxEndpoint") or "",
        "filesSpaceReplacement": san.get("spaceReplacement") or "",
        "filesMaxLength": int(san.get("maxSegmentLength") or 255),
        "filesPerformerDelimiter": delim.get("performers") or ", ",
        "filesTagDelimiter": delim.get("tags") or ", ",
        "autoRename": bool(sc.get("autoRename")),
        "rules": len(sc.get("rules") or []),
        "exclusions": len(((sc.get("excludeConditions") or {}).get("conditions")) or []),
    }


def roots(ctx):
    d = ctx.gql("{ configuration { general { stashes { path excludeVideo } } } }")
    return [s["path"] for s in (d.get("configuration") or {}).get("general", {}).get("stashes") or [] if not s.get("excludeVideo")]


def _boxes(ctx):
    d = ctx.gql("{ configuration { general { stashBoxes { name endpoint } } } }")
    return (d.get("configuration") or {}).get("general", {}).get("stashBoxes") or []


# ---------------------------------------------------------------- planning --

def _scenes(ctx, ids):
    out = []
    ids = [str(i) for i in ids or []]
    for i in range(0, len(ids), PAGE):
        part = ids[i:i + PAGE]
        d = ctx.gql(f"query($ids: [ID!]) {{ findScenes(ids: $ids, filter: {{ per_page: -1 }}) {{ scenes {{ {naming.SCENE_FIELDS} }} }} }}",
                    {"ids": part})
        out.extend(d["findScenes"]["scenes"])
    return out


def _all_scenes(ctx):
    page, out = 1, []
    while True:
        d = ctx.gql(f"query($p: Int!) {{ findScenes(filter: {{ per_page: {PAGE}, page: $p, sort: \"id\", direction: ASC }}) "
                    f"{{ count scenes {{ {naming.SCENE_FIELDS} }} }} }}", {"p": page})
        got = d["findScenes"]["scenes"]
        out.extend(got)
        common.progress(min(0.99, len(out) / max(1, d["findScenes"]["count"])))
        if len(got) < PAGE:
            return out
        page += 1


def _plan_all(ctx, scenes, cfg):
    boxes = _boxes(ctx)
    return [dict(naming.plan_scene(s, cfg, boxes), title=s.get("title") or "") for s in scenes]


def plan(ctx, args):
    cfg = settings(ctx, args.get("settings"))
    return {"settings": cfg, "plans": _plan_all(ctx, _scenes(ctx, args.get("ids")), cfg),
            "problems": naming.problems(cfg["filesFolderPattern"]) + naming.problems(cfg["filesFilenamePattern"])}


def scan(ctx, args):
    cfg = settings(ctx, args.get("settings"))
    plans = _plan_all(ctx, _all_scenes(ctx), cfg)
    need = [p for p in plans if p["status"] == "ok" and any(not f["unchanged"] for f in p["files"])]
    errors = [p for p in plans if p["status"] == "error"]
    skipped = {}
    for p in plans:
        if p["status"] == "skipped":
            skipped[p["reason"]] = skipped.get(p["reason"], 0) + 1
    in_place = sum(1 for p in plans if p["status"] == "ok") - len(need)
    return {"total": len(plans), "inPlace": in_place, "need": need, "errors": errors, "skipped": skipped}


# ---------------------------------------------------------------- moving --

def _stamp():
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def new_run(kind):
    return f"{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}-{kind}-{random.randint(1000, 9999)}"


def _record(entries):
    os.makedirs(os.path.dirname(MOVES_FILE), exist_ok=True)
    with open(MOVES_FILE, "a", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")


def _read_moves():
    out = []
    try:
        with open(MOVES_FILE, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        out.append(json.loads(line))
                    except ValueError:
                        pass
    except FileNotFoundError:
        pass
    return out


def _move_file(ctx, file_id, folder, basename):
    """-> None or an error message"""
    try:
        d = ctx.gql("mutation($i: MoveFilesInput!) { moveFiles(input: $i) }",
                    {"i": {"ids": [str(file_id)], "destination_folder": folder, "destination_basename": basename}})
        return None if d.get("moveFiles") else "Stash didn't move it"
    except Exception as e:  # Stash's own message (e.g. "file ... already exists")
        msg = str(e)
        if "already exists" in msg:
            return "a file is already at the new path (nothing was overwritten)"
        return msg


def _do_moves(ctx, run, kind, items):
    """items: [{scene, title, fileId, from, folder, basename, to}] -> results"""
    results, log = [], []
    for it in items:
        err = _move_file(ctx, it["fileId"], it["folder"], it["basename"])
        e = {"run": run, "kind": kind, "at": _stamp(), "scene": it.get("scene"), "title": it.get("title", ""),
             "file": it["fileId"], "from": it["from"], "to": it["to"], "ok": err is None}
        if err:
            e["error"] = err
        log.append(e)
        results.append(e)
        common.write_log(f"FILES  {'MOVE ' if err is None else 'FAIL '} [{kind}] scene {it.get('scene')}: {it['from']} -> {it['to']}"
                         + (f"  ({err})" if err else ""))
    _record(log)
    return results


def _items(plans, only_files=None):
    out = []
    want = {str(x) for x in only_files} if only_files else None
    for p in plans:
        if p["status"] != "ok":
            continue
        for f in p["files"]:
            if f["unchanged"] or (want is not None and f["fileId"] not in want):
                continue
            out.append(dict(f, scene=p["sceneId"], title=p.get("title", "")))
    return out


def move(ctx, args):
    cfg = settings(ctx)
    kind = str(args.get("kind") or "bulk")
    run = str(args.get("run") or new_run(kind))
    plans = _plan_all(ctx, _scenes(ctx, args.get("ids")), cfg)
    results = _do_moves(ctx, run, kind, _items(plans, args.get("files")))
    return {"run": run, "results": results,
            "notMoved": [{"sceneId": p["sceneId"], "title": p.get("title", ""), "status": p["status"], "message": p.get("message", "")}
                         for p in plans if p["status"] != "ok"]}


def move_file(ctx, args):
    folder = str(args.get("folder") or "").rstrip("/\\")
    basename = str(args.get("basename") or "").strip()
    if not folder or not basename or "/" in basename or "\\" in basename:
        raise RuntimeError("Give a folder and a file name (without / in it)")
    fid = str(args.get("file") or "")
    src = str(args.get("from") or "")
    sep = "\\" if "\\" in folder else "/"
    item = {"scene": args.get("scene"), "title": args.get("title", ""), "fileId": fid, "from": src, "folder": folder,
            "basename": basename, "to": folder + sep + basename}
    run = str(args.get("run") or new_run("manual"))
    return {"run": run, "results": _do_moves(ctx, run, "manual", [item])}


def runs(ctx, args):
    moves = _read_moves()
    undone = {m["undoes"] for m in moves if m.get("undoes")}
    by, order = {}, []
    for m in moves:
        if m.get("undoes"):
            continue
        r = m.get("run")
        if r not in by:
            by[r] = {"run": r, "kind": m.get("kind"), "at": m.get("at"), "moved": 0, "failed": 0, "items": []}
            order.append(r)
        g = by[r]
        g["moved" if m.get("ok") else "failed"] += 1
        if len(g["items"]) < 200:
            g["items"].append({k: m.get(k) for k in ("scene", "title", "from", "to", "ok", "error")})
    out = [dict(by[r], undone=r in undone) for r in reversed(order)]
    return out[: int(args.get("limit") or 50)]


def undo(ctx, args):
    run = str(args.get("run") or "")
    moves = [m for m in _read_moves() if m.get("run") == run and m.get("ok")]
    if not moves:
        raise RuntimeError("Nothing to undo for that run")
    items = []
    for m in reversed(moves):
        folder, base = naming.split_path(m["from"])
        items.append({"scene": m.get("scene"), "title": m.get("title", ""), "fileId": m["file"], "from": m["to"],
                      "folder": folder, "basename": base, "to": m["from"]})
    back = new_run("undo")
    res = []
    for it in items:
        err = _move_file(ctx, it["fileId"], it["folder"], it["basename"])
        res.append({"run": back, "undoes": run, "kind": "undo", "at": _stamp(), "scene": it["scene"], "title": it["title"],
                    "file": it["fileId"], "from": it["from"], "to": it["to"], "ok": err is None, **({"error": err} if err else {})})
        common.write_log(f"FILES  {'UNDO ' if err is None else 'FAIL '} scene {it['scene']}: {it['from']} -> {it['to']}"
                         + (f"  ({err})" if err else ""))
    _record(res)
    return {"run": back, "results": res}


def hook(ctx, args):
    hc = args.get("hookContext") or {}
    sid = hc.get("id") or hc.get("ID")
    if not sid:
        return {"skipped": "no scene id"}
    cfg = settings(ctx)
    if not cfg["filesAutoRename"]:
        return {"skipped": "auto-rename is off"}
    scenes = _scenes(ctx, [sid])
    if not scenes:
        return {"skipped": "scene not found"}
    p = naming.plan_scene(scenes[0], cfg, _boxes(ctx))
    p["title"] = scenes[0].get("title") or ""
    if p["status"] == "error":
        common.log("i", f"Files: scene {sid} not renamed: {p.get('message')}")
        return {"scene": sid, "error": p.get("message")}
    items = _items([p])
    if not items:
        return {"scene": sid, "moved": 0}
    res = _do_moves(ctx, new_run("auto"), "auto", items)
    bad = [r for r in res if not r["ok"]]
    if bad:
        common.log("e", f"Files: scene {sid}: " + "; ".join(r.get("error", "") for r in bad))
    return {"scene": sid, "moved": len(res) - len(bad), "failed": len(bad)}


# ---------------------------------------------------------------- empty folders --

def _inside_library(ctx, folder):
    f = os.path.realpath(folder)
    for r in roots(ctx):
        rr = os.path.realpath(r)
        if f == rr or f.startswith(rr.rstrip("/") + "/"):
            return rr
    return None


def _empty_dirs(top):
    """Folders under top (top itself included) with no files anywhere inside, deepest first."""
    out, has_files = [], {}
    for dirpath, dirnames, filenames in os.walk(top, topdown=False):
        full = bool(filenames) or any(has_files.get(os.path.join(dirpath, d), True) for d in dirnames)
        has_files[dirpath] = full
        if not full:
            out.append(dirpath)
    return out


def empty_dirs(ctx, args):
    folder = str(args.get("folder") or "")
    root = _inside_library(ctx, folder)
    if not root or not os.path.isdir(folder):
        raise RuntimeError("That folder isn't inside a Stash library folder")
    return [d for d in _empty_dirs(folder) if os.path.realpath(d) != root]


def remove_dirs(ctx, args):
    gone, failed = [], []
    for d in empty_dirs(ctx, args):
        try:
            os.rmdir(d)
            gone.append(d)
        except OSError as e:
            failed.append({"folder": d, "error": e.strerror or str(e)})
    for d in gone:
        common.write_log(f"FILES  RMDIR  {d}")
    return {"removed": gone, "failed": failed}


def handle(action, args, ctx):
    if action == "settings":
        return settings(ctx, args.get("settings"))
    if action == "librarian":
        return librarian(ctx)
    if action == "roots":
        return roots(ctx)
    if action == "plan":
        return plan(ctx, args)
    if action == "scan":
        return scan(ctx, args)
    if action == "move":
        return move(ctx, args)
    if action == "move_file":
        return move_file(ctx, args)
    if action == "runs":
        return runs(ctx, args)
    if action == "undo":
        return undo(ctx, args)
    if action == "hook":
        return hook(ctx, args)
    if action == "empty_dirs":
        return empty_dirs(ctx, args)
    if action == "remove_dirs":
        return remove_dirs(ctx, args)
    raise RuntimeError(f"Unknown files action: {action}")
