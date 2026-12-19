#!/usr/bin/env python3
"""
sitekit.py - the generic core of Goon Browser.

Knows nothing about any particular website. Each site's CODE lives in its own
folder under SITES_DIR (the plugin's own sites/ folder) and provides a site.py
that follows the contract below. Everything private or generated (cookies,
login state, caches, tag rules) lives under DATA_DIR, outside the plugin, so it
survives plugin updates and reinstalls. sitekit loads the site, keeps it logged
in, and applies the global tag rules (DATA_DIR/tag_rules.txt - every site).

Layout
------
    <plugin>/sites/<site>/                   (code - in the repo)
        site.py                    the site file (required)
        yt-dlp-fixes/yt_dlp_plugins/extractor/*.py   yt-dlp fixes (optional)
    DATA_DIR/<site>/                         (private - never in the repo)
        cookies.txt, .lock, .last_ok         created automatically
        login.conf                 username=... / password=...  (only a fallback
                                   for terminal tests; normally the login comes
                                   from LOGINS_FILE, entered in the page's Options)
    LOGINS_FILE  (global, hidden, mode 600)  {"sites": {"<site>": {"username", "password"}}}
    OPTIONS_FILE (DATA_DIR/options.json)     all settings (OPTION_DEFAULTS) - the page's Options

site.py contract
----------------
    INFO = {
        "name": "Eporner",                   # shown in the Site dropdown
        "domains": ["eporner.com"],          # URLs on these domains belong to this site
        "needs_login": True,
        "search_fields": ["keywords", "performers", "tags"],
        "sorts": [{"value": "top-rated", "label": "Top Rated"}, ...],   # first = default
    }

    def login(session, username, password, log) -> None
    def is_logged_in(session, log) -> bool
    def search(session, keywords, performers, tags, sort, page, log) -> dict
        returns {"results": [RESULT, ...], "has_more": bool, "notes": [str, ...]}
        RESULT = {"url", "key", "title", "thumbnail", "duration" (seconds), "duration_text",
                  "rating" (0-100), "views" (int), "quality", "uploader",
                  "preview_frames": [image urls],   # optional: flipped through on hover
                  "preview_video": url,             # optional: played on hover instead
                  "extra": {label: value}}   # anything else, shown on the card
        "key" = a short, stable piece of the URL that identifies the video
                (e.g. "/video-AbC123"); used to spot videos already in Stash.
        Optional keyword `orientation` ("straight" | "gay" | "trans") - passed only when
        INFO["orientations"] lists it (the page's Gay / Trans boxes; xvideos' sections).
    def home(session, page, log[, orientation]) -> dict   (optional: an empty search / opening
        the Browser shows the site's homepage list; same answer as search)
    def similar(session, url, log) -> dict      (optional: the card's Similar button)
        returns {"results": [RESULT, ...], ...} - the videos the site lists as related.
    def details(session, url, log) -> dict
        returns {"title", "performers": [..], "tags": [..], "suggested_tags": [..],
                 "description", "date" (YYYY-MM-DD), "extra": {label: value}}
        "tags" are applied automatically; "suggested_tags" are offered on the card
        to click-add (optional). May also return "key", "thumbnail", "duration",
        "duration_text", "preview_frames", "preview_video" - used for pasted URLs.

    `session` is a requests.Session with the site's cookies already loaded.
    SITE_DATA_DIR (set by sitekit before site.py runs) = the site's private data folder;
    put caches there, never next to site.py (the plugin folder is replaced on updates).
    A site with needs_login gets a Login button in the page's Options (the cog at the
    bottom of the sidebar); nothing to add to goon-browser.yml.

Command line (inside the container) for testing:
    python3 sitekit.py sites
    python3 sitekit.py login   <site> [--force]
    python3 sitekit.py search  <site> [--keywords ".."] [--performers "a, b"] [--tags "x, y"] [--sort S] [--page N]
    python3 sitekit.py details <url>
    python3 sitekit.py similar <url>
"""
import argparse
import fcntl
import http.cookiejar
import importlib.util
import json
import logging
import os
import re
import sys
import time
from urllib.parse import urlparse

PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITES_DIR = os.path.join(PLUGIN_DIR, "sites")
# Private data root - the ONE place to change it.
DATA_DIR = os.environ.get("GOON_BROWSER_DATA", "/plugins/data/goon/goon-browser")
# Shared with Goon Cleanup.
QUERY_FILE = os.environ.get("GOON_QUERY_FILE", "/plugins/data/global/query_me.txt")
# Site logins, entered in the page's Options. Hidden, readable only by the Stash user.
LOGINS_FILE = os.environ.get("GOON_LOGINS_FILE", "/plugins/data/global/.logins.json")
# All settings, edited in the page's Options (cog). Nothing is in Stash's plugin settings.
OPTIONS_FILE = os.path.join(DATA_DIR, "options.json")
ORIENTATIONS = ["straight", "gay", "trans"]
OPTION_DEFAULTS = {
    # Orientation tick boxes in the sidebar's "Every download" section: tag names per box
    # ("tags"), or Goon UI's orientation presets ("goon-ui", read by the page). Blank = no box.
    "orientationSource": "tags",
    "orientationTags": {"straight": [], "gay": [], "trans": []},
    "searchDefaults": {},                     # the sidebar's "Set as default" (page state)
    "downloadQuality": "best",                # best / 1080p / 720p / 480p
    "downloadFolder": "/collection/Downloads",
    "detailsConcurrency": 4,                  # 1-10
    "markOrganized": True,
    "renameOnDownload": True,                 # move/rename with Goon Cleanup's Files settings
    "proxies": {},                            # site id -> proxy URL (Sites tab): that site's pages,
                                              # previews and downloads go through it (e.g. a VPN container)
    "vpnUrl": "",                             # gluetun control server (Sites tab > VPN), e.g. http://gluetun:8000;
                                              # its API key is kept in LOGINS_FILE ("vpn": {"apiKey"})
    "vpnProxy": "",                           # gluetun's HTTP proxy, e.g. http://gluetun:8888: while the VPN
    "vpnOn": False,                           # button is on (vpnOn), every site without its own proxy uses it
}
QUALITIES = ["best", "1080p", "720p", "480p"]
LOGIN_RECHECK_SECONDS = 30 * 60
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) "
              "Gecko/20100101 Firefox/140.0")

log = logging.getLogger("goon-browser")

_site_cache = {}



# ------------------------------------------------------------------ sites --

def site_code_dir(site_id):
    """The site's code folder (site.py, yt-dlp-fixes/) inside the plugin."""
    return os.path.join(SITES_DIR, site_id)


def site_dir(site_id):
    """The site's private data folder (cookies, login state, caches). Created if missing."""
    d = os.path.join(DATA_DIR, site_id)
    os.makedirs(d, exist_ok=True)
    return d


def list_sites():
    """All site folders that contain a site.py, with their INFO."""
    sites = []
    if not os.path.isdir(SITES_DIR):
        return sites
    for name in sorted(os.listdir(SITES_DIR)):
        if os.path.exists(os.path.join(SITES_DIR, name, "site.py")):
            try:
                mod = load_site(name)
                info = dict(getattr(mod, "INFO", {}))
                info["id"] = name
                info.setdefault("name", name)
                info.setdefault("domains", [])
                info.setdefault("needs_login", False)
                info.setdefault("search_fields", ["keywords"])
                info.setdefault("sorts", [])
                sites.append(info)
            except Exception as e:
                log.warning(f"[{name}] site.py could not be loaded: {e}")
    return sites


def load_site(site_id):
    path = os.path.join(site_code_dir(site_id), "site.py")
    mtime = os.path.getmtime(path)
    cached = _site_cache.get(site_id)
    if cached and cached[0] == mtime:
        return cached[1]
    spec = importlib.util.spec_from_file_location(f"site_{site_id}", path)
    mod = importlib.util.module_from_spec(spec)
    mod.SITE_DATA_DIR = site_dir(site_id)   # where the site may keep caches (never its code folder)
    spec.loader.exec_module(mod)
    _site_cache[site_id] = (mtime, mod)
    return mod


def site_for_url(url):
    """The site id whose INFO domains match this URL, or None."""
    host = (urlparse(url).hostname or "").lower()
    for info in list_sites():
        for d in info.get("domains", []):
            d = d.lower()
            if host == d or host.endswith("." + d):
                return info["id"]
    return None


# ---------------------------------------------------------------- session --

def _read_conf(path):
    conf = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            conf[k.strip().lower()] = v.strip()
    return conf


def _new_session():
    import requests
    s = requests.Session()
    s.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9"})
    return s


def _load_cookies(s, path):
    if os.path.exists(path):
        jar = http.cookiejar.MozillaCookieJar(path)
        jar.load(ignore_discard=True, ignore_expires=True)
        for c in jar:
            s.cookies.set_cookie(c)


def _save_cookies(s, path):
    jar = http.cookiejar.MozillaCookieJar(path)
    for c in s.cookies:
        jar.set_cookie(c)
    jar.save(ignore_discard=True, ignore_expires=True)
    os.chmod(path, 0o600)


def cookie_file(site_id):
    return os.path.join(site_dir(site_id), "cookies.txt")


