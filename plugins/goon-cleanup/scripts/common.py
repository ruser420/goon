"""
common.py - shared by every Cleanup section: Stash log lines, job progress,
the Cleanup log file, and GraphQL calls to Stash.
"""
import datetime
import json
import os
import re
import sys
import urllib.request

PLUGIN_ID = "goon-cleanup"
PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Private data, outside the plugin folder so updates and reinstalls never touch it
# (paths inside the Stash container) - the ONE place to change it.
DATA_DIR = os.environ.get("GOON_CLEANUP_DATA", "/plugins/data/goon/goon-cleanup")
LOG_FILE = os.path.join(DATA_DIR, "cleanup_log.txt")
# Shared with Goon Browser.
QUERY_FILE = os.environ.get("GOON_QUERY_FILE", "/plugins/data/global/query_me.txt")
# "Needs review" list, one item per line "TYPE | NAME" (Cleanup's Modify tickboxes).
REVIEW_FILE = os.environ.get("GOON_REVIEW_FILE", "/plugins/data/global/review_me.txt")


def version():
    """The plugin's version - kept ONLY in goon-cleanup.yml."""
    try:
        with open(os.path.join(PLUGIN_DIR, "goon-cleanup.yml"), encoding="utf-8") as f:
            m = re.search(r"^version:\s*(\S+)", f.read(), re.M)
        return m.group(1).strip("\"'") if m else "?"
    except OSError:
        return "?"
QUERY_HEADER = "# query_me.txt - one search per line:  TYPE | SEARCH TEXT | IDENTIFIERS"
QUERY_KEY_TITLE = "# KEY (Sort chronologically when adding new identifier)"


def log(level, message):
    """A line in Stash's log. level: d, i, w or e."""
    sys.stderr.write(f"\x01{level}\x02[Goon Cleanup] {message}\n")
    sys.stderr.flush()


def progress(fraction):
    """Progress of a Stash job, 0..1."""
    sys.stderr.write(f"\x01p\x02{max(0.0, min(1.0, fraction)):.3f}\n")
    sys.stderr.flush()


