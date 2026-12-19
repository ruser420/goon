# goon

Plugins for [Stash](https://stashapp.cc), published as a Stash plugin source.

| Plugin | Id | Button | What it does |
|---|---|---|---|
| Goon Browser | `goon-browser` | Browser | Search supported sites, review performers and tags, download straight into Stash |
| Goon Cleanup | `goon-cleanup` | Cleanup | Review and clean up tags, scenes, performers and studios |
| Goon UI | `goon-ui` | (Settings > Goon UI) | Dark grey theme, redesigned cards and pages, orientation filter, SFW, ratings, tasks and Insights |

Each plugin's own README is in its folder under `plugins/`.

## Install

1. In Stash: **Settings › Plugins › Available Plugins › Add Source**
   - Name: `goon`
   - Source URL: `https://ruser420.github.io/goon/index.yml`
   - Local path: `goon`
2. Tick the plugins under the new source and click **Install**.
3. **Reload Plugins**, then hard-refresh the browser.

Updates: **Settings › Plugins › Check for updates › Update**.

## Data

The plugins keep their data outside their install folders, so updates and reinstalls never
touch it (paths inside the Stash container):

```
/plugins/data/global/              shared by all goon plugins (query_me.txt, review_me.txt,
                                   sfw.json, watch_later.txt)
/plugins/data/goon/goon-browser/
/plugins/data/goon/goon-cleanup/
/plugins/data/goon/goon-ui/
```

## query_me.txt - the shared search list

`/plugins/data/global/query_me.txt` collects searches to run later. Goon Cleanup's and Goon UI's
Query buttons add lines; Goon Browser searches from it and has an editor for it.

```
# query_me.txt - one search per line:  TYPE | SEARCH TEXT | IDENTIFIERS
# KEY (Sort chronologically when adding new identifier)

performer | Jane Doe | 60 - 62
studio | example-studio.com | 70
scene | Jane Doe - Mary Roe -- Example Title | 80
```

- **TYPE**: lowercase (`performer`, `studio`, `scene`, `tag`, `browser`).
- **SEARCH TEXT**: what to search for.
- **IDENTIFIERS**: what the search is for, in number order, joined with ` - `:

  | Identifier | Type | Meaning |
  |---|---|---|
  | 60, 61, 62 | performer | find scenes, find new scenes, update performer card |
  | 70, 71, 72 | studio | find scenes, find new scenes, update studio card |
  | 80 | scene | scene lookup |
  | 42 | tag | tag lines (Goon Cleanup's Tags query list) |

- One line per TYPE + SEARCH TEXT (case ignored); adding another identifier adds it to the same
  line, and the line goes when its last identifier is taken off.
- A line with no identifier (written 2026-12-13) counts as its type's lowest (60 / 70 / 80 / 42).
- **Query** (everywhere) adds the type's lowest identifier; **Queried ✓** means the line has it,
  and clicking again takes just that one off. On cards and detail pages a **▾** beside it ticks
  any identifier of the type.
- The `#` lines at the top belong to you: plugins never change or add to them.
- Plugins only add lines when you click a button, never on their own. Every write keeps the
  previous version as `query_me.txt.bak`.

## review_me.txt - the "needs review" list

`/plugins/data/global/review_me.txt` lists items to look at again. Goon Cleanup's **Needs
review** tickbox (in every Modify panel) adds or removes a line, and each Review page's
**Needs review** filter shows only the listed items.

```
# review_me.txt - one item per line:  TYPE | NAME

scene | Example Title
performer | Jane Doe
tag | Example Tag
studio | example-studio.com
```

- **TYPE**: `scene`, `performer`, `tag` or `studio`. **NAME**: the item's name (a scene
  without a title: its file name). No identifiers.
- One line per TYPE + NAME (case ignored). Two scenes with the same title both count as listed.
- The `#` lines belong to you: plugins never change or add to them. Lines change only when you
  tick or untick the box. Every write keeps the previous version as `review_me.txt.bak`.

## sfw.json and watch_later.txt

- `/plugins/data/global/sfw.json` - `{"on": true}` while Goon UI's SFW switch is on. Any Goon
  plugin may follow it (hide pictures while on). Written only by the switch.
- `/plugins/data/global/watch_later.txt` - Goon UI's Watch later list, one scene per line,
  `id | title` (keyed by the scene id; the title is only for reading). `#` lines are yours.

## Repo layout

```
plugins/<id>/          one folder per plugin, with <id>.yml at its root
templates/goon-example starting point for a new plugin (not published)
build.py               zips each plugin and writes index.yml
.github/workflows/     runs build.py on every push and publishes to GitHub Pages
CLAUDE.md              the rules every plugin follows (naming, versions, data, README, privacy)
```

New plugin: see "Adding a new plugin" in `CLAUDE.md`.