def _write_json(path, data, private=False):
    """Atomic write (.tmp + os.replace), previous version kept as .bak (CLAUDE.md section 5).
    private (the logins file): mode 600 and no .bak, so a deleted login is really gone."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    mode = 0o600 if private else 0o644
    if os.path.exists(path) and not private:
        with open(path, "rb") as f:
            old = f.read()
        bak = path + ".bak"
        with open(os.open(bak, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode), "wb") as f:
            f.write(old)
        os.chmod(bak, mode)
    tmp = path + ".tmp"
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
        f.write("\n")
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        raise RuntimeError(f"Could not read {path}: {e}")


def _logins():
    sites = _read_json(LOGINS_FILE).get("sites")
    return sites if isinstance(sites, dict) else {}


def login_status():
    """{site: {"set": bool, "username": str}} - never the password."""
    return {k: {"set": bool(v.get("username") and v.get("password")), "username": v.get("username") or ""}
            for k, v in _logins().items() if isinstance(v, dict)}


def _forget_session(site_id):
    """Drop cookies + the 'recently OK' stamp so the next call logs in with the new login."""
    for name in ("cookies.txt", ".last_ok"):
        try:
            os.remove(os.path.join(site_dir(site_id), name))
        except FileNotFoundError:
            pass


def save_login(site_id, username, password):
    """Save (or change) one site's login. An empty password keeps the saved one."""
    if site_id not in {s["id"] for s in list_sites()}:
        raise RuntimeError(f"Unknown site: {site_id}")
    username = (username or "").strip()
    data = _read_json(LOGINS_FILE)          # read fresh right before writing
    sites = data.get("sites") if isinstance(data.get("sites"), dict) else {}
    old = sites.get(site_id) if isinstance(sites.get(site_id), dict) else {}
    password = password or old.get("password") or ""
    if not username or not password:
        raise RuntimeError("Enter both the username and the password.")
    sites[site_id] = {"username": username, "password": password}
    data["sites"] = sites
    _write_json(LOGINS_FILE, data, private=True)
    _forget_session(site_id)
    log.info(f"[{site_id}] login saved")
    return login_status()


def delete_login(site_id):
    data = _read_json(LOGINS_FILE)
    sites = data.get("sites") if isinstance(data.get("sites"), dict) else {}
    if sites.pop(site_id, None) is not None:
        data["sites"] = sites
        _write_json(LOGINS_FILE, data, private=True)
        _forget_session(site_id)
        log.info(f"[{site_id}] login deleted")
    return login_status()


def login_for(site_id):
    """(username, password): from LOGINS_FILE (the page's Options),
    or DATA_DIR/<site>/login.conf as a fallback for terminal tests."""
    entry = _logins().get(site_id) or {}
    user = (entry.get("username") or "").strip()
    pw = entry.get("password") or ""
    if user and pw:
        return user, pw
    conf_path = os.path.join(site_dir(site_id), "login.conf")
    if os.path.exists(conf_path):
        conf = _read_conf(conf_path)
        if conf.get("username") and conf.get("password"):
            return conf["username"], conf["password"]
    raise RuntimeError(f"{_site_name(site_id)} needs a login - enter it in Stash Settings > "
                       f"Goon Browser > Sites (or the cog at the bottom of the Browser sidebar).")


# ---------------------------------------------------------------- options --

def _clean_options(data):
    """OPTION_DEFAULTS filled in from data, every value checked."""
    out = dict(OPTION_DEFAULTS)
    out["orientationSource"] = "goon-ui" if data.get("orientationSource") == "goon-ui" else "tags"
    ot = data.get("orientationTags") if isinstance(data.get("orientationTags"), dict) else {}
    out["orientationTags"] = {}
    for o in ORIENTATIONS:
        seen, tags = set(), []
        for t in split_list(ot.get(o) or []):
            if t.lower() not in seen:
                seen.add(t.lower())
                tags.append(t)
        out["orientationTags"][o] = tags
    sd = data.get("searchDefaults")
    out["searchDefaults"] = sd if isinstance(sd, dict) else {}
    q = str(data.get("downloadQuality") or "").strip().lower()
    if q in QUALITIES:
        out["downloadQuality"] = q
    folder = str(data.get("downloadFolder") or "").strip()
    if folder:
        out["downloadFolder"] = folder.rstrip("/") or "/"
    try:
        out["detailsConcurrency"] = max(1, min(10, int(data.get("detailsConcurrency"))))
    except (TypeError, ValueError):
        pass
    px = data.get("proxies") if isinstance(data.get("proxies"), dict) else {}
    out["proxies"] = {str(k): str(v).strip() for k, v in px.items()
                      if re.match(r"^(https?|socks5h?)://\S+$", str(v or "").strip())}
    vpn = str(data.get("vpnUrl") or "").strip().rstrip("/")
    out["vpnUrl"] = vpn if re.match(r"^https?://\S+$", vpn) else ""
    vp = str(data.get("vpnProxy") or "").strip()
    out["vpnProxy"] = vp if re.match(r"^(https?|socks5h?)://\S+$", vp) else ""
    if "vpnOn" in data:
        out["vpnOn"] = str(data["vpnOn"]).lower() not in ("false", "0", "no", "")
    for k in ("markOrganized", "renameOnDownload"):
        if k in data:
            out[k] = str(data[k]).lower() not in ("false", "0", "no", "")
    return out


