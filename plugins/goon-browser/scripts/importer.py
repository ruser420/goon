#!/usr/bin/env python3
"""
importer.py - download a video with yt-dlp and add it to Stash.

Steps:
  1. Work out which site the URL belongs to (<plugin>/sites/<site>/). For a known site:
     log in, pass its cookies, and load its yt-dlp fixes (sites/<site>/yt-dlp-fixes/).
     For an unknown site: try plain yt-dlp; on failure write a diagnostic
     report to DATA_DIR/_unsupported/<domain>.txt (see README: "Adding a new site").
  2. Download to the download folder at the chosen quality.
  3. Ask Stash to scan just that file, find the new scene, and set:
     title, URL, date, description, performers, tags (exact name/alias match,
     created if missing, DATA_DIR/tag_rules.txt applied), organized.

Command line test (inside the container):
  python3 importer.py <url> [--quality 480p] [--folder /collection/Downloads]
      TEST ONLY: downloads the file to the normal download folder and prints what would be set.
      Nothing is added to Stash (no scan, no scene, no tags/performers created).
  python3 importer.py <url> --import [--title ".."] [--performers "a, b"] [--tags "x, y"]
                            [--description ".."] [--quality 480p] [--folder /collection/Downloads]
      the full import, like the Browser page's Download.
  If Stash has a username/password, set STASH_API_KEY (Settings > Security > API Key):
  docker exec -e STASH_API_KEY=... <container> python3 importer.py <url>
"""
import argparse
import json
import logging
import os
import re
import subprocess
import sys
import time
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sitekit  # noqa: E402

log = logging.getLogger("goon-browser")

# Unfinished downloads live here (outside the library) until complete,
# so a cancelled/failed download never ends up as a broken scene.
TEMP_DIR = "/tmp/goon-browser"

PLUGIN_ID = "goon-browser"

DEFAULTS = {
    "downloadQuality": "best",
    "downloadFolder": "/collection/Downloads",
    "markOrganized": True,
}


# ------------------------------------------------------------ stash api --

