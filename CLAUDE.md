# Rules for this repo (read before changing anything)

This repo is a Stash plugin source: https://ruser420.github.io/goon/index.yml
Every plugin in it follows the SAME rules, so they look and behave like one set.
These rules win over a chat's own habits. Change them only with the user's agreement,
in this file, in the same commit as the code that needs the change.

## 1. Who owns what

| Path | Owner (which chat may change it) |
|---|---|
| `plugins/goon-browser/` | the Browser chat |
| `plugins/goon-cleanup/` | the Cleanup chat |
| `plugins/goon-ui/` | the UI chat |
| `plugins/<new id>/` | the chat that builds that plugin |
| `CLAUDE.md`, `README.md`, `build.py`, `.github/`, `templates/`, `.gitignore` | the repo chat (or with the user's OK) |

Never edit another plugin's folder. If a change needs both plugins (e.g. the shared query
list), agree it with the user, update this file first, then each chat changes its own plugin.
Before pushing: `git pull --rebase` (another chat may have pushed).

## 2. Names

- Shown in Stash: **Goon <Name>** (`name:` in the yml), e.g. Goon Browser, Goon Cleanup.
- Id = folder = yml file = everything on the backend: **goon-<name>**, lowercase, e.g.
  `plugins/goon-cleanup/goon-cleanup.yml`. The id never changes after the first install
  (Stash keys settings by it).
- Top-bar button: text = short label (Browser, Cleanup); title (hover tooltip) = full name
  "Goon <Name>" (the user's choice - the phone menu also shows it, that's fine).
  Element id `goon-<name>-nav`. Goon buttons sit together in the bar.
- Page address: `/<name>` (never under `/plugin/` - a refresh there 404s).
- CSS: a short prefix per plugin (`sb-` Browser, `cu-` Cleanup, `gu-` UI) so classes never clash.
- Log / console prefix: `[Goon <Name>]` - in Python log lines and JavaScript console messages.

## 3. Layout of a plugin

```
plugins/goon-<name>/
  goon-<name>.yml        name, description, version, exec, interface: raw, tasks, settings, ui
  README.md              user-facing, template in section 7
  dist/goon-<name>.js    main page file (plain JS + window.PluginApi.React, no build step)
  dist/goon-<name>.css
  dist/sections/...      optional, for big plugins (Cleanup)
  scripts/backend.py     Stash entry point: JSON on stdin, {"output"} or {"error"} on stdout
  scripts/...            more Python as needed
```
- `exec: [python, "{pluginDir}/scripts/backend.py"]`, `interface: raw`.
- Find files relative to the plugin's own folder - never hard-code `/plugins/goon/...`.
- Settings keys camelCase, displayName Title Case, description says the default.
- No `__pycache__`, `.pyc`, MD5SUMS, backups or data files in the repo.

## 4. Versions and releases

