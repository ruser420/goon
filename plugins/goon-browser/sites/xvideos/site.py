"""
site.py for xvideos.com - follows the Goon Browser contract (see sitekit.py).

How a search is built
---------------------
Everything typed (keywords, performers, tags) goes into one site search:
    /?k=<words>&sort=<sort>&p=<page-1>
xvideos' search already matches performer names and tags, and its performer
pages load videos through a separate request that often returns nothing,
so one combined search is the most reliable.

Video pages
-----------
    /video.<id>/<slug>   - any slug works, e.g. /video.<id>/_ redirects to the real one
    performers: <li class="model"> links (models / pornstars)
    tags:       <a class="is-keyword"> links (user keywords - noisy, so suggested only)
    JSON-LD:    title, upload date, duration, thumbnail
Search results carry a real preview clip (data-pvv .../preview.mp4) - played on hover.

Checked 2026-12-07.
"""
import html
import json
import re
import string

BASE = "https://www.xvideos.com"

INFO = {
    "name": "XVideos",
    "domains": ["xvideos.com"],
    "needs_login": False,   # switched on once the login is added
    "search_fields": ["keywords", "performers", "tags"],
    # the page's Gay / Trans boxes pick xvideos' section: /?k=..&typef=gay|shemale (checked 2026-12-14)
    "orientations": ["straight", "gay", "trans"],
    "sorts": [
        {"value": "rating", "label": "Top Rated"},
        {"value": "views", "label": "Most Viewed"},
        {"value": "uploaddate", "label": "Newest"},
        {"value": "length", "label": "Duration"},
        {"value": "relevance", "label": "Relevance"},
    ],
}

# xvideos only has user keywords (no curated categories).
#   "suggest" = show them as click-to-add suggestions (nothing applied automatically)
#   "apply"   = apply them all as tags
KEYWORD_TAGS = "apply"


# ------------------------------------------------------------------ login --

def login(session, username, password, log):
    raise RuntimeError("xvideos login not set up yet")


def is_logged_in(session, log):
    return True


# ---------------------------------------------------------------- helpers --

def _text(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment or "")).strip()


def _minutes_text_to_seconds(t):
    """'9 min', '45 sec', '1 h 2 min' -> seconds"""
    t = (t or "").lower()
    total = 0
    for num, unit in re.findall(r"(\d+)\s*(h|min|sec|s)\b", t):
        n = int(num)
        total += n * 3600 if unit == "h" else n * 60 if unit == "min" else n
    return total or None


def _views(t):
    m = re.search(r"([\d.]+)\s*([kKmM]?)", t or "")
    if not m:
        return None
    n = float(m.group(1))
    return int(n * {"k": 1_000, "m": 1_000_000}.get(m.group(2).lower(), 1))


def _video_url(eid):
    # any slug works; the site redirects to the real one
    return f"{BASE}/video.{eid}/_"


def _parse_listing(page):
    # a result block: <div ... thumb-block ...> with id="video_.." / data-eid in ANY order
    # (Top Rated pages put class before id - the old pattern found nothing there)
    starts = [m.start() for m in re.finditer(r'<div\b(?=[^>]*\bthumb-block\b)(?=[^>]*(?:id="video_|data-eid=))[^>]*>', page)]
    results = []
    for i, pos in enumerate(starts):
        card = page[pos:starts[i + 1] if i + 1 < len(starts) else pos + 5000]
        eid = re.search(r'data-eid="([a-z0-9]+)"', card)
        title = re.search(r'<p class="title"><a href="([^"]+)"[^>]*title="([^"]*)"', card)
        if not eid or not title:
            continue
        href = html.unescape(title.group(1))
        url = BASE + href if href.startswith("/video.") else _video_url(eid.group(1))
        thumb = re.search(r'data-src="([^"]+)"', card)
        prev = re.search(r'data-pvv="([^"]+)"', card)
        q = re.search(r'class="video-hd-mark">(.*?)</span>', card)
        dur = re.search(r'<p class="metadata">.*?class="duration">(.*?)</span>', card, re.S)
        up = re.search(r'<span class="name">(.*?)</span>', card)
        views = re.search(r'</span>\s*([\d.]+[kKmM]?)\s*<span class="sprfluous">Views', card)
        dtext = _text(dur.group(1)) if dur else None
        results.append({
            "url": url,
            "key": f"/video.{eid.group(1)}",
            "title": _text(title.group(2)),
            "thumbnail": thumb.group(1) if thumb else None,
            "preview_video": prev.group(1) if prev else None,
            "duration_text": dtext,
            "duration": _minutes_text_to_seconds(dtext),
            "rating": None,
            "views": _views(views.group(1)) if views else None,
            "quality": _text(q.group(1)) if q else None,
            "uploader": _text(up.group(1)) if up else None,
            "extra": {},
        })
    return results


