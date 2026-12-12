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
  query.get    {kind, text}    -> {"ids": [identifiers on that line]}
  query.toggle {kind, text, ident, on} -> {"status", "line"}
"""
import json
import os
import re
import sys

PLUGIN_ID = "goon-ui"
PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Paths inside the Stash container - the ONE place to change each.
DATA_DIR = os.environ.get("GOON_UI_DATA", "/plugins/data/goon/goon-ui")
GLOBAL_DIR = os.environ.get("GOON_GLOBAL_DIR", "/plugins/data/global")
QUERY_FILE = os.environ.get("GOON_QUERY_FILE", os.path.join(GLOBAL_DIR, "query_me.txt"))
SFW_FILE = os.environ.get("GOON_SFW_FILE", os.path.join(GLOBAL_DIR, "sfw.json"))
WATCH_FILE = os.environ.get("GOON_WATCH_FILE", os.path.join(GLOBAL_DIR, "watch_later.txt"))
OPTIONS_FILE = os.path.join(DATA_DIR, "options.json")

QUERY_HEADER = "# query_me.txt - one search per line:  TYPE | SEARCH TEXT | IDENTIFIERS"
QUERY_KEY_TITLE = "# KEY (Sort chronologically when adding new identifier)"
# The identifiers Goon UI's Query buttons may write, per TYPE (CLAUDE.md section 6).
QUERY_IDENTS = {"performer": ("60", "61", "62"), "studio": ("70", "71", "72"), "scene": ("80",)}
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
# kept exactly; one line per TYPE + SEARCH TEXT (case ignored); identifiers in number order.

def _query_read():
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
            ids = [i.strip() for i in (parts[2] if len(parts) > 2 else "").split("-") if i.strip()]
            entries.append([parts[0], parts[1], ids])
        else:
            entries.append([None, s, []])      # a line in another format: kept as it is
    return head, entries


def _query_write(head, entries):
    out = list(head) if head else [QUERY_HEADER, QUERY_KEY_TITLE]
    out.append("")
    for k, t, ids in entries:
        out.append(t if k is None else f"{k} | {t} | {' - '.join(ids)}")
    _write_text(QUERY_FILE, "\n".join(out) + "\n")


def _clean(kind, text):
    kind = " ".join(str(kind).replace("|", " ").split()).lower()
    text = " ".join(str(text).replace("|", " ").split())
    return kind, text


def _query_find(entries, kind, text):
    for e in entries:
        if e[0] and e[0].lower() == kind and e[1].lower() == text.lower():
            return e
    return None


def query_get(kind, text):
    kind, text = _clean(kind, text)
    hit = _query_find(_query_read()[1], kind, text)
    return {"ids": hit[2] if hit else []}


def query_toggle(kind, text, ident, on):
    kind, text = _clean(kind, text)
    ident = str(ident).strip()
    if not text or ident not in QUERY_IDENTS.get(kind, ()):
        raise RuntimeError("Nothing to change in query_me.txt")
    head, entries = _query_read()           # read fresh right before writing
    hit = _query_find(entries, kind, text)
    if on:
        if hit is None:
            hit = [kind, text, [ident]]
            entries.append(hit)
        elif ident in hit[2]:
            return {"status": "exists", "line": f"{hit[0]} | {hit[1]} | {' - '.join(hit[2])}"}
        else:
            hit[2].append(ident)
            hit[2].sort(key=lambda i: int(i) if i.isdigit() else 0)
        _query_write(head, entries)
        return {"status": "added", "line": f"{hit[0]} | {hit[1]} | {' - '.join(hit[2])}"}
    if hit is None or ident not in hit[2]:
        return {"status": "missing", "line": ""}
    hit[2].remove(ident)
    line = f"{hit[0]} | {hit[1]} | {' - '.join(hit[2])}"
    if not hit[2]:
        entries.remove(hit)
    _query_write(head, entries)
    return {"status": "removed", "line": line}


def query_add_many(kind, texts, idents):
    """Add several names at once (bulk edit), one read and one write."""
    kind = _clean(kind, "")[0]
    idents = [str(i).strip() for i in (idents or []) if str(i).strip() in QUERY_IDENTS.get(kind, ())]
    texts = [_clean(kind, t)[1] for t in (texts or [])]
    texts = [t for t in texts if t]
    if not idents or not texts:
        raise RuntimeError("Nothing to add to query_me.txt")
    head, entries = _query_read()           # read fresh right before writing
    added = 0
    for text in texts:
        hit = _query_find(entries, kind, text)
        if hit is None:
            hit = [kind, text, []]
            entries.append(hit)
        for ident in idents:
            if ident not in hit[2]:
                hit[2].append(ident)
                added += 1
        hit[2].sort(key=lambda i: int(i) if i.isdigit() else 0)
    if added:
        _query_write(head, entries)
    log("i", f"query_me.txt: {added} identifiers added for {len(texts)} {kind}s")
    return {"added": added, "count": len(texts)}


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
    if mode == "watch.toggle":
        return watch_toggle(args.get("id"), args.get("title"), args.get("on"))
    if mode == "query.get":
        return query_get(args.get("kind"), args.get("text"))
    if mode == "query.toggle":
        return query_toggle(args.get("kind"), args.get("text"), args.get("ident"), args.get("on"))
    if mode == "query.addMany":
        return query_add_many(args.get("kind"), args.get("texts"), args.get("idents"))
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
