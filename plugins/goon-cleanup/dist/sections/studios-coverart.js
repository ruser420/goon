/*
 * Cleanup - Studios › Coverart: find and set studio logos. Same layout as Performers › Coverart.
 *
 * Left: sidebar (search, quick views No image / Recently added / Most scenes / Has image / All,
 * ★ Make default = whole sidebar, rating / scenes / parent filters, sort). Right: a grid of
 * wide logo cards (name, scene count, ⓘ details, Modify).
 * Modify (shared, coverart.js): search box, Paste URL, Upload file; each stash-box's studio logo
 * (name / alias match, or linked by Stash ID); Web (SearXNG, "<name> <Studio search words>", a
 * PNG only box for transparent logos, minimum width); near results; Previously used.
 * Saving keeps the current logo in coverart/studios/<id>/ for Undo and Previously used.
 * Classes: cu-studio- (sidebar), cu-cov- (cards, shared).
 */
(function () {
  "use strict";
  const S = (window.CleanupStudios = window.CleanupStudios || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));

  const VIEWS = [
    { id: "none", label: "No image", sort: ["scenes", "desc"] },
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "scenes", label: "Most scenes", sort: ["scenes", "desc"] },
    { id: "has", label: "Has image", sort: ["name", "asc"] },
    { id: "all", label: "All studios", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["scenes", "Scenes"], ["rating", "Rating"], ["os", "O's"], ["plays", "Plays"]];
  const PAGE = 60;
  const CFG = { all: "studiosCoverDefault" };
  const BLANK = { rateMin: "", rateMax: "", scenesMin: "", scenesMax: "", family: "any" };
  const viewOf = (id) => VIEWS.find((v) => v.id === id) || VIEWS[0];
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, f) {
    const v = viewOf(view);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    return { view: v.id, sort: [k, dir], f: Object.assign({}, BLANK, f || {}) };
  }

  function inView(view, p) {
    if (view === "none") return !p.hasImage;
    if (view === "has") return p.hasImage;
    return true;
  }
  function passFilters(p, f) {
    const rMin = num(f.rateMin), rMax = num(f.rateMax);   // stars; a half star counts with the lower one
    if ((rMin != null || rMax != null) && p.rating == null) return false;
    if (rMin != null && p.rating < rMin * 20) return false;
    if (rMax != null && p.rating > rMax * 20 + 19) return false;
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && p.scenes < sMin) return false;
    if (sMax != null && p.scenes > sMax) return false;
    if (f.family === "parent" && !p.parent) return false;
    if (f.family === "children" && !p.children.length) return false;
    if (f.family === "neither" && (p.parent || p.children.length)) return false;
    return true;
  }
  const matches = (p, q) => !q || p.name.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q));
  function sortValue(key, p, plays) {
    switch (key) {
      case "scenes": return p.scenes;
      case "rating": return p.rating == null ? -1 : p.rating;
      case "os": return p.os;
      case "plays": return plays ? plays.get(p.id) || 0 : 0;
      default: return 0;
    }
  }
  function sortRows(rows, key, dir, plays) {
    const m = dir === "desc" ? -1 : 1;
    return rows.slice().sort((a, b) => {
      if (key === "name") return a.name.localeCompare(b.name) * m;
      const d = key === "created" ? a.created.localeCompare(b.created) : sortValue(key, a, plays) - sortValue(key, b, plays);
      return d ? d * m : a.name.localeCompare(b.name);
    });
  }

  // ---------------------------------------------------------- adapter --
  // how studios work in the shared Coverart parts (coverart.js): stash-boxes' studio logos
  // (one per result); a studio linked by Stash ID is looked up by that ID too
  const gql = (q, v) => window.Cleanup.gql(q, v);
  const SCRAPED = "name aliases urls image remote_site_id parent { name }";
  async function boxes() {
    const d = await gql("{ configuration { general { stashBoxes { endpoint name } } } }");
    return (d.configuration.general.stashBoxes || []).map((b) => ({ kind: "box", endpoint: b.endpoint, name: b.name || b.endpoint }));
  }
  async function scrape(src, query) {
    const d = await gql(`query($s: ScraperSourceInput!, $i: ScrapeSingleStudioInput!) { scrapeSingleStudio(source: $s, input: $i) { ${SCRAPED} } }`,
      { s: { stash_box_endpoint: src.endpoint }, i: { query } });
    return (d.scrapeSingleStudio || []).map((r) => Object.assign({}, r, { images: r.image ? [r.image] : [] }));
  }
  const A = {
    section: "studios", noun: "studio", logo: true,
    getItem: (id) => S.getStudio(id),
    setImage: (id, url) => gql("mutation($i: StudioUpdateInput!) { studioUpdate(input: $i) { id } }", { i: { id, image: url } }),
    log: (line) => S.log(line),
    sources: boxes,
    search: async (src, query, st, stashIds) => {
      const mine = (stashIds || []).filter((x) => x.endpoint === src.endpoint).map((x) => x.stash_id);
      let linked = [];
      for (const id of mine) { try { linked = linked.concat(await scrape(src, id)); } catch (e) { /* by name below */ } }
      const byName = await scrape(src, query);
      const seen = new Set(linked.map((r) => r.remote_site_id));
      return linked.concat(byName.filter((r) => !r.remote_site_id || !seen.has(r.remote_site_id)));
    },
    full: async (src, r) => r,
    stashIds: async (st) => st.stashIds || [],
    headInfo: (st) => plural(st.scenes, "scene") + (st.parent ? ` · part of ${st.parent.name}` : "")
      + (st.aliases.length ? ` · aka ${st.aliases.slice(0, 4).join(", ")}${st.aliases.length > 4 ? "…" : ""}` : ""),
    nearInfo: (r) => [r.parent ? `part of ${r.parent.name}` : "", (r.urls || [])[0] ? window.CleanupCoverart.shortUrl(r.urls[0]) : ""].filter(Boolean).join(" · "),
    web: (cfg) => ({ words: cfg.studioSearchWords, minHeight: 0, minWidth: cfg.studioMinWidth, png: cfg.studioPngOnly }),
  };
  S.coverAdapter = A;

  // ------------------------------------------------------------ card --

  function Card({ p, hasHistory, onModify, onUndo, qIds, onQuery }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-studio-muted" }, t);
    const line = (k, v) => h("div", null, h("strong", null, k + ": "), v || muted("none"));
    return h("div", { className: "cu-cov-card" },
      h("button", { type: "button", className: "cu-cov-cardimg", title: "Modify", onClick: () => onModify(p) },
        p.hasImage && p.imagePath ? h("img", { src: p.imagePath, loading: "lazy", alt: "" }) : h("div", { className: "cu-cov-empty" }, "No image")),
      h("div", { className: "cu-cov-cardbody" },
        h("div", { className: "cu-cov-cardname" },
          h("a", { href: "/studios/" + p.id, target: "_blank", rel: "noreferrer", className: "cu-studio-name" }, p.name),
          h("button", { type: "button", className: "cu-studio-info" + (info ? " active" : ""), title: "Details", onClick: () => setInfo(!info) }, "ⓘ")),
        h("div", { className: "cu-cov-cardfoot" },
          h("span", { className: "cu-studio-muted cu-studio-small" }, plural(p.scenes, "scene")),
          h("span", { className: "cu-cov-footbtns" },
            h(window.Cleanup.QueryOptions, { title: p.name, items: S.QUERY_IDS, ids: qIds, onToggle: (ident, on) => onQuery(p, ident, on) }),
            h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(p) }, "Modify"))),
        info ? h("div", { className: "cu-cov-info" },
          line("Aliases", p.aliases.join(", ")),
          line("Parent", p.parent ? p.parent.name : ""),
          line("Sub-studios", p.children.map((c) => c.name).join(", ")),
          line("URLs", p.urls.join(", ")),
          line("Rating", p.rating == null ? "" : "★".repeat(Math.floor(p.rating / 20)) + (p.rating % 20 >= 10 ? "½" : "")),
          line("O's", String(p.os)),
          line("Added", p.created ? String(p.created).slice(0, 10) : ""),
          line("Stash IDs", p.stashIds.length ? String(p.stashIds.length) : ""),
          hasHistory ? h("button", { type: "button", className: "btn btn-sm btn-outline-warning mt-1", onClick: () => onUndo(p) }, "↶ Undo last image change") : null)
          : null));
  }

  // ------------------------------------------------------------ page --

  S.Coverart = function Coverart(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;
    const [list, setList] = useState(props.initialStudios || null);
    const [error, setError] = useState(null);
    const [view, setView] = useState("none");
    const [sort, setSort] = useState(viewOf("none").sort);
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [saved, setSaved] = useState(snap("none", null, BLANK));
    const [plays, setPlays] = useState(null);
    const [note, setNote] = useState(null);           // { text, undo: studio | null }
    const [modify, setModify] = useState(null);
    const [undoPick, setUndoPick] = useState(null);   // { p, pick } -> confirmation from ⓘ / note
    const [histIds, setHistIds] = useState(new Set());
    const [queries, setQueries] = useState(new Map());   // lowercase name -> identifiers in query_me.txt
    useEffect(() => { S.queryList().then(setQueries).catch(() => {}); }, []);
    async function toggleQuery(x, ident, on) {
      const ids = await S.querySet(x.name, ident, on);
      setQueries((m) => { const n = new Map(m); if (ids.length) n.set(S.queryKey(x.name), ids); else n.delete(S.queryKey(x.name)); return n; });
    }
    const touched = useRef(false);

    useEffect(() => {
      if (props.initialStudios) return undefined;
      let alive = true;
      C.getConfig().then((cfg) => {
        if (!alive) return;
        const d = C.readDefault(cfg, CFG.all);
        let st;
        if (d) st = snap(d.view, d.sort, d.f);
        else st = snap("none", null, BLANK);
        setSaved(st);
        if (!touched.current) apply(st);
      }).catch(() => {});
      window.CleanupCoverart.ids(A).then((s) => { if (alive) setHistIds(s); }).catch(() => {});
      S.loadStudios().then((ps) => {
        if (!alive) return;
        setList(ps);
        S.loadPlays().then((m) => { if (alive) setPlays(m); }).catch(() => { if (alive) setPlays(new Map()); });
      })
        .catch((e) => { if (alive) setError("Could not load your studios: " + e.message); });
      return () => { alive = false; };
    }, []);

    const q = search.trim().toLowerCase();
    const counts = useMemo(() => (list ? Object.fromEntries(VIEWS.map((v) => [v.id,
      list.filter((p) => inView(v.id, p) && passFilters(p, f) && matches(p, q)).length])) : {}), [list, f, q]);
    const rows = useMemo(() => (list ? sortRows(list.filter((p) => inView(view, p) && passFilters(p, f) && matches(p, q)), sort[0], sort[1], plays) : []),
      [list, view, f, q, sort, plays]);
    useEffect(() => { setShown(PAGE); }, [view, f, q, sort]);

    function afterSave(np, warn, pick) {
      setModify(null); setUndoPick(null);
      if (np) setList((l) => l.map((x) => (x.id === np.id ? np : x)));
      if (np) setHistIds((s) => (s.has(np.id) ? s : new Set(s).add(np.id)));
      setNote({ text: (pick && pick.undo ? `Earlier image put back on "${np ? np.name : "studio"}".` : `New image saved for "${np ? np.name : "studio"}".`)
        + (warn ? " " + warn : ""), undo: np && !(pick && pick.undo) ? np : null });
    }
    async function undo(p) {
      setNote(null);
      try {
        const pick = await window.CleanupCoverart.undoPick(A, p);
        if (pick) setUndoPick({ p, pick }); else setNote({ text: `No saved earlier image for "${p.name}".` });
      } catch (e) { setNote({ text: "Couldn't load the saved images: " + e.message }); }
    }

    const pickView = (id) => { touched.current = true; setView(id); setSort(viewOf(id).sort); };
    const setFilter = (patch) => setF((cur) => Object.assign({}, cur, patch));
    const flip = () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); };
    // Make default keeps the whole sidebar: quick view, sort and every filter
    function apply(st) { setView(st.view); setSort(st.sort); setF(st.f); }
    const current = snap(view, sort, f);
    async function makeDefault() {
      try {
        await C.saveDefault(CFG.all, current);
        setSaved(current);
        setNote({ text: `Default saved: ${viewOf(view).label}, with the current sort and filters.` });
      } catch (e) { setNote({ text: "Could not save the default: " + e.message }); }
    }
    const isDefault = C.sameState(current, saved);

    const numBox = (k, ph) => h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: ph,
      value: f[k], onChange: (e) => setFilter({ [k]: e.target.value }) });
    const side = h("div", { className: "cu-studio-side" },
      h("h4", null, "Studio Coverart"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-studio-label" }, "Quick views"),
      h("div", { className: "cu-studio-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-studio-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-studio-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-studio-count" }, list ? counts[v.id].toLocaleString() : "")),
          view === v.id ? h("button", { type: "button", className: "cu-studio-dir", title: "Reverse order", onClick: flip },
            sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h(window.Cleanup.QueryPick, { section: "studios", ident: "72", fallback: "update studio card", review: true,
        onPick: (t) => { setSearch(t); pickView("all"); } }),
      h("label", { className: "cu-studio-label" }, "Rating (stars)"),
      h("div", { className: "cu-studio-pair" }, ["rateMin", "rateMax"].map((k, i) => h("select", { key: k, className: "form-control form-control-sm",
        value: f[k], onChange: (e) => setFilter({ [k]: e.target.value }) },
        h("option", { value: "" }, i ? "To" : "From"),
        [1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: n }, "★".repeat(n)))))),
      h("label", { className: "cu-studio-label" }, "Scenes"),
      h("div", { className: "cu-studio-pair" }, numBox("scenesMin", "Min"), numBox("scenesMax", "Max")),
      h("label", { className: "cu-studio-label" }, "Parent / sub-studios"),
      h("select", { className: "form-control form-control-sm", value: f.family, onChange: (e) => setFilter({ family: e.target.value }) },
        h("option", { value: "any" }, "Any"), h("option", { value: "parent" }, "Has a parent"),
        h("option", { value: "children" }, "Has sub-studios"), h("option", { value: "neither" }, "Neither")),
      h("label", { className: "cu-studio-label" }, "Sort"),
      h("div", { className: "cu-studio-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-studio-dirbtn", title: "Reverse", onClick: flip },
          sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!list) main = h("div", { className: "cu-studio-muted" }, "Loading your studios…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-studio-summary" }, plural(rows.length, "studio") + (rows.length > shown ? ` · showing ${shown}` : ""),
          sort[0] === "plays" && !plays ? h("span", { className: "cu-studio-muted" }, " · loading plays…") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1 cu-cov-note" }, note.text,
          note.undo ? h("button", { type: "button", className: "btn btn-sm btn-outline-light ml-2", onClick: () => undo(note.undo) }, "↶ Undo") : null) : null,
        rows.length ? h("div", { key: "grid", className: "cu-cov-cards cu-cov-logocards" }, rows.slice(0, shown).map((p) => h(Card, { key: p.id, p,
          hasHistory: histIds.has(p.id), onModify: setModify, onUndo: undo, qIds: queries.get(S.queryKey(p.name)), onQuery: toggleQuery })))
          : h("div", { key: "none", className: "cu-studio-muted mt-3" }, "No studios match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    // Modify takes the place of the sidebar + grid; the grid stays loaded underneath (same scroll on Back)
    return h("div", null,
      h("div", { className: "cu-studio-layout", style: modify ? { display: "none" } : null }, side, h("div", { className: "cu-studio-main" }, main)),
      modify ? h(window.CleanupCoverart.Modify, { key: modify.id, A, p: modify, onBack: () => setModify(null), onSaved: afterSave }) : null,
      undoPick ? h(window.CleanupCoverart.Confirm, { A, p: undoPick.p, pick: undoPick.pick, onCancel: () => setUndoPick(null), onSaved: afterSave }) : null);
  };
})();
