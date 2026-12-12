# Goon UI

A dark grey look for all of Stash: redesigned cards and pages, a scenes-only home page,
an orientation filter and SFW switch in the top bar, a tasks page and an Insights page.
Its options are on the **Goon UI** tab in Stash's Settings.

Shown in Stash as **Goon UI** (id `goon-ui`), installed from the `goon` plugin source.
Paths below are **inside the Stash container**.

> **Status: in development.** The design is agreed but nothing is built yet: installing
> this version changes nothing in Stash. It replaces the Sticky theme once built.

## Requirements

- Stash with Python 3 available to plugins.

## Settings

None under Settings > Plugins. Everything is on Settings > **Goon UI** (General, Home,
Similar scenes), saved in its data folder.

## Pages

To be written as each part is built: theme and top bar, cards and lists, performer page
and ratings, scene page, home page, `/tasks`, `/insights`.

## Data

Kept outside the plugin folder, so updates and reinstalls never touch it:

```
/plugins/data/goon/goon-ui/options.json   all Goon UI settings
/plugins/data/global/sfw.json             SFW on/off, shared by every Goon plugin
/plugins/data/global/watch_later.txt      Watch later list: one scene per line, "id | title"
/plugins/data/global/query_me.txt         shared search list (Query buttons, identifiers 60-62, 70-72)
```

## Troubleshooting

- Stash's log (Settings > Logs) shows the plugin's lines prefixed `[Goon UI]`.
- To see Stash's own look again: disable Goon UI under Settings > Plugins.
- After an update: Settings > Plugins > Reload Plugins, then a hard refresh of the browser.

## Files

```
goon-ui.yml           plugin definition (no Stash settings)
dist/goon-ui.js       everything on the page side (plain JavaScript, no build step)
dist/goon-ui.css
scripts/backend.py    Stash entry point (every call from the page lands here)
```