class Stash:
    """Minimal Stash GraphQL client."""

    def __init__(self, server_connection=None):
        import requests
        self.s = requests.Session()
        conn = server_connection or {}
        if conn:
            scheme = conn.get("Scheme") or "http"
            host = conn.get("Host") or "localhost"
            if host in ("0.0.0.0", "::"):
                host = "localhost"
            self.url = f"{scheme}://{host}:{conn.get('Port') or 9999}/graphql"
            ck = conn.get("SessionCookie") or {}
            if ck.get("Name"):
                self.s.cookies.set(ck["Name"], ck.get("Value", ""))
        else:
            self.url = os.environ.get("STASH_URL", "http://localhost:9999") + "/graphql"
        if os.environ.get("STASH_API_KEY"):
            self.s.headers["ApiKey"] = os.environ["STASH_API_KEY"]

    def q(self, query, variables=None):
        r = self.s.post(self.url, json={"query": query, "variables": variables or {}}, timeout=60)
        if r.status_code in (401, 403):
            raise RuntimeError("Stash refused the request (login needed). Set STASH_API_KEY.")
        data = r.json()
        if data.get("errors"):
            raise RuntimeError("Stash error: " + "; ".join(e.get("message", "") for e in data["errors"]))
        return data["data"]

    # --- exact-name lookup (name or alias, any capitalization), create if missing.
    # per_page -1: Stash's partial-match search can return many tags/performers, and the
    # exact one must not be cut off by the default page of 25.
    def _find_or_create(self, kind, name):
        name = name.strip()
        want = name.lower()
        if kind == "performer":
            q = """query($v:String!){
                a:findPerformers(performer_filter:{name:{value:$v,modifier:EQUALS}}, filter:{per_page:-1}){performers{id name alias_list}}
                b:findPerformers(performer_filter:{aliases:{value:$v,modifier:INCLUDES}}, filter:{per_page:-1}){performers{id name alias_list}} }"""
            found = self.q(q, {"v": name})
            cands = found["a"]["performers"] + found["b"]["performers"]
            alias_field, create = "alias_list", "mutation($n:String!){ performerCreate(input:{name:$n}){id} }"
        elif kind == "studio":
            q = """query($v:String!){
                a:findStudios(studio_filter:{name:{value:$v,modifier:EQUALS}}, filter:{per_page:-1}){studios{id name aliases}}
                b:findStudios(studio_filter:{aliases:{value:$v,modifier:INCLUDES}}, filter:{per_page:-1}){studios{id name aliases}} }"""
            found = self.q(q, {"v": name})
            cands = found["a"]["studios"] + found["b"]["studios"]
            alias_field, create = "aliases", "mutation($n:String!){ studioCreate(input:{name:$n}){id} }"
        else:
            q = """query($v:String!){
                a:findTags(tag_filter:{name:{value:$v,modifier:EQUALS}}, filter:{per_page:-1}){tags{id name aliases}}
                b:findTags(tag_filter:{aliases:{value:$v,modifier:INCLUDES}}, filter:{per_page:-1}){tags{id name aliases}} }"""
            found = self.q(q, {"v": name})
            cands = found["a"]["tags"] + found["b"]["tags"]
            alias_field, create = "aliases", "mutation($n:String!){ tagCreate(input:{name:$n}){id} }"

        for c in cands:
            if c["name"].strip().lower() == want or any(a.strip().lower() == want for a in c.get(alias_field) or []):
                return c["id"]
        try:
            created = self.q(create, {"n": name})
        except RuntimeError as e:
            # e.g. "name 'Pink Pussy' is used as alias for 'Pink Labia'" -> use that one
            m = re.search(r"alias for '([^']+)'", str(e))
            if m:
                return self._find_or_create(kind, m.group(1))
            raise
        log.info(f"Created {kind}: {name}")
        key = {"performer": "performerCreate", "studio": "studioCreate"}.get(kind, "tagCreate")
        return created[key]["id"]

    def performer_id(self, name):
        return self._find_or_create("performer", name)

    def tag_id(self, name):
        return self._find_or_create("tag", name)

    def studio_id(self, name):
        return self._find_or_create("studio", name)

    # Your saved scan defaults (Settings > Tasks > Scan); used if Stash can't be asked.
    SCAN_FALLBACK = {"scanGenerateCovers": True, "scanGeneratePreviews": True,
                     "scanGenerateImagePreviews": False, "scanGenerateSprites": True,
                     "scanGeneratePhashes": True, "scanGenerateThumbnails": False,
                     "scanGenerateClipPreviews": False}

    def scan_options(self):
        """The scan options you have saved in Stash, so downloads match your normal scans."""
        try:
            d = self.q("""{ configuration { defaults { scan {
                scanGenerateCovers scanGeneratePreviews scanGenerateImagePreviews
                scanGenerateSprites scanGeneratePhashes scanGenerateThumbnails
                scanGenerateClipPreviews } } } }""")["configuration"]["defaults"]["scan"]
            if d:
                return {k: bool(v) for k, v in d.items() if v is not None}
        except Exception as e:
            log.warning(f"Could not read scan defaults, using built-in ones: {e}")
        return dict(self.SCAN_FALLBACK)

    def start_scan(self, path):
        """Queue a scan of one file and return its job id (doesn't wait)."""
        opts = self.scan_options()
        log.info("Scanning with: " + ", ".join(k.replace("scanGenerate", "") for k, v in opts.items() if v))
        return self.q("mutation($i:ScanMetadataInput!){ metadataScan(input:$i) }",
                      {"i": {"paths": [path], **opts}})["metadataScan"]

    def run_task(self, task_name, args, description=None, plugin_id=PLUGIN_ID):
        """Queue one of this plugin's tasks as a Stash job."""
        try:
            return self.q("mutation($p:ID!,$t:String!,$d:String,$a:Map){ runPluginTask(plugin_id:$p, task_name:$t, description:$d, args_map:$a) }",
                          {"p": plugin_id, "t": task_name, "d": description, "a": args})["runPluginTask"]
        except RuntimeError:
            return self.q("mutation($p:ID!,$t:String!,$a:Map){ runPluginTask(plugin_id:$p, task_name:$t, args_map:$a) }",
                          {"p": plugin_id, "t": task_name, "a": args})["runPluginTask"]

    def scan_file(self, path, timeout=1800):
        opts = self.scan_options()
        log.info("Scanning with: " + ", ".join(k.replace("scanGenerate", "") for k, v in opts.items() if v))
        job = self.q("mutation($i:ScanMetadataInput!){ metadataScan(input:$i) }",
                     {"i": {"paths": [path], **opts}})["metadataScan"]
        end = time.time() + timeout
        while time.time() < end:
            st = self.q("query($id:ID!){ findJob(input:{id:$id}){ status } }", {"id": job})["findJob"]
            if not st or st["status"] in ("FINISHED", "CANCELLED", "FAILED"):
                break
            time.sleep(2)

    def scene_by_path(self, path, tries=10):
        for _ in range(tries):
            res = self.q("""query($p:String!){ findScenes(scene_filter:{path:{value:$p,modifier:EQUALS}}){ scenes{id} } }""",
                         {"p": path})["findScenes"]["scenes"]
            if res:
                return res[0]["id"]
            if tries > 1:
                time.sleep(2)
        return None

    def update_scene(self, scene_id, fields):
        self.q("mutation($i:SceneUpdateInput!){ sceneUpdate(input:$i){ id } }", {"i": {"id": scene_id, **fields}})


