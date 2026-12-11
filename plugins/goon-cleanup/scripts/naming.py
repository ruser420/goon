"""
naming.py - where a scene's files belong: folder + file name from the user's patterns.

The pattern language is Librarian's (a Stash plugin Files replaces), kept identical so the
same patterns give the same names:
  {token}            required: the scene is reported (not renamed) when it has no data for it
  {token?}           optional: renders empty instead
  {@Field}           one of the scene's custom fields ({@Field|from=studio}: its studio's)
  {token|mod|mod}    modifiers, applied left to right (see MODIFIERS)
  <...>              dropped as a whole when every optional token in it is empty
  <a|b|c>            the first alternative that doesn't collapse
  {current}          (alone) keep the current folder / current name
  folder "/"         the library folder itself
Nothing here talks to Stash: plan_scene() gets a scene as Stash's GraphQL returns it
(SCENE_FIELDS) and the settings, and returns what each file should be called.
"""
import math
import re
import unicodedata

SCENE_FIELDS = """
  id title code director date organized rating100 custom_fields
  stash_ids { endpoint stash_id }
  studio { id name custom_fields favorite rating100
    parent_studio { id name parent_studio { id name parent_studio { id name parent_studio { id name } } } } }
  performers { id name disambiguation favorite rating100 gender custom_fields }
  groups { scene_index group { id name } }
  tags { id name sort_name }
  files { id path size duration parent_folder { id } width height video_codec audio_codec bit_rate frame_rate
    fingerprints { type value } }
"""

DEFAULTS = {
    "filesRoot": "",
    "filesFolderPattern": "{current}",
    "filesFilenamePattern": "{current}",
    "filesOnlyOrganized": True,
    "filesAutoRename": False,
    "filesRenameOnOrganized": False,
    "filesSort": "name",                  # comma list of favorite / rating, then name
    "filesStashBox": "",                  # default source for {stash_id}
    "filesSpaceReplacement": "",
    "filesMaxLength": 255,
    "filesPerformerDelimiter": ", ",
    "filesTagDelimiter": ", ",
}

TOKENS = [
    "studio", "studio_root", "studio_hierarchy", "performers", "performers_not_in_title",
    "tags", "title", "code", "director", "date", "date_year", "date_month", "date_day",
    "rating", "stash_id", "group", "group_idx", "group_not_in_title", "current", "custom_field",
    "resolution", "width", "height", "orientation", "video_codec", "audio_codec", "bitrate", "fps",
    "phash", "oshash",
]
FILE_TECH_TOKENS = ["resolution", "width", "height", "orientation", "video_codec", "audio_codec",
                    "bitrate", "fps", "phash", "oshash"]
LIST_KINDS = {"performers": "performer", "performers_not_in_title": "performer", "tags": "tag",
              "group_not_in_title": "group"}

# ------------------------------------------------------------------ text helpers --

_ILLEGAL = re.compile(r'[<>:"/\\|?*\x00-\x1F]')
_RESERVED = {"CON", "PRN", "AUX", "NUL"} | {f"COM{i}" for i in range(10)} | {f"LPT{i}" for i in range(10)}


def _strip_illegal(s):
    return re.sub(r"\s+", " ", _ILLEGAL.sub(" ", s)).strip()


def clean_value(v):
    return _strip_illegal(unicodedata.normalize("NFC", "" if v is None else str(v)))


def _utf16_len(s):
    return sum(2 if ord(c) > 0xFFFF else 1 for c in s)


def _truncate(s, max_bytes, max_units):
    while s and (len(s.encode("utf-8")) > max_bytes or _utf16_len(s) > max_units):
        s = s[:-1]
    return s


def _segment_raw(seg, opts):
    s = clean_value(seg)
    s = re.sub(r"^[.\s]+|[.\s]+$", "", s)
    rep = opts.get("spaceReplacement") or ""
    if rep:
        s = s.replace(" ", rep)
    dot = s.find(".")
    name, rest = (s, "") if dot == -1 else (s[:dot], s[dot:])
    if name.upper() in _RESERVED:
        s = name + "_" + rest
    n = int(opts.get("maxSegmentLength") or 255)
    return _truncate(s, n, n)


def _segment(seg, opts):
    return _segment_raw(seg, opts) or "_"


def _js_lower(s):
    return (s or "").lower()


# ------------------------------------------------------------------ grammar --