def _title_links(page):
    """Last resort when no thumb blocks are found: every /video.<id>/ title link on the page."""
    out, seen = [], set()
    for m in re.finditer(r'<a href="(/video\.([a-z0-9]+)/[^"]*)"[^>]*title="([^"]+)"', page):
        if m.group(2) in seen:
            continue
        seen.add(m.group(2))
        out.append({"url": BASE + html.unescape(m.group(1)), "key": f"/video.{m.group(2)}",
                    "title": _text(m.group(3)), "thumbnail": None, "duration": None,
                    "duration_text": None, "rating": None, "views": None, "quality": None,
                    "uploader": None, "extra": {}})
    return out


# ----------------------------------------------------------------- search --

TYPEF = {"gay": "gay", "trans": "shemale"}   # straight = no typef


def search(session, keywords, performers, tags, sort, page, log, orientation=""):
    sort = sort if sort in {s["value"] for s in INFO["sorts"]} else INFO["sorts"][0]["value"]
    words = " ".join([keywords] + performers + tags).strip()
    if not words:
        return {"results": [], "has_more": False, "notes": ["Type keywords, performers or tags to search."]}

    params = {"k": words, "sort": sort}
    if TYPEF.get(orientation):
        params["typef"] = TYPEF[orientation]
    if page > 1:
        params["p"] = page - 1          # xvideos pages start at 0
    r = session.get(BASE + "/", params=params, timeout=30)
    page_html = r.text
    results = _parse_listing(page_html) or _title_links(page_html)
    if not results and log:
        log.warning(f"xvideos: no result blocks found on {r.url} ({len(page_html)} chars) - the page layout may have changed")
    # next page exists if the pagination links to p=<this page's index + 1>
    has_more = bool(re.search(r'[?&;]p=%d\b' % page, page_html))
    notes = []
    if performers:
        notes.append("xvideos: performers are searched as keywords (its performer pages don't list videos reliably).")
    return {"results": results, "has_more": has_more, "notes": notes}


# ------------------------------------------------------------------- home --

HOME_PATH = {"gay": "/gay", "trans": "/trans"}


def _adult_part(page_html, log):
    """The front page can open with a "Soft content" block before the "Adult content" one:
    keep only the adult part (the whole page when there is no such heading)."""
    adult = re.search(r">\s*Adult\s+content\s*<", page_html, re.I)
    soft = re.search(r">\s*Soft\s+content\s*<", page_html, re.I)
    if adult:
        part = page_html[adult.end():]
        later_soft = re.search(r">\s*Soft\s+content\s*<", part, re.I)
        return part[:later_soft.start()] if later_soft else part
    if soft:
        log.warning("xvideos: 'Soft content' heading found but no 'Adult content' one - showing the whole page")
    return page_html


def home(session, page, log, orientation=""):
    """xvideos' front page (changes daily); more pages are /new/<n> (/gay/<n>, /trans/<n>)."""
    root = HOME_PATH.get(orientation, "")
    url = BASE + (root or "/") if page <= 1 else f"{BASE}{root or ''}/new/{page - 1}" if not root else f"{BASE}{root}/{page - 1}"
    page_html = session.get(url, timeout=30).text
    results = _parse_listing(_adult_part(page_html, log))
    nxt = f"/new/{page}" if not root else f"{root}/{page}"
    return {"results": results, "has_more": bool(results) and nxt in page_html,
            "notes": ["xvideos front page (type keywords to search)."] if page <= 1 else []}


# ---------------------------------------------------------------- similar --

