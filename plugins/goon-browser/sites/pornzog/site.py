"""
site.py for pornzog.com - follows the Goon Browser contract (see sitekit.py).

pornzog is a search engine over partner tube sites (upornia, txxx, keporn, fuxxx, ...).
Every result has its own pornzog page, /video/<id>/<slug>/, which plays the partner's
video in an iframe; that page is what a card links to and what gets downloaded
(the yt-dlp fix in yt-dlp-fixes/ reads the iframe and asks the partner for the file).

How a search is built
---------------------
Everything typed (keywords, performers, tags) goes into one site search:
    /search/?s=<words>&o=<sort>&page=<page>
Sorts: relevance, rated, viewed, recent, longest. The page count is in
<div class="paginator" data-page=".." data-max="..">.

Search results (li > div.thumb-video)
-------------------------------------
    a.thumb-video-link href      partner link (or /video/.. when shown on pornzog)
    a.report-button href         /feedback/?ref=https://pornzog.com/video/<id>/<slug>/  <- always there
    img data-original            thumbnail
    div.duration / div.hd        length, "hd"
    span.text-rating-blue        rating "100%"
    a.title > span               title
    p.tags > a                   the video's tags

Video pages
-----------
    og:title, og:image, og:video:duration (sec), og:video:release_date
    p.date-added > a             partner name ("from UPornia")
    ul.models-list > li > a      performers
    ul.tags-list > li > a        tags (user keywords, lower case - a bit noisy)
    <iframe src="https://<partner>//embed/<pid>/">  the partner's player

Partner data (every partner runs the same tube software as txxx/upornia)
------------------------------------------------------------------------
    https://<partner>/api/json/video/86400/<pid // 1e6 * 1e6>/<pid // 1000 * 1000>/<pid>.json
    video.pv              hover clip, "host/path/<pid>_tr.mp4" (no scheme)
    video.models{}.title  performers
    video.categories{}    curated categories -> tags ("HD" skipped)
    video.channel.title   channel / studio (shown under Channel)

Checked 2026-12-14.
"""
import html
import re
import string
import time
from urllib.parse import urljoin, urlparse

BASE = "https://pornzog.com"

INFO = {
    "name": "PornZog",
    "domains": ["pornzog.com"],
    "needs_login": False,
    "details_limit": 2,     # pornzog drops connections when many video pages load at once
    "search_fields": ["keywords", "performers", "tags"],
    "sorts": [
        {"value": "rated", "label": "Top Rated"},
        {"value": "viewed", "label": "Most Viewed"},
        {"value": "recent", "label": "Newest"},
        {"value": "longest", "label": "Duration"},
        {"value": "relevance", "label": "Relevance"},
    ],
}

# pornzog only has user keywords (no curated categories).
#   "suggest" = show them as click-to-add suggestions (nothing applied automatically)
#   "apply"   = apply them all as tags (same as XVideos)
KEYWORD_TAGS = "apply"
# keywords that say nothing about the video
SKIP_KEYWORDS = {"hd", "porn", "sex", "xxx", "video", "videos", "free"}


# ------------------------------------------------------------------ login --

def login(session, username, password, log):
    raise RuntimeError("pornzog needs no login")


def is_logged_in(session, log):
    return True


# ---------------------------------------------------------------- helpers --

def _get(session, url, log=None, **kw):
    """GET with 3 tries: pornzog sometimes cuts the connection (SSL EOF / reset) under load."""
    kw.setdefault("timeout", 30)
    for attempt in range(3):
        try:
            r = session.get(url, **kw)
            if r.status_code in (429, 502, 503, 504) and attempt < 2:
                raise IOError(f"HTTP {r.status_code}")
            return r
        except Exception as e:
            if attempt == 2:
                raise
            if log:
                log.info(f"pornzog: retrying {url} ({e.__class__.__name__})")
            time.sleep(1.5 * (attempt + 1))


def _text(fragment):
    return re.sub(r"\s+", " ", html.unescape(html.unescape(re.sub(r"<[^>]+>", "", fragment or "")))).strip()


def _seconds(t):
    """'08:00' / '1:02:03' -> seconds"""
    parts = [int(x) for x in re.findall(r"\d+", t or "")]
    if not parts or len(parts) > 3:
        return None
    total = 0
    for p in parts:
        total = total * 60 + p
    return total or None


def _duration_text(seconds):
    if not seconds:
        return None
    hh, rest = divmod(int(seconds), 3600)
    mm, ss = divmod(rest, 60)
    return f"{hh}:{mm:02d}:{ss:02d}" if hh else f"{mm}:{ss:02d}"