GENDERS = {"MALE": "male", "FEMALE": "female", "TRANSGENDER_MALE": "trans_male",
           "TRANSGENDER_FEMALE": "trans_female", "INTERSEX": "intersex", "NON_BINARY": "non_binary"}
GENDER_VALUES = ["female", "male", "trans_female", "trans_male", "intersex", "non_binary", "unknown"]
GENDER_ALIASES = {"transgender_female": "trans_female", "transgender_male": "trans_male",
                  "nonbinary": "non_binary", "unset": "unknown", "none": "unknown"}


def _parse_replace(raw):
    text = "" if raw is None else str(raw)
    if not text.startswith("/"):
        return None
    parts, stage, i = ["", ""], 0, 1
    while i < len(text):
        ch = text[i]
        if ch == "\\" and text[i + 1:i + 2] == "/":
            parts[stage] += "/"
            i += 2
            continue
        if ch == "\\":
            parts[stage] += ch + text[i + 1:i + 2]
            i += 2
            continue
        if ch == "/":
            if stage == 1:
                return {"find": parts[0], "replace": parts[1]} if i == len(text) - 1 else None
            stage = 1
            i += 1
            continue
        parts[stage] += ch
        i += 1
    return None


def _regex_check(raw):
    p = _parse_replace(raw)
    if not p:
        return None, "regex= is written as /find/replace/, as in {title|regex=/ - Trailer//}"
    if p["find"] == "":
        return None, "regex= has nothing to search for"
    try:
        rx = re.compile(p["find"])
    except re.error:
        return None, f'"{p["find"]}" is not a valid regular expression'
    if rx.search(""):
        return None, f'"{p["find"]}" can match nothing at all. Use + rather than *'
    return (rx, p["replace"]), None


def _js_replace(rx, repl, text):
    """String.replace(/find/g, repl) with JavaScript's $1 / $& / $$ in the replacement."""
    def sub(m):
        out, i = "", 0
        while i < len(repl):
            ch = repl[i]
            if ch == "$" and i + 1 < len(repl):
                nx = repl[i + 1]
                if nx == "$":
                    out += "$"
                    i += 2
                    continue
                if nx == "&":
                    out += m.group(0)
                    i += 2
                    continue
                d = re.match(r"\d{1,2}", repl[i + 1:])
                if d:
                    num = d.group(0)
                    if len(num) == 2 and int(num) > (rx.groups or 0):
                        num = num[0]
                    n = int(num)
                    if 0 < n <= (rx.groups or 0):
                        out += m.group(n) or ""
                        i += 1 + len(num)
                        continue
            out += ch
            i += 1
        return out
    return rx.sub(sub, text)


def _title_case(t):
    return re.sub(r"\S+", lambda m: m.group(0)[:1].upper() + m.group(0)[1:].lower(), t)


VALUE_MODS = {
    "uppercase": lambda t, v: t.upper(),
    "lowercase": lambda t, v: t.lower(),
    "titlecase": lambda t, v: _title_case(t),
    "compact": lambda t, v: re.sub(r"\s+", "", t),
}
LIST_MODS = ("limit", "gender", "disambiguate")
ALL_MODS = set(VALUE_MODS) | set(LIST_MODS) | {"regex", "from"}


def _apply_value_mod(name, value, text):
    if name in VALUE_MODS:
        return VALUE_MODS[name](text, value)
    if name == "regex":
        r, err = _regex_check(value)
        return text if err else _js_replace(r[0], r[1], text)
    return text


def _split_modifier_chunks(text):
    chunks, cur, in_value, closers, i = [], "", False, 0, 0
    while i < len(text):
        ch = text[i]
        if in_value:
            if ch == "\\" and i + 1 < len(text):
                cur += ch + text[i + 1]
                i += 2
                continue
            if ch == "/":
                closers += 1
                if closers == 2:
                    in_value = False
            cur += ch
            i += 1
            continue
        if ch == "|":
            chunks.append(cur)
            cur = ""
            i += 1
            continue
        cur += ch
        if ch == "/" and i > 0 and text[i - 1] == "=":
            in_value, closers = True, 0
        i += 1
    chunks.append(cur)
    return chunks


