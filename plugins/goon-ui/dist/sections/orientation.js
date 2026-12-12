/*
 * Goon UI - orientation filter (loads first, before Stash asks for anything).
 *
 *   Straight  scenes NOT tagged Gay or Transexual
 *   Gay       scenes tagged Gay
 *   Trans     scenes tagged Transexual
 *   All       no filter
 *
 * Stash has no global filter, so every GraphQL request that carries a SceneFilterType
 * variable gets the tag rule added on its way out (the Scenes page, scene tabs on performer /
 * studio / tag pages, our home grid and similar scenes). Requests made with goonRaw (Insights)
 * are left alone. Turning Goon UI off removes it with the rest of the plugin.
 *
 * The choice lives in this tab (sessionStorage); a new visit starts on the default from
 * Settings > Goon UI > General (copied to localStorage by the core).
 */
(function () {
  "use strict";

  const TAGS = { gay: "Gay", trans: "Transexual" };
  const CHOICES = ["straight", "gay", "trans", "all"];
  const SS_KEY = "goon-ui.orientation";

  function defaultChoice() {
    try {
      const o = JSON.parse(localStorage.getItem("goon-ui.options") || "{}");
      return CHOICES.indexOf(o.orientationDefault) >= 0 ? o.orientationDefault : "straight";
    } catch (e) { return "straight"; }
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

  // Tag ids by name, looked up once per page load.
  let idsPromise = null;
  function tagIds() {
    if (!idsPromise) {
      const q = "query($a: String!, $b: String!) { a: findTags(tag_filter: {name: {value: $a, modifier: EQUALS}}) { tags { id } } b: findTags(tag_filter: {name: {value: $b, modifier: EQUALS}}) { tags { id } } }";
      idsPromise = realFetch("/graphql", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, variables: { a: TAGS.gay, b: TAGS.trans } }),
      }).then((r) => r.json()).then((j) => ({
        gay: ((j.data && j.data.a.tags) || []).map((t) => t.id),
        trans: ((j.data && j.data.b.tags) || []).map((t) => t.id),
      })).catch((e) => { console.warn("[Goon UI] orientation tags", e); return { gay: [], trans: [] }; });
    }
    return idsPromise;
  }

  function rule(choice, ids) {
    if (choice === "gay" && ids.gay.length) return { tags: { value: ids.gay, modifier: "INCLUDES", depth: 0 } };
    if (choice === "trans" && ids.trans.length) return { tags: { value: ids.trans, modifier: "INCLUDES", depth: 0 } };
    if (choice === "straight") {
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

  window.GoonUIOrientation = { current, set, choices: CHOICES, tagNames: TAGS };
})();