def _keywords(raw_list, performers=()):
    skip = {p.lower() for p in performers}
    out = []
    for raw in raw_list:
        t = _text(raw)
        if not t or t.lower() in SKIP_KEYWORDS or t.lower() in skip:
            continue
        t = string.capwords(t)
        if t not in out:
            out.append(t)
    return out


def _video_key(url):
    m = re.search(r"/video/(\d+)", url or "")
    return f"/video/{m.group(1)}/" if m else None


def _host_name(netloc):
    return re.sub(r"^www\.", "", netloc or "")


def _parse_listing(page):
    starts = [m.start() for m in re.finditer(r'<div class="thumb-video\b', page)]
    results = []
    for i, pos in enumerate(starts):
        card = page[pos:starts[i + 1] if i + 1 < len(starts) else pos + 6000]
        link = re.search(r'<a class="thumb-video-link[^"]*" href="([^"]+)"', card)
        ref = re.search(r'/feedback/\?ref=(https?://(?:www\.)?pornzog\.com/video/\d+/[^"/]*/?)', card)
        if ref:
            url = html.unescape(ref.group(1))
        elif link and "/video/" in link.group(1) and "pornzog.com" in urljoin(BASE, link.group(1)):
            url = urljoin(BASE, html.unescape(link.group(1)))
        else:
            continue
        key = _video_key(url)
        if not key:
            continue
        title = re.search(r'<a class="title"[^>]*>\s*<span>(.*?)</span>', card, re.S)
        alt = re.search(r'<img class="thumb"[^>]*alt="([^"]*)"', card)
        thumb = re.search(r'data-original="([^"]+)"', card)
        dur = re.search(r'<div class="duration">([^<]+)</div>', card)
        rating = re.search(r'text-rating-blue">\s*(\d+)%', card)
        tags_block = re.search(r'<p class="tags">(.*?)</p>', card, re.S)
        partner = ""
        if link:
            host = _host_name(urlparse(urljoin(BASE, link.group(1))).netloc)
            if host and host != "pornzog.com":
                partner = host
        dtext = dur.group(1).strip() if dur else None
        extra = {}
        if partner:
            extra["From"] = partner
        tags = _keywords(re.findall(r"<a[^>]*>(.*?)</a>", tags_block.group(1), re.S)) if tags_block else []
        if tags:
            extra["Tags"] = ", ".join(tags[:12])
        results.append({
            "url": url,
            "key": key,
            "title": _text(title.group(1) if title else (alt.group(1) if alt else "")) or key,
            "thumbnail": thumb.group(1) if thumb else None,
            "duration_text": dtext,
            "duration": _seconds(dtext),
            "rating": int(rating.group(1)) if rating else None,
            "views": None,
            "quality": "HD" if re.search(r'<div class="hd">', card) else None,
            "uploader": None,
            "extra": extra,
        })
    return results


# ----------------------------------------------------------------- search --

def search(session, keywords, performers, tags, sort, page, log):
    sort = sort if sort in {s["value"] for s in INFO["sorts"]} else INFO["sorts"][0]["value"]
    words = " ".join([keywords or ""] + list(performers or []) + list(tags or [])).strip()
    if not words:
        return {"results": [], "has_more": False, "notes": ["Type keywords, performers or tags to search."]}

    params = {"s": words, "o": sort}
    if page > 1:
        params["page"] = page
    r = _get(session, BASE + "/search/", log, params=params)
    page_html = r.text
    results = _parse_listing(page_html)
    seen, unique = set(), []
    for res in results:          # the same video can be listed twice (partner + pornzog copy)
        if res["key"] not in seen:
            seen.add(res["key"])
            unique.append(res)
    pg = re.search(r'<div class="paginator"[^>]*data-page="(\d+)"[^>]*data-max="(\d+)"', page_html)
    has_more = bool(unique) and (int(pg.group(1)) < int(pg.group(2)) if pg else len(results) >= 50)
    notes = []
    if performers or tags:
        notes.append("pornzog: performers and tags are searched as keywords.")
    return {"results": unique, "has_more": has_more, "notes": notes}


# ------------------------------------------------------------------- home --

def home(session, page, log):
    """pornzog's newest videos (its front page list); more with &page=N."""
    params = {"o": "recent"}
    if page > 1:
        params["page"] = page
    page_html = _get(session, BASE + "/search/", log, params=params).text
    results = _parse_listing(page_html)
    pg = re.search(r'<div class="paginator"[^>]*data-page="(\d+)"[^>]*data-max="(\d+)"', page_html)
    return {"results": results, "has_more": bool(results) and (int(pg.group(1)) < int(pg.group(2)) if pg else False),
            "notes": ["pornzog newest videos (type keywords to search)."] if page <= 1 else []}