def _parse_token(name, body, index, raw, arg=None):
    tok = {"name": name, "raw": raw, "index": index, "optional": False, "arg": arg, "modifiers": [], "errors": []}
    if arg == "":
        tok["errors"].append("{@...} needs a custom field name, as in {@Series}")
    text = body or ""
    if text.endswith("?"):
        tok["optional"] = True
        text = text[:-1]
    chunks = _split_modifier_chunks(text)
    head = chunks.pop(0)
    if head:
        m = re.match(r"^:(\d+)$", head)
        if m and not chunks:
            tok["modifiers"].append({"name": "limit", "value": m.group(1)})
        elif m:
            tok["errors"].append(f":{m.group(1)} only works on its own; write |limit={m.group(1)} instead")
        elif "?" in head:
            tok["errors"].append("the ? has to come last")
        else:
            tok["errors"].append(f'"{head.lstrip(":")}" isn\'t a modifier. Write modifiers as {{{name}|name=value}}')
    for chunk in chunks:
        if chunk == "":
            tok["errors"].append("there is an empty modifier between two | separators")
            continue
        eq = chunk.find("=")
        key = chunk if eq == -1 else chunk[:eq]
        if not re.match(r"^\w+$", key):
            tok["errors"].append(f'"{chunk}" is not a valid modifier')
            continue
        tok["modifiers"].append({"name": key, "value": None if eq == -1 else chunk[eq + 1:]})
    return tok


def _find_token_end(text, start, opaque):
    in_value, closers, i = False, 0, start
    while i < len(text):
        ch = text[i]
        if in_value:
            if ch == "\\":
                i += 2
                continue
            if ch == "/":
                closers += 1
                if closers == 2:
                    in_value = False
            i += 1
            continue
        if ch == "}":
            return i
        if ch == "{":
            return -1
        if opaque and ch == "/" and i > 0 and text[i - 1] == "=":
            in_value, closers = True, 0
        i += 1
    return -1


def scan(pattern):
    text, toks, i = pattern or "", [], 0
    while i < len(text):
        o = text.find("{", i)
        if o == -1:
            break
        rest = text[o:]
        cm = re.match(r"^\{@([^|?}]*)", rest)
        nm = cm or re.match(r"^\{(\w+)", rest)
        if not nm:
            i = o + 1
            continue
        bs = o + len(nm.group(0))
        end = _find_token_end(text, bs, True)
        if end == -1:
            end = _find_token_end(text, bs, False)
        if end == -1:
            i = o + 1
            continue
        toks.append(_parse_token("custom_field" if cm else nm.group(1), text[bs:end], o, text[o:end + 1],
                                 cm.group(1).strip() if cm else None))
        i = end + 1
    return toks


def _mod(tok, name):
    for m in tok["modifiers"]:
        if m["name"] == name:
            return m["value"]
    return None


def problems(pattern):
    """Messages for anything in a pattern that would rename wrongly (shown in Settings; such a pattern renames nothing)."""
    out = []
    for t in scan(pattern):
        for e in t["errors"]:
            out.append(f'{t["raw"]}: {e}')
        if t["name"] not in TOKENS:
            out.append(f'{t["raw"]}: there is no token {{{t["name"]}}}')
            continue
        for m in t["modifiers"]:
            n, v = m["name"], m["value"]
            if n not in ALL_MODS:
                out.append(f'{t["raw"]}: there is no modifier "{n}"')
            elif n in ("limit", "gender", "disambiguate") and LIST_KINDS.get(t["name"]) is None:
                if n != "limit":
                    out.append(f'{t["raw"]}: {n} only works on the performer tokens')
            elif n == "gender" and LIST_KINDS.get(t["name"]) != "performer":
                out.append(f'{t["raw"]}: gender only works on the performer tokens')
            elif n == "disambiguate" and LIST_KINDS.get(t["name"]) != "performer":
                out.append(f'{t["raw"]}: disambiguate only works on the performer tokens')
            elif n == "limit" and not re.match(r"^\d+$", str(v or "").strip()):
                out.append(f'{t["raw"]}: limit needs a whole number, as in {{performers|limit=2}}')
            elif n == "gender":
                bad = [g for g in str(v or "").split(",") if g.strip() and
                       GENDER_ALIASES.get(g.strip().lower(), g.strip().lower()) not in GENDER_VALUES]
                if bad or not str(v or "").strip():
                    out.append(f'{t["raw"]}: use one or more of: {", ".join(GENDER_VALUES)}')
            elif n == "regex":
                _, err = _regex_check(v)
                if err:
                    out.append(f'{t["raw"]}: {err}')
            elif n == "from" and t["name"] not in ("stash_id", "custom_field"):
                out.append(f'{t["raw"]}: from= only works on {{stash_id}} and {{@Field}}')
            elif n in VALUE_MODS and v is not None:
                out.append(f'{t["raw"]}: {n} takes no value')
    cur = [t for t in scan(pattern) if t["name"] == "current"]
    if cur and not _current_alone(pattern):
        out.append("{current} has to be the whole pattern")
    return out


