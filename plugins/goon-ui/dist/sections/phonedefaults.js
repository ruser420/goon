/*
 * Goon UI - separate saved-filter defaults for phones.
 *
 * Stash keeps one default filter per list (Settings stores it as ui.defaultFilters.<list>).
 * On a phone (under 768px) "Set as default" is kept by Goon UI instead (options.json,
 * phoneDefaults), and phones get those defaults when Stash reads its settings; desktops keep
 * Stash's own. Nothing is written into Stash's settings from a phone. Loaded early (right
 * after orientation.js) so Stash's first read of its settings is seen.
 */
(function () {
  "use strict";
  const LS = "goon-ui.options";
  const phone = () => window.matchMedia("(max-width: 767.98px)").matches;
  const readDefaults = () => { try { return (JSON.parse(localStorage.getItem(LS)) || {}).phoneDefaults || {}; } catch (e) { return {}; } };
  const realFetch = window.fetch.bind(window);

  // Put the phone defaults over Stash's, wherever a response carries the UI settings.
  function overlay(ui) {
    if (!ui || typeof ui !== "object") return ui;
    const mine = readDefaults();
    if (!Object.keys(mine).length) return ui;
    return Object.assign({}, ui, { defaultFilters: Object.assign({}, ui.defaultFilters || {}, mine) });
  }
  function fix(json) {
    const one = (r) => {
      const d = r && r.data;
      if (!d) return r;
      if (d.configuration && d.configuration.ui) d.configuration = Object.assign({}, d.configuration, { ui: overlay(d.configuration.ui) });
      if (d.configureUISetting) d.configureUISetting = overlay(d.configureUISetting);
      return r;
    };
    return Array.isArray(json) ? json.map(one) : one(json);
  }
  const answer = (json, res) => new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });

  // Stash may have read its settings before this file loaded: change its cached copy too.
  function applyCache() {
    try {
      if (!phone() || !Object.keys(readDefaults()).length) return;
      const ss = window.PluginApi && window.PluginApi.utils && window.PluginApi.utils.StashService;
      const client = ss && ss.getClient && ss.getClient();
      if (!client) return;
      client.cache.modify({ id: "ROOT_QUERY", fields: { configuration(existing) {
        if (!existing || !existing.ui) return existing;
        return Object.assign({}, existing, { ui: overlay(existing.ui) });
      } } });
    } catch (e) { console.warn("[Goon UI] phone defaults (cache)", e); }
  }
  [0, 400, 1200, 3000].forEach((ms) => setTimeout(applyCache, ms));

  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (!phone() || !/\/graphql(\?|$)/.test(url) || !init || init.goonRaw || typeof init.body !== "string") return realFetch(input, init);
      const body = init.body;
      // "Set as default" on a phone: keep it in Goon UI's options, not in Stash's settings.
      if (body.indexOf("configureUISetting") >= 0 && body.indexOf("defaultFilters.") >= 0) {
        let req; try { req = JSON.parse(body); } catch (e) { return realFetch(input, init); }
        const key = req && req.variables && req.variables.key;
        const m = typeof key === "string" && key.match(/^defaultFilters\.(.+)$/);
        if (m && window.GoonUI && window.GoonUI.saveOptions) {
          const next = Object.assign({}, readDefaults(), { [m[1]]: req.variables.value });
          window.GoonUI.saveOptions({ phoneDefaults: next });
          setTimeout(applyCache, 50);
          console.info("[Goon UI] phone default filter saved for " + m[1]);
          // answer with Stash's current settings (with the phone defaults over them)
          return realFetch(input, Object.assign({}, init, { body: JSON.stringify({ query: "query { configuration { ui } }" }) }))
            .then((r) => r.json()).then((j) => answer({ data: { configureUISetting: overlay(((j.data || {}).configuration || {}).ui || {}) } }));
        }
      }
      if (body.indexOf("configuration") >= 0 || body.indexOf("configureUISetting") >= 0) {
        return realFetch(input, init).then((r) => r.clone().json().then((j) => answer(fix(j))).catch(() => r));
      }
    } catch (e) {
      console.warn("[Goon UI] phone defaults skipped", e);
    }
    return realFetch(input, init);
  };
})();
