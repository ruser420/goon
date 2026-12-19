/*
 * Cleanup - Performers › Coverart: find and set performer images.
 *
 * Left: sidebar (search, quick views No image / Recently added / Most scenes / Has image / All,
 * ★ Make default = whole sidebar, gender / rating / scenes / favorites filters, sort incl. rating, age, O's, plays). Right: a grid of cards (image, name,
 * scene count, ⓘ details, Modify).
 * Modify replaces the grid (Back returns to it):
 *   - top: search box (performer's name, change it and Search again), Paste URL, Upload file
 *   - every image from every stash-box (StashDB, PornDB, ...), searched straight away by name:
 *     a source with an exact / very close match (name or alias, or already linked by Stash ID)
 *     shows that entry's images; a source without one shows its nearest results - click one to
 *     load its images
 *   - Previously used (saved earlier images; ✕ removes one, Clear all)
 * Picking an image opens a confirmation (current next to new). Save keeps the current image in
 * the data folder first (coverart/performers/<id>/, for Undo and Previously used), sets the new
 * one, logs it and closes Modify. Undo (ⓘ and the note after saving) puts the last one back.
 * Classes start with cu-cov-.
 */
(function () {
  "use strict";
  const P = (window.CleanupPerformers = window.CleanupPerformers || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));

  const VIEWS = [
    { id: "none", label: "No image", sort: ["scenes", "desc"] },
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "scenes", label: "Most scenes", sort: ["scenes", "desc"] },
    { id: "has", label: "Has image", sort: ["name", "asc"] },
    { id: "all", label: "All performers", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["scenes", "Scenes"], ["rating", "Rating"], ["age", "Age"],
    ["os", "O's"], ["plays", "Plays"]];
  const GENDERS = ["F", "T", "M", "N"];
  const PAGE = 60;
  const CFG = { all: "performersCoverDefault", view: "performersCoverView", dir: "performersCoverDir" };
  const BLANK = { genders: { M: true, F: true, T: true, N: true }, rateMin: "", rateMax: "", scenesMin: "", scenesMax: "", favorites: false };
  const viewOf = (id) => VIEWS.find((v) => v.id === id) || VIEWS[0];
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, f) {
    const v = viewOf(view);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    return { view: v.id, sort: [k, dir],
      f: Object.assign({}, BLANK, f || {}, { genders: Object.assign({}, BLANK.genders, (f && f.genders) || {}) }) };
  }

  function inView(view, p) {
    if (view === "none") return !p.hasImage;
    if (view === "has") return p.hasImage;
    return true;
  }
  function passFilters(p, f) {
    if (!f.genders[p.g]) return false;
    const rMin = num(f.rateMin), rMax = num(f.rateMax);   // stars; a half star counts with the lower one
    if ((rMin != null || rMax != null) && p.rating == null) return false;
    if (rMin != null && p.rating < rMin * 20) return false;
    if (rMax != null && p.rating > rMax * 20 + 19) return false;
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && p.scenes < sMin) return false;
    if (sMax != null && p.scenes > sMax) return false;
    if (f.favorites && !p.favorite) return false;
    return true;
  }
  const matches = (p, q) => !q || p.name.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q));
  function sortValue(key, p, plays) {
    switch (key) {
      case "scenes": return p.scenes;
      case "rating": return p.rating == null ? -1 : p.rating;
      case "age": return p.age == null ? -1 : p.age;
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
  // how performers work in the shared Coverart parts (coverart.js)
  const A = {
    section: "performers", noun: "performer", logo: false,
    getItem: (id) => P.getPerformer(id),
    setImage: (id, url) => window.Cleanup.gql("mutation($i: PerformerUpdateInput!) { performerUpdate(input: $i) { id } }", { i: { id, image: url } }),
    log: (line) => P.log(line),
    sources: () => P.fillSources(),
    search: (src, query) => P.fillSearch(src, query),
    full: (src, r) => P.fillFull(src, r),
    stashIds: async (p) => ((await P.fillCurrent(p.id)) || {}).stash_ids || [],
    headInfo: (p) => plural(p.scenes, "scene") + (p.disambiguation ? ` · ${p.disambiguation}` : "")
      + (p.aliases.length ? ` · aka ${p.aliases.slice(0, 4).join(", ")}${p.aliases.length > 4 ? "…" : ""}` : ""),
    nearInfo: (r) => [r.disambiguation, (r.birthdate || "").slice(0, 4), r.country ? P.countryName(r.country) : ""].filter(Boolean).join(" · "),
    web: (cfg) => ({ words: cfg.webSearchWords, minHeight: cfg.webMinHeight, minWidth: 0, png: null }),
  };
  P.coverAdapter = A;

  // ------------------------------------------------------------ card --

  function Card({ p, hasHistory, onModify, onUndo, qIds, onQuery, onRate }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-perf-muted" }, t);
    const line = (k, v) => h("div", null, h("strong", null, k + ": "), v || muted("none"));
    return h("div", { className: "cu-cov-card" },
      h("button", { type: "button", className: "cu-cov-cardimg", title: "Modify", onClick: () => onModify(p) },
        p.hasImage && p.imagePath ? h("img", { src: p.imagePath, loading: "lazy", alt: "" }) : h("div", { className: "cu-cov-empty" }, "No image")),
      h("div", { className: "cu-cov-cardbody" },
        h("div", { className: "cu-cov-cardname" },
          h("a", { href: "/performers/" + p.id, target: "_blank", rel: "noreferrer", className: "cu-perf-name" }, p.name),
          p.favorite ? h("span", { className: "cu-perf-fav", title: "Favorite" }, " ★") : null,
          h("button", { type: "button", className: "cu-perf-info" + (info ? " active" : ""), title: "Details", onClick: () => setInfo(!info) }, "ⓘ")),
        h("div", { className: "cu-cov-rate", title: "Rating - saved as soon as you click" }, h(P.StarPicker, { value: p.rating, onChange: (r) => onRate(p, r) })),
        h("div", { className: "cu-cov-cardfoot" },
          h("span", { className: "cu-perf-muted cu-perf-small" }, plural(p.scenes, "scene")),
          h("span", { className: "cu-cov-footbtns" },
            h(window.Cleanup.QueryOptions, { title: p.name, items: P.QUERY_IDS, ids: qIds, onToggle: (ident, on) => onQuery(p, ident, on) }),
            h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(p) }, "Modify"))),
        info ? h("div", { className: "cu-cov-info" },
          p.disambiguation ? line("Disambiguation", p.disambiguation) : null,
          line("Aliases", p.aliases.join(", ")),
          line("Gender", p.gender ? P.GENDER_NAMES[p.gender] : ""),
          line("Birthday", p.birthdate ? `${p.birthdate}${p.age != null ? ` (${p.age})` : ""}` : ""),
          line("Country", p.country ? P.countryName(p.country) : ""),
          line("Ethnicity", p.ethnicity),
          line("Rating", p.rating == null ? "" : P.fmtStars(p.rating)),
          line("O's", String(p.os)),
          line("Added", P.fmtDate(p.created)),
          hasHistory ? h("button", { type: "button", className: "btn btn-sm btn-outline-warning mt-1", onClick: () => onUndo(p) }, "↶ Undo last image change") : null)
          : null));
  }

  // ------------------------------------------------------------ page --

  P.Coverart = function Coverart(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;
    const [list, setList] = useState(props.initialPerformers || null);
    const [error, setError] = useState(null);
    const [view, setView] = useState("none");
    const [sort, setSort] = useState(viewOf("none").sort);
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [saved, setSaved] = useState(snap("none", null, BLANK));
    const [plays, setPlays] = useState(null);
    const [note, setNote] = useState(null);           // { text, undo: performer | null }
    const [modify, setModify] = useState(null);
    const [undoPick, setUndoPick] = useState(null);   // { p, pick } -> confirmation from ⓘ / note
    const [histIds, setHistIds] = useState(new Set());
    const [queries, setQueries] = useState(new Map());   // lowercase name -> identifiers in query_me.txt
    useEffect(() => { P.queryList().then(setQueries).catch(() => {}); }, []);
    async function toggleQuery(x, ident, on) {
      const ids = await P.querySet(x.name, ident, on);
      setQueries((m) => { const n = new Map(m); if (ids.length) n.set(P.queryKey(x.name), ids); else n.delete(P.queryKey(x.name)); return n; });
    }
    const touched = useRef(false);

    useEffect(() => {
      if (props.initialPerformers) return undefined;
      let alive = true;
      C.getConfig().then((cfg) => {
        if (!alive) return;
        const d = C.readDefault(cfg, CFG.all);
        let st;
        if (d) st = snap(d.view, d.sort, d.f);
        else {
          const v = viewOf(cfg[CFG.view]).id;
          const dir = cfg[CFG.dir] === "asc" || cfg[CFG.dir] === "desc" ? cfg[CFG.dir] : viewOf(v).sort[1];
          st = snap(v, [viewOf(v).sort[0], dir], BLANK);
        }
        setSaved(st);
        if (!touched.current) apply(st);
      }).catch(() => {});
      window.CleanupCoverart.ids(A).then((s) => { if (alive) setHistIds(s); }).catch(() => {});
      P.loadPerformers().then((ps) => {
        if (!alive) return;
        setList(ps);
        P.loadPlays().then((m) => { if (alive) setPlays(m); }).catch(() => { if (alive) setPlays(new Map()); });
      })
        .catch((e) => { if (alive) setError("Could not load your performers: " + e.message); });
      return () => { alive = false; };
    }, []);

    const q = search.trim().toLowerCase();
    const counts = useMemo(() => (list ? Object.fromEntries(VIEWS.map((v) => [v.id,
      list.filter((p) => inView(v.id, p) && passFilters(p, f) && matches(p, q)).length])) : {}), [list, f, q]);
    const rows = useMemo(() => (list ? sortRows(list.filter((p) => inView(view, p) && passFilters(p, f) && matches(p, q)), sort[0], sort[1], plays) : []),
      [list, view, f, q, sort, plays]);
    useEffect(() => { setShown(PAGE); }, [view, f, q, sort]);

    // a star on a card: saved in Stash straight away
    async function rate(p, r) {
      try {
        await C.gql("mutation($i: PerformerUpdateInput!) { performerUpdate(input: $i) { id } }", { i: { id: p.id, rating100: r } });
        setList((l) => l.map((x) => (x.id === p.id ? Object.assign({}, x, { rating: r }) : x)));
      } catch (e) { setNote({ text: `Couldn't save the rating for "${p.name}": ${e.message}`, undo: null }); }
    }

    function afterSave(np, warn, pick) {
      setModify(null); setUndoPick(null);
      if (np) setList((l) => l.map((x) => (x.id === np.id ? np : x)));
      if (np) setHistIds((s) => (s.has(np.id) ? s : new Set(s).add(np.id)));
      setNote({ text: (pick && pick.undo ? `Earlier image put back on "${np ? np.name : "performer"}".` : `New image saved for "${np ? np.name : "performer"}".`)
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
    const side = h("div", { className: "cu-perf-side" },
      h("h4", null, "Performer Coverart"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-perf-label" }, "Quick views"),
      h("div", { className: "cu-perf-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-perf-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-perf-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-perf-count" }, list ? counts[v.id].toLocaleString() : "")),
          view === v.id ? h("button", { type: "button", className: "cu-perf-dir", title: "Reverse order", onClick: flip },
            sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h(window.Cleanup.QueryPick, { section: "performers", ident: "62", fallback: "update performer card", review: true,
        onPick: (t) => { setSearch(t); pickView("all"); } }),
      h("label", { className: "cu-perf-label" }, "Gender"),
      h("div", { className: "cu-perf-genders" }, GENDERS.map((g) => h("label", { key: g,
        title: { M: "Male", F: "Female", T: "Trans (male or female)", N: "Not set / other" }[g] },
        h("input", { type: "checkbox", checked: f.genders[g],
          onChange: (e) => setFilter({ genders: Object.assign({}, f.genders, { [g]: e.target.checked }) }) }), " " + g))),
      h("label", { className: "cu-perf-label" }, "Rating (stars)"),
      h("div", { className: "cu-perf-pair" }, ["rateMin", "rateMax"].map((k, i) => h("select", { key: k, className: "form-control form-control-sm",
        value: f[k], onChange: (e) => setFilter({ [k]: e.target.value }) },
        h("option", { value: "" }, i ? "To" : "From"),
        [1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: n }, "★".repeat(n)))))),
      h("label", { className: "cu-perf-label" }, "Scenes"),
      h("div", { className: "cu-perf-pair" }, numBox("scenesMin", "Min"), numBox("scenesMax", "Max")),
      h("label", { className: "cu-perf-check mt-2" },
        h("input", { type: "checkbox", checked: f.favorites, onChange: (e) => setFilter({ favorites: e.target.checked }) }), " Favorites only"),
      h("label", { className: "cu-perf-label" }, "Sort"),
      h("div", { className: "cu-perf-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-perf-dirbtn", title: "Reverse", onClick: flip },
          sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!list) main = h("div", { className: "cu-perf-muted" }, "Loading your performers…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-perf-summary" }, plural(rows.length, "performer") + (rows.length > shown ? ` · showing ${shown}` : ""),
          sort[0] === "plays" && !plays ? h("span", { className: "cu-perf-muted" }, " · loading plays…") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1 cu-cov-note" }, note.text,
          note.undo ? h("button", { type: "button", className: "btn btn-sm btn-outline-light ml-2", onClick: () => undo(note.undo) }, "↶ Undo") : null) : null,
        rows.length ? h("div", { key: "grid", className: "cu-cov-cards" }, rows.slice(0, shown).map((p) => h(Card, { key: p.id, p,
          hasHistory: histIds.has(p.id), onModify: setModify, onUndo: undo, onRate: rate, qIds: queries.get(P.queryKey(p.name)), onQuery: toggleQuery })))
          : h("div", { key: "none", className: "cu-perf-muted mt-3" }, "No performers match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    // Modify takes the place of the sidebar + grid; the grid stays loaded underneath (same scroll on Back)
    return h("div", null,
      h("div", { className: "cu-perf-layout", style: modify ? { display: "none" } : null }, side, h("div", { className: "cu-perf-main" }, main)),
      modify ? h(window.CleanupCoverart.Modify, { key: modify.id, A, p: modify, onBack: () => setModify(null), onSaved: afterSave }) : null,
      undoPick ? h(window.CleanupCoverart.Confirm, { A, p: undoPick.p, pick: undoPick.pick, onCancel: () => setUndoPick(null), onSaved: afterSave }) : null);
  };
})();
