/*
 * Goon UI - main file.
 *
 * Plain JavaScript using Stash's built-in React (window.PluginApi), no build step.
 * Talks to scripts/backend.py through Stash's runPluginOperation.
 *
 * Status: placeholder. The design is agreed (see README); nothing is built yet,
 * so installing this changes nothing in Stash.
 */
(function () {
  "use strict";

  const PLUGIN_ID = "goon-ui";   // the plugin id (folder + <id>.yml)

  const api = window.PluginApi;
  if (!api) {
    console.error("[Goon UI] PluginApi not found");
    return;
  }
  console.debug("[Goon UI] loaded (" + PLUGIN_ID + ", placeholder - no changes yet)");
})();
