# Goon Cleanup

Review and clean up your library: tags, scenes, performers and studios. Opens from the broom
**Cleanup** button in Stash's top bar. While it's open the browser tab says "Stash - Cleanup".

Shown in Stash as **Goon Cleanup** (id `goon-cleanup`), installed from the `goon` plugin
source. Paths below are **inside the Stash container**.

## Requirements

- Stash with Python 3 available to plugins (no extra Python modules needed).
- Fill from… and Coverart use the stash-boxes you have set up in Stash (StashDB, PornDB, …).
- Coverart's Web source needs your own SearXNG server (Settings below).
  Name scrapers (AdultEmpire, Freeones, IAFD) are not used.

## Settings

In Stash's **Settings**, on its own **Goon Cleanup** tab (under Goon UI's tab, above Goon
Browser's; right after Interface without Goon UI). The **⚙** at the right end of Cleanup's page
bar opens it (so does the old address `/cleanup/settings`). Nothing is listed on Settings >
Plugins. Tabs across the top: **General**, **Coverart** (with a sub-tab for Performers,
Studios and Tags) and **Files** (Scenes › Files, below); the last tab and sub-tab used are
remembered. Every change saves on its own ("Saved." next to the title).

| Tab | Setting | What it does | Default |
|---|---|---|---|
| General | SearXNG Server | your SearXNG server as Stash reaches it, e.g. `http://searxng:8080` (its json format must be on); **Test** checks it | empty = web search off |
| General | Number Of Results | web images per search, on every Coverart page (1-100) | 20 |
| Coverart › Performers | Search Words | added to every performer web search | nude photoshoot |
| Coverart › Performers | Minimum Height | shorter web images are hidden (pixels) | 600 |
| Coverart › Studios | Search Words | added to every studio web search | logo |
| Coverart › Studios | Minimum Width | narrower web images are hidden (pixels) | 300 |
| Coverart › Studios | PNG Only | the **PNG only** box starts ticked (see-through logos are usually PNGs) | on |
| Coverart › Tags | Search Words | added to every tag web search | gif |
| Coverart › Tags | Minimum Width | narrower web images are hidden (pixels) | 200 |
| Coverart › Tags | GIF Only | the **GIF only** box starts ticked (unticked = GIFs and stills) | on |

Each Review page's
**★ Make default** saves that page's whole sidebar (quick view, sort and direction, every filter;
not the search box) in Stash's plugin settings, and the page opens that way. **Reset filters**
goes back to it.

## Pages

| Category | Pages |
|---|---|
| Scenes | Review, Files |
| Performers | Review, Coverart |
| Studios | Review, Coverart |
| Tags | Review, Hierarchy, Coverart |

**Review from query list (N)** (Scenes, Performers, Studios and Tags › Review, under
**★ Make default**): a pull-down like Goon Browser's query list, showing only the
`query_me.txt` lines with one identifier - scenes **80**, performers **62**, studios **72**,
tags **42**; N is how many. Click a name to search for it (the view switches to All). The
picked name then shows under the button with **Done - remove** (takes that identifier off the
line - the line goes when nothing is left; a `.bak` is kept) and **× Keep**. The **×** next to
each name in the list removes it the same way.
On the Coverart pages the same pull-down sits under the search box as **Query list · 62 / 72 / 42**.
Tags have a quick **Query** button too (Tags › Review rows and Tags › Coverart cards): it adds
`tag | NAME | 42` to `query_me.txt`; **Queried ✓** takes the 42 off again.

Addresses look like `http://<your-stash>/cleanup/tags/review`.
The Cleanup button (and `/cleanup`) opens the category and page you had open last (remembered
in this browser; Tags › Review the first time).

