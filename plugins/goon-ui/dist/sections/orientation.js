/*
 * Goon UI - orientation filter (loads first, before Stash asks for anything).
 *
 *   Straight  scenes with the Straight tags if any are set, else scenes NOT tagged Gay or Trans
 *   Gay       scenes with the Gay tags
 *   Trans     scenes with the Trans tags
 *   All       no filter
 *
 * Which tags each one uses is set in Settings > Goon UI > General. With none set, Gay uses
 * the tag named "Gay" and Trans the tag named "Transgender"; Straight has none.
 *
 * Stash has no global filter, so every GraphQL request that carries a SceneFilterType
 * variable gets the tag rule added on its way out (the Scenes page, scene tabs on performer /
 * studio / tag pages, our home grid and similar scenes). Requests made with goonRaw (Stats)
 * are left alone. Turning Goon UI off removes it with the rest of the plugin.
 *
 * The choice lives in this tab (sessionStorage); a new visit starts on the default from
 * Settings > Goon UI > General (copied to localStorage by the core).
 */
(function () {
  "use strict";

  const TAG_NAMES = { gay: "Gay", trans: "Transgender" };   // used when no tags are set
  const CHOICES = ["straight", "gay", "trans", "all"];
  const SS_KEY = "goon-ui.orientation";

  function opts() { try { return JSON.parse(localStorage.getItem("goon-ui.options") || "{}"); } catch (e) { return {}; } }
  function defaultChoice() {
    const o = opts();
    return CHOICES.indexOf(o.orientationDefault) >= 0 ? o.orientationDefault : "straight";
  }
  // Tag ids set in Settings for each orientation ([] = not set)
  function chosenTags() {
    const t = opts().orientationTags || {};
    const ids = (k) => (Array.isArray(t[k]) ? t[k] : []).map(String);
    return { straight: ids("straight"), gay: ids("gay"), trans: ids("trans") };
  }
  function current() {
    let v = null;
    try { v = sessionStorage.getItem(SS_KEY); } catch (e) { /* ignore */ }
    return CHOICES.indexOf(v) >= 0 ? v : defaultChoice();
  }
  function set(v) {
    try { sessionStorage.setItem(SS_KEY, v); } catch (e) { /* ignore */ }
    window.location.reload();   // every list on the page asks again with the new rule
  }

  const realFetch = window.fetch.bind(window);

  // Tag ids for each orientation: the ones set in Settings, else the tag by name (looked up
  // once per page load).
  let idsPromise = null;
  function tagIds() {
    if (!idsPromise) {
      const set = chosenTags();
      const need = ["gay", "trans"].filter((k) => !set[k].length);
      if (!need.length) { idsPromise = Promise.resolve(set); return idsPromise; }
      const q = "query { " + need.map((k) => k + ": findTags(tag_filter: {name: {value: " + JSON.stringify(TAG_NAMES[k]) + ", modifier: EQUALS}}) { tags { id } }").join(" ") + " }";
      idsPromise = realFetch("/graphql", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      }).then((r) => r.json()).then((j) => {
        need.forEach((k) => { set[k] = ((j.data && j.data[k] && j.data[k].tags) || []).map((t) => t.id); });
        return set;
      }).catch((e) => { console.warn("[Goon UI] orientation tags", e); return set; });
    }
    return idsPromise;
  }

  function rule(choice, ids) {
    if (choice === "gay" && ids.gay.length) return { tags: { value: ids.gay, modifier: "INCLUDES", depth: 0 } };
    if (choice === "trans" && ids.trans.length) return { tags: { value: ids.trans, modifier: "INCLUDES", depth: 0 } };
    if (choice === "straight") {
      if (ids.straight && ids.straight.length) return { tags: { value: ids.straight, modifier: "INCLUDES", depth: 0 } };
      const all = ids.gay.concat(ids.trans);
      if (all.length) return { tags: { value: all, modifier: "EXCLUDES", depth: 0 } };
    }
    return null;
  }

  // AND our rule onto the request's own filter, at the deepest free AND.
  function addRule(filter, r) {
    if (!filter || typeof filter !== "object") return r;
    // Stash refuses AND next to OR: then the request's filter goes under our rule's AND.
    if (filter.OR) return Object.assign({}, r, { AND: filter });
    const out = Object.assign({}, filter);
    out.AND = out.AND ? addRule(out.AND, r) : r;
    return out;
  }

  function sceneFilterVars(query) {
    const names = [];
    const re = /\$(\w+)\s*:\s*SceneFilterType\b/g;
    let m;
    while ((m = re.exec(query))) names.push(m[1]);
    return names;
  }

  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const choice = current();
      if (choice !== "all" && /\/graphql(\?|$)/.test(url) && init && !init.goonRaw && typeof init.body === "string"
          && init.body.indexOf("SceneFilterType") >= 0) {
        return tagIds().then((ids) => {
          const r = rule(choice, ids);
          if (!r) return realFetch(input, init);
          let body;
          try { body = JSON.parse(init.body); } catch (e) { return realFetch(input, init); }
          const one = (b) => {
            const names = sceneFilterVars(b.query || "");
            if (!names.length) return b;
            const vars = Object.assign({}, b.variables || {});
            names.forEach((n) => { vars[n] = addRule(vars[n], r); });
            return Object.assign({}, b, { variables: vars });
          };
          body = Array.isArray(body) ? body.map(one) : one(body);
          return realFetch(input, Object.assign({}, init, { body: JSON.stringify(body) }));
        });
      }
    } catch (e) {
      console.warn("[Goon UI] orientation filter skipped", e);
    }
    return realFetch(input, init);
  };

  window.GoonUIOrientation = { current, set, choices: CHOICES, tagNames: TAG_NAMES, tagIds };
})();
