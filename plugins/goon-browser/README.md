# Goon Browser

Searches video sites (with your own login where needed), lets you review performers and tags
against your Stash, and downloads straight into your library. Opens from the **Browser**
button in Stash's top bar.

Shown in Stash as **Goon Browser** (id `goon-browser`), installed from the `goon` plugin
source. Paths below are **inside the Stash container**.

## Requirements

- Stash with Python 3 available to plugins, plus the `requests` module.
- **yt-dlp** importable by that Python. If Stash runs in Docker, install it into a folder
  you mount into the container and add to `PYTHONPATH`, so it survives container updates:
  ```
  pip install --target /pylibs -U --pre "yt-dlp[default]"
  ```
  (with `/pylibs` mounted from the host and `PYTHONPATH=/pylibs` set for the container).
  Update it the same way when a site stops downloading.

## Settings

Stash **Settings > Goon Browser** (a tab after Goon UI's and Goon Cleanup's; the cog at the bottom of the
Browser sidebar opens it). Nothing is in Stash's Plugins settings. Every change saves at once.

| Setting | What it does |
|---|---|
| Quality | best / 1080p / 720p / 480p - highest available up to that (default best) |
| Download folder | where finished videos go; must be inside a Stash library path. Default `/collection/Downloads` |
| Details loaded at once | how many result cards fill in performers/tags at the same time (1-10, default 4) |
| Mark as organized | on = downloaded scenes are marked organized (default on) |
| Rename on download | on = after the import, the file is moved and renamed with Goon Cleanup's Files settings (its folder and file-name patterns). Needs Goon Cleanup. Default on |
| Orientation boxes | Straight / Gay / Trans: the tags each box in the sidebar's **Every download** section adds. Blank = no box. Or "Goon UI's orientation presets" to use the tags set in Goon UI (needs Goon UI) |
| Sites | a login per site, for sites that need one |

### Getting eporner working

eporner only lets logged-in users search and download properly.

1. Make a free account on eporner.com.
2. Open Stash **Settings > Goon Browser** (or the cog at the bottom of the Browser sidebar),
   go to **Sites** and click the red **Login not set** button next to Eporner. Enter the username and password
   and Save; the button turns blue.
3. Pick **Eporner** and search. The first search logs in and keeps the
   cookies in the data folder; the login is re-checked every 30 minutes.

If eporner downloads fail with "Unable to extract hash", the login didn't work: check the
username/password. "Authorization failed" is handled by the yt-dlp fix that ships with the
plugin (`sites/eporner/yt-dlp-fixes/`).

xvideos works without a login.

## Pages

One page, `/browser`: search sidebar on the left, result cards on the right.

### The result cards