def settings():
    """All settings (OPTIONS_FILE with defaults filled in)."""
    return _clean_options(_read_json(OPTIONS_FILE))


def get_options():
    """For the page's Options: all settings + the site list with login status."""
    status = login_status()
    sites = [{"id": s["id"], "name": s["name"], "needs_login": s["needs_login"],
              "login": status.get(s["id"], {"set": False, "username": ""})} for s in list_sites()]
    return {**settings(), "qualities": QUALITIES, "sites": sites, "vpnKeySet": bool(_vpn_key())}


def save_options(values):
    """Change some settings (only the keys given; unknown keys ignored)."""
    data = _read_json(OPTIONS_FILE)          # read fresh right before writing
    for k in OPTION_DEFAULTS:
        if k in (values or {}):
            data[k] = values[k]
    clean = _clean_options(data)
    if not os.path.isabs(clean["downloadFolder"]):
        raise RuntimeError("Download folder must be a full path, e.g. /collection/Downloads")
    _write_json(OPTIONS_FILE, clean)
    return get_options()


# -------------------------------------------------------------------- vpn --
# The sidebar's VPN button talks to gluetun's control server (Sites tab > VPN).

def _vpn_key():
    v = _read_json(LOGINS_FILE).get("vpn")
    return (v.get("apiKey") or "") if isinstance(v, dict) else ""


def save_vpn_key(key):
    """Save the control server's API key in the hidden logins file ("" = delete it)."""
    data = _read_json(LOGINS_FILE)          # read fresh right before writing
    key = (key or "").strip()
    if key:
        data["vpn"] = {"apiKey": key}
    else:
        data.pop("vpn", None)
    _write_json(LOGINS_FILE, data, private=True)
    log.info("VPN API key " + ("saved" if key else "deleted"))
    return get_options()


def _vpn_call(method, path, body=None):
    import requests
    base = settings().get("vpnUrl") or ""
    if not base:
        raise RuntimeError("No VPN control address set (Stash Settings > Goon Browser > Sites > VPN).")
    headers = {"X-API-Key": _vpn_key()} if _vpn_key() else {}
    try:
        r = requests.request(method, base + path, json=body, headers=headers, timeout=15)
    except requests.RequestException as e:
        raise RuntimeError(f"Could not reach the VPN control server: {e}")
    if r.status_code in (401, 403):
        raise RuntimeError("The VPN control server refused the API key (Settings > Goon Browser > Sites > VPN).")
    if r.status_code >= 400:
        raise RuntimeError(f"VPN control server answered {r.status_code}: {r.text[:200]}")
    try:
        return r.json()
    except ValueError:
        return {}


def vpn_status(with_ip=True):
    """{"configured", "status" ("running"/"stopped"/...), "ip", "city", "country"}."""
    st = settings()
    if not st.get("vpnUrl"):
        return {"configured": False}
    out = {"configured": True, "on": bool(st.get("vpnOn")), "proxy": bool(st.get("vpnProxy")),
           "status": str(_vpn_call("GET", "/v1/vpn/status").get("status") or "")}
    if with_ip and out["status"] == "running":
        try:
            ip = _vpn_call("GET", "/v1/publicip/ip")
            out.update({"ip": ip.get("public_ip") or "", "city": ip.get("city") or "",
                        "country": ip.get("country") or ""})
        except RuntimeError:
            pass                                  # still connecting
    return out


def vpn_set(action):
    """action: "on", "off" or "swap" (off, ~3 s, on = a new server)."""
    if action in ("off", "swap"):
        _vpn_call("PUT", "/v1/vpn/status", {"status": "stopped"})
    if action == "swap":
        time.sleep(3)
    if action in ("on", "swap"):
        _vpn_call("PUT", "/v1/vpn/status", {"status": "running"})
    if action not in ("on", "off", "swap"):
        raise RuntimeError(f"Unknown VPN action: {action}")
    data = _read_json(OPTIONS_FILE)          # read fresh right before writing
    data["vpnOn"] = action != "off"
    _write_json(OPTIONS_FILE, _clean_options(data))
    log.info(f"VPN {action}")
    if action == "off":
        return vpn_status(with_ip=False)
    for _ in range(10):                           # wait for it to connect (up to ~20 s)
        time.sleep(2)
        st = vpn_status()
        if st.get("status") == "running" and st.get("ip"):
            return st
    return vpn_status()