def write_log(line):
    """Add a dated line to the Cleanup log (DATA_DIR/cleanup_log.txt; merges etc. can't be undone)."""
    os.makedirs(DATA_DIR, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(f"{stamp}  {line}\n")


class Context:
    """What a section gets: the Stash connection and a GraphQL helper."""

    def __init__(self, conn):
        self.conn = conn or {}

    def _url(self):
        c = self.conn
        host = c.get("Host") or "localhost"
        if host in ("0.0.0.0", "::"):
            host = "localhost"
        return f"{c.get('Scheme') or 'http'}://{host}:{c.get('Port') or 9999}/graphql"

    def gql(self, query, variables=None):
        headers = {"Content-Type": "application/json"}
        cookie = self.conn.get("SessionCookie") or {}
        if cookie.get("Name"):
            headers["Cookie"] = f"{cookie['Name']}={cookie.get('Value', '')}"
        req = urllib.request.Request(
            self._url(), headers=headers,
            data=json.dumps({"query": query, "variables": variables or {}}).encode())
        with urllib.request.urlopen(req, timeout=60) as r:
            j = json.load(r)
        if j.get("errors"):
            raise RuntimeError("; ".join(e.get("message", "?") for e in j["errors"]))
        return j.get("data") or {}


# ------------------------------------------------------------ query_me.txt --
#   # query_me.txt - one search per line:  TYPE | SEARCH TEXT | IDENTIFIERS
#   # KEY (Sort chronologically when adding new identifier)
#   # 60 - performer find scenes
#
#   performer | Jane Doe | 60 - 62
#   scene | Jane Doe -- Example Title | 80
# The "#" lines at the top are the user's: kept exactly as they are, never added to.
# One line per TYPE + SEARCH TEXT (case ignored); identifiers on a line in number order.
# A line with no identifier (written in 1.1.1 / 1.1.2) counts as its type's lowest identifier
# (QUERY_LOWEST); it is kept as it is until that line is changed, then written out in full.
# Lines only change when the user clicks a Query button. Shared format with Goon UI and Goon
# Browser (the repo README, "query_me.txt").

QUERY_IDS = {"performer": ["60", "61", "62"], "studio": ["70", "71", "72"], "scene": ["80"], "tag": ["42"]}
QUERY_LOWEST = {k: v[0] for k, v in QUERY_IDS.items()}


def _num(i):
    return int(i) if str(i).isdigit() else 0


def _read_query_file(path):
    """-> (head lines, entries [kind or None, text, identifiers (as written), raw line])"""
    head, entries = [], []
    if not os.path.exists(path):
        return head, entries
    with open(path, encoding="utf-8") as f:
        for raw in f:
            raw = raw.rstrip("\n")
            line = raw.strip()
            if not line:
                continue
            if line.startswith("#"):
                head.append(raw)                   # kept exactly
                continue
            parts = [p.strip() for p in line.split("|")]
            if len(parts) >= 2 and parts[0] and parts[1]:
                ids = [i.strip() for i in (parts[2] if len(parts) > 2 else "").split("-") if i.strip()]
                entries.append([parts[0].lower(), parts[1], ids, line])
            else:
                entries.append([None, line, [], line])  # a line in another format: kept as it is
    return head, entries


def _ids_of(e):
    """The identifiers a line counts as having (none written = its type's lowest)."""
    if e[2]:
        return list(e[2])
    low = QUERY_LOWEST.get(e[0])
    return [low] if low else []


def _line(e):
    return f"{e[0]} | {e[1]} | {' - '.join(e[2])}" if e[2] else f"{e[0]} | {e[1]}"


def _clean(kind, text):
    kind = " ".join(str(kind).replace("|", " ").split()).lower()
    text = " ".join(str(text).replace("|", " ").split())
    return kind, text


def _write_query_file(path, head, entries):
    out = list(head) if head else [QUERY_HEADER, QUERY_KEY_TITLE]   # a brand-new file gets the header only
    out.append("")
    out.extend(e[3] for e in entries)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):                     # previous version kept as .bak (same as Goon Browser)
        with open(path, encoding="utf-8") as f, open(path + ".bak", "w", encoding="utf-8") as b:
            b.write(f.read())
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    os.replace(tmp, path)   # all at once, so a reader never sees half a file


def _find(entries, kind, text):
    for e in entries:
        if e[0] and e[0] == kind and e[1].lower() == text.lower():
            return e
    return None


def _ident(kind, ident):
    ident = str(ident or "").strip() or QUERY_LOWEST.get(kind, "")
    if not ident.isdigit():
        raise RuntimeError(f"No identifier for {kind or 'this'} in query_me.txt")
    return ident


def add_query(kind, text, ident=None, path=None):
    """Add one identifier for a search (none given = the type's lowest).
    -> {"status": "added" | "updated" | "exists", "line": ..., "ids": [...]}"""
    path = path or QUERY_FILE
    kind, text = _clean(kind, text)
    if not kind or not text:
        raise RuntimeError("Nothing to add to query_me.txt")
    ident = _ident(kind, ident)
    head, entries = _read_query_file(path)
    hit = _find(entries, kind, text)
    if hit is None:
        hit = [kind, text, [ident], ""]
        hit[3] = _line(hit)
        entries.append(hit)
        status = "added"
    else:
        ids = _ids_of(hit)
        if ident in ids:
            return {"status": "exists", "line": hit[3], "ids": ids}
        hit[2] = sorted(ids + [ident], key=_num)
        hit[3] = _line(hit)
        status = "updated"
    _write_query_file(path, head, entries)
    return {"status": status, "line": hit[3], "ids": list(hit[2])}


def remove_query(kind, text, ident=None, path=None):
    """Take one identifier off a search (none given = the type's lowest); a line with none left
    is removed. -> {"status": "removed" | "line removed" | "missing", "line": ..., "ids": [...]}"""
    path = path or QUERY_FILE
    kind, text = _clean(kind, text)
    ident = _ident(kind, ident)
    head, entries = _read_query_file(path)
    hit = _find(entries, kind, text)
    if hit is None or ident not in _ids_of(hit):
        return {"status": "missing", "line": hit[3] if hit else "", "ids": _ids_of(hit) if hit else []}
    old = hit[3]
    hit[2] = [i for i in _ids_of(hit) if i != ident]
    if not hit[2]:
        entries.remove(hit)
        _write_query_file(path, head, entries)
        return {"status": "line removed", "line": old, "ids": []}
    hit[3] = _line(hit)
    _write_query_file(path, head, entries)
    return {"status": "removed", "line": hit[3], "ids": list(hit[2])}