def _current_alone(pattern):
    toks = scan(pattern)
    lit, last = "", 0
    for t in toks:
        lit += pattern[last:t["index"]]
        last = t["index"] + len(t["raw"])
    lit += pattern[last:]
    return len(toks) == 1 and toks[0]["name"] == "current" and lit.strip() == ""


def _keeps_current(pattern):
    return _current_alone(pattern) and not scan(pattern)[0]["modifiers"]


def folder_mode(p):
    raw = (p or "").strip()
    if not raw:
        return "blank"
    if re.match(r"^[\\/]+$", raw):
        return "root"
    return "keep" if _keeps_current(raw) else "render"


def filename_mode(p):
    raw = (p or "").strip()
    if not raw:
        return "blank"
    return "keep" if _keeps_current(raw) else "render"


# ------------------------------------------------------------------ token values --

class _List:
    def __init__(self, entities, delimiter, source_count=None):
        self.entities, self.delimiter = entities, delimiter
        self.source_count = len(entities) if source_count is None else source_count


class _StashId:
    def __init__(self, ids, default_endpoint, boxes):
        self.ids, self.default, self.boxes = ids, default_endpoint, boxes


class _Custom:
    def __init__(self, fields, studio_fields):
        self.fields, self.studio_fields = fields or {}, studio_fields or {}


def _stash_endpoint(tok, value):
    req = (_mod(tok, "from") or "").strip()
    if req:
        if "://" in req:
            return req
        hit = [b for b in value.boxes or [] if str(b.get("name") or "").strip().lower() == req.lower()]
        return hit[0].get("endpoint") or "" if hit else ""
    if value.default:
        return value.default
    if value.boxes and len(value.boxes) == 1:
        return value.boxes[0].get("endpoint") or ""
    return ""