def _site_name(site_id):
    try:
        return getattr(load_site(site_id), "INFO", {}).get("name") or site_id
    except Exception:
        return site_id


def proxy_for(site_id):
    """The site's own proxy (Sites tab), else the VPN proxy while the VPN button is on, else ""."""
    st = settings()
    own = (st.get("proxies") or {}).get(site_id or "", "")
    if own:
        return own
    return st["vpnProxy"] if st.get("vpnOn") and st.get("vpnProxy") else ""


def get_session(site_id, force_login=False):
    """A requests.Session for this site, logged in if the site needs it."""
    mod = load_site(site_id)
    info = getattr(mod, "INFO", {})
    folder = site_dir(site_id)
    cookies = cookie_file(site_id)
    stamp = os.path.join(folder, ".last_ok")

    s = _new_session()
    proxy = proxy_for(site_id)
    if proxy:
        s.proxies.update({"http": proxy, "https": proxy})   # socks5:// needs PySocks in the container
    if not info.get("needs_login"):
        _load_cookies(s, cookies)
        return s

    with open(os.path.join(folder, ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        _load_cookies(s, cookies)

        if (not force_login and os.path.exists(cookies) and os.path.exists(stamp)
                and time.time() - os.path.getmtime(stamp) < LOGIN_RECHECK_SECONDS):
            return s

        if not force_login and os.path.exists(cookies) and mod.is_logged_in(s, log):
            open(stamp, "w").close()
            return s

        username, password = login_for(site_id)

        log.info(f"[{site_id}] logging in...")
        s.cookies.clear()
        mod.login(s, username, password, log)
        if not mod.is_logged_in(s, log):
            if os.path.exists(stamp):
                os.remove(stamp)
            raise RuntimeError(f"{site_id}: login failed (wrong password, CAPTCHA, or the site changed)")
        _save_cookies(s, cookies)
        open(stamp, "w").close()
        log.info(f"[{site_id}] login OK")
        return s


# -------------------------------------------------------------- tag rules --

def _read_lines(path):
    try:
        with open(path, encoding="utf-8") as f:
            return [l.strip() for l in f if l.strip() and not l.strip().startswith("#")]
    except OSError:
        return []


TAG_RULES_FILE = os.path.join(DATA_DIR, "tag_rules.txt")


# rule kinds -> section headers in DATA_DIR/tag_rules.txt
# (Renames are done in Stash now: Merge adds the site name as an alias of your tag/performer.)
RULE_SECTIONS = {
    "skip": "[skip tags]",                 # tags never used (was "[skip]" before 1.1.13)
    "pskip": "[skip performers]",          # performer names never used
}
_HEADERS = {v: k for k, v in RULE_SECTIONS.items()}
_HEADERS["[skip]"] = "skip"                # older files: read the same, renamed when shown/written


def _new_headers(text):
    """The old "[skip]" header shows (and is written) as "[skip tags]"."""
    return re.sub(r"(?im)^[ \t]*\[skip\][ \t]*$", "[skip tags]", text)


def load_rules():
    """
    DATA_DIR/tag_rules.txt - one file for every site:

        [skip tags]             tags to drop, one per line (older files: [skip])
        [skip performers]       performer names to drop

    Any capitalization. Lines starting with # are notes. Any other [section] is ignored.
    Returns {"skip": set, "pskip": set} (lowercased).
    """
    rules = {"skip": set(), "pskip": set()}
    kind = None
    for line in _read_lines(TAG_RULES_FILE):
        low = line.lower()
        if low.startswith("["):
            kind = _HEADERS.get(low)
            continue
        if kind:
            rules[kind].add(low)
    return rules


def _apply(items, skip):
    """Skips, then duplicates removed (case-insensitive)."""
    out, seen = [], set()
    for t in items or []:
        t = str(t).strip()
        if not t or t.lower() in skip or t.lower() in seen:
            continue
        seen.add(t.lower())
        out.append(t)
    return out


def apply_tag_rules(site_id, tags):
    """Global tag rules (site_id unused - rules apply to every site)."""
    return _apply(tags, load_rules()["skip"])


def apply_performer_rules(performers):
    return _apply(performers, load_rules()["pskip"])


TAG_RULES_TEMPLATE = """# Skip lists for ALL sites. Any capitalization. Lines starting with # are notes.

[skip tags]

[skip performers]
"""


def tag_rules_text():
    try:
        with open(TAG_RULES_FILE, encoding="utf-8") as f:
            return _new_headers(f.read())
    except OSError:
        return TAG_RULES_TEMPLATE


def save_tag_rules_text(text):
    """Replace the whole file (sidebar editor). Keeps the previous version as tag_rules.txt.bak."""
    os.makedirs(os.path.dirname(TAG_RULES_FILE), exist_ok=True)
    if os.path.exists(TAG_RULES_FILE):
        with open(TAG_RULES_FILE, encoding="utf-8") as f:
            old = f.read()
        with open(TAG_RULES_FILE + ".bak", "w", encoding="utf-8") as f:
            f.write(old)
    if not text.endswith("\n"):
        text += "\n"
    with open(TAG_RULES_FILE, "w", encoding="utf-8") as f:
        f.write(text)


def add_tag_rule(kind, tag):
    """Add one skip from the cards: kind skip (tags) or pskip (performers)."""
    tag = (tag or "").strip()
    if not tag or kind not in RULE_SECTIONS:
        raise RuntimeError("Bad rule")
    lines = tag_rules_text().splitlines()
    header = RULE_SECTIONS[kind]

    # find the section (create it if missing)
    idx = next((i for i, l in enumerate(lines) if l.strip().lower() == header), None)
    if idx is None:
        lines += ["", header]
        idx = len(lines) - 1
    end = next((i for i in range(idx + 1, len(lines)) if lines[i].strip().startswith("[")), len(lines))
    if any(l.strip().lower() == tag.lower() for l in lines[idx + 1:end]):
        return

    # insert after the last non-blank line of the section
    pos = end
    while pos > idx + 1 and not lines[pos - 1].strip():
        pos -= 1
    lines.insert(pos, tag)
    save_tag_rules_text("\n".join(lines))


def tag_rules_summary():
    r = load_rules()
    return {"skip": sorted(r["skip"]), "pskip": sorted(r["pskip"]), "text": tag_rules_text()}


# ------------------------------------------------------------ query list --
# QUERY_FILE - shared with Goon Cleanup and Goon UI. Format: "TYPE | SEARCH TEXT | IDENTIFIERS"
# (e.g. "performer | Jane Doe | 60 - 62"), # lines = the user's notes (KEY lines name the numbers).
# The page parses it; here we only read and write the whole file.


def _stamp(text):
    import hashlib
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def query_text():
    try:
        with open(QUERY_FILE, encoding="utf-8") as f:
            text = f.read()
        exists = True
    except OSError:
        text, exists = "", False
    return {"text": text, "stamp": _stamp(text), "exists": exists, "path": QUERY_FILE}


def save_query_text(text, stamp):
    """Replace the whole file. Refused if it changed since the editor loaded it
    (e.g. Cleanup added a line meanwhile). Keeps the previous version as .bak."""
    cur = query_text()
    os.makedirs(os.path.dirname(QUERY_FILE), exist_ok=True)
    if stamp != cur["stamp"]:
        raise RuntimeError("query_me.txt changed since you opened it (another plugin probably "
                           "added a line). Use Reload, then make your edits again.")
    if text and not text.endswith("\n"):
        text += "\n"
    if cur["exists"]:
        with open(QUERY_FILE + ".bak", "w", encoding="utf-8") as f:
            f.write(cur["text"])
    tmp = QUERY_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, QUERY_FILE)   # all at once, so a reader never sees half a file
    return query_text()


# Identifiers (repo README "query_me.txt"): numbers after the second "|", joined with " - ".
# A line without one counts as the lowest find number of its type (performer 60, studio 70,
# scene 80); when code rewrites a line it writes its identifiers explicitly.
LOWEST_ID = {"performer": 60, "studio": 70, "scene": 80}


def _parse_query_line(raw):
    """(type, text, ids or None) for a TYPE | TEXT [| IDS] line, else None."""
    l = raw.strip()
    if not l or l.startswith("#") or "|" not in l:
        return None
    parts = [p.strip() for p in l.split("|")]
    qtype, text = parts[0].lower(), parts[1]
    ids = None
    if len(parts) > 2:
        ids = sorted({int(x) for x in re.findall(r"\d+", parts[2])}) or None
    return qtype, text, ids


def _write_query(cur, lines):
    os.makedirs(os.path.dirname(QUERY_FILE), exist_ok=True)
    if cur["exists"]:
        with open(QUERY_FILE + ".bak", "w", encoding="utf-8") as f:
            f.write(cur["text"])
    text = "\n".join(lines)
    if text and not text.endswith("\n"):
        text += "\n"
    tmp = QUERY_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, QUERY_FILE)   # all at once, so a reader never sees half a file