def list_queries(kind, path=None):
    """{ search text (lowercase): [identifiers it counts as having] } for one type."""
    kind = str(kind).strip().lower()
    _, entries = _read_query_file(path or QUERY_FILE)
    return {e[1].lower(): _ids_of(e) for e in entries if e[0] == kind}


def query_entries(kind, ident, path=None):
    """The lines of one type that have one identifier (a line without any counts as its type's
    lowest): [{"text": as written, "ids": [...]}], by name."""
    kind = str(kind).strip().lower()
    ident = str(ident or "").strip()
    head, entries = _read_query_file(path or QUERY_FILE)
    out = [{"text": e[1], "ids": _ids_of(e)} for e in entries if e[0] == kind and ident in _ids_of(e)]
    name = ""                                  # the user's KEY line for it, e.g. "# 62 - update card"
    for raw in head:
        m = re.match(r"^#+\s*(\d+)\s*[-:=]\s*(.+)$", raw.strip())
        if m and m.group(1) == ident:
            name = m.group(2).strip()
            break
    return {"entries": sorted(out, key=lambda x: x["text"].lower()), "name": name}


def query_set(kind, text, ident, on, section):
    """A Query button: on -> add the identifier, off -> take it off. Logged. -> {status, line, ids}"""
    if on:
        r = add_query(kind, text, ident)
        if r["status"] != "exists":
            write_log(f"{section}  QUERY+  {r['line']}")
    else:
        r = remove_query(kind, text, ident)
        if r["status"] != "missing":
            write_log(f"{section}  QUERY-  {_ident(_clean(kind, text)[0], ident)} from: {r['line']}"
                      + (" (line removed)" if r["status"] == "line removed" else ""))
    return r


# ------------------------------------------------------- Coverart history --
# Before Coverart replaces an image, the page sends the old one here and it is kept as a file
# (so Undo works even when the website it came from is gone):
#   DATA_DIR/coverart/<kind>/<id>/<YYYYmmdd-HHMMSS>.<ext>  + index.json [{file, source, saved, sha1}]
#   DATA_DIR/coverart/<kind>/<id>/current.json              where the current image came from
# kind: "performers" (later "studios", "tags").

import base64  # noqa: E402
import hashlib  # noqa: E402

COVER_DIR = os.path.join(DATA_DIR, "coverart")
_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
        "image/avif": "avif", "image/bmp": "bmp"}


def _cover_dir(kind, item_id):
    kind, item_id = str(kind), str(item_id)
    if not re.fullmatch(r"[a-z]+", kind) or not re.fullmatch(r"[0-9]+", item_id):
        raise RuntimeError("Bad coverart id")
    return os.path.join(COVER_DIR, kind, item_id)


def _read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=1)
    os.replace(tmp, path)


def _decode(data_uri):
    m = re.match(r"data:([\w/+.-]+);base64,(.*)$", str(data_uri or ""), re.S)
    if not m:
        raise RuntimeError("No image data")
    return m.group(1).lower(), base64.b64decode(m.group(2))


