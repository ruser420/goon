#!/usr/bin/env python3
"""
backend.py - Stash entry point for Goon UI.

Stash runs this for every call from the page and passes JSON on stdin:
  {"server_connection": {...}, "args": {"mode": ..., ...}}
Writes {"output": ...} or {"error": "..."} on stdout.

Modes:
  ping                         quick health check (returns the version)
  options.get                  -> {options}                 (DATA_DIR/options.json)
  options.set  {options}       saves the whole options object, returns it
  sfw.get                      -> {"on": bool}             (global sfw.json)
  sfw.set      {on}            -> {"on": bool}
  watch.list                   -> {"ids": [scene ids]}      (global watch_later.txt)
  watch.toggle {id, title, on} -> {"on": bool}
  watch.clear                  -> {"cleared": n}            (empties the Queue, .bak kept)
  query.get    {kind, text}    -> {"on": bool, "ids": [...]}  (global query_me.txt)
  query.toggle {kind, text, ident?, on} -> {"status", "line", "on", "ids"}  (ident: default the type's lowest)
  query.addMany {kind, texts, idents?}  -> {"added", "count"}
  tasks.history                -> {"jobs": [...]}            (DATA_DIR/task_history.json, last 7 days)
  tasks.record {jobs}          saves finished tasks, drops ones older than 7 days -> {"jobs": [...]}
"""
import json
import os
import re
import sys
import time

PLUGIN_ID = "goon-ui"
PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Paths inside the Stash container - the ONE place to change each.
DATA_DIR = os.environ.get("GOON_UI_DATA", "/plugins/data/goon/goon-ui")
GLOBAL_DIR = os.environ.get("GOON_GLOBAL_DIR", "/plugins/data/global")
QUERY_FILE = os.environ.get("GOON_QUERY_FILE", os.path.join(GLOBAL_DIR, "query_me.txt"))
SFW_FILE = os.environ.get("GOON_SFW_FILE", os.path.join(GLOBAL_DIR, "sfw.json"))
WATCH_FILE = os.environ.get("GOON_WATCH_FILE", os.path.join(GLOBAL_DIR, "watch_later.txt"))
OPTIONS_FILE = os.path.join(DATA_DIR, "options.json")
TASKS_FILE = os.path.join(DATA_DIR, "task_history.json")
TASKS_KEEP_DAYS = 7

QUERY_HEADER = "# query_me.txt - one search per line:  TYPE | SEARCH TEXT | IDENTIFIERS"
QUERY_KEY_TITLE = "# KEY (Sort chronologically when adding new identifier)"
# The identifiers per TYPE (CLAUDE.md section 6); the first is the type's lowest "find" one,
# which the quick Query button writes and which a line with no identifier counts as.
QUERY_IDENTS = {"performer": ("60", "61", "62"), "studio": ("70", "71", "72"), "scene": ("80",), "tag": ("42",)}
QUERY_KINDS = tuple(QUERY_IDENTS)
WATCH_HEADER = "# watch_later.txt - one scene per line:  SCENE ID | TITLE (the title is only for reading)"


def log(level, message):
    """A line in Stash's log. level: d, i, w or e."""
    sys.stderr.write(f"\x01{level}\x02[Goon UI] {message}\n")
    sys.stderr.flush()


def version():
    """The plugin's version - kept ONLY in goon-ui.yml."""
    try:
        with open(os.path.join(PLUGIN_DIR, PLUGIN_ID + ".yml"), encoding="utf-8") as f:
            m = re.search(r"^version:\s*(\S+)", f.read(), re.M)
        return m.group(1).strip("\"'") if m else "?"
    except OSError:
        return "?"


# ------------------------------------------------------------- file helpers --

def _read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