def _change_query(qtype, text, ident, on):
    """Add (on) or take off (off) one identifier of the line TYPE | TEXT (case ignored).
    ident None = the type's lowest. Off with no identifier left removes the line; ident
    "all" (off only) removes the whole line. Read fresh, .bak, .tmp + os.replace."""
    qtype = " ".join(str(qtype or "").split()).lower()
    text = " ".join(str(text or "").split())
    if not qtype or not text or "|" in text:
        raise RuntimeError("Nothing to change in the query list")
    low = LOWEST_ID.get(qtype)
    if ident in (None, ""):
        ident = low
    elif ident != "all":
        ident = int(ident)
    if low is None and not ident:
        # a type without identifiers (e.g. "browser | text" from Goon Browser's Add search button)
        return _plain_query_line(qtype, text, on)
    if ident is None:
        raise RuntimeError(f"No identifier given for type {qtype}")
    cur = query_text()                    # read fresh right before writing
    lines = cur["text"].split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    found, first = False, None
    out = []
    for raw in lines:
        p = _parse_query_line(raw)
        if not p or (p[0], p[1].lower()) != (qtype, text.lower()):
            out.append(raw)
            continue
        if found:                          # duplicate line: merge into the first one
            ids0 = set(_parse_query_line(out[first])[2] or ([low] if low else []))
            ids0 |= set(p[2] or ([low] if low else []))
            out[first] = f"{qtype} | {_parse_query_line(out[first])[1]} | " + " - ".join(str(i) for i in sorted(ids0))
            continue
        found, first = True, len(out)
        had = p[2] if p[2] else ([low] if low is not None else [])
        if on:
            if ident in had:
                return cur                 # already listed with it - nothing to write
            ids = sorted(set(had) | {ident})
        else:
            if ident == "all":
                continue                   # whole line goes
            if ident not in had:
                raise RuntimeError(f'"{text}" is in the query list as ' + " - ".join(str(i) for i in had)
                                   + f", not {ident} - take that one off in the query pull-down")
            ids = [i for i in had if i != ident]
            if not ids:
                continue                   # last identifier gone -> line removed
        out.append(f"{qtype} | {p[1]} | " + " - ".join(str(i) for i in ids))
    if not found:
        if not on:
            raise RuntimeError("That line isn't in query_me.txt any more")
        if ident == "all":
            raise RuntimeError("Nothing to add")
        out.append(f"{qtype} | {text} | {ident}")
    _write_query(cur, out)
    log.info(f"query_me.txt: {'added' if on else 'took off'} {ident} for {qtype} | {text}")
    return query_text()