- The version lives ONLY in `goon-<name>.yml` (code that needs it reads the yml).
- Numbering: MAJOR.MINOR.PATCH. All plugins started at **1.0.0** (switchover, 2026-12-09;
  fixes made while the switchover is being verified stay 1.0.0 - counting starts after that).
  Exception (user's choice, 2026-12-12): Goon UI started at **0.0.1**, counted up to 0.0.6,
  then went to **1.0.0** on 2026-12-12 and to **1.1.1** on 2026-12-13 (user's choices, to line up with the
  other Goon plugins) and counts up from there by the same rules.
  - Every release is a PATCH bump (1.0.1, 1.0.2, ...), whatever it changes - new
    features and removed settings included.
  - MINOR (1.1.0) or MAJOR (2.0.0) only when the user says so (they decide when a set of
    updates is done). (User's rule, 2026-12-10.)
- Stash shows `1.0.0-<commit>`; build.py adds the commit, so every push shows as an update.
- Release = bump the version + update the README + commit + push to `main`. GitHub builds
  and publishes in ~1 minute. The user then clicks Settings > Plugins > Check for updates >
  Update, Reload Plugins, Cmd+Shift+R.
- Commit message: `goon-<name> <version>: what changed`.

## 5. Data

- Never inside the plugin folder (Uninstall deletes it). Container paths:
  - `/plugins/data/goon/goon-<name>/`  the plugin's own data
  - `/plugins/data/global/`            shared between plugins
- In Python, ONE constant each, overridable for testing:
  `DATA_DIR = os.environ.get("GOON_<NAME>_DATA", "/plugins/data/goon/goon-<name>")`
  `QUERY_FILE = os.environ.get("GOON_QUERY_FILE", "/plugins/data/global/query_me.txt")`
- Create folders when first writing (`os.makedirs(..., exist_ok=True)`).
- Writing a file the user or another plugin also uses: read it fresh right before writing,
  keep the previous version as `<file>.bak`, write `<file>.tmp` then `os.replace` (a reader
  never sees half a file).
- Settings go in Stash's plugin settings, not in files. Exceptions (user's choice,
  2026-12-10): site logins go in the hidden global file `/plugins/data/global/.logins.json`
  (mode 600, no .bak, entered in the plugin's own options page, the password never sent back
  to the page; Python constant `LOGINS_FILE = os.environ.get("GOON_LOGINS_FILE", ...)`), and a
  plugin may keep ALL its settings on its own options page instead, saved in its data folder
  (Goon Browser does: cog > Options, `options.json`, no Stash plugin settings at all).

## 6. The shared search list: /plugins/data/global/query_me.txt

The format is described in the repo README ("query_me.txt"). Rules for every plugin:
- The `#` lines (header) are the user's: never rewritten, never added to by code.
- Lines are `TYPE | SEARCH TEXT | IDENTIFIERS`, one per TYPE + SEARCH TEXT (case ignored);
  identifiers in number order joined with ` - `; the line goes when its last one is taken off.
- Identifiers back (user's choice, 2026-12-14; spec: project file cleanup/query-identifiers.md):
  performer 60 find scenes, 61 find new scenes, 62 update card; studio 70, 71, 72 (same);
  scene 80 lookup (86 dropped, user's choice 2026-12-14; old 86s are left as they are). A line with no identifier (written 2026-12-13)
  counts as its type's lowest (60 / 70 / 80 / 42) and is written with it when a button changes it.
  tag 42 (user's choice, 2026-12-15): Goon Cleanup's Tags Review / Coverart "Query list" pull-down
  shows `tag | NAME | 42` lines (and its x takes 42 off). Each Cleanup sidebar has one such
  pull-down for one identifier: performers 62, studios 72, tags 42. Cleanup's quick Query on
  Tags Review rows and Tags Coverart cards adds 42 (user's choice, 2026-12-18).
- Quick **Query** (every list, all plugins) adds the lowest; "Queried ✓" when the line has it;
  clicking again takes just that number off. The options button (cards and detail pages only)
  ticks any identifier of the type.
- Lines are only added or removed by a user action (a button), never automatically.
- TYPEs in use: performer, studio (Cleanup and Goon UI), scene (Cleanup and Goon UI), tag (Cleanup), browser
  (Goon Browser's "Add search to query list": `browser | keywords`, no identifiers - other plugins
  leave these lines alone; user's choice 2026-12-15).

### 6b. The "needs review" list: /plugins/data/global/review_me.txt

Format in the repo README ("review_me.txt"): `TYPE | NAME`, no identifiers. Same rules as
query_me.txt: `#` lines are the user's, one line per TYPE + NAME (case ignored), lines change
only by a user action (Cleanup's Needs review tickbox), `.bak` + `.tmp` on every write.
TYPEs in use: scene, performer, tag, studio (Cleanup).

### 6c. Other shared files (Goon UI)

`/plugins/data/global/sfw.json` (`{"on": bool}`, written only by Goon UI's SFW switch; any
plugin may follow it) and `/plugins/data/global/watch_later.txt` (`id | title`, keyed by id,
written by Goon UI). Same write rules: `.bak` + `.tmp`, `#` lines are the user's.

## 7. README of a plugin (same sections, same order)

`# Goon <Name>` - what it does + which button opens it - "Shown in Stash as ... (id ...)" -
"Paths below are inside the Stash container", then:
`## Requirements` · `## Settings` · `## Pages` (### per page/feature) · `## Data` ·
`## Troubleshooting` · plugin-specific extras (e.g. Sites included, Adding a new site) ·
`## Files` last. Copy `templates/goon-example/README.md`.
Link to the repo README for the query list format instead of repeating it.

## 8. Privacy - check before EVERY push

The repo is public. No passwords, keys, tokens, cookies; no IP addresses; no host names of
the user's machines; no user names; no server paths (`/mnt/...`, `/etc/stash`, `/opt/...`);
no real performer / studio / scene names from the user's library (use Jane Doe, Example
Title, example-studio.com). Paths in code and docs are container paths only. Quick check:
```
grep -rnoiE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b|/mnt/|/etc/stash|/opt/|@[a-z0-9-]+\.(com|net|org)' plugins templates *.md
```
(also look for names). Then commit.

## 9. Adding a new plugin

1. Agree the name with the user: shown "Goon <Name>", id `goon-<name>`, button label,
   address `/<name>`, CSS prefix, data folder.
2. Copy the template: `cp -r templates/goon-example plugins/goon-<name>`, then rename every
   `goon-example` / `Goon Example` / `example` (file names included). Set version 1.0.0.
3. Build it following sections 2-8. Test locally: `python3 -m py_compile`, `node --check`,
   `python3 build.py /tmp/site` (the zip and index.yml entry must look right).
4. Add it to the plugin table in the repo README and section 1 here (same commit).
5. Push. The user installs it from Settings > Plugins > Available Plugins > goon.
6. Give the plugin its own chat with a handoff doc in the project
   (`claude/<NAME>_HANDOFF.md`) that points to this file.

## 10. Settings page (every plugin looks the same)

User's choice, 2026-12-10. Goon Browser is the reference (`dist/goon-browser.js` OptionsPanel,
`.sb-tabs` in `dist/goon-browser.css`).
- Opened by a cog (⚙) in the plugin's own page; Close button top right of the settings panel.
  Exception (user's choice, 2026-12-12): Goon UI has no page of its own, so its settings are a
  "Goon UI" tab in Stash's Settings (between Interface and Security), same tab look inside.
  Goon Cleanup's settings moved there too (user's choice, 2026-12-13): a "Goon Cleanup" tab right
  after Goon UI's (after Interface without Goon UI), opened by Cleanup's cog; Goon Browser's tab
  (2026-12-13) goes right after Goon Cleanup's, opened by the Browser sidebar's cog. Order: Interface, Goon UI, Goon Cleanup, Goon
  Browser, Security. Each adds a `div.nav-item > a.nav-link#configuration-tabs-tab-goon-<name>`
  and shows its panel at `/settings?tab=interface#goon-<name>`.
- Tabs across the top, first tab **General**, others per topic (Browser: General, Sites).
  The last-used tab is remembered (localStorage key `goon-<name>-options-tab`); it is NOT
  part of the address (Cleanup may keep its `/cleanup/settings` route - one address, tab
  inside the page).
- Tab bar markup: `div.<p>-tabs > button.<p>-tab` (+ `.<p>-tab-on` for the active one),
  `<p>` = the plugin's CSS prefix. Look, copied exactly:
  ```
  .<p>-tabs { display:flex; gap:.25rem; margin-top:.75rem; border-bottom:1px solid rgba(255,255,255,.12); padding-bottom:.35rem; }
  .<p>-tab { background:transparent; border:0; color:inherit; opacity:.75; padding:.3rem .8rem; border-radius:6px; font-size:.9rem; }
  .<p>-tab:hover { opacity:1; background:rgba(255,255,255,.06); }
  .<p>-tab-on { opacity:1; background:rgba(255,255,255,.12); font-weight:600; }
  ```
  A red dot (`.<p>-tab-dot`, 7px, #dc3545) on a tab = something there needs the user.
- Inside a tab: `h6` section headings; label/field rows in a two-column grid; every change
  saves at once (no page-wide Save button); short grey hint under a section.
- Long pick lists (tags, performers): one search box (name AND alias) over a scrolling list
  (max-height ~280px) with the scene count on the right; click to add/remove; a missing item
  gets an "Add ... to Stash" button.

## 11. Calls between plugins

A plugin may call another Goon plugin's backend with Stash's `runPluginOperation` (an
operation, never a task - jobs run one at a time). The called plugin keeps that operation's
arguments and answer stable; changing them needs the user's OK and both chats. If the other
plugin isn't installed, the caller logs a warning and carries on.

| Caller | Calls | Args | Answer used |
|---|---|---|---|
| Goon Browser (Finish Import, "Rename on download") | `goon-cleanup` `files.move` | `{ids: [sceneId], kind: "download"}` | `results[].ok/to/error`, `notMoved[].status/message` |
| Goon Browser (page, Orientation boxes = "Goon UI's presets") | `goon-ui` `options.get` | `{}` | `orientationTags.straight/gay/trans` (tag ids) |