def _write_text(path, text, backup=True):
    """Previous version kept as .bak, then .tmp + os.replace so a reader never sees half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if backup:
        old = _read_text(path)
        if old is not None:
            with open(path + ".bak", "w", encoding="utf-8") as b:
                b.write(old)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def _read_json(path, default):
    raw = _read_text(path)
    if raw is None:
        return default
    try:
        return json.loads(raw)
    except ValueError:
        return default


# ------------------------------------------------------------------ options --

def options_get():
    data = _read_json(OPTIONS_FILE, {})
    return data if isinstance(data, dict) else {}


def options_set(options):
    if not isinstance(options, dict):
        raise RuntimeError("options must be an object")
    _write_text(OPTIONS_FILE, json.dumps(options, indent=2, sort_keys=True) + "\n", backup=False)
    return options


# ---------------------------------------------------------------------- SFW --

def sfw_get():
    data = _read_json(SFW_FILE, {})
    return {"on": bool(isinstance(data, dict) and data.get("on"))}


def sfw_set(on):
    _write_text(SFW_FILE, json.dumps({"on": bool(on)}) + "\n")
    return {"on": bool(on)}


# -------------------------------------------------------------- Watch later --
# One scene per line: "<id> | <title>". Keyed by id, so a scene is never listed twice.

def _watch_read():
    head, rows = [], []
    raw = _read_text(WATCH_FILE)
    for line in (raw or "").splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("#"):
            head.append(line)
            continue
        sid, _, title = s.partition("|")
        sid = sid.strip()
        if sid.isdigit():
            rows.append([sid, title.strip()])
    return head, rows


def watch_list():
    return {"ids": [r[0] for r in _watch_read()[1]]}


def watch_clear():
    """Empty the Queue (the # lines stay); the old list is kept as watch_later.txt.bak."""
    head, rows = _watch_read()
    _write_text(WATCH_FILE, "\n".join((head or [WATCH_HEADER]) + [""]) + "\n")
    log("i", f"Queue cleared ({len(rows)} scenes)")
    return {"cleared": len(rows)}


def watch_toggle(scene_id, title, on):
    scene_id = str(scene_id).strip()
    if not scene_id.isdigit():
        raise RuntimeError("Bad scene id")
    title = " ".join(str(title or "").replace("|", " ").split())
    head, rows = _watch_read()
    rows = [r for r in rows if r[0] != scene_id]
    if on:
        rows.append([scene_id, title])
    out = (head or [WATCH_HEADER]) + [""] + [f"{r[0]} | {r[1]}" for r in rows]
    _write_text(WATCH_FILE, "\n".join(out) + "\n")
    return {"on": bool(on)}


# --------------------------------------------------------------- query_me.txt --
# Same format and rules as Goon Cleanup (see the repo README): the "#" lines are the user's and
# kept exactly; one line per TYPE + SEARCH TEXT (case ignored); identifiers in number order,
# joined with " - ". A line with no identifier (written by 1.1.1 - 1.1.4) counts as its type's
# lowest one; it is kept as it is until a button changes it, then written with the number.

def _num(i):
    return int(i) if str(i).isdigit() else 0


def _query_read():
    """-> (head lines, entries [kind or None, text, ids, raw line or None when changed])"""
    head, entries = [], []
    raw = _read_text(QUERY_FILE)
    for line in (raw or "").splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("#"):
            head.append(line)
            continue
        parts = [p.strip() for p in s.split("|")]
        if len(parts) >= 2 and parts[0] and parts[1]:
            kind = parts[0].lower()
            ids = [i.strip() for i in (parts[2] if len(parts) > 2 else "").split("-") if i.strip()]
            if not ids and kind in QUERY_IDENTS:
                ids = [QUERY_IDENTS[kind][0]]
            entries.append([kind, parts[1], ids, s])
        else:
            entries.append([None, s, [], s])      # a line in another format: kept as it is
    return head, entries


def _line(e):
    return f"{e[0]} | {e[1]} | {' - '.join(e[2])}"


def _query_write(head, entries):
    out = list(head) if head else [QUERY_HEADER, QUERY_KEY_TITLE]
    out.append("")
    out.extend(e[3] if e[3] is not None else _line(e) for e in entries)
    _write_text(QUERY_FILE, "\n".join(out) + "\n")


def _clean(kind, text):
    kind = " ".join(str(kind).replace("|", " ").split()).lower()
    text = " ".join(str(text).replace("|", " ").split())
    return kind, text


def _query_find(entries, kind, text):
    for e in entries:
        if e[0] and e[0] == kind and e[1].lower() == text.lower():
            return e
    return None


def query_get(kind, text):
    kind, text = _clean(kind, text)
    hit = _query_find(_query_read()[1], kind, text)
    return {"on": hit is not None, "ids": hit[2] if hit else []}


def query_toggle(kind, text, ident, on):
    """Add / remove one identifier (default: the type's lowest); the line goes with its last one."""
    kind, text = _clean(kind, text)
    if not text or kind not in QUERY_IDENTS:
        raise RuntimeError("Nothing to change in query_me.txt")
    ident = str(ident).strip() if ident not in (None, "") else QUERY_IDENTS[kind][0]
    if ident not in QUERY_IDENTS[kind]:
        raise RuntimeError(f"{ident} is not a {kind} identifier")
    head, entries = _query_read()           # read fresh right before writing
    hit = _query_find(entries, kind, text)
    if on:
        if hit is None:
            hit = [kind, text, [ident], None]
            entries.append(hit)
        elif ident in hit[2]:
            return {"status": "exists", "line": _line(hit), "on": True, "ids": hit[2]}
        else:
            hit[2] = sorted(hit[2] + [ident], key=_num)
            hit[3] = None
        _query_write(head, entries)
        return {"status": "added", "line": _line(hit), "on": True, "ids": hit[2]}
    if hit is None or ident not in hit[2]:
        return {"status": "missing", "line": "", "on": hit is not None, "ids": hit[2] if hit else []}
    hit[2] = [i for i in hit[2] if i != ident]
    line = f"{kind} | {text} | {ident}"
    if hit[2]:
        hit[3] = None
    else:
        entries.remove(hit)
    _query_write(head, entries)
    return {"status": "removed", "line": line, "on": bool(hit[2]), "ids": hit[2]}


def query_add_many(kind, texts, idents=None):
    """Add several names at once (bulk edit, Stats), one read and one write. Default: lowest identifier."""
    kind = _clean(kind, "")[0]
    if kind not in QUERY_IDENTS:
        raise RuntimeError("Nothing to add to query_me.txt")
    idents = [str(i).strip() for i in (idents or [QUERY_IDENTS[kind][0]]) if str(i).strip() in QUERY_IDENTS[kind]]
    texts = [_clean(kind, t)[1] for t in (texts or [])]
    texts = [t for t in texts if t]
    if not idents or not texts:
        raise RuntimeError("Nothing to add to query_me.txt")
    head, entries = _query_read()           # read fresh right before writing
    added = 0
    for text in texts:
        hit = _query_find(entries, kind, text)
        if hit is None:
            hit = [kind, text, [], None]
            entries.append(hit)
        new = [i for i in idents if i not in hit[2]]
        if new:
            hit[2] = sorted(hit[2] + new, key=_num)
            hit[3] = None
            added += 1
    if added:
        _query_write(head, entries)
    log("i", f"query_me.txt: {added} of {len(texts)} {kind}s added")
    return {"added": added, "count": len(texts)}


# ------------------------------------------------------------ task history --
# Stash forgets finished tasks after a short while (and on a restart); the page sends each
# finished task here so the Tasks page can show the last week.

JOB_FIELDS = ("id", "description", "status", "error", "addTime", "startTime", "endTime")


def _job_key(job):
    return "%s|%s|%s" % (job.get("description") or "", job.get("startTime") or "", job.get("endTime") or "")


def _tasks_read():
    data = _read_json(TASKS_FILE, [])
    jobs = data if isinstance(data, list) else []
    cut = time.time() - TASKS_KEEP_DAYS * 86400
    return [j for j in jobs if isinstance(j, dict) and float(j.get("saved") or 0) >= cut]


def tasks_history():
    return {"jobs": _tasks_read()}


def tasks_record(jobs):
    if not isinstance(jobs, list):
        raise RuntimeError("jobs must be a list")
    keep = _tasks_read()
    seen = {_job_key(j) for j in keep}
    now = time.time()
    added = 0
    for job in jobs:
        if not isinstance(job, dict) or job.get("status") not in ("FINISHED", "FAILED", "CANCELLED"):
            continue
        item = {k: job.get(k) for k in JOB_FIELDS if job.get(k) is not None}
        key = _job_key(item)
        if key in seen:
            continue
        item["saved"] = now
        keep.append(item)
        seen.add(key)
        added += 1
    if added or len(keep) != len(_read_json(TASKS_FILE, [])):
        keep = keep[-2000:]
        _write_text(TASKS_FILE, json.dumps(keep, indent=1) + "\n", backup=False)
    return {"jobs": keep}


# --------------------------------------------------------------------- main --

def handle(args, conn):
    mode = str(args.get("mode") or "")
    if mode == "ping":
        return {"ok": True, "version": version()}
    if mode == "options.get":
        return options_get()
    if mode == "options.set":
        return options_set(args.get("options"))
    if mode == "sfw.get":
        return sfw_get()
    if mode == "sfw.set":
        return sfw_set(args.get("on"))
    if mode == "watch.list":
        return watch_list()
    if mode == "watch.clear":
        return watch_clear()
    if mode == "watch.toggle":
        return watch_toggle(args.get("id"), args.get("title"), args.get("on"))
    if mode == "query.get":
        return query_get(args.get("kind"), args.get("text"))
    if mode == "query.toggle":
        return query_toggle(args.get("kind"), args.get("text"), args.get("ident"), args.get("on") not in (False, "false", 0, None))
    if mode == "query.addMany":
        return query_add_many(args.get("kind"), args.get("texts"), args.get("idents"))
    if mode == "tasks.history":
        return tasks_history()
    if mode == "tasks.record":
        return tasks_record(args.get("jobs"))
    raise RuntimeError(f"Unknown mode: {mode}")


def main():
    try:
        data = json.loads(sys.stdin.read() or "{}")
        result = handle(data.get("args") or {}, data.get("server_connection") or {})
        sys.stdout.write(json.dumps({"output": result}))
    except Exception as e:  # report every failure back to the page
        log("e", str(e))
        sys.stdout.write(json.dumps({"error": str(e)}))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
