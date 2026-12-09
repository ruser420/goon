# goon

Two plugins for [Stash](https://stashapp.cc), published as a Stash plugin source.

| Plugin | Id | What it does |
|---|---|---|
| Goon Browser | `goon-browser` | Search supported sites, review performers and tags, download straight into Stash |
| Goon Cleanup | `goon-cleanup` | Review and clean up tags, scenes, performers and studios |

## Install

1. In Stash: **Settings › Plugins › Available Plugins › Add Source**
   - Name: `goon`
   - Source URL: `https://ruser420.github.io/goon/index.yml`
   - Local path: `goon`
2. Tick the plugins under the new source and click **Install**.
3. **Reload Plugins**, then hard-refresh the browser.

Updates: **Settings › Plugins › Check for updates › Update**.

## Data

The plugins keep their own data outside their install folders, so updates and reinstalls
never touch it:

```
<stash plugins folder>/data/global/              shared by both plugins
<stash plugins folder>/data/goon/goon-browser/
<stash plugins folder>/data/goon/goon-cleanup/
```

## Repo layout

```
plugins/<id>/          one folder per plugin, with <id>.yml at its root
build.py               zips each plugin and writes index.yml
.github/workflows/     runs build.py on every push and publishes to GitHub Pages
```
