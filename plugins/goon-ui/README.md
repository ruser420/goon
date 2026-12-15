# Goon UI

A dark grey look for all of Stash: redesigned cards and pages, a scenes-only home page, an
orientation filter and SFW switch in the top bar, a performer page with category ratings, a new
scene page, a tasks page (`/tasks`) and a Stats page (`/goonstats`). It has no button of its
own: it changes Stash's own top bar and pages. Its options are on the **Goon UI** tab in
Stash's Settings.

Shown in Stash as **Goon UI** (id `goon-ui`), installed from the `goon` plugin source.
Paths below are **inside the Stash container**.

Built on the Sticky theme (MIT, `dist/base/LICENSE-sticky`); disable Goon UI and Stash looks
exactly as before - nothing is written into Stash's own UI settings. Use it instead of
Sticky, not with it.

## Requirements

- Stash v0.32 or newer, with Python 3 available to plugins.

## Settings

None under Settings > Plugins. Everything is on **Settings > Goon UI** (between Interface and
Security), saved at once in `options.json` in the data folder. The last-used tab is
remembered.

| Tab | Setting | What it does |
|---|---|---|
| General | Default orientation | What each new visit starts on: Straight (default), Gay, Trans or All |
| General | You are | Which gender the Performers list shows: A man (default) sees women for Straight and men for Gay; a woman the other way round. Trans always shows trans women and trans men |
| General | Straight / Gay / Trans tags | The tags each orientation shows (any of them). Blank by default |
| General | Without the other orientations' tags | Per orientation: also leave out scenes with the other orientations' tags (off by default) |
| General | Name in the browser tab | Shown instead of "Stash" in the tab title (blank = Stash) |
| General | SFW | Same as the top-bar switch |
| Home | Recommended | How many recommended scenes start page 1: any number, 0 = none (default 6) |
| Home | Scenes per page | Includes the recommended ones (default 40) |
| Home | Sort, direction | Random (default), most played, most O'd, rating, newest, ... |
| Home | Only... | Favourite performers only, Queue only, play count from/to |
| Home | Tags to include / exclude | Scenes with any / none of these |
| Home | Weights, genders, match to watched | How Recommended picks scenes (as below) |
| Home | Recently played | 0 to 5 (default 2): how often Recommended starts from one of your 20 last played scenes instead of a top tag |
| Home | Recently played shown | 0, 10 (default), 20, 30, 40, 50, 75 or 100% of Recommended are recently played scenes, mixed in |
| Queue | Recommended scenes | After the queue, past the divider: any number, 0 = none (default 12) |
| Queue | Hide recommended | Only the queue (off by default; also a switch on the page) |
| Queue | Skim | Skip intro 30 s (0 = none), play for 2 s (at least 1), then jump 30 s (at least 1), skip the end 10 s (0 = none) |
| Queue | Weights, genders, match to watched | How the Queue's recommended scenes are picked (like Home's) |
| Similar scenes | Weights | 0 to 5 per factor; defaults: performers 5, tags 4, studio 2, file name 2, O's 2, plays 1, rating 3, date 1, length 1. File name = keywords both file names share |
| Similar scenes | Genders | Only these performers' genders count (empty = all) |
| Similar scenes | Match to watched | 0, 10, 20, 30, 40, 50 (default), 75 or 100%: at most that share of the list may be scenes already played |

## Pages

### Top bar

