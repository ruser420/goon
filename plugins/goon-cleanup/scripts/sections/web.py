"""
web.py - web image search through the user's own SearXNG server (Settings > SearXNG server).
Called by backend.py for mode "web.<action>". The page passes the settings in.

  search   images for a search          args: url, query, count, min_height, min_width, page, offset
                                              (Load more: the "next" of the last answer),
                                              png ("true" = PNGs only), gifs ("true" = GIFs only,
                                              "any" = GIFs and stills, else GIFs are left out)
  test     can Stash reach the server?   args: url
  fetch    download one picture         args: url, referer (the page it was found on, optional)
           -> {data: "data:image/...;base64,...", type, bytes}. Some sites (e.g. GIF hosts) refuse
           Stash's own downloader (HTTP 403), so Coverart saves web pictures through this.
"""
import base64
import json
import re
import urllib.error
import urllib.parse
import urllib.request


UA = "Goon Cleanup (Stash plugin)"


def _get(base, query, page):
    base = str(base or "").strip().rstrip("/")
    if not re.match(r"^https?://", base):
        raise RuntimeError("Set the SearXNG server address in Cleanup's Settings (e.g. http://searxng:8080)")
    qs = urllib.parse.urlencode({"q": query, "categories": "images", "format": "json", "safesearch": 0, "pageno": page})
    req = urllib.request.Request(f"{base}/search?{qs}", headers={"User-Agent": UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        if e.code == 403:
            raise RuntimeError("SearXNG refused (HTTP 403): turn on the json format in its settings.yml")
        if e.code == 429:
            raise RuntimeError("SearXNG refused (HTTP 429): its bot limiter blocks Stash - turn the limiter off")
        raise RuntimeError(f"SearXNG answered HTTP {e.code}")
    except OSError as e:
        raise RuntimeError(f"Can't reach SearXNG at {base}: {getattr(e, 'reason', e)}")
    try:
        return json.loads(body)
    except ValueError:
        raise RuntimeError("SearXNG didn't answer with JSON: turn on the json format in its settings.yml")


def _size(res):
    m = re.search(r"(\d+)\s*[x×]\s*(\d+)", str(res or ""))
    return (int(m.group(1)), int(m.group(2))) if m else (None, None)


def _is_gif(r):
    fmt = str(r.get("img_format") or "").lower()
    return "gif" in fmt or bool(re.search(r"\.gif($|\?)", str(r.get("img_src") or ""), re.I))


def _is_png(r):
    fmt = str(r.get("img_format") or "").lower()
    return "png" in fmt or bool(re.search(r"\.png($|\?)", str(r.get("img_src") or ""), re.I))


def search(args):
    query = " ".join(str(args.get("query") or "").split())
    if not query:
        raise RuntimeError("Nothing to search for")
    count = max(1, min(100, int(args.get("count") or 20)))
    min_h = int(args.get("min_height") or 0)
    min_w = int(args.get("min_width") or 0)
    png = str(args.get("png")).lower() == "true"
    gifs = str(args.get("gifs")).lower()   # "true" | "any" | anything else = no GIFs
    start = max(1, int(args.get("page") or 1))       # Load more: where the last search stopped
    offset = max(0, int(args.get("offset") or 0))
    out, seen, skipped = [], set(), 0
    for page in range(start, start + 4):
        data = _get(args.get("url"), query, page)
        results = data.get("results") or []
        if not results:
            return {"images": out, "skipped": skipped, "next": None}
        for i, r in enumerate(results):
            if page == start and i < offset:
                continue
            src = str(r.get("img_src") or "")       # the original file, never thumbnail_src
            if not src.startswith(("http://", "https://")) or src in seen:
                continue
            seen.add(src)
            if gifs != "any" and _is_gif(r) != (gifs == "true"):
                continue
            w, h = _size(r.get("resolution"))
            if png and not _is_png(r):
                continue
            if (h is not None and min_h and h < min_h) or (w is not None and min_w and w < min_w):
                skipped += 1
                continue
            thumb = str(r.get("thumbnail_src") or "")
            out.append({"url": src, "width": w, "height": h, "page": r.get("url") or "",
                        "thumb": thumb if thumb.startswith(("http://", "https://")) and thumb != src else "",
                        "engine": r.get("engine") or "", "title": r.get("title") or ""})
            if len(out) >= count:
                nxt = {"page": page, "offset": i + 1} if i + 1 < len(results) else {"page": page + 1, "offset": 0}
                return {"images": out, "skipped": skipped, "next": nxt}
    return {"images": out, "skipped": skipped, "next": {"page": start + 4, "offset": 0}}


FETCH_MAX = 20 * 1024 * 1024
BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"


def fetch(args):
    url = str(args.get("url") or "").strip()
    if not re.match(r"^https?://", url, re.I):
        raise RuntimeError("Not a web address")
    headers = {"User-Agent": BROWSER_UA, "Accept": "image/avif,image/webp,image/png,image/gif,image/*;q=0.8,*/*;q=0.5"}
    ref = str(args.get("referer") or "").strip()
    if re.match(r"^https?://", ref, re.I):
        headers["Referer"] = ref
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
            ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            body = r.read(FETCH_MAX + 1)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"The site refused the picture (HTTP {e.code})")
    except OSError as e:
        raise RuntimeError(f"Couldn't download the picture: {getattr(e, 'reason', e)}")
    if len(body) > FETCH_MAX:
        raise RuntimeError(f"The picture is bigger than {FETCH_MAX // (1024 * 1024)} MB")
    if not ctype.startswith("image/"):
        sniff = {b"GIF8": "image/gif", b"\x89PNG": "image/png", b"\xff\xd8\xff": "image/jpeg", b"RIFF": "image/webp"}
        ctype = next((t for k, t in sniff.items() if body.startswith(k)), "")
        if not ctype:
            raise RuntimeError("That address isn't a picture")
    return {"data": f"data:{ctype};base64," + base64.b64encode(body).decode("ascii"), "type": ctype, "bytes": len(body)}


def handle(action, args, ctx):
    if action == "fetch":
        return fetch(args)
    if action == "search":
        return search(args)
    if action == "test":
        data = _get(args.get("url"), "test", 1)
        n = len(data.get("results") or [])
        engines = sorted({str(r.get("engine")) for r in data.get("results") or [] if r.get("engine")})
        return {"ok": True, "results": n, "engines": engines}
    raise RuntimeError(f"Unknown web action: {action}")