# --------------------------------------------------------------- yt-dlp --

def _format_for(quality):
    m = re.match(r"(\d+)p", str(quality or ""))
    if not m:
        return "bv*+ba/b"
    h = m.group(1)
    return f"bv*[height<={h}]+ba/b[height<={h}]/bv*+ba/b"


def _safe_name(text):
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", text or "").strip().strip(".")
    return text[:180] or "video"


DOWNLOAD_TRIES = 3
TRANSIENT = ("timed out", "timeout", "connection reset", "connection aborted", "remote end closed",
             "remotedisconnected", "eof occurred", "ssl", "temporarily", "http error 5", "http error 429",
             "http error 403", "incomplete", "unable to download webpage")


def _is_transient(output):
    """Errors that often go away on a second try (slow partner servers, expired links)."""
    o = output.lower()
    return "unsupported url" not in o and any(k in o for k in TRANSIENT)


def _classify_failure(output):
    o = output.lower()
    if any(k in o for k in ("timed out", "timeout", "remote end closed", "connection reset", "connection aborted")):
        return (f"The site was too slow or cut the connection (tried {DOWNLOAD_TRIES} times) - "
                "usually the partner's server; try again later.")
    if "unsupported url" in o:
        return "yt-dlp has no support for this site (Unsupported URL)."
    if any(k in o for k in ("login", "log in", "sign in", "cookies", "authorization", "account")):
        return "The site wants a login or cookies (yt-dlp says it needs authentication)."
    if "http error 403" in o or "forbidden" in o:
        return "The site blocked the download (HTTP 403 - often needs login/cookies or a different IP)."
    if "http error 404" in o:
        return "The video was not found (HTTP 404) - check the URL."
    if "unable to extract" in o:
        return "yt-dlp supports the site, but couldn't read the page (site changed, or login needed)."
    if "geo" in o and "restrict" in o:
        return "The video is region-locked."
    return "Unknown failure - see the full yt-dlp output in the report."