- Home, Scenes (camera), Performers, Studios (director's chair), Tags as icon-over-label
  buttons; the bar is static and partly see-through. The pages, orientation and SFW sit on
  the left; **Queue** (eye), Browser, Cleanup, Stats, Tasks and the cog on the right.
- **Orientation** menu: each one shows scenes with its tags (Settings > Goon UI > General) and,
  with its box ticked, none of the other orientations' tags. With no tags and no tick it shows
  everything; All has no filter. Nothing is matched by tag name. It filters scenes wherever
  they are listed (Scenes, Home, recommended and similar scenes, scene tabs on performer
  pages), but not the scenes inside a studio or tag page. The Studios and Tags lists show
  only studios and tags that have a scene of the orientation. The Performers list shows who belongs to it, by
  their scenes and gender (Trans: trans women and trans men; Straight and Gay: performers in
  that orientation's scenes, of one gender set by **You are** in Settings > Goon UI > General:
  a man sees women for Straight and men for Gay, a woman the other way round). Counts on cards stay full
  totals. Each new visit starts on the default.
- **SFW** switch: every picture becomes a dark box and a playing video is paused and hidden.
  **Esc** toggles it (not while typing or with a pop-up open). Saved in `sfw.json`, so it
  follows you to every device.
- **Stats** (chart icon, replaces Stash's statistics icon) and **Tasks** (beside the
  cog): while a task runs, 5 bars fill red to green; a number shows queued tasks.
- No Donate or Help buttons.
- A refresh of a list sorted at random (Performers, Studios, Tags, Scenes) gives a new order;
  Back keeps the order.
- Between 768 and 1199 px wide the pages sit in Stash's menu (☰) with the orientation and SFW.

### Phone (under 768 px)

No top or bottom bar: two small icons in the top left, pinned; every page starts at the very
top, under them. ☰ slides out a thin strip of icons (Home, Scenes, Performers, Studios, Tags,
⌄ for a row with orientation, Browser, Cleanup, Tasks, Stats, Stash's settings; ✕ closes it,
and so does any pick that changes the page). The orientation button opens its own row of
choices. Page titles start right of the icons.
Home previews: at the very top the first scene plays its preview; once you scroll a little,
the scene nearest the middle of the screen does. Not while SFW is on.
Below it a tiny SFW switch.

**Saved filters:** "Set as default" on a phone keeps a separate phone default (in Goon UI's
`options.json`); desktops keep Stash's own default.

### Cards

Mostly picture, with an ⓘ that opens the rest (tap on phones). The stars in an ⓘ rate the scene, performer
or studio (click the same star again to clear; a performer with category ratings follows those).

- **Scene**: title + ⓘ (with Queue and Query), performers, duration; the badge on the picture shows plays (▶) left of the O count. ⋮ on hover (desktop): 5 stars and Add to Queue.
- **Performer**: name + ⓘ, scene count · age. ⓘ: plays, O's, ethnicity, country, height,
  measurements, birthday, the 8 ratings, Query.
- **Tag**: name + ⓘ, scene count. **Studio**: name + ⓘ, scenes · performers, Query.
- Gallery, image, group and marker cards are Sticky's.

### Lists

Sticky's layout. The results line shows total length and size ("94 scenes · 39h 18m ·
27.9 GiB"); on Performers a **Stats** button opens Stats > Performers.

On Performers, Stash's bulk **Edit** dialog has an **Add to query** tick next to Favorite: with
it on, **Apply** adds every selected performer to `query_me.txt`. Only performers selected on the
current page count.

### Home

One plain grid of picture cards (name, plays and O's, ⓘ; tiny duration badge); one video per row on phones. Page 1 starts with the
recommended scenes: a random tag from your 10 most played tags, a random scene with it, and
the scenes most like it (Home's weights). One line marks where they end (vertical on desktop, across on phones); they are
never repeated further on. The rest follow the Home filter. Pages at the bottom; a random
order and the recommended scenes stay the same while paging and coming Back; the Home button,
a refresh or a new visit reshuffle them. Recommended scenes follow the orientation.

### Scene page

Player about 75% wide with the controls below the video (no preview strip; Stash's hover
thumbnail and markers stay on the bar). Buttons: ±10 s, speed, previous / next, **Random**.
Volume and speed are remembered. **← / →** skip 10 seconds (not while
typing). Below: title, date, studio, length, size, resolution, stars, O's (click to add an O), plays, **Queue** (adds / removes it),
**Query**, the description (always shown), performers with photos, tags; then **File info**, closed until clicked,
with Markers and Edit inside (Stash's own panels; Edit has an **Organized** tick) and
**History** (every play and O, newest first, each with a ✕ to delete it); then 12 **similar scenes** (plays and O's beside the ⓘ) and **More**.

### Performer page

Photo; name, ⌄ (details), ♥, links (a small menu); 5 stars (locked once a category is rated); **Ratings**
(the ratings card); 💧 O's; **Query**; **Browser** (only with Goon Browser installed: opens it with the name in Keywords, ready to search); aliases; hours watched · "#N of rated
performers" (by rating, then O's, then plays) · last watched; gender, age, country,
ethnicity, career, tags, top tags (the tags most of their scenes carry), StashDB link, top studio, organized %, content. Edit, Auto tag,
Merge, Submit to Stash-Box and Delete press Stash's own buttons (Edit shows Stash's form).
**Body** panel: measurements figure with cm lines, or front / back tattoo and piercing maps
placed from the tattoo and piercing text, then height, weight, measurements, cup, hair,
eyes, natural / enhanced.

### Ratings

8 categories, 1-5 stars: Physical (Face, Breasts, Ass, Body Overall, Genitals) and
Performance (Technique, Energy & Presence, Sluttiness). Group = average of its rated
categories; final = average of the rated groups, rounded to whole stars, becomes the
performer's Stash rating. Stored in the performer's custom fields `goon_rating_face`,
`goon_rating_breasts`, `goon_rating_ass`, `goon_rating_body`, `goon_rating_genitals`,
`goon_rating_technique`, `goon_rating_energy`, `goon_rating_sluttiness` (1-5).

### Studio and tag pages

Sticky's headers; the studio page adds **Query**.

### Queue (`/queue`)

The scenes you queued (Queue on the player page or Add to Queue in a card's ⋮ menu; the same
list Watch later used) as Home-style cards with plays and O's; ✕ on a card takes it off. Sort
pick (Custom, order added, title, release date, length, plays, O's, rating) with an ascending /
descending button; the page always opens on Order added. Drag a card (mouse) to move it; **Save
as custom** keeps the order shown as the Custom sort (scenes queued later go at its end). On
Custom, while the order shown is the saved one, the button is **Clear custom** (forgets it). After the last queue scene a divider, then recommended scenes like the
queued ones (never ones already queued; **Hide recommended** switches them off). All queue
scenes show on one page, no paging.

**Play now** plays the queue in the order shown, **Shuffle** in a random order; clicking a card
plays from that scene on. Both carry on into the recommended scenes. The player fills the
screen: **← / →** 10 seconds, click or **Space** pauses, **↑** next scene, **↓** previous,
**Esc** back to the Queue page. A scene counts as played after 30 seconds of watching. Card previews stop while the player is open.
On a phone or tablet: tap the left / right third for 10 seconds back / ahead, the middle to
pause; swipe left for the next scene, right for the previous one, up or down to close.

**Skim** (after Shuffle) plays every scene in the order shown, then the recommended ones, in short
bits: it starts each one 30 s in, plays 2 s, jumps 30 s, and so on until 10 s before the end
(Settings > Goon UI > Queue > Skim). Skimming never adds a play. A click or any key stops skimming; the scene carries on
playing normally from where it is (and counts as played after 30 s of normal watching).

### Tasks (`/tasks`)

Running (step, progress, elapsed, time left, ✕), Queued (✕), Completed (newest 10, **Show more**
for 10 more; the last 7 days:
Goon UI saves each task as it ends, while a Stash page is open, and drops ones older than a
week). Stash's own queue is hidden from Settings > Tasks, and the Menu items switches are
hidden from Settings > Interface (Goon UI's top bar doesn't use them).

### Stats (`/goonstats`)

Opens at once from the copy saved in this browser at the last visit, then reads the library
again behind it ("Updating…", then "Up to date"); **Refresh** reads it again by hand.
Every list shows its top 10; a card's title (›) opens the whole list in a window over the page
(Esc or ✕ closes it) and reads the library fresh. In **Review** those windows have ticks: pick
scenes, performers or studios and **Add to query** writes them to `query_me.txt`.
Tabs (last one remembered; `/goonstats?tab=performers` opens one; Stash keeps its own `/stats`):
- **Library**: counts, size, length, % organized; Scenes, Performers, Studios and Tags lists,
  each with a "by" pick (scene count, duration, size, plays, O's...) and a Most / Least first
  arrow (most first by default); resolution; orientations (by the tags in Settings) and
  ethnicities; scenes added per month (newest month first).
- **Gooning**: hours, plays, O's, most O's in a day and in a week, streaks; most played / O'd
  tags, performers (gender pick, Female first), ethnicities, countries (full names),
  orientations, each with a Most / Least first arrow; O calendar (newest month first), O's per
  week / month / year (newest first), day × hour grid,
  30-day average, longest streaks, averages.
- **Review**: scenes missing performers, tags or studio (with thumbnails, newest first);
  tags, studios and performers missing images (most scenes first); every list has
  the arrow. Performers to organize: photos, a "by" pick (not organized, organized, %, scenes,
  plays, O's, name) and the arrow; links to Cleanup.
- **Body Stats** (gender, ethnicity and age filters): biggest and smallest (height, weight,
  bust, waist, hips, cup, BMI, waist:hip, age, tattoos, piercings, scenes, O's, plays; Most /
  Least first); body finder (a value - closest first - or a range like 34-36 in each box,
  inches / feet'inches / pounds or cm / kg, a proximity bar, ✕ to clear; a figure follows what
  you type); tattoo and piercing search (✕ clears it); library comparison (fills the body
  finder with the performer's numbers); body stats (averages, spread, range).

## Data

Kept outside the plugin folder, so updates and reinstalls never touch it:

```
/plugins/data/goon/goon-ui/options.json   the Goon UI settings
/plugins/data/goon/goon-ui/task_history.json  finished tasks of the last 7 days (Tasks page)
/plugins/data/global/sfw.json             SFW on/off, shared by every Goon plugin and device
/plugins/data/global/watch_later.txt      the Queue: one scene per line, "id | title", in the order added
/plugins/data/global/query_me.txt         Query buttons add "TYPE | TEXT | IDENTIFIERS" lines here
```

**Query** adds the type's lowest identifier (performer 60, studio 70, scene 80) and shows
**Queried ✓** while the line has it; on performer and studio cards (ⓘ) and their pages a **▾**
beside it ticks any identifier (scenes have only 80, so no ▾). Lists (Stats, bulk Edit) add the lowest.
The query list format is in the [repo README](../../README.md#query_metxt---the-shared-search-list).
Shared files are written with a `.bak` copy and a `.tmp` + replace.

## Troubleshooting

- Stash's log (Settings > Logs) and the browser console show lines prefixed `[Goon UI]`.
- Anything Goon UI can't draw falls back to Stash's own version.
- After an update: Settings > Plugins > Reload Plugins, then a hard refresh (Cmd+Shift+R).
- Orientation filter does nothing: it starts blank. Add tags (and the tick box) in
  Settings > Goon UI > General.

## Files

```
goon-ui.yml                 plugin definition (no Stash settings)
dist/goon-ui.js / .css      core: helpers, options, shared pieces, top-bar look
dist/sections/              orientation, topbar, settings, tasks, ratings, cards, performer,
                            similar, scene, home, queue, insights (Stats), phonenav, phonedefaults,
                            bulkquery (Query in bulk Edit Performers)
dist/base/                  Sticky's theme, renamed to gu-, with LICENSE-sticky
scripts/backend.py          Stash entry point: options, sfw, queue, query list
```
