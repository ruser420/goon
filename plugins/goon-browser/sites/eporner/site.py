"""
site.py for eporner.com - follows the Goon Browser contract (see sitekit.py).

Everything eporner-specific lives here: login, search, reading a video page.
If eporner changes its pages, this is the only file to update.

How a search is built
---------------------
- Performers filled in: each performer's own page (/pornstar/<name>/).
  With keywords/tags too, the performer page's own search is used.
  An unknown performer (404) falls back to a keyword search for the name.
- Otherwise the site search (/tag/<words>/) is used:
  the whole keyword phrase first, then each meaningful word, merged with
  duplicates removed (phrase matches first).
- Tags that are eporner categories become a category filter (?include=a,b);
  other tags are added to the search words.

Address formats (checked 2026-12-07)
    /tag/<slug>/<sort>/              /tag/<slug>/<page>/<sort>/      ?include=cat1,cat2
    /pornstar/<slug>/<sort>/         /pornstar/<slug>/<page>/<sort>/
    /pornstar/<slug>/search/<q>/     (one page, relevance order)
    sorts: recent, top-rated, most-viewed, longest
"""
import html
import json
import os
import re
import string
import time

BASE = "https://www.eporner.com"

INFO = {
    "name": "Eporner",
    "domains": ["eporner.com"],
    "needs_login": True,
    "search_fields": ["keywords", "performers", "tags"],
    "sorts": [
        {"value": "top-rated", "label": "Top Rated"},
        {"value": "most-viewed", "label": "Most Viewed"},
        {"value": "recent", "label": "Newest"},
        {"value": "longest", "label": "Duration"},
    ],
}

# What to do with "Some users suggested that <Name> is starring" performers:
#   "add" (always), "only_if_none" (only when no confirmed performer), "off"
SUGGESTED_PERFORMERS = "add"

STOPWORDS = {"a", "an", "and", "the", "on", "in", "of", "to", "for", "with", "at", "by",
             "her", "his", "is", "it", "my", "me", "she", "he", "gets", "get", "from", "up"}

HERE = os.path.dirname(os.path.abspath(__file__))
# cache in the data folder (SITE_DATA_DIR is set by sitekit; fallback for direct imports)
CATEGORY_CACHE = os.path.join(globals().get("SITE_DATA_DIR") or HERE, ".categories.json")


# ------------------------------------------------------------------ login --

def login(session, username, password, log):
    home = session.get(BASE + "/", timeout=30).text
    m = re.search(r"csrfToken\s*=\s*['\"]([a-f0-9]+)['\"]", home)
    if not m:
        raise RuntimeError("eporner: CSRF token not found on homepage (site changed?)")
    r = session.post(
        BASE + "/xhr/login/",
        data={"xhr": "1", "act": "login", "login": username, "pass": password,
              "googleToken": "", "ref": "/"},
        headers={"X-CSRF-TOKEN": m.group(1), "X-Requested-With": "XMLHttpRequest",
                 "Origin": BASE, "Referer": BASE + "/",
                 "Accept": "application/json, text/javascript, */*; q=0.01"},
        timeout=30,
    )
    try:
        reply = r.json()
        if not reply.get("status"):
            log.warning(f"eporner login said: {reply.get('msg_head')}: {reply.get('msg_body')}")
    except ValueError:
        log.warning(f"eporner login: unexpected reply HTTP {r.status_code}")


def is_logged_in(session, log):
    page = session.get(BASE + "/", timeout=30).text.lower()
    return "logout" in page


# ---------------------------------------------------------------- helpers --

def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")


def _text(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment or "")).strip()


def _seconds(t):
    try:
        parts = [int(p) for p in (t or "").strip().split(":")]
    except ValueError:
        return None
    total = 0
    for p in parts:
        total = total * 60 + p
    return total or None


def _int(t):
    digits = re.sub(r"[^\d]", "", t or "")
    return int(digits) if digits else None


def _categories(session, log):
    """eporner category slugs (big-ass, brunette, ...), cached for a day."""
    try:
        if time.time() - os.path.getmtime(CATEGORY_CACHE) < 86400:
            with open(CATEGORY_CACHE) as f:
                return set(json.load(f))
    except (OSError, ValueError):
        pass
    page = session.get(BASE + "/", timeout=30).text
    cats = sorted(set(re.findall(r'href=["\']/cat/([a-z0-9-]+)/["\']', page)) - {"all"})
    if cats:
        try:
            with open(CATEGORY_CACHE, "w") as f:
                json.dump(cats, f)
        except OSError:
            pass
    return set(cats)