def similar(session, url, log):
    """The related videos xvideos shows under a video: a JS array `video_related=[...]`
    on the video page (falls back to any thumb blocks on the page)."""
    page = session.get(url, timeout=30).text
    own = re.search(r"/video\.([a-z0-9]+)", url)
    results = []
    m = re.search(r"video_related\s*=\s*(\[.*?\]);", page, re.S)
    if m:
        try:
            items = json.loads(m.group(1))
        except ValueError:
            items = []
        for it in items if isinstance(items, list) else []:
            eid = str(it.get("eid") or "")
            if not eid or (own and eid == own.group(1)):
                continue
            href = str(it.get("u") or "")
            thumb = it.get("i") or it.get("il")
            dtext = _text(str(it.get("d") or "")) or None
            results.append({
                "url": BASE + href if href.startswith("/video.") else _video_url(eid),
                "key": f"/video.{eid}",
                "title": html.unescape(str(it.get("tf") or it.get("t") or "")).strip(),
                "thumbnail": thumb,
                "preview_video": re.sub(r"/[^/]*\.jpg$", "/preview.mp4", thumb) if thumb and "/thumbs" in thumb else None,
                "duration_text": dtext,
                "duration": _minutes_text_to_seconds(dtext),
                "rating": None,
                "views": _views(str(it.get("n") or "")),
                "quality": None,
                "uploader": html.unescape(str(it.get("pn") or "")).strip() or None,
                "extra": {},
            })
    if not results:
        results = [r for r in _parse_listing(page) if not own or r["key"] != f"/video.{own.group(1)}"]
    notes = [] if results else ["xvideos showed no related videos for this one."]
    return {"results": results, "has_more": False, "notes": notes}


# ---------------------------------------------------------------- details --

def details(session, url, log):
    r = session.get(url, timeout=30)
    page = r.text

    video = {}
    for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        if isinstance(data, dict) and data.get("@type") == "VideoObject":
            video = data
            break

    title = html.unescape(video.get("name") or "").strip() or None
    if not video and not title:
        # no video on the page the SERVER got: removed, or not shown in the server's country
        # (xvideos answers by the IP that asks - a VPN in your own browser doesn't change it)
        raise RuntimeError(f"xvideos showed no video at this address to your Stash server (HTTP {r.status_code}) - "
                           "it may be removed, or only shown in some countries")

    performers = []
    for raw in re.findall(r'<li class="model">\s*<a[^>]*>.*?<span class="name">(.*?)</span>', page, re.S):
        n = _text(raw)
        if n and n not in performers:
            performers.append(n)

    keyword_tags = []
    for raw in re.findall(r'<a[^>]+class="is-keyword[^"]*"[^>]*>(.*?)</a>', page, re.S):
        t = string.capwords(_text(raw).replace("-", " "))
        if t and t not in keyword_tags and t.lower() not in {p.lower() for p in performers}:
            keyword_tags.append(t)
    tags, suggested = (keyword_tags, []) if KEYWORD_TAGS == "apply" else ([], keyword_tags)

    desc = html.unescape(video.get("description") or "").strip()
    if desc == (title or ""):
        desc = None   # usually just a copy of the title

    thumb = video.get("thumbnailUrl")
    if isinstance(thumb, list):
        thumb = thumb[0] if thumb else None
    preview = re.sub(r"/xv_\d+_t\.jpg$", "/preview.mp4", thumb) if thumb and re.search(r"/xv_\d+_t\.jpg$", thumb) else None

    m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", video.get("duration") or "")
    seconds = (int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)) if m else 0
    duration_text = None
    if seconds:
        hh, rest = divmod(seconds, 3600)
        mm, ss = divmod(rest, 60)
        duration_text = f"{hh}:{mm:02d}:{ss:02d}" if hh else f"{mm}:{ss:02d}"

    up = re.search(r'<li class="main-uploader">.*?<span class="name">(?:<span[^>]*></span>)?(.*?)</span>', page, re.S)
    extra = {"Uploader": re.sub(r"\s+", " ", _text(up.group(1)))} if up else {}

    vid = re.search(r"/video\.([a-z0-9]+)", url)
    return {
        "key": f"/video.{vid.group(1)}" if vid else None,
        "title": title,
        "performers": performers,
        "tags": tags,
        "suggested_tags": suggested,
        "description": desc,
        "date": (video.get("uploadDate") or "")[:10] or None,
        "thumbnail": thumb,
        "preview_video": preview,
        "duration": seconds or None,
        "duration_text": duration_text,
        "extra": extra,
    }
