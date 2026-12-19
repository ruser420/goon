/*
 * Goon UI - home page: a plain grid of scenes, nothing else.
 *
 *   Page 1 starts with the recommended scenes (Settings > Goon UI > Home: any number, 0 = none):
 *   a random tag from your 10 most played tags -> a random scene with that tag -> that scene
 *   and the scenes most similar to it (Home's own weights, genders and "match to watched").
 *   A single vertical line marks where they end. The rest come from the home filter (sort,
 *   favourites, tags, Queue, play count). The total per page includes the recommended
 *   scenes. Random order and the recommended scenes stay the same while paging and coming
 *   back; the Home button, a refresh or a new visit start a new shuffle.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const SS = "goon-ui.home";

  const ss = {
    get() { try { return JSON.parse(sessionStorage.getItem(SS)) || null; } catch (e) { return null; } },
    set(v) { try { sessionStorage.setItem(SS, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  function pageFromUrl() { const p = Number(new URLSearchParams(location.search).get("p")); return p >= 1 ? Math.floor(p) : 1; }

  function homeFilter(o) {
    const parts = [];
    if (o.favoritesOnly) parts.push({ performer_favorite: true });
    if (o.includeTags && o.includeTags.length) parts.push({ tags: { value: o.includeTags, modifier: "INCLUDES", depth: 0 } });
    if (o.excludeTags && o.excludeTags.length) parts.push({ tags: { value: o.excludeTags, modifier: "EXCLUDES", depth: 0 } });
    const min = o.playMin === "" || o.playMin == null ? null : Number(o.playMin);
    const max = o.playMax === "" || o.playMax == null ? null : Number(o.playMax);
    if (min != null && max != null) parts.push({ play_count: { value: min, value2: max, modifier: "BETWEEN" } });
    else if (min != null) parts.push({ play_count: { value: min - 1, modifier: "GREATER_THAN" } });
    else if (max != null) parts.push({ play_count: { value: max + 1, modifier: "LESS_THAN" } });
    let f = null;
    parts.reverse().forEach((p) => { f = f ? Object.assign({}, p, { AND: f }) : p; });
    return f;
  }

  const IDS_Q = `query($f: SceneFilterType, $ids: [ID!], $sort: String, $dir: SortDirectionEnum) {
    findScenes(scene_filter: $f, ids: $ids, filter: {per_page: -1, sort: $sort, direction: $dir}) { scenes { id } } }`;
  const BY_IDS_Q = `query($ids: [ID!]) { findScenes(ids: $ids, filter: {per_page: -1}) { scenes { ${G.SCENE_FIELDS} } } }`;

  // The filtered list without the recommended scenes: ids in order, then this page's scenes.
  async function slice(vars, skip, offset, n) {
    const all = (await G.gql(IDS_Q, vars)).findScenes.scenes.map((x) => String(x.id)).filter((id) => !skip.has(id));
    const ids = all.slice(offset, offset + n);
    if (!ids.length) return { count: all.length, scenes: [] };
    const got = (await G.gql(BY_IDS_Q, { ids }, { raw: true })).findScenes.scenes;
    const by = new Map(got.map((x) => [String(x.id), x]));
    return { count: all.length, scenes: ids.map((id) => by.get(id)).filter(Boolean) };
  }

  async function topTags() {
    const d = await G.gql(`query { findScenes(scene_filter: {play_count: {value: 0, modifier: GREATER_THAN}}, filter: {per_page: -1}) { scenes { play_count tags { id } } } }`, null, { raw: true });
    const n = {};
    d.findScenes.scenes.forEach((s) => s.tags.forEach((t) => { n[t.id] = (n[t.id] || 0) + (s.play_count || 0); }));
    return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 10);
  }

  // seeds (optional, the Queue page): start from a random one of these scenes instead of a tag.
  // skip: scene ids to leave out of the result.
  async function recommend(o, count, seeds, skip) {
    if (!count) return [];
    if (seeds && seeds.length) {
      const seed0 = seeds[Math.floor(Math.random() * seeds.length)];
      return G.similar.find(seed0, { weights: o.weights, genders: o.genders, watched: o.watched }, { count, exclude: skip ? Array.from(skip) : [] });
    }
    // recently played: the start scene is one of them (chance = weight / 5), and a share of the
    // list is recently played scenes themselves, mixed in at random places.
    const rw = Math.max(0, Math.min(5, Number(o.recent) || 0));
    const share = Math.max(0, Math.min(100, Number(o.recentShare) || 0));
    let recent = [];
    if (rw || share) {
      recent = (await G.gql(`query { findScenes(scene_filter: {play_count: {value: 0, modifier: GREATER_THAN}}, filter: {per_page: 20, sort: "last_played_at", direction: DESC}) { scenes { ${G.SCENE_FIELDS} } } }`, null, { raw: true })
        .catch(() => ({ findScenes: { scenes: [] } }))).findScenes.scenes;
    }
    const sprinkle = Math.min(recent.length, Math.round(count * share / 100));
    const rest = count - sprinkle;
    let list = [];
    if (rest > 0) {
      if (recent.length && Math.random() < rw / 5) {
        const seedR = recent[Math.floor(Math.random() * recent.length)];
        list = await G.similar.find(seedR, { weights: o.weights, genders: o.genders, watched: o.watched }, { count: rest, exclude: recent.map((s) => String(s.id)) });
      } else {
        list = await recommendByTag(o, rest);
      }
    }
    if (sprinkle) {
      const have = new Set(list.map((s) => String(s.id)));
      const pool = recent.filter((s) => !have.has(String(s.id))).sort(() => Math.random() - 0.5).slice(0, sprinkle);
      pool.forEach((s) => list.splice(Math.floor(Math.random() * (list.length + 1)), 0, s));
    }
    return list;
  }
  async function recommendByTag(o, count) {
    const tags = await topTags();
    const q = `query($f: SceneFilterType) { findScenes(scene_filter: $f, filter: {per_page: 1, sort: "random_${Math.floor(Math.random() * 1e8)}"}) { scenes { ${G.SCENE_FIELDS} } } }`;
    let seed = null;
    for (let i = 0; i < 3 && !seed && tags.length; i++) {
      const t = tags[Math.floor(Math.random() * tags.length)];
      seed = (await G.gql(q, { f: { tags: { value: [t], modifier: "INCLUDES", depth: 0 } } })).findScenes.scenes[0];
    }
    if (!seed) seed = (await G.gql(q, { f: null })).findScenes.scenes[0];   // nothing played yet
    if (!seed) return [];
    const more = await G.similar.find(seed, { weights: o.weights, genders: o.genders, watched: o.watched }, { count: count - 1 });
    return [seed].concat(more);
  }

  function Pager(props) {
    const { page, pages, go } = props;
    if (pages <= 1) return null;
    const nums = [];
    for (let p = Math.max(1, page - 2); p <= Math.min(pages, page + 2); p++) nums.push(p);
    const btn = (p, label, dis) => h("button", { key: label + p, type: "button", className: "gu-hp-btn" + (p === page && label === p ? " on" : ""), disabled: dis, onClick: () => go(p) }, label);
    return h("div", { className: "gu-hp" },
      btn(page - 1, "‹", page <= 1),
      nums[0] > 1 ? btn(1, 1) : null, nums[0] > 2 ? h("span", { key: "a", className: "gu-hp-gap" }, "…") : null,
      nums.map((p) => btn(p, p)),
      nums[nums.length - 1] < pages - 1 ? h("span", { key: "b", className: "gu-hp-gap" }, "…") : null,
      nums[nums.length - 1] < pages ? btn(pages, pages) : null,
      btn(page + 1, "›", page >= pages));
  }

  function Home() {
    const all = G.useOptions();
    const o = Object.assign({}, G.DEFAULTS.home, (all && all.home) || {});
    const [page, setPage] = React.useState(pageFromUrl());
    // Back (or Forward) to Home keeps the same scenes: the shuffle is kept for this history
    // entry. The Home button (a new entry), a refresh or a new visit start a new shuffle.
    const fresh = () => ({ seed: Math.floor(Math.random() * 1e8), rec: null, entry: G.entryKey() });
    const [state, setState] = React.useState(() => {
      const saved = ss.get();
      if (saved && saved.entry && saved.entry === G.entryKey() && G.lastNav() !== "reload") return saved;
      return fresh();
    });
    const [data, setData] = React.useState(null);
    const ori = window.GoonUIOrientation ? window.GoonUIOrientation.current() : "";
    const key = JSON.stringify(o) + "|" + ori;   // recommended follow the orientation too
    React.useEffect(() => { ss.set(state); }, [state]);
    React.useEffect(() => {
      const onPop = () => {
        // the Home button pressed while on Home: a new shuffle
        if (location.pathname !== "/") return;
        if (G.lastNav && G.lastNav() === "push" && !new URLSearchParams(location.search).has("p")) { setState(fresh()); setPage(1); return; }
        setPage(pageFromUrl());
      };
      // a Home link clicked while already on Home (the router doesn't add a new entry then)
      const onClick = (e) => {
        const a = e.target.closest && e.target.closest('a[href="/"]');
        if (a && location.pathname === "/" && !e.metaKey && !e.ctrlKey) { setState(fresh()); setPage(1); }
      };
      window.addEventListener("popstate", onPop);
      window.addEventListener("gu-push", onPop);
      document.addEventListener("click", onClick, true);
      return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("gu-push", onPop); document.removeEventListener("click", onClick, true); };
    }, []);

    // recommended (kept for this visit)
    React.useEffect(() => {
      if (state.rec && state.recKey === key) return;
      let ok = true;
      recommend(o, Number(o.recommended) || 0).then((r) => ok && setState((s) => Object.assign({}, s, { rec: r, recKey: key })))
        .catch((e) => { console.warn("[Goon UI] recommended", e); ok && setState((s) => Object.assign({}, s, { rec: [], recKey: key })); });
      return () => { ok = false; };
    }, [key]);

    // the filtered part of this page
    React.useEffect(() => {
      let ok = true;
      setData(null);
      if (Number(o.recommended) > 0 && !state.rec) return undefined;   // wait for them (they are left out below)
      (async () => {
        if (o.watchLaterOnly) await G.watch.ready();
        const per = Math.max(8, Number(o.perPage) || 40);
        const R = Math.min(Number(o.recommended) || 0, per);
        const vars = { f: homeFilter(o), ids: o.watchLaterOnly ? G.watch.ids() : null,
          sort: o.sort === "random" ? "random_" + state.seed : o.sort, dir: o.direction === "asc" ? "ASC" : "DESC" };
        if (o.watchLaterOnly && !vars.ids.length) return { count: 0, scenes: [], per, R };
        const offset = page === 1 ? 0 : (per - R) + (page - 2) * per;
        const n = page === 1 ? per - R : per;
        const skip = new Set(R ? (state.rec || []).map((x) => String(x.id)) : []);
        const r = await slice(vars, skip, offset, n);
        return Object.assign(r, { per, R });
      })().then((r) => ok && setData(r)).catch((e) => { console.warn("[Goon UI] home", e); ok && setData({ count: 0, scenes: [], error: e.message }); });
      return () => { ok = false; };
    }, [key, page, state.seed, state.rec ? state.rec.map((x) => x.id).join() : ""]);

    const go = (p) => {
      const url = location.pathname + (p > 1 ? "?p=" + p : "?p=1");
      window.history.pushState(window.history.state, "", url);
      setPage(p);
      window.scrollTo(0, 0);
    };

    const rec = page === 1 ? (state.rec || []) : [];
    const rest = data ? data.scenes : [];
    const pages = data ? Math.max(1, 1 + Math.ceil(Math.max(0, data.count - (data.per - data.R)) / data.per)) : 1;
    const loading = !data || (page === 1 && Number(o.recommended) > 0 && !state.rec);

    return h("div", { className: "gu-home" },
      loading ? h("div", { className: "gu-home-grid gu-home-grid--loading" }, Array.from({ length: 12 }, (_, i) => h("div", { key: i, className: "gu-mini gu-mini--ghost" }, h("div", { className: "gu-mini-pic" }))))
        : h("div", { className: "gu-home-grid" },
          rec.map((s, i) => h(G.cards.Mini, { key: "r" + s.id, scene: s, className: "gu-home-rec" + (i === rec.length - 1 && rest.length ? " gu-home-last" : ""), autoPreview: true, counts: true })),
          rest.map((s) => h(G.cards.Mini, { key: s.id, scene: s, autoPreview: true, counts: true }))),
      data && data.error ? h("div", { className: "gu-muted" }, "Couldn't load scenes: " + data.error) : null,
      data && !loading && !rec.length && !rest.length ? h("div", { className: "gu-home-empty gu-muted" }, "No scenes match the home filter (Settings > Goon UI > Home).") : null,
      h(Pager, { page, pages, go }));
  }

  G.recommend = recommend;
  G.ui.Pager = Pager;

  api.patch.instead("FrontPage", function () {
    try { return h(Home); } catch (e) {
      console.warn("[Goon UI] home page failed, using Stash's", e);
      const args = Array.prototype.slice.call(arguments);
      return args.pop().apply(null, args);
    }
  });
})();