def _custom_text(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return _num_text(v)
    return str(v)


_SLASH_OK = {"studio_hierarchy", "current"}


def _resan(text, tok):
    return text if tok["name"] in _SLASH_OK else clean_value(text)


def render_value(value, tok):
    """-> (text, filtered_empty)"""
    if isinstance(value, _List):
        pairs = [(e, clean_value(e.get("name"))) for e in value.entities]
        for m in tok["modifiers"]:
            n, v = m["name"], m["value"]
            if n == "limit":
                if re.match(r"^\d+$", str(v or "").strip()):
                    pairs = pairs[:int(str(v).strip())]
            elif n == "gender":
                want = [GENDER_ALIASES.get(g.strip().lower(), g.strip().lower()) for g in str(v or "").split(",") if g.strip()]
                if want and all(w in GENDER_VALUES for w in want):
                    pairs = [p for p in pairs if (p[0].get("gender") or "unknown") in want]
            elif n == "disambiguate":
                pairs = [(e, f"{nm} ({str(e.get('disambiguation') or '').strip()})"
                          if str(e.get("disambiguation") or "").strip() else nm) for e, nm in pairs]
            elif n in VALUE_MODS or n == "regex":
                pairs = [(e, _apply_value_mod(n, v, nm)) for e, nm in pairs]
                pairs = [p for p in pairs if p[1].strip() != ""]
        text = value.delimiter.join(x for x in (_resan(nm, tok) for _, nm in pairs) if x != "")
        return text, text == "" and value.source_count > 0
    if isinstance(value, _StashId):
        ep = _stash_endpoint(tok, value)
        hit = [s for s in value.ids if ep and s.get("endpoint") == ep]
        sid = hit[0].get("stash_id") or "" if hit else ""
        return _resan(_value_mods(clean_value(sid), tok), tok), False
    if isinstance(value, _Custom):
        f = value.studio_fields if (_mod(tok, "from") or "").strip().lower() == "studio" else value.fields
        source = clean_value(_custom_text(f.get(tok["arg"])))
    else:
        source = str(value)
    text = _resan(_value_mods(source, tok), tok)
    return text, text == "" and source != ""


def _value_mods(text, tok):
    for m in tok["modifiers"]:
        if m["name"] in VALUE_MODS or m["name"] == "regex":
            text = _apply_value_mod(m["name"], m["value"], text)
    return text


def _cmp_key_name(e):
    return _js_lower(e.get("name"))


def sort_performers(performers, sort_by):
    crit = [c for c in str(sort_by or "").replace(" ", "").split(",") if c in ("favorite", "rating")]
    if "name" not in crit:
        crit.append("name")

    def key(p):
        k = []
        for c in crit:
            if c == "favorite":
                k.append(0 if p.get("favorite") else 1)
            elif c == "rating":
                r = p.get("rating100")
                k.append((1, 0) if r is None else (0, -r))
            else:
                k.append(_js_lower(p.get("name")))
        k.append(str(p.get("id")))
        return k
    return sorted(performers or [], key=key)


def _resolution(w, h):
    if not w or not h:
        return ""
    n = h if w > h else w
    for limit, label in ((6144, "HUGE"), (3840, "8K"), (3584, "7K"), (3000, "6K"), (2560, "5K"), (1920, "4K"),
                         (1440, "1440p"), (1080, "1080p"), (720, "720p"), (540, "540p"), (480, "480p"),
                         (360, "360p"), (240, "240p"), (144, "144p")):
        if n >= limit:
            return label
    return ""


def _num_text(x):
    """A number the way JavaScript prints it (30 -> "30", 23.98 -> "23.98")."""
    if float(x).is_integer():
        return str(int(x))
    return repr(float(x))


def _fp(file, kind):
    for f in file.get("fingerprints") or []:
        if f.get("type") == kind:
            return f.get("value") or ""
    return ""


def studio_chain(studio):
    chain, cur, depth = [], studio, 0
    while cur and depth < 5:
        chain.insert(0, cur)
        cur = cur.get("parent_studio")
        depth += 1
    return chain


def build_tokens(scene, file, cfg, boxes):
    chain = studio_chain(scene.get("studio"))
    names = [s.get("name") or "" for s in chain]
    date = scene.get("date") or ""
    y, mo, d = re.match(r"^(\d{4})", date), re.match(r"^(\d{4})-(\d{2})", date), re.match(r"^(\d{4})-(\d{2})-(\d{2})", date)
    perf = [dict(p, gender=GENDERS.get(str(p.get("gender") or "").upper())) for p in scene.get("performers") or []]
    perf = sort_performers(perf, cfg.get("filesSort"))
    tags = sorted(scene.get("tags") or [], key=lambda t: (_js_lower(t.get("sort_name") or t.get("name")), str(t.get("id"))))
    title_l = (scene.get("title") or "").lower()
    groups = sorted([g for g in scene.get("groups") or [] if g and g.get("group")],
                    key=lambda g: (int(g["group"]["id"]) if str(g["group"]["id"]).isdigit() else 0, str(g["group"]["id"])))
    grp = groups[0] if groups else None
    gname = grp["group"].get("name") or "" if grp else ""
    pd, td = cfg.get("filesPerformerDelimiter") or ", ", cfg.get("filesTagDelimiter") or ", "
    w, h = file.get("width"), file.get("height")
    fr = file.get("frame_rate")
    fps = math.floor(fr * 100 + 0.5) / 100 if fr else None
    br = file.get("bit_rate")
    return {
        "studio": clean_value(names[-1] if names else ""),
        "studio_root": clean_value(names[0] if names else ""),
        "studio_hierarchy": "/".join(clean_value(n) for n in names),
        "performers": _List(perf, pd),
        "performers_not_in_title": _List([p for p in perf if (p.get("name") or "").lower() not in title_l], pd, len(perf)),
        "tags": _List(tags, td),
        "title": clean_value(scene.get("title")),
        "code": clean_value(scene.get("code")),
        "director": clean_value(scene.get("director")),
        "date": clean_value(date),
        "date_year": y.group(1) if y else "",
        "date_month": mo.group(2) if mo else "",
        "date_day": d.group(3) if d else "",
        "rating": "" if scene.get("rating100") is None else f"{scene['rating100'] / 10:.1f}",
        "stash_id": _StashId(scene.get("stash_ids") or [], cfg.get("filesStashBox") or "", boxes),
        "custom_field": _Custom(scene.get("custom_fields"), (scene.get("studio") or {}).get("custom_fields")),
        "group": clean_value(gname),
        "group_not_in_title": _List([{"id": grp["group"]["id"], "name": gname}]
                                    if gname and gname.lower() not in title_l else [], "", 1 if grp else 0),
        "group_idx": "" if not grp or grp.get("scene_index") is None else str(grp["scene_index"]),
        "current": "",
        "resolution": clean_value(_resolution(w, h)),
        "width": str(w) if w else "",
        "height": str(h) if h else "",
        "orientation": "" if not w or not h else "Landscape" if w > h else "Portrait" if w < h else "Square",
        "video_codec": clean_value(file.get("video_codec")),
        "audio_codec": clean_value(file.get("audio_codec")),
        "bitrate": f"{br / 1e6:.2f}Mbps" if br else "",
        "fps": _num_text(fps) + "fps" if fps is not None else "",
        "phash": clean_value(_fp(file, "phash")),
        "oshash": clean_value(_fp(file, "oshash")),
    }


def _has_data(value, tok):
    if isinstance(value, _List):
        return value.source_count > 0
    if isinstance(value, _StashId):
        ep = _stash_endpoint(tok, value)
        return any(s.get("endpoint") == ep and s.get("stash_id") for s in value.ids) if ep else False
    if isinstance(value, _Custom):
        f = value.studio_fields if (_mod(tok, "from") or "").strip().lower() == "studio" else value.fields
        return _custom_text(f.get(tok["arg"])) != ""
    return value != ""


def missing(patterns, tokens):
    out = []
    for p in patterns:
        for t in scan(p):
            if t["optional"] or t["name"] == "current" or t["name"] not in tokens:
                continue
            if not _has_data(tokens[t["name"]], t):
                label = "@" + t["arg"] if t["name"] == "custom_field" else t["name"]
                if label not in out:
                    out.append(label)
    return out


# ------------------------------------------------------------------ rendering --

def _split_top(text, sep):
    parts, cur, depth = [], "", 0
    for ch in text:
        if ch == "{":
            depth += 1
        elif ch == "}" and depth > 0:
            depth -= 1
        if ch == sep and depth == 0:
            parts.append(cur)
            cur = ""
            continue
        cur += ch
    parts.append(cur)
    return parts


def _parts(text):
    out, last = [], 0
    for t in scan(text):
        if t["index"] > last:
            out.append({"literal": text[last:t["index"]]})
        out.append(t)
        last = t["index"] + len(t["raw"])
    if last < len(text):
        out.append({"literal": text[last:]})
    return out


def _render_parts(parts, tokens):
    output, opt, nonempty = "", 0, 0
    for p in parts:
        if "literal" in p:
            output += p["literal"]
            continue
        if p["errors"] or p["name"] not in tokens:
            output += p["raw"]
            continue
        text, filtered = render_value(tokens[p["name"]], p)
        if p["optional"]:
            opt += 1
            if text != "":
                nonempty += 1
        elif filtered:
            opt += 1
        output += text
    return output, opt, nonempty


def render(pattern, tokens):
    text, out, i = pattern or "", "", 0
    while i < len(text):
        o = text.find("<", i)
        c = text.find(">", o + 1) if o != -1 else -1
        if o == -1 or c == -1:
            out += _render_parts(_parts(text[i:]), tokens)[0]
            break
        if o > i:
            out += _render_parts(_parts(text[i:o]), tokens)[0]
        for alt in _split_top(text[o + 1:c], "|"):
            o2, opt, ne = _render_parts(_parts(alt), tokens)
            if not (opt > 0 and ne == 0):
                out += o2
                break
        i = c + 1
    return out


def join_path(root, folder):
    raw = root or ""
    win = "\\" in raw
    sep = "\\" if win else "/"
    r = re.sub(r"[\\/]+$", "", raw)
    f = re.sub(r"^[\\/]+|[\\/]+$", "", folder or "")
    if win:
        f = f.replace("/", "\\")
    return r + sep + f if f else r


def _cmp_path(p):
    return re.sub(r"/+$", "", (p or "").replace("\\", "/"))


def split_path(path):
    p = path or ""
    i = max(p.rfind("/"), p.rfind("\\"))
    return ("", p) if i == -1 else (p[:i], p[i + 1:])


def _ext(name):
    i = (name or "").rfind(".")
    return "" if i == -1 else name[i:]


def _stem(name):
    return name[:len(name) - len(_ext(name))]


def plan_scene(scene, cfg, boxes=None):
    """-> {status: ok|skipped|error, reason, message, files: [{fileId, from, folder, basename, to, unchanged}]}"""
    sid = str(scene.get("id"))
    base = {"sceneId": sid, "files": []}
    if cfg.get("filesOnlyOrganized") and not scene.get("organized"):
        return dict(base, status="skipped", reason="not_organized", message="not organized")
    files = scene.get("files") or []
    if not files:
        return dict(base, status="skipped", reason="no_files", message="no files")
    fp, np_ = cfg.get("filesFolderPattern") or "", cfg.get("filesFilenamePattern") or ""
    probs = problems(fp) + problems(np_)
    if probs:
        return dict(base, status="error", reason="invalid_pattern", message="; ".join(probs))
    fm, nm = folder_mode(fp), filename_mode(np_)
    if fm == "blank" or nm == "blank":
        return dict(base, status="error", reason="blank_pattern",
                    message="a blank pattern does nothing. Use {current} to keep the " + ("folder" if fm == "blank" else "name"))
    if fm == "keep" and nm == "keep":
        return dict(base, status="skipped", reason="nothing_to_change", message="both patterns are {current}")
    root = cfg.get("filesRoot") or ""
    if fm != "keep" and not root:
        return dict(base, status="error", reason="no_library_root", message="no library folder set in Settings › Files")
    opts = {"spaceReplacement": "" if nm == "keep" else cfg.get("filesSpaceReplacement") or "",
            "maxSegmentLength": cfg.get("filesMaxLength") or 255}
    per = []
    for f in files:
        tokens = build_tokens(scene, f, cfg, boxes)
        miss = missing([fp, np_], tokens)
        if miss:
            return dict(base, status="error", reason="missing_data", missing=miss,
                        message="no " + ", ".join("{" + m + "}" for m in miss))
        cur_folder, cur_base = split_path(f.get("path"))
        ftok = dict(tokens, current=cur_folder)
        ntok = dict(tokens, current=_stem(cur_base))
        folder = "/".join(_segment(s, opts) for s in re.split(r"[\\/]", render(fp, ftok)) if s)
        rendered = render(np_, ntok)
        stem = _segment(rendered, opts)
        if nm == "render":
            if _segment_raw(rendered, opts) == "":
                return dict(base, status="error", reason="empty_filename",
                            message="the file name came out empty: every token is optional or has no data")
            probe = dict(ntok, **{k: "" for k in FILE_TECH_TOKENS})
            if _segment_raw(render(np_, probe), opts) == "":
                return dict(base, status="error", reason="no_identifying_metadata",
                            message="the file name only has file properties like resolution. Add a token such as {title}")
        if nm == "keep":
            stem = _stem(cur_base)
        elif _current_alone(np_):
            again = _segment(render(np_, dict(tokens, current=stem)), opts)
            if again != stem:
                return dict(base, status="error", reason="unstable_pattern",
                            message=f"renaming to {stem} would rename again to {again} next time")
        if fm == "render" and not folder:
            return dict(base, status="error", reason="empty_folder",
                        message="the folder came out empty. Use {current} to keep the folder, or / for the library folder")
        target = cur_folder if fm == "keep" else join_path(root, folder)
        per.append({"file": f, "cur_folder": cur_folder, "cur_base": cur_base, "folder": target, "stem": stem,
                    "group_ext": _ext(cur_base) if nm == "keep" else ""})
    groups, order = {}, []
    for e in per:
        k = (e["folder"], e["stem"], e["group_ext"])
        if k not in groups:
            groups[k] = []
            order.append(k)
        groups[k].append(e)
    out = {}
    for k in order:
        for i, e in enumerate(groups[k]):
            stem = e["stem"] if i == 0 else f'{e["stem"]} ({i + 1})'
            basename = stem + _ext(e["cur_base"])
            sep = "\\" if "\\" in e["folder"] else "/"
            to = e["folder"].rstrip("\\/") + sep + basename if e["folder"] else basename
            out[str(e["file"]["id"])] = {
                "fileId": str(e["file"]["id"]), "from": e["file"].get("path") or "", "folder": e["folder"],
                "basename": basename, "to": to,
                "unchanged": _cmp_path(e["cur_folder"]) == _cmp_path(e["folder"]) and e["cur_base"] == basename,
            }
    return dict(base, status="ok", files=[out[str(f["id"])] for f in files])
