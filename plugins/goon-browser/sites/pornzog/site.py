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

Checked 2026-12-14.
"""
import html
import re
import string
from urllib.parse import urljoin, urlparse

BASE = "https://pornzog.com"

INFO = {
    "name": "PornZog",
    "domains": ["pornzog.com"],
    "needs_login": False,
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
    r = session.get(BASE + "/search/", params=params, timeout=30)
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


# ---------------------------------------------------------------- details --

def _meta(page, prop):
    m = re.search(r'<meta[^>]+(?:property|name)="%s"[^>]*content="([^"]*)"' % re.escape(prop), page)
    return html.unescape(m.group(1)).strip() if m else None


def details(session, url, log):
    r = session.get(url, timeout=30)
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

    tag_block = re.search(r'<ul class="tags-list">(.*?)</ul>', page, re.S)
    keyword_tags = _keywords(re.findall(r"<a[^>]*>(.*?)</a>", tag_block.group(1), re.S), performers) if tag_block else []
    tags, suggested = (keyword_tags, []) if KEYWORD_TAGS == "apply" else ([], keyword_tags)

    seconds = None
    try:
        seconds = int(float(_meta(page, "og:video:duration") or 0)) or None
    except ValueError:
        pass

    extra = {}
    src = re.search(r'<p class="date-added">.*?<a[^>]*>(.*?)</a>', page, re.S)
    if src:
        extra["From"] = _text(src.group(1))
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
        "thumbnail": _meta(page, "og:image"),
        "duration": seconds,
        "duration_text": _duration_text(seconds),
        "extra": extra,
    }
