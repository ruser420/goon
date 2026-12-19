/*
 * Goon UI - orientation filter (loads first, before Stash asks for anything).
 *
 *   Straight / Gay / Trans  scenes with that orientation's tags (Settings > Goon UI > General),
 *                           and, if its "without the other tags" box is ticked, none of the
 *                           other orientations' tags. Blank by default: no tags, no filter.
 *   All                     no filter
 *
 * Stash has no global filter, so every GraphQL request that carries a SceneFilterType
 * variable gets the tag rule added on its way out (the Scenes page, scene tabs on performer
 * pages, our home grid and similar scenes). The Performers, Studios and Tags lists show
 * everything (no filter). Requests made with goonRaw (Stats) are left alone. Turning Goon UI off removes it with the rest of the plugin.
 *
 * The choice lives in this tab (sessionStorage); a new visit starts on the default from
 * Settings > Goon UI > General (copied to localStorage by the core).
 */
(function () {
  "use strict";

  const CHOICES = ["straight", "gay", "trans", "all"];
  const SS_KEY = "goon-ui.orientation";

  function opts() { try { return JSON.parse(localStorage.getItem("goon-ui.options") || "{}"); } catch (e) { return {}; } }
  function defaultChoice() {
    const o = opts();
    return CHOICES.indexOf(o.orientationDefault) >= 0 ? o.orientationDefault : "straight";
  }
  // Settings for each orientation: its tags ([] = none) and whether to also leave out scenes
  // with the other orientations' tags. Nothing is matched by name.
  function chosen() {
    const o = opts(), t = o.orientationTags || {}, x = o.orientationExclude || {};
    const ids = (k) => (Array.isArray(t[k]) ? t[k] : []).map(String);
    return { tags: { straight: ids("straight"), gay: ids("gay"), trans: ids("trans") },
      exclude: { straight: !!x.straight, gay: !!x.gay, trans: !!x.trans } };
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

  // The filter for a choice: its own tags (any of them), and, if ticked, none of the others'.
  function rule(choice) {
    const c = chosen();
    const own = c.tags[choice] || [];
    const others = [];
    ["straight", "gay", "trans"].forEach((k) => { if (k !== choice) (c.tags[k] || []).forEach((id) => { if (own.indexOf(id) < 0 && others.indexOf(id) < 0) others.push(id); }); });
    const inc = own.length ? { tags: { value: own, modifier: "INCLUDES", depth: 0 } } : null;
    const exc = c.exclude[choice] && others.length ? { tags: { value: others, modifier: "EXCLUDES", depth: 0 } } : null;
    if (inc && exc) return Object.assign({}, inc, { AND: exc });
    return inc || exc;
  }

  // Performers list (/performers): who belongs to the orientation, by their scenes and gender
  // (never by performer tags). Trans: trans-female and trans-male performers. Straight and Gay:
  // performers with a scene of that orientation (when it has a rule), never trans genders.
  const TRANS_G = ["TRANSGENDER_FEMALE", "TRANSGENDER_MALE"];
  // The Performers list shows one gender for Straight and Gay, from Settings > "You are":
  // a man sees women for Straight and men for Gay; a woman the other way round.
  function performerRule(choice) {
    if (choice === "trans") return { gender: { value_list: TRANS_G, modifier: "INCLUDES" } };
    const woman = opts().orientationViewer === "woman";
    const g = (choice === "straight") !== woman ? "FEMALE" : "MALE";
    const gender = { gender: { value_list: [g], modifier: "INCLUDES" } };
    const r = rule(choice);
    return r ? Object.assign({ scenes_filter: r }, { AND: gender }) : gender;
  }
  // Studios and Tags pages (and their scene tabs) are never filtered.
  // The Studios and Tags lists show only studios / tags with a scene of the orientation.
  const UNFILTERED = /^\/(studios|tags)(\/|$)/;
  const PERFORMER_LIST = /^\/performers\/?$/;
  const STUDIO_LIST = /^\/studios\/?$/;
  const TAG_LIST = /^\/tags\/?$/;

  // AND our rule onto the request's own filter, at the deepest free AND.
  function addRule(filter, r) {
    if (!filter || typeof filter !== "object") return r;
    // Stash refuses AND next to OR: then the request's filter goes under our rule's deepest AND.
    if (filter.OR) {
      const under = (x) => Object.assign({}, x, { AND: x.AND ? under(x.AND) : filter });
      return under(r);
    }
    const out = Object.assign({}, filter);
    out.AND = out.AND ? addRule(out.AND, r) : r;
    return out;
  }

  function filterVars(query, type) {
    const names = [];
    const re = new RegExp("\\$(\\w+)\\s*:\\s*" + type + "\\b", "g");
    let m;
    while ((m = re.exec(query))) names.push(m[1]);
    return names;
  }

  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const choice = current();
      const path = window.location.pathname;
      const perf = PERFORMER_LIST.test(path);
      const studios = STUDIO_LIST.test(path), tags = TAG_LIST.test(path);
      const type = perf ? "PerformerFilterType" : studios ? "StudioFilterType" : tags ? "TagFilterType" : "SceneFilterType";
      // Performers, Studios and Tags lists show everything (user's choice, 2026-12-16)
      if (choice !== "all" && !(perf || studios || tags) && !UNFILTERED.test(path) && /\/graphql(\?|$)/.test(url) && init && !init.goonRaw && typeof init.body === "string"
          && init.body.indexOf(type) >= 0) {
        const sr = rule(choice);
        const r = perf ? performerRule(choice) : (studios || tags) ? (sr && { scenes_filter: sr }) : sr;
        if (r) {
          let body;
          try { body = JSON.parse(init.body); } catch (e) { return realFetch(input, init); }
          const one = (b) => {
            const names = filterVars(b.query || "", type);
            if (!names.length) return b;
            const vars = Object.assign({}, b.variables || {});
            names.forEach((n) => { vars[n] = addRule(vars[n], r); });
            return Object.assign({}, b, { variables: vars });
          };
          body = Array.isArray(body) ? body.map(one) : one(body);
          return realFetch(input, Object.assign({}, init, { body: JSON.stringify(body) }));
        }
      }
    } catch (e) {
      console.warn("[Goon UI] orientation filter skipped", e);
    }
    return realFetch(input, init);
  };

  window.GoonUIOrientation = { current, set, choices: CHOICES, rule };
})();