- **Similar** (right of the title): replaces the results with the videos the site lists as
  related to that one (xvideos, eporner, pornzog read the site's own "related" list; any
  other site searches for the video's title). Search again to go back.
- **Studio** (under Tags): pick one from your Stash (or **Add new studio to Stash**) for just
  that video; it wins over Every download's studio, which is shown greyed when none is set.
- Tags on a card are the site's tags. **Suggested** are extra site keywords; click to add.
  Site names in ALL CAPS (titles, performers, tags) are shown with normal capitals
  ("JANE DOE" -> "Jane Doe").
- **add a performer / add a tag** under the chips: suggestions from your Stash (name or
  alias) show as you type; click one and it's added at once. A name that isn't in Stash:
  **Add new ...** (created in Stash on download).
- Tags and performers are matched against your Stash (name or alias). The card shows only
  names that will be used, under their real Stash name, each with × (remove from this video).
- Everything from the site that is NOT in Stash, plus anything you removed, goes to the
  **New tags (N) / New performers (N)** floating panel:
  - **Add to this scene**: created in Stash on download.
  - **Exclude always**: adds the name to the skip list (every site).
  - **Merge...**: pick an existing tag/performer (recommendations + search; each option
    shows its scene count, hover or ⓘ shows description and aliases). After confirming:
    - the name isn't in Stash → added as an **alias** of the one you picked;
    - the name is its own tag/performer → Stash **merge** (scenes move, the old one is
      deleted, its name kept as an alias). Permanent;
    - you typed a new name → it's created, with the site's name as its alias.

  Because Stash matches aliases, merged names are recognised on every site from then on.

### The sidebar

From the top:
- **Site**: one site, or **All sites** (searches every site at once; results take turns
  from each site, and Sort by shows the sorts every site has).
- **Keywords**, with an × to clear.
- **Sort by**.
- **Tags** and **Performers**: pick from your Stash (name or alias; a name that isn't in Stash
  can still be used). The **+ / −** button left of the box says what the next name does:
  green **+** = with it (sent to the site's search), red **−** = without it (results are
  hidden once their details show that tag or performer). Names show as chips above the box;
  × removes one.
- **Length** min / max (minutes). Cards outside it are hidden and don't load details;
  **Load more** keeps fetching (up to 5 pages) until something fits.
- Opening the Browser runs the default search. With no keywords (or an empty **Search**) a
  site shows its own front page list, which changes daily (xvideos, eporner; pornzog: newest).
  xvideos' front page shows only its "Adult content" part (its "Soft content" part is skipped).
  Picking another **Site** runs the search again on that site (its front page with no keywords).
  Opening `/browser?q=Jane Doe`, or a name put in the search box while the page opens (e.g.
  Goon UI's performer **Browser** button), keeps that name and searches it instead of the default keywords.
- **Search**, then **Set as default**: the Browser opens with everything in the sidebar as it
  is now - site, keywords, sort, tags, performers, length and Every download.
- Query list (see below).
- **Every download** - added to every video you download while it's set (on top of each
  card's own tags/performers): the orientation boxes (set up in Settings), **Tags** and
  **Performers** and one **Studio** (pick existing ones, or **Add new ... to Stash**). Chips above each box; ×
  removes. Separate from the search's with/without names. With exactly one orientation box
  ticked, sites that keep sections apart search that section too (xvideos: Gay / Trans).
- Paste a URL, Select all / none, **Edit Skipped**, Clean up downloads, and the cog.
- The browser tab reads "Stash - Browser" while the page is open.

### Settings (Stash Settings > Goon Browser)

Two tabs; the last one used opens next time. A red dot on the cog and on the Sites tab means
a site needs a login that isn't saved yet.

- **General**: Downloads (see Settings above) and **Orientation boxes**.
- **Sites**: every site with its login button. Red = needs a login and none is saved,
  blue = saved (shows the username). Click it to enter, change or delete the login.
  When changing, leave the password empty to keep the saved one. The password is
  never shown or sent back to the page. A new login takes effect on the next search.
  Under each site, an optional **Proxy** (`http://host:port` or `socks5://host:port`): that
  site's searches, video pages, previews and downloads go through it. Sites answer by the
  address of the Stash server, not your own browser - a VPN on your computer doesn't change
  what Stash gets. To use a VPN for one site, run a VPN container next to Stash that offers
  an HTTP proxy (e.g. gluetun with HTTPPROXY=on, on the same docker network) and enter
  `http://<container name>:8888`. Leave out passwords if you can (the proxy is kept in
  options.json, not the hidden logins file). socks5 needs PySocks in the Stash container.
- **VPN** (under the sites): for a gluetun container next to Stash. **Control address** is
  gluetun's control server (e.g. `http://gluetun:8000`), **API key** its `X-API-Key` (kept in
  the hidden logins file, never sent back to the page; blank = none), **Proxy** its HTTP proxy
  (e.g. `http://gluetun:8888`). With a control address set, a **VPN** button shows at the
  bottom of the Browser sidebar, next to the cog:
  - **VPN off** (grey): click to start the VPN; every site then goes through the VPN proxy.
  - **VPN on · City** (green, hover for the address): click to stop the VPN; sites go direct.
  - **VPN down** (red): on, but the VPN isn't connected, so sites are blocked (the proxy never
    falls back to your own address). Wait, click **New server**, or turn it off.
  - **New server** (while on): disconnects and connects again to another random server.
  A site's own Proxy above always wins over the VPN.

### Edit Skipped

The **Edit Skipped** sidebar button edits `tag_rules.txt`:
```
[skip tags]           tags never used, one per line (older files' [skip] is read the same)
[skip performers]     performer names never used
```
Any capitalization; `#` lines are notes. Saving keeps the previous version as `.bak`.

