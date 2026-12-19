/*
 * Cleanup - Tags › Coverart: find and set tag images from the web. Same layout as Studios › Coverart.
 *
 * Left: sidebar (search, quick views No image / Recently added / Most scenes / Has image / All,
 * ★ Make default = whole sidebar, scenes / favorites / parent filters, sort). Right: a grid of
 * wide cards (name, scene count, ⓘ details, Modify).
 * Modify (shared, coverart.js) is web-only: no stash-boxes. The Web search (SearXNG,
 * "<name> <Tag search words>") runs straight away, in its own editable box, with a GIF only
 * box (ticked by default); Paste URL, Upload file; Previously used.
 * Saving keeps the current image in coverart/tags/<id>/ for Undo and Previously used.
 * Animated GIFs show their first frame and play while the mouse is over them (Cleanup.HoverImg).
 * Classes: cu-tags- (sidebar), cu-cov- (cards, shared).
 */
(function () {
  "use strict";
  const T = (window.CleanupTags = window.CleanupTags || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));

  const VIEWS = [
    { id: "none", label: "No image", sort: ["scenes", "desc"] },
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "scenes", label: "Most scenes", sort: ["scenes", "desc"] },
    { id: "has", label: "Has image", sort: ["name", "asc"] },
    { id: "all", label: "All tags", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["scenes", "Scenes"], ["os", "O's"], ["plays", "Plays"]];
  const PAGE = 60;
  const CFG = { all: "tagsCoverDefault" };
  const BLANK = { scenesMin: "", scenesMax: "", fav: "any", family: "any" };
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
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && p.scenes < sMin) return false;
    if (sMax != null && p.scenes > sMax) return false;
    if (f.fav === "yes" && !p.favorite) return false;
    if (f.fav === "no" && p.favorite) return false;
    if (f.family === "parent" && !p.parents.length) return false;
    if (f.family === "children" && !p.children.length) return false;
    if (f.family === "neither" && (p.parents.length || p.children.length)) return false;
    return true;
  }
  const matches = (p, q) => !q || p.name.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q));
  // stats: id -> { os, plays } (added up from scenes), null while loading
  function sortValue(key, p, stats) {
    const st = stats && stats.get(p.id);
    switch (key) {
      case "scenes": return p.scenes;
      case "os": return st ? st.os : 0;
      case "plays": return st ? st.plays : 0;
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
  // how tags work in the shared Coverart parts (coverart.js): web search only
  const gql = (q, v) => window.Cleanup.gql(q, v);
  // a loaded tag (tags.js loadTags) plus the names of its parents / sub-tags, for Modify and ⓘ
  function withNames(t, byId) {
    const nm = (id) => (byId.get(id) || {}).name || "";
    return Object.assign({}, t, { parentNames: t.parents.map(nm).filter(Boolean), childNames: t.children.map(nm).filter(Boolean) });
  }
  function shape(t, missing) {
    return {
      id: t.id, name: t.name, aliases: t.aliases || [], description: t.description || "", scenes: t.scene_count || 0, favorite: !!t.favorite,
      created: t.created_at || "", imagePath: t.image_path || "",
      hasImage: missing ? !missing.has(t.id) : !/default=true/.test(t.image_path || ""),
      parents: (t.parents || []).map((x) => x.id), children: (t.children || []).map((x) => x.id),
      parentNames: (t.parents || []).map((x) => x.name), childNames: (t.children || []).map((x) => x.name),
    };
  }
  T.getTag = async function getTag(id) {
    const d = await gql("query($id: ID!) { findTag(id: $id) { id name aliases description scene_count favorite image_path created_at parents { id name } children { id name } } }", { id });
    return d.findTag ? shape(d.findTag, null) : null;
  };
  const A = {
    section: "tags", noun: "tag", logo: true, webOnly: true, still: true,
    getItem: (id) => T.getTag(id),
    setImage: (id, url) => gql("mutation($i: TagUpdateInput!) { tagUpdate(input: $i) { id } }", { i: { id, image: url } }),
    log: (line) => T.log(line),
    headInfo: (t) => plural(t.scenes, "scene")
      + (t.aliases.length ? ` · aka ${t.aliases.slice(0, 4).join(", ")}${t.aliases.length > 4 ? "…" : ""}` : ""),
    link: (t) => "/tags/" + t.id,
    // under the scene count and aliases: parent tags, sub-tags, description
    headMore: (t) => h("div", { className: "cu-cov-small cu-cov-mmore" },
      t.parentNames.length ? h("div", null, h("span", { className: "cu-cov-muted" }, "Parent tags: "), t.parentNames.join(", ")) : null,
      t.childNames.length ? h("div", null, h("span", { className: "cu-cov-muted" }, "Sub-tags: "),
        t.childNames.slice(0, 12).join(", ") + (t.childNames.length > 12 ? ` and ${t.childNames.length - 12} more` : "")) : null,
      t.description ? h("div", { className: "cu-cov-mdesc" }, t.description) : null),
    web: (cfg) => ({ words: cfg.tagSearchWords, minHeight: 0, minWidth: cfg.tagMinWidth, png: null, gif: cfg.tagGifOnly }),
  };
  T.coverAdapter = A;

  // ------------------------------------------------------------ card --

  function Card({ p, stats, hasHistory, onModify, onUndo, qIds, onQuery }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-tags-muted" }, t);
    const line = (k, v) => h("div", null, h("strong", null, k + ": "), v || muted("none"));
    return h("div", { className: "cu-cov-card" },
      h("button", { type: "button", className: "cu-cov-cardimg", title: "Modify", onClick: () => onModify(p) },
        p.hasImage && p.imagePath ? h(window.Cleanup.HoverImg, { src: p.imagePath, loading: "lazy", alt: "" }) : h("div", { className: "cu-cov-empty" }, "No image")),
      h("div", { className: "cu-cov-cardbody" },
        h("div", { className: "cu-cov-cardname" },
          h("a", { href: "/tags/" + p.id, target: "_blank", rel: "noreferrer", className: "cu-tags-name" }, p.name),
          h("button", { type: "button", className: "cu-tags-info" + (info ? " active" : ""), title: "Details", onClick: () => setInfo(!info) }, "ⓘ")),
        h("div", { className: "cu-cov-cardfoot" },
          h("span", { className: "cu-tags-muted cu-tags-small" }, plural(p.scenes, "scene")),
          h("span", { className: "cu-cov-footbtns" },
            onQuery ? h(window.Cleanup.QueryButton, { ids: qIds || [], lowest: T.QUERY_LOWEST, onToggle: (ident, on) => onQuery(p, ident, on) }) : null,
            h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(p) }, "Modify"))),
        info ? h("div", { className: "cu-cov-info" },
          line("Aliases", p.aliases.join(", ")),
          line("Parent tags", p.parentNames.join(", ")),
          line("Sub-tags", p.childNames.join(", ")),
          line("Favorite", p.favorite ? "yes" : ""),
          line("O's", stats ? String((stats.get(p.id) || {}).os || 0) : "…"),
          line("Plays", stats ? String((stats.get(p.id) || {}).plays || 0) : "…"),
          line("Added", p.created ? String(p.created).slice(0, 10) : ""),
          hasHistory ? h("button", { type: "button", className: "btn btn-sm btn-outline-warning mt-1", onClick: () => onUndo(p) }, "↶ Undo last image change") : null)
          : null));
  }

  // ------------------------------------------------------------ page --

  T.Coverart = function Coverart(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;
    const [queries, toggleQuery] = T.useQueries();
    const [list, setList] = useState(null);
    const [error, setError] = useState(null);
    const [view, setView] = useState("none");
    const [sort, setSort] = useState(viewOf("none").sort);
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [saved, setSaved] = useState(snap("none", null, BLANK));
    const [plays, setPlays] = useState(null);         // id -> { os, plays }
    const [note, setNote] = useState(null);           // { text, undo: tag | null }
    const [modify, setModify] = useState(null);
    const [undoPick, setUndoPick] = useState(null);   // { p, pick } -> confirmation from ⓘ / note
    const [histIds, setHistIds] = useState(new Set());
    const touched = useRef(false);

    useEffect(() => {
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
      T.loadTags().then((ts) => {
        if (!alive) return;
        const byId = new Map(ts.map((t) => [t.id, t]));
        setList(ts.map((t) => withNames(t, byId)));
        T.loadSceneStats().then((sc) => { if (alive) setPlays(T.tagTotals(ts, sc, false)); }).catch(() => { if (alive) setPlays(new Map()); });
      })
        .catch((e) => { if (alive) setError("Could not load your tags: " + e.message); });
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
      setNote({ text: (pick && pick.undo ? `Earlier image put back on "${np ? np.name : "tag"}".` : `New image saved for "${np ? np.name : "tag"}".`)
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
    const side = h("div", { className: "cu-tags-side" },
      h("h4", null, "Tag Coverart"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-tags-label" }, "Quick views"),
      h("div", { className: "cu-tags-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-tags-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-tags-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-tags-count" }, list ? counts[v.id].toLocaleString() : "")),
          view === v.id ? h("button", { type: "button", className: "cu-tags-dir", title: "Reverse order", onClick: flip },
            sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h(window.Cleanup.QueryPick, { section: "tags", ident: "42", fallback: "", review: true,
        onPick: (t) => { setSearch(t); pickView("all"); } }),
      h("label", { className: "cu-tags-label" }, "Scenes"),
      h("div", { className: "cu-tags-pair" }, numBox("scenesMin", "Min"), numBox("scenesMax", "Max")),
      h("label", { className: "cu-tags-label" }, "Favorites"),
      h("select", { className: "form-control form-control-sm", value: f.fav, onChange: (e) => setFilter({ fav: e.target.value }) },
        h("option", { value: "any" }, "Any"), h("option", { value: "yes" }, "Only favorites"), h("option", { value: "no" }, "Not favorites")),
      h("label", { className: "cu-tags-label" }, "Parent / sub-tags"),
      h("select", { className: "form-control form-control-sm", value: f.family, onChange: (e) => setFilter({ family: e.target.value }) },
        h("option", { value: "any" }, "Any"), h("option", { value: "parent" }, "Has a parent"),
        h("option", { value: "children" }, "Has sub-tags"), h("option", { value: "neither" }, "Neither")),
      h("label", { className: "cu-tags-label" }, "Sort"),
      h("div", { className: "cu-tags-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-tags-dir", title: "Reverse", onClick: flip },
          sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!list) main = h("div", { className: "cu-tags-muted" }, "Loading your tags…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-tags-summary" }, plural(rows.length, "tag") + (rows.length > shown ? ` · showing ${shown}` : ""),
          (sort[0] === "plays" || sort[0] === "os") && !plays ? h("span", { className: "cu-tags-muted" }, " · loading plays and O's…") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1 cu-cov-note" }, note.text,
          note.undo ? h("button", { type: "button", className: "btn btn-sm btn-outline-light ml-2", onClick: () => undo(note.undo) }, "↶ Undo") : null) : null,
        rows.length ? h("div", { key: "grid", className: "cu-cov-cards cu-cov-logocards" }, rows.slice(0, shown).map((p) => h(Card, { key: p.id, p, stats: plays, qIds: queries.get(T.queryKey(p.name)), onQuery: toggleQuery,
          hasHistory: histIds.has(p.id), onModify: setModify, onUndo: undo })))
          : h("div", { key: "none", className: "cu-tags-muted mt-3" }, "No tags match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    // Modify takes the place of the sidebar + grid; the grid stays loaded underneath (same scroll on Back)
    return h("div", null,
      h("div", { className: "cu-tags-layout", style: modify ? { display: "none" } : null }, side, h("div", { className: "cu-tags-main" }, main)),
      modify ? h(window.CleanupCoverart.Modify, { key: modify.id, A, p: modify, onBack: () => setModify(null), onSaved: afterSave }) : null,
      undoPick ? h(window.CleanupCoverart.Confirm, { A, p: undoPick.p, pick: undoPick.pick, onCancel: () => setUndoPick(null), onSaved: afterSave }) : null);
  };
})();
