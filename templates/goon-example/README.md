# Goon Example

One or two sentences: what the plugin does. Opens from the **Example** button in Stash's
top bar.

Shown in Stash as **Goon Example** (id `goon-example`), installed from the `goon` plugin
source. Paths below are **inside the Stash container**.

## Requirements

- Stash with Python 3 available to plugins (list any extra Python modules or tools).

## Settings

Settings > Plugins > Goon Example:

| Setting | What it does |
|---|---|
| Example Setting | what it does (default) |

## Pages

One page, `/example`: describe what's on it. Use `###` subsections per page or feature.

## Data

Kept outside the plugin folder, so updates and reinstalls never touch it:

```
/plugins/data/goon/goon-example/   what's stored here
```

## Troubleshooting

- Stash's log (Settings > Logs) shows the plugin's lines prefixed `[Goon Example]`.
- After an update: Settings > Plugins > Reload Plugins, then a hard refresh of the browser.

## Files

```
goon-example.yml           plugin definition, settings
dist/goon-example.js       the page and its top-bar button (plain JavaScript, no build step)
dist/goon-example.css
scripts/backend.py         Stash entry point (every call from the page lands here)
```