# ---------------------------------------------------------------- similar --

def similar(session, url, log):
    """The related videos under a pornzog video (same thumb blocks as a search page).
    Falls back to a search for the video's own title when the page shows none."""
    page = _get(session, url, log).text
    own = _video_key(url)
    results, seen = [], {own}
    for r in _parse_listing(page):
        if r["key"] not in seen:
            seen.add(r["key"])
            results.append(r)
    if results:
        return {"results": results, "has_more": False, "notes": []}
    title = _meta(page, "og:title") or ""
    out = search(session, title, [], [], "relevance", 1, log) if title else {"results": []}
    results = [r for r in out.get("results", []) if r["key"] != own]
    return {"results": results, "has_more": False,
            "notes": [] if results else ["pornzog showed no related videos for this one."]}


# ---------------------------------------------------------------- details --

def _partner(session, page, log):
    """The partner's own data for the video in the page's player, or {}."""
    m = re.search(r'<iframe[^>]+src=["\'](?:https?:)?//(?:www\.)?([^/"\']+)/+embed/(\d+)', page)
    if not m:
        return {}
    host, pid = m.group(1), int(m.group(2))
    url = f"https://{host}/api/json/video/86400/{pid // 1000000 * 1000000}/{pid // 1000 * 1000}/{pid}.json"
    try:
        r = _get(session, url, log, timeout=20, headers={"Referer": f"https://{host}/", "X-Requested-With": "XMLHttpRequest"})
        video = (r.json() or {}).get("video") or {}
        return video if isinstance(video, dict) else {}
    except Exception as e:
        if log:
            log.warning(f"pornzog: no partner data from {host}: {e}")
        return {}


def _titles(block):
    if isinstance(block, dict):
        block = list(block.values())
    return [html.unescape(str(x.get("title") or "")).strip() for x in block or [] if isinstance(x, dict) and x.get("title")]


def _meta(page, prop):
    m = re.search(r'<meta[^>]+(?:property|name)="%s"[^>]*content="([^"]*)"' % re.escape(prop), page)
    return html.unescape(m.group(1)).strip() if m else None


def details(session, url, log):
    r = _get(session, url, log)
    page = r.text

    title = _meta(page, "og:title")
    if not title:
        t = re.search(r"<title>(.*?)</title>", page, re.S)
        title = re.sub(r"\s*-\s*PornZog.*$", "", _text(t.group(1))) if t else None

    models = re.search(r'<ul class="models-list">(.*?)</ul>', page, re.S)
    performers = []
    for raw in re.findall(r"<a[^>]*>(.*?)</a>", models.group(1), re.S) if models else []:
        n = _text(raw)
        if n and n not in performers:
            performers.append(n)

    partner = _partner(session, page, log)
    for n in _titles(partner.get("models")):
        if n.lower() not in {p.lower() for p in performers}:
            performers.append(n)

    categories = _keywords(_titles(partner.get("categories")), performers)
    tag_block = re.search(r'<ul class="tags-list">(.*?)</ul>', page, re.S)
    keyword_tags = _keywords(re.findall(r"<a[^>]*>(.*?)</a>", tag_block.group(1), re.S), performers) if tag_block else []
    keyword_tags = [t for t in keyword_tags if t.lower() not in {c.lower() for c in categories}]
    tags, suggested = (categories + keyword_tags, []) if KEYWORD_TAGS == "apply" else (categories, keyword_tags)

    pv = str(partner.get("pv") or "").strip()
    preview = None
    if pv:
        preview = pv if pv.startswith("http") else "https://" + pv.lstrip("/")

    seconds = None
    try:
        seconds = int(float(_meta(page, "og:video:duration") or 0)) or None
    except ValueError:
        pass

    extra = {}
    src = re.search(r'<p class="date-added">.*?<a[^>]*>(.*?)</a>', page, re.S)
    if src:
        extra["From"] = _text(src.group(1))
    channel = (partner.get("channel") or {}).get("title") if isinstance(partner.get("channel"), dict) else None
    if channel:
        extra["Channel"] = html.unescape(str(channel)).strip()
    if not re.search(r'<iframe[^>]+src="[^"]*/embed/\d+', page):
        extra["Note"] = "No partner player on this page - the download will probably fail."

    return {
        "key": _video_key(url),
        "title": title,
        "performers": performers,
        "tags": tags,
        "suggested_tags": suggested,
        "description": None,
        "date": (_meta(page, "og:video:release_date") or "")[:10] or None,
        "thumbnail": _meta(page, "og:image") or partner.get("thumb"),
        "preview_video": preview,
        "duration": seconds,
        "duration_text": _duration_text(seconds),
        "extra": extra,
    }