### Query list

The shared search list (`/plugins/data/global/query_me.txt`, format in the
[repo README](../../README.md#query_metxt---the-shared-search-list); Goon Cleanup's and Goon UI's
Query buttons add lines). Lines are `TYPE | SEARCH TEXT | IDENTIFIERS`, e.g.
`performer | Jane Doe | 60 - 62`; a line with no identifier counts as the lowest of its type
(performer 60, studio 70, scene 80).

- **Search from query list** (under Search): types → identifiers (named from the `# 60 - ...`
  KEY lines at the top of the file) → lines. A line with two identifiers shows under both.
  Clicking a line puts its search text into Keywords. Re-reads the file each time.
  The picked line then shows under the dropdown with two buttons: **Done - remove** takes the
  identifier you picked it under off that line (the line goes when none is left; previous
  version kept as `query_me.txt.bak`); **× Keep** just hides it and leaves the line as it is. The **×** at the end of a line in the
  pull-down does the same as Done - remove without searching it.
- **Add search to query list** (under the pull-down): adds the Keywords box as
  `browser | keywords` (no identifiers).
- **Q on a performer chip** (result cards): an on/off toggle for identifier 60. **Q** adds
  `performer | Name | 60` (or adds 60 to the name's line); **Q✓** (green) means the line has
  60 - click to take just 60 off (the line goes when nothing is left).

### What happens when you click Download

Stash runs jobs one at a time, so a download is three queued jobs:

1. **Goon Browser: <title>**: logs in if needed and downloads with yt-dlp (site cookies,
   that site's yt-dlp fixes, your quality).
2. **Scanning...**: Stash scans just that file with your saved scan options.
3. **Goon Browser: finish**: sets title, URL, date, description, performers, tags and
   organized. Performers and tags match existing ones by exact name or alias (any
   capitalization); anything else is created.
   Then, with **Rename on download** on, it asks Goon Cleanup to move and rename the file
   with Cleanup's Files settings (e.g. into `/collection/organized/`). If Cleanup isn't
   installed or its pattern can't name the scene, the file stays in the download folder and
   the reason is in the log. A rename shows in Cleanup's Files history and can be undone there.

(The download job never waits for its own scan; that would deadlock Stash's job queue.)

### Clean up downloads

The sidebar button removes leftover partial downloads, and finished videos in the download
folder that Stash has no scene for and that are over 1 hour old.

## Data

Kept outside the plugin folder, so updates and reinstalls never touch it:

```
/plugins/data/goon/goon-browser/ private data
  tag_rules.txt                  skip lists for every site (see Pages > Edit Skipped)
  options.json                   all settings (Settings > Goon Browser) and the sidebar default
  <site>/cookies.txt             login cookies, created/refreshed automatically
  <site>/.categories.json        site caches
  _unsupported/<domain>.txt      report when a pasted URL from an unknown site fails

/plugins/data/global/query_me.txt   search list shared with Goon Cleanup
/plugins/data/global/.logins.json   site logins (Settings > Goon Browser > Sites); hidden, readable
                                    only by the user Stash runs as
```
Unfinished downloads sit in `/tmp/goon-browser` until complete, so a cancelled download
never becomes a broken scene.

## Troubleshooting

- Stash's log (Settings > Logs) shows the plugin's lines prefixed `[Goon Browser]`.
- After an update: Settings > Plugins > Reload Plugins, then a hard refresh of the browser.
- A download that fails on a timeout, a dropped connection or an expired link (HTTP 403) is
  tried 3 times in all (10 s, then 20 s apart) before the card shows the error.

### When a site breaks

Only that site's folder needs fixing:

| Symptom | Where |
|---|---|
| "login failed" / "CSRF" | the site changed its login → `site.py` `login()` |
| searches return nothing | the site changed its pages → `site.py` search parsing |
| performers/tags empty | the video page changed → `site.py` `details()` |
| "Authorization failed" (eporner) | `sites/eporner/yt-dlp-fixes/.../eporner_fix.py` |
| "Unable to extract hash" (eporner) | not logged in → check the login settings |
| Previews don't play | browser console; clips go through backend.py's `preview` mode |
| Download stuck at "adding to Stash" | Settings > Logs: did the Finish Import job fail? |

### Testing from a terminal

Replace `<container>` with your Stash container's name and `<plugin>` with the plugin's
folder inside it.
```
K="docker exec <container> python3 <plugin>/scripts/sitekit.py"
I="docker exec <container> python3 <plugin>/scripts/importer.py"

$K sites                              list the sites
$K login eporner --force              test the login
$K search eporner --keywords "beach" --sort recent
$K details "<video url>"              performers / tags / suggestions
$I "<video url>" --quality 480p       TEST: download the file only, to the download folder
                                      (nothing added to Stash; it prints the rm command)
$I "<video url>" --import             full download + import, like the page's Download
```
On the command line the login comes from Settings (`.logins.json`), otherwise from
`/plugins/data/goon/goon-browser/<site>/login.conf` (`username=...` / `password=...`).

## Sites included

- **eporner** (login): tags = site categories; keywords offered as suggestions. Hover
  flips through still frames.
- **xvideos** (no login): tags = all keyword tags (`KEYWORD_TAGS` at the top of its
  site.py: `"apply"` or `"suggest"`). Performers are searched as keywords. Hover plays
  real preview clips. Gay and trans videos are separate sections on xvideos: tick only the
  Gay (or Trans) box under Every download and the search looks there (`typef=`).
- **pornzog** (no login): a search engine over partner tube sites (upornia, txxx, keporn,
  fuxxx, ...). Cards link to pornzog's own page for the video and show the partner under
  **From**; downloads go through the partner's player (a small yt-dlp fix in
  `sites/pornzog/yt-dlp-fixes/` handles every partner). The partner also gives the hover
  clip (once the card's details have loaded), its performers, its categories (added as
  tags, with the video's keywords - `KEYWORD_TAGS`, like xvideos; "hd" and similar are
  skipped) and its channel (shown under **Channel**). Performers and tags are searched
  as keywords. pornzog cuts connections when many pages load at once, so its cards load
  details two at a time and each page is retried up to 3 times.

Performer names can differ between sites. Add the other name as an **alias** on the
performer in Stash: downloads match aliases exactly, so no duplicate is created.

## Adding a new site

Paste a URL from the new site in the Browser first. If plain yt-dlp can't handle it,
`/plugins/data/goon/goon-browser/_unsupported/<domain>.txt` explains why:

- "no support for this site": yt-dlp can't download it at all; a site folder alone won't help.
- "wants a login or cookies" / "blocked (HTTP 403)": add a site folder with a login.
- "couldn't read the page": yt-dlp supports it but needs a login or a fix.

To add a site:

1. Create `sites/<site>/site.py` following the contract at the top of `scripts/sitekit.py`:
   `INFO` (name, domains, needs_login, search_fields, sorts), `login()`, `is_logged_in()`,
   `search()`, `details()`. Give each result a `key` (a short stable piece of the URL) so
   the Browser can spot videos already in Stash. `sites/eporner` (login) and
   `sites/xvideos` (no login) are complete working examples.
2. If it needs a login, set `needs_login: True` in `INFO`; the site then gets a login
   button in Settings > Goon Browser > Sites. Nothing to add to `goon-browser.yml`.
3. Optional: `sites/<site>/yt-dlp-fixes/yt_dlp_plugins/extractor/<fix>.py`.
4. Test with `$K sites / login / search / details`, then use the Browser.

The site appears in the Site dropdown automatically.

## Files

```
goon-browser.yml               plugin definition, tasks, settings
scripts/backend.py             Stash entry point (every call from the page lands here)
scripts/sitekit.py             generic core: loads sites, keeps logins fresh, tag rules.
                               THE SITE CONTRACT IS DOCUMENTED AT ITS TOP.
scripts/importer.py            yt-dlp download + Stash scan + scene details
dist/goon-browser.js / .css    the page (plain JavaScript, no build step)
sites/<site>/site.py           one folder per website: login, search, video details
sites/<site>/yt-dlp-fixes/yt_dlp_plugins/extractor/*.py
                               yt-dlp fixes used only for that site's downloads
```
No private data lives in the plugin folder - it's replaced on every update.