Everywhere: **Save changes** (and Fill from's **Update performer**) saves and closes the Modify panel.

Every Modify panel has a **Needs review** tickbox (saves straight away to
`/plugins/data/global/review_me.txt`, format in the
[repo README](../../README.md#review_metxt---the-needs-review-list)), and every Review page has a
**Needs review** filter that shows only the listed items.

### Tags › Review

Quick views (Recently added - the default -, Few scenes, Possible duplicates, Unused, Most used, Most O's, Most watched,
No image, All tags), filters and sort in the sidebar. "Make default" saves the whole
sidebar (view, few-scenes number, sort, every filter incl. Kept).
O's and plays are added up from your scenes (tags don't store them).

Row actions:
- **ⓘ** - details under the row: aliases, description, parents, sub-tags, Keep tickbox.
- **Delete** - asks first; the tag is removed from its scenes and deleted. Can't be undone.
- **Modify** - side panel:
  - Merge into: recommended tags with more scenes (biggest first), then tags with fewer
    scenes, plus search. Stash merges the tag (scenes move, the tag is deleted) and Cleanup adds
    its name and aliases as aliases of the target, so Goon Browser downloads keep landing there.
    Can't be undone.
  - Name, aliases and description, saved with "Save changes" (closes the panel).
  - Delete tag (bottom right) - asks first. Can't be undone.
- **Keep** (inside ⓘ) - your own mark (a "cleanup_keep" custom field on the tag), never set
  automatically. Kept rows have a light green tint. The Kept filter (Any / Only kept / Not kept) shows everything, just the kept ones, or just the rest.
- **Unused** lists tags with 0 scenes, except parent tags that have sub-tags.

### Tags › Hierarchy

- Left: search + Full tree / No parent & no sub-tags / Several parents.
- Middle: collapsible tree (a tag with two parents shows under both). Expand all / Collapse all.
- Right: the selected tag's parents and sub-tags (× to remove), + Add parent…, + Add sub-tag…,
  and Modify… (merge / rename / aliases). Each change asks first and is logged.
  A tag can't be put under itself or under one of its own sub-tags.
- Review's ⓘ has "Edit in Hierarchy →" which opens this page on that tag.

### Scenes › Review

Same layout as Tags › Review. Stash does the sorting, filtering and paging.
- Quick views: Recently added (default), Most O's, Most plays, Largest file, All scenes;
  ▲/▼ next to the active view reverses it. Make default saves the whole sidebar.
- Filters: length from–to (minutes), rating from–to (stars) or Unrated only, Organized,
  Studio, Tags, Performers (Any / Has / None), **Has tags** (pick tags; All or Any of them) and
  **Doesn't have tags** (hides scenes with any of them). Sub-tags aren't included. Sort, per page (100 / 250 / 500 / 1000).
- Table: preview (plays Stash's preview clip on hover), title or filename + ⓘ (description,
  performers, tags, studio, date, rating, path, Edit), organized, length, size, O's, plays, added.
- Row buttons: **Modify** (side panel: title, date, description, studio, performers, tags,
  organized -> Save changes; play history +1 / −1 / Reset; Delete scene bottom right) and
  **Delete**. Deleting a scene ALWAYS removes it from Stash and deletes its video file and
  generated files from disk. Asks first. Can't be undone.
- **Tick** scenes (or the header box = all shown) -> **Delete selected** (asks first, shows the
  total size; deletes one by one, a failure skips that scene and is listed).
- **Query** - adds the scene to the shared search list with identifier 80 (see below); it then
  reads "Queried ✓", and clicking that takes 80 off again.

### Scenes › Files

A file browser for scene files that also renames and moves them where your patterns say. It
replaces the Librarian plugin: same pattern language, so the same patterns give the same names.
Files are only ever moved through Stash itself (its moveFiles), so Stash and the disk always
agree, and nothing is ever overwritten - a clash is reported and the file stays put.

- **Left, top:** **Check whole library**, **History / Undo**, and the folder tree of each Stash
  library folder (● = something in there needs moving; **All folders** goes back to everything).
  With a folder picked, **Include sub-folders** takes in the levels below it.
- **Left, below:** the same filters as Scenes › Review: search (titles and file names), quick
  views with counts (**Recently added** first, newest on top), Show all / Needs moving / Problems,
  length, rating, Needs review, organized, studio, tags, performers, has / doesn't have tags, sort,
  per page, **Reset filters**. **★ Make default** saves the current view, filters, sort, Show and
  Include sub-folders as what the page opens with (not the folder).
- **Right:** the folder you're in (breadcrumb), its sub-folders, then the scene files the filters
  find: thumbnail, name, folder (click to open it), size, length, resolution, organized, the
  scene's title, and where the file belongs: "✓ where it belongs", "→ new path",
  "– not organized" or "⚠ problem" (e.g. no {title}). **Show N more scenes** loads the next page.
  **Empty folders…** (with a folder picked) finds folders in there with no files at all and
  removes them on OK; Stash forgets them at its next Clean task.
- **Tick** files -> **Move where they belong** or **Move to folder…** (type or pick a folder; names
  stay). **Move** on a row moves just that file, **✎** renames one by hand.
- **Delete scenes…** deletes the scenes of the ticked files from Stash, after asking. Tick
  **Also delete the video files from disk** to remove their files too (every file of those
  scenes); unticked, the files stay on disk. Can't be undone; written to the Cleanup log.
- **Check whole library** works out every scene: how many are in place, to move, with problems,
  skipped (not organized). **Move N scenes where they belong** moves them all (with progress).
- After every move: **↶ Undo** in the note. **History** lists every run (auto-rename, moved,
  by hand) with the files; **Undo** moves a whole run back (only files still where Cleanup put them).
- **Auto-rename** (⚙ Settings › Files, off by default): every time a scene is saved in Stash (an
  edit, the tagger, Cleanup), its files move where the patterns say.
- **When marked Organized** (⚙ Settings › Files, off by default): only a save that turns Organized
  on (the scene's Organized button, a bulk edit, Identify, a Goon Browser download) moves its
  files; other edits, and saving a scene that was already organized, leave them alone.
- Either way, a scene that can't be
  worked out (e.g. no title) is left alone and logged in Stash's log.

**Settings › Files:** library folder, folder pattern, file name pattern, Organized only,
Auto-rename, When marked Organized, performer order, StashID source, what spaces become, longest name, and a live
**Preview** of the 6 organized scenes changed last. Settings are kept in Cleanup's own plugin settings
(Librarian isn't needed). Both rename options are off until you turn one on.

**Patterns** (exactly Librarian's):
- `{token}` required (a scene without that data is reported, not renamed); `{token?}` optional.
- `<...>` is dropped when every optional token in it is empty; `<a|b>` uses the first alternative
  that has data.
- Modifiers, left to right: `|limit=2`, `|gender=female` (performers), `|disambiguate`,
  `|uppercase`, `|lowercase`, `|titlecase`, `|compact`, `|regex=/find/replace/` ($1 for groups),
  `|from=StashDB` (on `{stash_id}`) or `|from=studio` (on `{@Field}`).
- Tokens: `{title} {code} {director} {date} {date_year} {date_month} {date_day} {rating}
  {studio} {studio_root} {studio_hierarchy} {performers} {performers_not_in_title} {tags}
  {group} {group_idx} {group_not_in_title} {stash_id} {@Field}` and, per file, `{resolution}
  {width} {height} {orientation} {video_codec} {audio_codec} {bitrate} {fps} {phash} {oshash}`.
- `{current}` alone keeps the current folder (folder pattern) or name (file name pattern);
  folder `/` is the library folder itself. A file's extension is always kept; two files of one
  scene with the same new name get " (2)".
- Example: folder `/organized/`, name `<{performers|limit=4?} - >{title} [{resolution}]` ->
  `organized/Jane Doe, Mary Major - Example Title [1080p].mp4`.

Don't run Librarian's auto-rename alongside Files' Auto-rename (both would rename scenes).

### Performers › Review

Same layout as Tags › Review. All performers load at once; plays are added up from scenes.
- Quick views: Recently added (default), Few scenes (≤ N), Most scenes, Most O's, Most plays,
  Highest rated, Favorites, **Unorganized** (only a name - a rating is allowed - and nothing
  else: no aliases, gender, birthday, country, ethnicity, image, tags, URLs, details, body
  fields or Stash ID), All performers; ▲/▼ reverses the active view.
- Filters: gender F / T / M / N (T = trans male or female, N = not set, intersex, non-binary),
  age from–to, rating from–to or Unrated only, scenes min–max, country (full names), ethnicity,
  image, favorites only.
- Table: image, name (★ favorite) + ⓘ (aliases, birthday, country, disambiguation,
  description, URLs, tags, Edit), scenes, plays, O's, age, gender, ethnicity, rating;
  buttons Modify and a quick **Query** (adds `performer | Name | 60`; "Queried ✓" with a blue
  outline - click it again to take 60 off). **Query…** in the ⓘ details and on Coverart cards:
  tickboxes for 60 find scenes, 61 find new scenes, 62 update performer card.
- **Fill from…** (top of Modify): pick a source (your stash-boxes: StashDB, PornDB, …), search,
  pick a result. One screen lists every field
  with a tickbox: new values ticked, empty ones unticked (tick = clear), same ones greyed; check all;
  aliases / URLs / tags add (or Replace); tags you don't have: Merge… (adds the name as an alias of a
  tag you pick) or Create; image = their first one; Stash ID for stash-box sources. A replaced
  name is kept as an alias. "Update performer" saves it all; logged as FILL.
- **Modify** (side panel): name, aliases, gender, birthday, country and ethnicity (dropdowns of the
  values in use + "Add new…"; a typed country name is saved as its code), rating (5 clickable
  stars; click the lit top star again to clear),
  tags (search, or "+ Create tag"), favorite ->
  Save changes; **Merge into…** (recommended performers with more scenes first, then fewer,
  plus search; the old name + aliases become aliases of the one kept; can't be undone);
  **Delete performer** bottom right (the scenes stay; can't be undone). All logged as PERFORMERS.

### Performers › Coverart

Find and set performer images.
- Sidebar: search, quick views (No image - the default -, Recently added, Most scenes, Has image,
  All performers; ▲/▼; Make default), gender, rating, scenes and favorites filters, sort (Name,
  Added, Scenes, Rating, Age, O's, Plays).
- Grid of cards: image, name, **rating stars** (click a star to rate - saved in Stash at once;
  click the lit top star again to clear it), scene count, **ⓘ** (details, and "Undo last image change" when
  there is a saved earlier image) and **Modify**.
- **Modify** takes the place of the grid (← Back or Esc returns to it):
  - **Web** chip (first in the row): not loaded until you click it. Then it asks your SearXNG
    server for "<name> <Search Words>" and shows up to Number Of Results images in a Web
    section: original files only (never thumbnails), no GIFs, and anything shorter than the
    minimum height is hidden (by the size SearXNG reports, and again once loaded). Images that
    won't load in the browser are hidden too. A new search re-runs it. The Web section has its own
    search box showing exactly what was sent to SearXNG: change it and press Search to search
    again with other words. **Load more** under the pictures asks SearXNG for the next ones.
  - Top: **Search** (the performer's name; change it and search again, e.g. for an alias),
    **Paste image URL** and **Upload file**.
  - It searches every stash-box set up in Stash straight away. A source
    with an exact or very close match (name or alias, ignoring case, spaces and punctuation; or
    already linked by Stash ID) shows that entry's images in one grid, labelled with the source
    and size. A source without one lists its **Near results**: click one to add its images.
  - **Previously used**: images this performer had before (✕ removes one, Clear all removes
    every one; the performer's current image is never touched).
  - **Videos** chip (next to Web, on every Coverart page): pictures from this performer's /
    studio's / tag's own scenes, 24 at a time (newest first, **Load more scenes**). Each scene's
    screenshot is shown; per scene, **Preview** adds Stash's animated preview (when generated -
    handy for tag GIFs) and **Frames** grabs 8 full-size stills from the video in the browser.
    The scene name opens the scene in a new window.
- Click an image: the current image and the new one show side by side -> **Save** (or Cancel).
  A web picture is downloaded by Cleanup (as a browser would, up to 20 MB) and handed to Stash,
  because some sites (GIF hosts especially) refuse Stash's own downloader with "http error 403".
  Save keeps the current image in the data folder first, sets the new one, logs it and closes
  Modify. **Undo** (in the note after saving, and in ⓘ) puts the last earlier image back.
- The history starts with Coverart: images replaced elsewhere aren't kept.

### Studios › Coverart

Find and set studio logos. Same layout and Modify as Performers › Coverart, with these differences:
- Sidebar: quick views No image (default), Recently added, Most scenes, Has image, All studios;
  rating, scenes and parent / sub-studios filters; sort Name, Added, Scenes, Rating, O's, Plays.
- Wide cards; logos are shown whole on a light background, so see-through PNGs stay visible.
- Each stash-box gives one logo per studio. A studio already linked by Stash ID is looked up by
  that ID as well as by name.
- **Web** searches "<name> <Search Words>" (Settings › Coverart › Studios). A **PNG only** box next to the Web chip keeps
  just PNG files (ticked by default; PNG Only setting); changing it re-runs the search.
  Images narrower than Minimum Width are hidden.
- Replaced logos are kept in `coverart/studios/<id>/` for Undo and Previously used.

### Tags › Coverart

Find and set tag images (GIFs by default) from the web. Same layout as Studios › Coverart, except:
- Sidebar: quick views No image (default), Recently added, Most scenes, Has image, All tags;
  scenes, favorites and parent / sub-tags filters; sort Name, Added, Scenes, O's, Plays.
- **Modify** shows the tag's scene count and aliases, then its parent tags, sub-tags and
  description; the tag's name opens its Stash page in a new window.
- **Modify** uses web search only (no stash-boxes): it searches SearXNG for "<name> <Search
  Words>" as soon as it opens. The Web section's search box shows exactly what was searched;
  edit it and press Search to try other words. A **GIF only** box (ticked by default) keeps just
  GIFs; unticked shows GIFs and still images. Paste URL, Upload file and Previously used work as
  on the other Coverart pages.
- Animated GIFs (cards, Modify, and the Tags › Review thumbnails) show their first frame and
  play while the mouse is over them (each picture is downloaded once; the first frame is drawn
  at most 640px). Web results show the search engine's small preview where there is one, and
  download the full GIF only while the mouse is over it. Stash's own Tags pages are not changed.
- Replaced images are kept in `coverart/tags/<id>/` for Undo and Previously used.

### Studios › Review

Same layout as Performers. All studios load at once; plays are added up from scenes.
- Quick views: Recently added (default), Few scenes (≤ N), Most scenes, Most plays, Most O's,
  Highest rated, All studios; ▲/▼; Make default. Filters: rating, scenes, parent / sub-studios,
  image. Table: logo, name + ⓘ, parent, scenes, plays, O's, rating; Modify and Query.
- **Modify**: **Merge into…** (Stash has no studio merge, so Cleanup moves the scenes, galleries,
  images, groups and sub-studios to the target, deletes the old studio, then adds its name and
  aliases as aliases; if a step fails it stops and nothing is deleted); name, aliases, details,
  parent studio, tags, Stash IDs -> Save changes; Delete studio (the scenes stay).
- **Query**: quick, adds `studio | Name | 70`; "Queried ✓" takes 70 off again. **Query…** in the ⓘ
  details and on Coverart cards: 70 find scenes, 71 find new scenes, 72 update studio card.

### Query buttons

They add lines to the shared search list `/plugins/data/global/query_me.txt` (format in the
[repo README](../../README.md#query_metxt---the-shared-search-list); Goon Browser searches from it).
What Cleanup adds: on every list row a quick **Query** (the type's lowest identifier; **Queried ✓**
takes it off again), and **Query…** (a tickbox per identifier) in the ⓘ details and on Coverart cards.

- Scenes: `scene | <search text> | 80` (the only scene identifier). Search text: performers joined with
  " - ", then " -- " and the title; or just performers; or just the title; or the filename
  broken into words (no extension, resolutions, codecs, numbers).
- Performers: `performer | Name | 60 - 62` (60 find scenes, 61 find new scenes, 62 update
  performer card).
- Studios: `studio | Name | 70 - 72` (70 find scenes, 71 find new scenes, 72 update studio card).
- One line per TYPE + SEARCH TEXT (case ignored); identifiers in number order. Taking the last
  identifier off removes the line. A line without identifiers (from Cleanup 1.1.1 / 1.1.2)
  counts as the type's lowest (60 / 70 / 80). Nothing is ever added automatically - only by the
  Query buttons. Every write keeps the previous version as `query_me.txt.bak`.
- The "#" lines at the top (header + KEY) are yours: Cleanup keeps them exactly as they are and
  never adds to them.

## Data

Kept outside the plugin folder, so updates and reinstalls never touch it:

```
/plugins/data/goon/goon-cleanup/cleanup_log.txt   every change (tags, scenes, performers, studios)
/plugins/data/global/query_me.txt                 search list shared with Goon Browser
/plugins/data/global/review_me.txt                "needs review" list
/plugins/data/goon/goon-cleanup/files/moves.jsonl every file move (for History / Undo)
/plugins/data/goon/goon-cleanup/coverart/performers/<id>/
/plugins/data/goon/goon-cleanup/coverart/studios/<id>/
/plugins/data/goon/goon-cleanup/coverart/tags/<id>/
                                                  earlier images (for Undo / Previously used),
                                                  index.json (where each came from), current.json
```
"Make default" choices are kept in Stash's own plugin settings.

The log also gets REVIEW+ / REVIEW- lines for the Needs review tickbox, and FILES lines for
every move (MOVE / FAIL / UNDO / RMDIR).

## Troubleshooting

- Stash's log (Settings > Logs) shows the plugin's lines prefixed `[Goon Cleanup]`.
- After an update: Settings > Plugins > Reload Plugins, then a hard refresh of the browser.
- A page shows "This page hit an error": the browser console has the details (`[Goon Cleanup]`).
- Every search box has an **×** at its right end that clears it.
- Merges and deletes can't be undone - `cleanup_log.txt` records what was changed.
- Files: a file that "can't be moved" usually has another file at the new path already
  (duplicates?) - nothing is overwritten. Auto-rename runs Cleanup's Python on every scene save
  (it stops straight away when Auto-rename and When marked Organized are both off).

## Files

```
goon-cleanup.yml         plugin definition
dist/goon-cleanup.js     button, page, category bar, shared helpers
dist/goon-cleanup.css    (styles for the page frame)
dist/sections/settings.js  settings (the Goon Cleanup tab in Stash's Settings)
dist/sections/*.js/.css  one file pair per category
dist/sections/tags-*.js  one file per Tags page (tags.js = shared tag data)
dist/sections/coverart.js/.css  Coverart parts shared by Performers, Studios and Tags (Modify, Confirm)
dist/sections/performers-coverart.js  Performers › Coverart
dist/sections/studios-coverart.js     Studios › Coverart
dist/sections/tags-coverart.js        Tags › Coverart
dist/sections/scenes-files.js + files.css  Scenes › Files and Settings › Files
scripts/backend.py       dispatcher: mode "<section>.<action>"
scripts/common.py        shared server helpers (log file, Stash GraphQL)
scripts/naming.py        Files: patterns -> where each scene file belongs (Librarian's rules)
scripts/sections/*.py    server code per category (review.py: review_me.txt, web.py: SearXNG,
                         files.py: Files moves, undo, auto-rename hook)
```