def _write_unsupported_report(url, output):
    domain = (urlparse(url).hostname or "unknown").lower().removeprefix("www.")
    folder = os.path.join(sitekit.DATA_DIR, "_unsupported")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{domain}.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write("Goon Browser - unsupported site report\n")
        f.write(f"Date:   {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
        f.write(f"URL:    {url}\n")
        f.write(f"Domain: {domain}\n")
        f.write(f"Reason: {_classify_failure(output)}\n\n")
        f.write("To add this site, create sites/{0}/site.py in the plugin (see README: 'Adding a new site').\n".format(domain.split(".")[0]))
        f.write("If it needs a login, set INFO needs_login and enter the login in the page's Options (cog).\n\n")
        f.write("----- yt-dlp output -----\n")
        f.write(output[-20000:])
    return path


def run_ytdlp(url, folder, quality, title, site_id, progress=None):
    """Download; returns the final file path. Raises RuntimeError with a readable message."""
    os.makedirs(folder, exist_ok=True)
    # yt-dlp treats % as a template marker, so escape it in our own title
    name = (_safe_name(title).replace("%", "%%") + " [%(id)s].%(ext)s") if title else "%(title).180B [%(id)s].%(ext)s"
    os.makedirs(TEMP_DIR, exist_ok=True)
    cmd = [sys.executable, "-m", "yt_dlp",
           "-f", _format_for(quality),
           "-P", f"home:{folder}", "-P", f"temp:{TEMP_DIR}",
           "-o", name,
           "--no-playlist", "--newline", "--progress",
           "--no-mtime",              # file date = download date (not the site's), so new scenes sort as new
           "--extractor-retries", "3",  # sites that drop a connection now and then (pornzog)
           "--socket-timeout", "30", "--retries", "10", "--fragment-retries", "10",
           "--progress-template", "download:SBPROGRESS %(progress._percent_str)s",
           "--print", "after_move:SBFILE %(filepath)s"]

    if site_id:
        sitekit.get_session(site_id)  # make sure the cookies are logged in and fresh
        cookies = sitekit.cookie_file(site_id)
        if os.path.exists(cookies):
            cmd += ["--cookies", cookies]
        proxy = sitekit.proxy_for(site_id)
        if proxy:
            cmd += ["--proxy", proxy]        # the site's proxy (Settings > Goon Browser > Sites)
        # yt-dlp fixes: sites/<site>/<any folder>/yt_dlp_plugins/...  (e.g. yt-dlp-fixes/)
        # (--plugin-dirs treats each SUBFOLDER of the given folder as a plugin package)
        plugin_dir = sitekit.site_code_dir(site_id)
        if any(os.path.isdir(os.path.join(plugin_dir, d, "yt_dlp_plugins")) for d in os.listdir(plugin_dir)):
            cmd += ["--plugin-dirs", plugin_dir]
    cmd.append(url)

    log.info(f"Downloading {url} ({quality}) ...")
    env = dict(os.environ, TERM="xterm")  # yt-dlp hides progress without a terminal
    for attempt in range(1, DOWNLOAD_TRIES + 1):
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
        lines, filepath = [], None
        for line in proc.stdout:
            line = line.rstrip()
            lines.append(line)
            if line.startswith("SBPROGRESS"):
                m = re.search(r"([\d.]+)%", line)
                if m and progress:
                    progress(float(m.group(1)) / 100.0)
            elif line.startswith("SBFILE "):
                filepath = line[7:].strip()
        proc.wait()
        output = "\n".join(lines)
        ok = proc.returncode == 0 and filepath and os.path.exists(filepath)
        if ok or attempt == DOWNLOAD_TRIES or not _is_transient(output):
            break
        # a slow or flaky server: wait, then run again (yt-dlp carries on from the .part file,
        # and a fresh run also gets a fresh video link if the old one expired)
        last = [l for l in lines if "ERROR" in l][-1:]
        log.warning(f"Download attempt {attempt} failed ({last[0] if last else 'no error line'}) - trying again")
        time.sleep(10 * attempt)

    if proc.returncode != 0 or not filepath or not os.path.exists(filepath):
        reason = _classify_failure(output)
        if not site_id:
            report = _write_unsupported_report(url, output)
            raise RuntimeError(f"No site folder for {urlparse(url).hostname} and plain yt-dlp failed: {reason} "
                               f"Report: {report}")
        last = [l for l in lines if "ERROR" in l][-1:] or lines[-1:]
        raise RuntimeError(f"Download failed ({site_id}): {reason} {last[0] if last else ''}")
    return filepath


# ---------------------------------------------------------------- import --

def prepare(url, meta=None):
    """Work out the site and the final metadata (filling gaps from the site's details)."""
    meta = dict(meta or {})
    site_id = sitekit.site_for_url(url)
    if site_id and any(k not in meta for k in ("title", "performers", "tags", "date")):
        try:
            d = sitekit.details(url, site_id)
            for k in ("title", "performers", "tags", "description", "date"):
                meta.setdefault(k, d.get(k))
        except Exception as e:
            log.warning(f"Could not read details from {site_id}: {e}")
    meta["performers"] = sitekit.apply_performer_rules(sitekit.split_list(meta.get("performers")))
    tags = sitekit.split_list(meta.get("tags"))
    meta["tags"] = sitekit.apply_tag_rules(site_id, tags)   # global rules, any site
    return site_id, meta


def _settings(stash, settings):
    return {**DEFAULTS, **{k: v for k, v in (settings or sitekit.settings()).items() if v not in (None, "")}}


CLEANUP_ID = "goon-cleanup"


def rename_with_cleanup(stash, scene_id):
    """Move/rename the new scene's file with Goon Cleanup's Files settings (its folder and
    file-name patterns), through Cleanup's own "files.move" operation - one naming engine for
    both plugins. Returns the new path, or None if nothing moved. Never raises."""
    try:
        d = stash.q("mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
                    {"p": CLEANUP_ID, "a": {"mode": "files.move", "ids": [str(scene_id)], "kind": "download"}})
        r = d.get("runPluginOperation") or {}
    except Exception as e:
        log.warning(f"Scene {scene_id} not renamed: Goon Cleanup's Files didn't answer ({e}). "
                    "Is Goon Cleanup installed? The file stays in the download folder.")
        return None
    for x in r.get("notMoved") or []:
        log.warning(f"Scene {scene_id} not renamed: {x.get('message') or x.get('status')}")
    moved = None
    for x in r.get("results") or []:
        if x.get("ok"):
            moved = x.get("to")
            log.info(f"Scene {scene_id} renamed: {x.get('to')}")
        else:
            log.warning(f"Scene {scene_id} rename failed: {x.get('error')}")
    if moved is None and not (r.get("notMoved") or r.get("results")):
        log.info(f"Scene {scene_id}: already where Goon Cleanup's Files settings put it")
    return moved


def finish(stash, path, url, meta, mark_organized=True, rename=False):
    """After Stash has scanned the file: find the scene and set its details,
    then (rename) move/rename it with Goon Cleanup's Files settings."""
    scene_id = stash.scene_by_path(path)
    if not scene_id:
        raise RuntimeError(f"Downloaded {path}, but Stash did not create a scene for it. "
                           "Is the download folder inside a Stash library path?")
    fields = {"urls": [url]}
    if meta.get("title"):
        fields["title"] = meta["title"]
    if meta.get("date"):
        fields["date"] = meta["date"]
    if meta.get("description"):
        fields["details"] = meta["description"]
    # one bad performer/tag must not stop the rest: skip it with a warning
    def ids(names, lookup, kind):
        out = []
        for n in names or []:
            try:
                out.append(lookup(n))
            except Exception as e:
                log.warning(f"Skipped {kind} '{n}': {e}")
        return list(dict.fromkeys(out))

    if meta.get("performers"):
        fields["performer_ids"] = ids(meta["performers"], stash.performer_id, "performer")
    if meta.get("tags"):
        fields["tag_ids"] = ids(meta["tags"], stash.tag_id, "tag")
    if meta.get("studio"):
        sid = ids([meta["studio"]], stash.studio_id, "studio")
        if sid:
            fields["studio_id"] = sid[0]
    if mark_organized:
        fields["organized"] = True
    stash.update_scene(scene_id, fields)
    log.info(f"Scene {scene_id} updated: {meta.get('title')}")
    if rename:
        path = rename_with_cleanup(stash, scene_id) or path
    return {"file": path, "scene_id": scene_id, "title": meta.get("title"),
            "performers": meta.get("performers"), "tags": meta.get("tags")}


def _organized(settings):
    return str(settings.get("markOrganized")).lower() not in ("false", "0", "no")


def download_and_import(url, meta=None, stash=None, settings=None, progress=None):
    """Terminal use: download, scan (waiting for it), then set the details - all in one go."""
    stash = stash or Stash()
    settings = _settings(stash, settings)
    site_id, meta = prepare(url, meta)
    path = run_ytdlp(url, settings["downloadFolder"], settings["downloadQuality"],
                     meta.get("title"), site_id, progress)
    log.info(f"Downloaded: {path}")
    stash.scan_file(path)
    return finish(stash, path, url, meta, _organized(settings), bool(settings.get("renameOnDownload")))


def download_for_job(url, meta, stash, settings, progress, queue_finish):
    """
    Inside a Stash job: download, then QUEUE the scan and a 'Finish Import' job and return.
    (Stash runs jobs one at a time, so waiting for the scan here would deadlock.)
    queue_finish(args) must queue the plugin's Finish Import task with those args.
    """
    settings = _settings(stash, settings)
    site_id, meta = prepare(url, meta)
    path = run_ytdlp(url, settings["downloadFolder"], settings["downloadQuality"],
                     meta.get("title"), site_id, progress)
    log.info(f"Downloaded: {path}")
    stash.start_scan(path)
    queue_finish({"mode": "finish", "path": path, "url": url,
                  "meta": json.dumps(meta), "organized": "true" if _organized(settings) else "false"})
    log.info("Queued scan + Finish Import")
    return {"file": path}


VIDEO_EXT = (".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".flv", ".wmv")


def cleanup(folder=None, stash=None, orphan_age=3600):
    """
    Delete leftovers. Returns the list of removed files.
      - unfinished downloads (.part, .ytdl, .temp, fragments) in the temp folder and the download folder
      - finished videos in the download folder that Stash has no scene for and that are older
        than orphan_age seconds (younger ones may still be waiting for their scan/import)
    """
    removed = []

    def rm(path):
        try:
            os.remove(path)
            removed.append(path)
        except OSError as e:
            log.warning(f"Could not delete {path}: {e}")

    if os.path.isdir(TEMP_DIR):
        for name in os.listdir(TEMP_DIR):
            if os.path.isfile(os.path.join(TEMP_DIR, name)):
                rm(os.path.join(TEMP_DIR, name))

    if folder and os.path.isdir(folder):
        for name in os.listdir(folder):
            path = os.path.join(folder, name)
            if not os.path.isfile(path):
                continue
            if name.endswith((".part", ".ytdl", ".temp")) or ".part-Frag" in name or ".temp." in name:
                rm(path)
            elif (stash and name.lower().endswith(VIDEO_EXT)
                  and time.time() - os.path.getmtime(path) > orphan_age
                  and not stash.scene_by_path(path, tries=1)):
                log.info(f"Not in Stash, removing: {name}")
                rm(path)
    return removed


# ------------------------------------------------------------------- cli --

def _cli():
    logging.basicConfig(level=logging.INFO, format="[Goon Browser] %(levelname)s: %(message)s")
    p = argparse.ArgumentParser(description="Download a video and add it to Stash")
    p.add_argument("url")
    p.add_argument("--title")
    p.add_argument("--performers")
    p.add_argument("--tags")
    p.add_argument("--description")
    p.add_argument("--quality")
    p.add_argument("--folder")
    p.add_argument("--import", dest="do_import", action="store_true",
                   help="really add it to Stash (default: test - download the file only)")
    a = p.parse_args()

    meta = {k: getattr(a, k) for k in ("title", "performers", "tags", "description") if getattr(a, k) is not None}
    settings = sitekit.settings()
    if a.quality:
        settings["downloadQuality"] = a.quality
    if a.folder:
        settings["downloadFolder"] = a.folder

    last = [-1]

    def progress(f):
        pct = int(f * 100)
        if pct >= last[0] + 10:
            last[0] = pct
            print(f"  {pct}%")

    if not a.do_import:
        folder = settings["downloadFolder"]
        site_id, meta = prepare(a.url, meta)
        path = run_ytdlp(a.url, folder, settings["downloadQuality"], meta.get("title"), site_id, progress)
        print(json.dumps({"test_only": True, "file": path, "would_set": meta}, indent=1))
        print(f"Test only - nothing was added to Stash. Delete the file with:  rm {json.dumps(path)}")
        return
    out = download_and_import(a.url, meta, Stash(), settings, progress)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    try:
        _cli()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
