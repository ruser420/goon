#!/usr/bin/env python3
"""
backend.py - Stash entry point for Goon Browser.

Stash runs this for every call from the Goon Browser page and passes JSON on
stdin: {"server_connection": {...}, "args": {"mode": ..., ...}}.

Modes (quick, run as operations):
  sites      list the site folders in the plugin's sites/
  options    all settings (DATA_DIR/options.json) + sites with login status (never passwords)
  options_save   save settings (values: {key: value}, only the keys given)
  login_save     save one site's login (site, username, password; empty password = keep)
  login_delete   delete one site's login (site)
  vpn_status     the VPN (gluetun control server): {configured, status, ip, city, country}
  vpn_set        action = on / off / swap (new server); answers like vpn_status
  vpn_key_save   save the control server's API key in the hidden logins file (key; "" = delete)
  search     run a search on one site
  similar         videos the site lists as related to one (url, site)
  details    performers / tags / suggested tags / date for one video URL
  resolve    a pasted URL: details if the site is known, else basic info from yt-dlp
  cleanup    delete leftover partial downloads
  tag_rules       read DATA_DIR/tag_rules.txt (text + parsed rules)
  tag_rule_add    add one skip from a card: kind=skip (tags) or pskip (performers), tag
  tag_rules_save  replace the whole file from the sidebar editor (keeps a .bak)
  query_me        read the shared query_me.txt (text + stamp)
  query_me_save   replace it from the editor (text, stamp; refused if the file changed)
  query_me_remove "Done" after searching a line: take off its identifier (type, text, id; no id = whole line)
  query_me_set    Query toggle on a card: add (on) / take off (off) an identifier (type, text, id = lowest)
  preview    fetch a hover-preview clip and return it as base64 (Stash's security
             rules only let its pages play video from Stash itself)

Modes (long, run as Stash jobs so they show in the job queue with progress):
  download   download one video, then queue a scan of it and a Finish Import job
  finish     (queued automatically after the scan) set the scene's details

Stash runs jobs one at a time, so the download job must NOT wait for its scan
(the scan is queued behind it). That's why the details are set by a separate
Finish Import job that is queued right after the scan.
"""
import json
import logging
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sitekit   # noqa: E402
import importer  # noqa: E402

class StashLogHandler(logging.Handler):
    """Write log lines in Stash's plugin log format so levels show correctly."""
    LEVELS = {logging.DEBUG: "d", logging.INFO: "i", logging.WARNING: "w", logging.ERROR: "e"}

    def emit(self, record):
        lvl = self.LEVELS.get(record.levelno, "i")
        sys.stderr.write(f"\x01{lvl}\x02[Goon Browser] {record.getMessage()}\n")
        sys.stderr.flush()


def progress(fraction):
    sys.stderr.write(f"\x01p\x02{max(0.0, min(1.0, fraction)):.3f}\n")
    sys.stderr.flush()


def resolve(url):
    """Info for a pasted URL."""
    site_id = sitekit.site_for_url(url)
    if site_id:
        d = sitekit.details(url, site_id)
        d["known_site"] = True
        return d
    # unknown site: ask plain yt-dlp for the basics (no download)
    try:
        r = subprocess.run([sys.executable, "-m", "yt_dlp", "-J", "--no-playlist", url],
                           capture_output=True, text=True, timeout=90)
        if r.returncode == 0:
            j = json.loads(r.stdout)
            date = j.get("upload_date")
            return {
                "url": url, "site": None, "known_site": False,
                "title": j.get("title"),
                "thumbnail": j.get("thumbnail"),
                "duration": j.get("duration"),
                "duration_text": j.get("duration_string"),
                "performers": [c for c in (j.get("cast") or []) if c],
                "tags": j.get("tags") or [],
                "suggested_tags": [],
                "description": j.get("description"),
                "date": f"{date[:4]}-{date[4:6]}-{date[6:8]}" if date and len(date) == 8 else None,
                "extra": {"Note": "No site folder for this site - using plain yt-dlp"},
            }
        reason = importer._classify_failure(r.stdout + r.stderr)
        report = importer._write_unsupported_report(url, r.stdout + r.stderr)
        raise RuntimeError(f"No site folder for this site and plain yt-dlp can't read it: {reason} "
                           f"Report saved to {report}")
    except subprocess.TimeoutExpired:
        raise RuntimeError("yt-dlp took too long reading this URL.")


PREVIEW_MAX_BYTES = 8 * 1024 * 1024