def _plain_query_line(qtype, text, on):
    """Add / remove a "TYPE | TEXT" line that has no identifiers (case ignored)."""
    cur = query_text()
    lines = cur["text"].split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    same = lambda raw: (lambda p: bool(p) and (p[0], p[1].lower()) == (qtype, text.lower()))(_parse_query_line(raw))
    if on:
        if any(same(l) for l in lines):
            return cur
        lines.append(f"{qtype} | {text}")
    else:
        if not any(same(l) for l in lines):
            raise RuntimeError("That line isn't in query_me.txt any more")
        lines = [l for l in lines if not same(l)]
    _write_query(cur, lines)
    log.info(f"query_me.txt: {'added' if on else 'removed'} {qtype} | {text}")
    return query_text()


def set_query_line(qtype, text, on, ident=None):
    """The Query toggle on a card: on -> add the identifier (default the type's lowest),
    off -> take it off (line removed when none is left). Only by a user click (CLAUDE.md 6)."""
    if not on:
        try:
            return _change_query(qtype, text, ident, False)
        except RuntimeError as e:
            if "any more" in str(e):
                return query_text()        # already gone
            raise
    return _change_query(qtype, text, ident, True)


def remove_query_line(qtype, text, ident=None):
    """The "Done" button after searching a line from the pull-down: takes off the
    identifier it was listed under (ident None = the whole line)."""
    return _change_query(qtype, text, "all" if ident in (None, "") else ident, False)


# ------------------------------------------------------------- operations --

def split_list(text):
    """'a, b,c' -> ['a', 'b', 'c']"""
    if isinstance(text, list):
        return [str(x).strip() for x in text if str(x).strip()]
    return [p.strip() for p in (text or "").split(",") if p.strip()]


def fix_caps(text):
    """ALL-CAPS names -> first letter of each word capitalized ("JANE DOE" -> "Jane Doe").
    Anything with a lowercase letter is left as it is."""
    if not isinstance(text, str) or sum(c.isalpha() for c in text) < 2 or text != text.upper():
        return text
    import re
    return re.sub(r"(^|[\s\-/(\[\"'.])([a-z])", lambda m: m.group(1) + m.group(2).upper(), text.lower())


def _fix_list(items):
    out, seen = [], set()
    for x in items or []:
        y = fix_caps(x)
        if isinstance(y, str) and y.lower() not in seen:
            seen.add(y.lower())
            out.append(y)
    return out