def cover_action(kind, action, args):
    """keep / list / delete / clear / ids / current for one kind (performers, studios, tags)."""
    if action == "ids":                       # ids that have saved images
        base = os.path.join(COVER_DIR, kind)
        if not re.fullmatch(r"[a-z]+", kind) or not os.path.isdir(base):
            return []
        return sorted((d for d in os.listdir(base) if d.isdigit() and _read_json(os.path.join(base, d, "index.json"), [])),
                      key=int)
    folder = _cover_dir(kind, args.get("id"))
    index_file = os.path.join(folder, "index.json")
    index = _read_json(index_file, [])
    if action == "keep":                      # save the old image; same picture twice is kept once
        mime, raw = _decode(args.get("data"))
        sha = hashlib.sha1(raw).hexdigest()
        if any(e.get("sha1") == sha for e in index):
            return {"status": "exists"}
        os.makedirs(folder, exist_ok=True)
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        name, n = f"{stamp}.{_EXT.get(mime, 'img')}", 1
        while os.path.exists(os.path.join(folder, name)):
            n += 1
            name = f"{stamp}-{n}.{_EXT.get(mime, 'img')}"
        with open(os.path.join(folder, name), "wb") as f:
            f.write(raw)
        index.append({"file": name, "source": str(args.get("source") or ""), "saved": stamp, "sha1": sha})
        _write_json(index_file, index)
        return {"status": "saved", "file": name}
    if action == "list":                      # newest first, with the picture as a data: address
        out = []
        for e in reversed(index):
            path = os.path.join(folder, e.get("file", ""))
            if not os.path.isfile(path):
                continue
            ext = e["file"].rsplit(".", 1)[-1]
            mime = next((m for m, x in _EXT.items() if x == ext), "application/octet-stream")
            with open(path, "rb") as f:
                data = base64.b64encode(f.read()).decode()
            out.append({"file": e["file"], "source": e.get("source", ""), "saved": e.get("saved", ""),
                        "data": f"data:{mime};base64,{data}"})
        return out
    if action == "delete":                    # one saved image (never the item's current image)
        name = os.path.basename(str(args.get("file") or ""))
        index = [e for e in index if e.get("file") != name]
        if name and os.path.isfile(os.path.join(folder, name)):
            os.remove(os.path.join(folder, name))
        _write_json(index_file, index)
        return {"left": len(index)}
    if action == "clear":                     # every saved image of this item
        for e in index:
            path = os.path.join(folder, os.path.basename(e.get("file", "")))
            if os.path.isfile(path):
                os.remove(path)
        _write_json(index_file, [])
        return {"left": 0}
    if action == "current":                   # get / set where the current image came from
        cur_file = os.path.join(folder, "current.json")
        if "source" in args:
            _write_json(cur_file, {"source": str(args.get("source") or "")})
        return _read_json(cur_file, {"source": ""})
    raise RuntimeError(f"Unknown coverart action: {action}")


# ------------------------------------------------------------- review_me.txt --
#   # review_me.txt - one item per line:  TYPE | NAME
#
#   scene | Example Title
#   performer | Jane Doe
# The "#" lines are the user's: kept exactly. Lines are added / removed only by a Modify
# tickbox. One line per TYPE + NAME (case ignored).
REVIEW_HEADER = "# review_me.txt - one item per line:  TYPE | NAME"
REVIEW_KINDS = ("scene", "performer", "tag", "studio")


def _read_review(path):
    head, entries = [], []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for raw in f:
                line = raw.rstrip("\n")
                if not line.strip():
                    continue
                if line.strip().startswith("#"):
                    head.append(line)
                    continue
                kind, sep, name = line.partition("|")
                entries.append([kind.strip().lower(), " ".join(name.split())] if sep else [None, line])
    return head, entries


def review_list(kind, path=None):
    """Names (as written) on the TYPE lines of review_me.txt."""
    _, entries = _read_review(path or REVIEW_FILE)
    return [n for k, n in entries if k == kind]


def review_set(kind, name, on, path=None):
    """Add (on) or remove one TYPE | NAME line. -> {"status", "names"}"""
    path = path or REVIEW_FILE
    kind = str(kind).strip().lower()
    name = " ".join(str(name).replace("|", " ").split())
    if kind not in REVIEW_KINDS or not name:
        raise RuntimeError("Nothing to mark for review")
    head, entries = _read_review(path)
    hit = next((e for e in entries if e[0] == kind and e[1].lower() == name.lower()), None)
    status = "exists" if on and hit else "missing" if not on and not hit else ""
    if not status:
        if on:
            entries.append([kind, name])
            status = "added"
        else:
            entries.remove(hit)
            status = "removed"
        out = list(head) if head else [REVIEW_HEADER]
        out.append("")
        out += [n if k is None else f"{k} | {n}" for k, n in entries]
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f, open(path + ".bak", "w", encoding="utf-8") as b:
                b.write(f.read())
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write("\n".join(out) + "\n")
        os.replace(tmp, path)
    return {"status": status, "names": [n for k, n in entries if k == kind]}