def fetch_preview(url, page_url):
    """Download a small preview clip on the server and return it base64-encoded."""
    import base64
    from urllib.parse import urlparse
    import requests

    if not url.startswith(("http://", "https://")):
        raise RuntimeError("Not a web address")
    origin = ""
    if page_url:
        u = urlparse(page_url)
        origin = f"{u.scheme}://{u.netloc}/"
    proxy = sitekit.proxy_for(sitekit.site_for_url(page_url)) if page_url else ""
    r = requests.get(url, timeout=20, stream=True,
                     proxies={"http": proxy, "https": proxy} if proxy else None,
                     headers={"User-Agent": sitekit.USER_AGENT, "Referer": origin or url})
    r.raise_for_status()
    data = bytearray()
    for chunk in r.iter_content(65536):
        data.extend(chunk)
        if len(data) > PREVIEW_MAX_BYTES:
            raise RuntimeError("Preview clip too large")
    ctype = (r.headers.get("content-type") or "video/mp4").split(";")[0]
    if not ctype.startswith(("video/", "application/octet-stream")):
        raise RuntimeError(f"Not a video ({ctype})")
    return {"type": "video/mp4" if ctype == "application/octet-stream" else ctype,
            "data": base64.b64encode(bytes(data)).decode()}


def handle(args, conn):
    mode = args.get("mode")
    stash = importer.Stash(conn)

    if mode == "sites":
        return {"sites": sitekit.list_sites()}

    if mode == "options":
        return sitekit.get_options()

    if mode == "options_save":
        values = args.get("values") or {}
        if isinstance(values, str):
            values = json.loads(values) if values.strip() else {}
        return sitekit.save_options(values)

    if mode == "login_save":
        sitekit.save_login(args.get("site") or "", args.get("username"), args.get("password"))
        return sitekit.get_options()

    if mode == "login_delete":
        sitekit.delete_login(args.get("site") or "")
        return sitekit.get_options()

    if mode == "vpn_status":
        return sitekit.vpn_status()

    if mode == "vpn_set":
        return sitekit.vpn_set(args.get("action") or "")

    if mode == "vpn_key_save":
        return sitekit.save_vpn_key(args.get("key") or "")

    if mode == "search":
        return sitekit.search(args.get("site"), args.get("keywords", ""), args.get("performers", ""),
                              args.get("tags", ""), args.get("sort"), int(args.get("page") or 1),
                              args.get("orientation") or "")

    if mode == "similar":
        return sitekit.similar(args["url"], args.get("site") or None)

    if mode == "details":
        return sitekit.details(args["url"], args.get("site") or None)

    if mode == "resolve":
        return resolve(args["url"])

    if mode == "tag_rules":
        return sitekit.tag_rules_summary()

    if mode == "tag_rule_add":
        sitekit.add_tag_rule(args.get("kind"), args.get("tag"))
        return sitekit.tag_rules_summary()

    if mode == "tag_rules_save":
        sitekit.save_tag_rules_text(args.get("text") or "")
        return sitekit.tag_rules_summary()

    if mode == "query_me":
        return sitekit.query_text()

    if mode == "query_me_save":
        return sitekit.save_query_text(args.get("text") or "", args.get("stamp") or "")

    if mode == "query_me_set":
        return sitekit.set_query_line(args.get("type") or "", args.get("text") or "",
                                      str(args.get("on")).lower() == "true", args.get("id"))

    if mode == "query_me_remove":
        return sitekit.remove_query_line(args.get("type") or "", args.get("text") or "", args.get("id"))

    if mode == "preview":
        return fetch_preview(args.get("url", ""), args.get("page", ""))

    if mode == "cleanup":
        s = sitekit.settings()
        removed = importer.cleanup(s["downloadFolder"], stash)
        logging.getLogger("goon-browser").info(f"Cleanup removed {len(removed)} file(s)")
        return {"removed": removed}

    if mode == "download":
        s = sitekit.settings()
        meta = args.get("meta") or {}
        if isinstance(meta, str):
            meta = json.loads(meta) if meta.strip() else {}
        settings = {
            "downloadQuality": s["downloadQuality"],
            "downloadFolder": s["downloadFolder"],
            "markOrganized": s["markOrganized"],
        }
        progress(0.0)
        title = meta.get("title") or args["url"]
        out = importer.download_for_job(
            args["url"], meta, stash, settings, progress,
            lambda a: stash.run_task("Finish Import", a, "Goon Browser: finish " + title))
        progress(1.0)
        return out

    if mode == "finish":
        meta = json.loads(args.get("meta") or "{}")
        return importer.finish(stash, args["path"], args["url"], meta,
                               str(args.get("organized", "true")).lower() == "true",
                               sitekit.settings()["renameOnDownload"])

    raise RuntimeError(f"Unknown mode: {mode}")


def main():
    root = logging.getLogger()
    root.handlers[:] = [StashLogHandler()]
    root.setLevel(logging.INFO)
    logging.getLogger("urllib3").setLevel(logging.WARNING)

    try:
        data = json.loads(sys.stdin.read() or "{}")
        args = data.get("args") or {}
        result = handle(args, data.get("server_connection") or {})
        sys.stdout.write(json.dumps({"output": result}))
    except Exception as e:
        logging.getLogger("goon-browser").error(str(e))
        sys.stdout.write(json.dumps({"error": str(e)}))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