def search(site_id, keywords="", performers="", tags="", sort=None, page=1, orientation=""):
    mod = load_site(site_id)
    info = getattr(mod, "INFO", {})
    if not sort and info.get("sorts"):
        sort = info["sorts"][0]["value"]
    s = get_session(site_id)
    orientation = (orientation or "").strip().lower()
    kw = {}
    if orientation and orientation in (info.get("orientations") or []):
        kw["orientation"] = orientation      # only sites that say they have sections get it
    if not (keywords or "").strip() and not split_list(performers) and not split_list(tags) \
            and hasattr(mod, "home"):
        # nothing typed: the site's own homepage list (site.py home(), optional)
        out = mod.home(s, int(page or 1), log, **kw) or {}
    else:
        out = mod.search(s, (keywords or "").strip(), split_list(performers), split_list(tags),
                         sort, int(page or 1), log, **kw)
    out.setdefault("results", [])
    for r in out["results"]:
        r["title"] = fix_caps(r.get("title"))
    out.setdefault("has_more", False)
    out.setdefault("notes", [])
    return out


def similar(url, site_id=None):
    """Videos the site lists as related to this one (site.py similar(), optional)."""
    site_id = site_id or site_for_url(url)
    if not site_id:
        raise RuntimeError(f"No site folder for {urlparse(url).hostname}")
    mod = load_site(site_id)
    if hasattr(mod, "similar"):
        out = mod.similar(get_session(site_id), url, log) or {}
    else:
        # no related-videos reader for this site: search the site for the video's own title
        d = details(url, site_id)
        out = search(site_id, d.get("title") or "") if d.get("title") else {"results": []}
        own = d.get("key")
        out = {"results": [r for r in out.get("results", []) if not own or r.get("key") != own],
               "notes": [f"{_site_name(site_id)}: similar = a search for this video's title."]}
    out.setdefault("results", [])
    for r in out["results"]:
        r["title"] = fix_caps(r.get("title"))
    out.setdefault("has_more", False)
    out.setdefault("notes", [])
    return out


def details(url, site_id=None):
    site_id = site_id or site_for_url(url)
    if not site_id:
        raise RuntimeError(f"No site folder handles {url}")
    mod = load_site(site_id)
    s = get_session(site_id)
    d = mod.details(s, url, log) or {}
    d["title"] = fix_caps(d.get("title"))
    d["performers"] = apply_performer_rules(_fix_list(d.get("performers")))
    d["tags"] = apply_tag_rules(site_id, _fix_list(d.get("tags")))
    d["suggested_tags"] = [t for t in apply_tag_rules(site_id, _fix_list(d.get("suggested_tags")))
                           if t.lower() not in {x.lower() for x in d["tags"]}]
    d.setdefault("extra", {})
    d["site"] = site_id
    d["url"] = url
    return d


# -------------------------------------------------------------------- cli --

def _cli():
    logging.basicConfig(level=logging.INFO, format="[Goon Browser] %(levelname)s: %(message)s")
    p = argparse.ArgumentParser(description="Goon Browser core - test from the terminal")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("sites")
    pl = sub.add_parser("login")
    pl.add_argument("site")
    pl.add_argument("--force", action="store_true")
    ps = sub.add_parser("search")
    ps.add_argument("site")
    ps.add_argument("--keywords", default="")
    ps.add_argument("--performers", default="")
    ps.add_argument("--tags", default="")
    ps.add_argument("--sort")
    ps.add_argument("--page", type=int, default=1)
    ps.add_argument("--orientation", default="", help="straight | gay | trans (sites with sections)")
    ps.add_argument("--limit", type=int, default=10, help="results to print")
    pd = sub.add_parser("details")
    pd.add_argument("url")
    pm = sub.add_parser("similar")
    pm.add_argument("url")
    pm.add_argument("--limit", type=int, default=10, help="results to print")
    a = p.parse_args()

    if a.cmd == "sites":
        print(json.dumps(list_sites(), indent=1))
    elif a.cmd == "login":
        get_session(a.site, force_login=a.force)
        print("logged in OK")
    elif a.cmd == "search":
        t = time.time()
        out = search(a.site, a.keywords, a.performers, a.tags, a.sort, a.page, a.orientation)
        print(f"{len(out['results'])} results in {time.time() - t:.1f}s | has_more={out['has_more']}")
        for n in out["notes"]:
            print("NOTE:", n)
        for r in out["results"][:a.limit]:
            print(f"- {r.get('title')}\n    {r.get('url')}\n    {r.get('duration_text')} | "
                  f"{r.get('rating')}% | {r.get('views')} views | {r.get('quality')} | {r.get('uploader')}")
    elif a.cmd == "details":
        print(json.dumps(details(a.url), indent=1))
    elif a.cmd == "similar":
        out = similar(a.url)
        print(f"{len(out['results'])} similar")
        for n in out["notes"]:
            print("NOTE:", n)
        for r in out["results"][:a.limit]:
            print(f"- {r.get('title')}\n    {r.get('url')}\n    {r.get('duration_text')} | {r.get('uploader')}")


if __name__ == "__main__":
    try:
        _cli()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