def _parse_listing(page, anchor='id="vidresults"'):
    """Result cards from a listing page (or, with anchor=None, from anywhere on a page)."""
    start = page.find(anchor) if anchor else 0
    if start < 0:
        return []
    body = page[start:]
    marks = [m.start() for m in re.finditer(r'<div class="mb[ "][^>]*data-id="\d+"', body)]
    results = []
    for i, pos in enumerate(marks):
        card = body[pos:marks[i + 1] if i + 1 < len(marks) else pos + 4000]
        link = re.search(r'<p class="mbtit"><a href="([^"]+)"[^>]*>(.*?)</a>', card, re.S)
        if not link:
            continue
        img = re.search(r'<img[^>]+src="([^"]+)"', card)
        thumb = img.group(1).replace("_240.jpg", "_360.jpg") if img else None
        # eporner keeps ~15 numbered frames next to the thumbnail: .../<id>/1_360.jpg ... 15_360.jpg
        frames = [re.sub(r"/\d+_360\.jpg$", f"/{i}_360.jpg", thumb) for i in range(1, 16)] if thumb else []
        q = re.search(r'class="mvhdico"[^>]*><span>(.*?)</span>', card)
        dur = re.search(r'class="mbtim"[^>]*>(.*?)</span>', card)
        rate = re.search(r'class="mbrate"[^>]*>(.*?)</span>', card)
        views = re.search(r'class="mbvie"[^>]*>(.*?)</span>', card)
        up = re.search(r'class="mb-uploader[^"]*"><a[^>]*>(.*?)</a>', card)
        vid = re.search(r"/(?:video-|hd-porn/)([A-Za-z0-9]+)", link.group(1))
        results.append({
            "url": BASE + link.group(1) if link.group(1).startswith("/") else link.group(1),
            "key": f"/video-{vid.group(1)}" if vid else None,
            "title": _text(link.group(2)),
            "thumbnail": thumb,
            "duration_text": _text(dur.group(1)) if dur else None,
            "duration": _seconds(_text(dur.group(1))) if dur else None,
            "rating": _int(rate.group(1)) if rate else None,
            "views": _int(views.group(1)) if views else None,
            "quality": _text(q.group(1)) if q else None,
            "uploader": _text(up.group(1)) if up else None,
            "preview_frames": frames,
            "extra": {},
        })
    return results


def _fetch_listing(session, url, log):
    r = session.get(url, timeout=30)
    if r.status_code == 404:
        return None, False
    page = r.text
    return _parse_listing(page), "nmnext" in page


def _listing_url(kind, slug, sort, page, include=None):
    url = f"{BASE}/{kind}/{slug}/"
    if page > 1:
        url += f"{page}/"
    url += f"{sort}/"
    if include:
        url += "?include=" + ",".join(include)
    return url


def _merge(groups):
    seen, out = set(), []
    for group in groups:
        for r in group:
            if r["url"] not in seen:
                seen.add(r["url"])
                out.append(r)
    return out


def _sort_results(results, sort):
    key = {"top-rated": "rating", "most-viewed": "views", "longest": "duration"}.get(sort)
    if key:
        results.sort(key=lambda r: r.get(key) or 0, reverse=True)
    return results


# ----------------------------------------------------------------- search --

def search(session, keywords, performers, tags, sort, page, log):
    sort = sort if sort in {s["value"] for s in INFO["sorts"]} else INFO["sorts"][0]["value"]
    notes = []

    cats = _categories(session, log)
    cat_tags = [_slug(t) for t in tags if _slug(t) in cats]
    word_tags = [t for t in tags if _slug(t) not in cats]
    has_more = False

    # --- performers -------------------------------------------------------
    if performers:
        groups, fallback_names = [], []
        extra_words = " ".join(x for x in [keywords] + word_tags + [t.replace("-", " ") for t in cat_tags] if x)
        for name in performers:
            pslug = _slug(name)
            if extra_words:
                if page > 1:
                    continue  # performer search is a single page
                url = f"{BASE}/pornstar/{pslug}/search/{_slug(extra_words)}/"
            else:
                url = _listing_url("pornstar", pslug, sort, page)
            results, more = _fetch_listing(session, url, log)
            if results is None:
                notes.append(f"No performer page for '{name}' on eporner - searched for the name as keywords instead.")
                fallback_names.append(name)
                continue
            has_more = has_more or more
            groups.append(_sort_results(results, sort))

        if fallback_names:
            words = " ".join([keywords] + fallback_names).strip()
            fb = search(session, words, [], tags, sort, page, log)
            groups.append(fb["results"])
            has_more = has_more or fb["has_more"]

        return {"results": _merge(groups), "has_more": has_more, "notes": notes}

    # --- keywords and/or tags --------------------------------------------
    if not keywords and not tags:
        return {"results": [], "has_more": False, "notes": ["Type keywords, performers or tags to search."]}

    tag_words = " ".join(word_tags)
    if keywords:
        phrase = keywords
        words = [w for w in re.findall(r"[a-z0-9']+", keywords.lower())
                 if w not in STOPWORDS and len(w) > 2]
        queries = [phrase] + [w for w in dict.fromkeys(words) if _slug(w) != _slug(phrase)]
        queries = [f"{q} {tag_words}".strip() for q in queries]
    else:
        # tags only: search the tag words; category tags also act as the filter
        queries = [" ".join(word_tags + [t.replace("-", " ") for t in cat_tags])]

    groups = []
    for q in queries:
        results, more = _fetch_listing(session, _listing_url("tag", _slug(q), sort, page, cat_tags), log)
        if results:
            # the site ignores the sort when a category filter is on, so sort each batch here
            # (phrase matches still come before single-word matches)
            groups.append(_sort_results(results, sort))
            has_more = has_more or more

    if cat_tags:
        notes.append("Category filter: " + ", ".join(cat_tags))
    return {"results": _merge(groups), "has_more": has_more, "notes": notes}


# ---------------------------------------------------------------- details --

def home(session, page, log):
    """eporner's front page list; more pages are /<n>/ ."""
    url = BASE + "/" if page <= 1 else f"{BASE}/{page}/"
    r = session.get(url, timeout=30)
    results = _parse_listing(r.text) or _parse_listing(r.text, None)
    return {"results": results, "has_more": bool(results) and "nmnext" in r.text,
            "notes": ["eporner front page (type keywords to search)."] if page <= 1 else []}


def similar(session, url, log):
    """The "related videos" eporner shows under a video (same cards as a listing)."""
    page = session.get(url, timeout=30).text
    vid = re.search(r"/(?:video-|hd-porn/)([A-Za-z0-9]+)", url)
    own = f"/video-{vid.group(1)}" if vid else None
    for anchor in ('id="relateddiv"', 'id="related', 'class="related', "Related Videos", None):
        if anchor and anchor not in page:
            continue
        results = [r for r in _parse_listing(page, anchor) if r.get("key") != own]
        if results:
            return {"results": results, "has_more": False, "notes": []}
    return {"results": [], "has_more": False, "notes": ["eporner showed no related videos for this one."]}


def details(session, url, log):
    page = session.get(url, timeout=30).text

    video = {}
    for block in re.findall(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', page, re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        if isinstance(data, dict) and data.get("@type") == "VideoObject":
            video = data
            break

    title = html.unescape(video.get("name") or "").strip() or None

    actors = video.get("actor") or []
    if isinstance(actors, dict):
        actors = [actors]
    performers = []
    for a in actors:
        n = ((a.get("name") if isinstance(a, dict) else str(a)) or "").strip()
        if n and n not in performers:
            performers.append(n)

    suggested = []
    if SUGGESTED_PERFORMERS == "add" or (SUGGESTED_PERFORMERS == "only_if_none" and not performers):
        m = re.search(r'id=["\']infopopup["\'](.*?)(?:id=["\']hdp-suggest["\']|$)', page, re.S)
        if m:
            for raw in re.findall(r'<a[^>]+href=["\'][^"\']*/pornstar/[^"\']*["\'][^>]*>(.*?)</a>', m.group(1)[:5000], re.S):
                n = _text(raw)
                if n and n.lower() not in {p.lower() for p in performers + suggested}:
                    suggested.append(n)
    performers += suggested

    # Tags = the site's categories for this video (clean, consistent list).
    tags = []
    for raw in re.findall(r'<li class="vit-category"><a[^>]*>(.*?)</a>', page, re.S):
        t = _text(raw)
        if t and t not in tags:
            tags.append(t)

    # Suggested tags = eporner's keyword list (its "description"), minus the title,
    # performer names and anything already in the categories. Shown on the card
    # to click-add; not applied automatically.
    skip = {(title or "").lower()} | {p.lower() for p in performers} | {t.lower() for t in tags}
    suggested_tags = []
    for kw in (video.get("description") or "").split(","):
        kw = html.unescape(kw).strip()
        if kw and kw.lower() not in skip:
            t = string.capwords(kw)
            if t not in suggested_tags:
                suggested_tags.append(t)

    date = (video.get("uploadDate") or "")[:10] or None

    # thumbnail + length (needed for pasted URLs, which have no search-card data)
    thumb = video.get("image") or video.get("thumbnailUrl")
    if isinstance(thumb, list):
        thumb = thumb[0] if thumb else None
    m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", video.get("duration") or "")
    seconds = (int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)) if m else 0
    duration_text = None
    if seconds:
        hh, rest = divmod(seconds, 3600)
        mm, ss = divmod(rest, 60)
        duration_text = f"{hh}:{mm:02d}:{ss:02d}" if hh else f"{mm}:{ss:02d}"
    frames = ([re.sub(r"/\d+_360\.jpg$", f"/{i}_360.jpg", thumb) for i in range(1, 16)]
              if thumb and re.search(r"/\d+_360\.jpg$", thumb) else [])

    extra = {}
    if suggested:
        extra["Suggested performers"] = ", ".join(suggested)

    vid = re.search(r"/(?:video-|hd-porn/)([A-Za-z0-9]+)", url)
    return {
        "key": f"/video-{vid.group(1)}" if vid else None,
        "title": title,
        "performers": performers,
        "tags": tags,
        "suggested_tags": suggested_tags,
        "description": None,  # eporner has no real description
        "date": date,
        "thumbnail": thumb,
        "duration": seconds or None,
        "duration_text": duration_text,
        "preview_frames": frames,
        "extra": extra,
    }
