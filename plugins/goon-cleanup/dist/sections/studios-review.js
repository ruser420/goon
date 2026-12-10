/*
 * Cleanup - Studios › Review.
 *
 * Same layout as the other Review pages: sidebar (search, quick views with ▲/▼, Make default,
 * rating / scenes / parent / image filters, sort) + table (logo, name ⓘ, parent, scenes, plays,
 * O's, rating) with Modify (side panel, studios-modify.js) and Query (pop-up -> query_me.txt).
 * All studios load at once; plays are added up from scenes in the background.
 * Classes start with cu-studio-.
 */
(function () {
  "use strict";
  const S = (window.CleanupStudios = window.CleanupStudios || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  const VIEWS = [
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "few", label: "Few scenes", sort: ["scenes", "asc"] },
    { id: "scenes", label: "Most scenes", sort: ["scenes", "desc"] },
    { id: "plays", label: "Most plays", sort: ["plays", "desc"] },
    { id: "os", label: "Most O's", sort: ["os", "desc"] },
    { id: "rated", label: "Highest rated", sort: ["rating", "desc"] },
    { id: "all", label: "All studios", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["parent", "Parent"], ["scenes", "Scenes"], ["plays", "Plays"],
    ["os", "O's"], ["rating", "Rating"]];
  const PAGE = 100;
  const DEFAULT_FEW = 3;
  const CFG = { all: "studiosReviewDefault", view: "studiosReviewView", dir: "studiosReviewDir", few: "studiosReviewFew" };
  const BLANK = { rateMin: "", rateMax: "", unrated: false, scenesMin: "", scenesMax: "", family: "any", image: "any", review: false };
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
  const plural = S.plural;
  const viewOf = (id) => VIEWS.find((v) => v.id === id) || VIEWS[0];
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, few, f) {
    const v = viewOf(view);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    return { view: v.id, sort: [k, dir], few: Math.max(1, num(few) || DEFAULT_FEW), f: Object.assign({}, BLANK, f || {}) };
  }

  function inView(view, s, ctx) {
    switch (view) {
      case "few": return s.scenes >= 1 && s.scenes <= ctx.few;
      case "plays": return !ctx.plays || (ctx.plays.get(s.id) || 0) > 0;
      case "os": return s.os > 0;
      case "rated": return s.rating != null;
      default: return true;
    }
  }

  function passFilters(s, f, rv) {
    if (f.review && !(rv && rv.has(window.Cleanup.reviewKey(s.name)))) return false;
    if (f.unrated) { if (s.rating != null) return false; }
    else {
      const rMin = num(f.rateMin), rMax = num(f.rateMax);
      if ((rMin != null || rMax != null) && s.rating == null) return false;
      if (rMin != null && s.rating < rMin * 20) return false;
      if (rMax != null && s.rating > rMax * 20 + 19) return false;
    }
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && s.scenes < sMin) return false;
    if (sMax != null && s.scenes > sMax) return false;
    if (f.family === "parent" && !s.parent) return false;
    if (f.family === "children" && !s.children.length) return false;
    if (f.family === "neither" && (s.parent || s.children.length)) return false;
    if (f.image === "has" && !s.hasImage) return false;
    if (f.image === "none" && s.hasImage) return false;
    return true;
  }
  const matches = (s, q) => !q || s.name.toLowerCase().includes(q) || s.aliases.some((a) => a.toLowerCase().includes(q));

  function sortValue(key, s, plays) {
    switch (key) {
      case "created": return s.created;
      case "parent": return s.parent ? s.parent.name.toLowerCase() : "~";
      case "scenes": return s.scenes;
      case "plays": return plays ? plays.get(s.id) || 0 : 0;
      case "os": return s.os;
      case "rating": return s.rating == null ? -1 : s.rating;
      default: return null;
    }
  }
  function sortRows(rows, key, dir, plays) {
    const m = dir === "desc" ? -1 : 1;
    return rows.slice().sort((a, b) => {
      if (key === "name") return a.name.localeCompare(b.name) * m;
      const va = sortValue(key, a, plays), vb = sortValue(key, b, plays);
      const d = typeof va === "string" ? va.localeCompare(vb) : va - vb;
      return d ? d * m : a.name.localeCompare(b.name);
    });
  }

  // ----------------------------------------------------------- pieces --
  function Logo({ s }) {
    return s.hasImage && s.imagePath
      ? h("img", { className: "cu-studio-logo", src: s.imagePath, loading: "lazy", alt: "" })
      : h("div", { className: "cu-studio-logo cu-studio-nologo", title: "No image" }, "–");
  }

  const COLS = 8;
  function Row({ s, plays, onModify, qIds, onQuery, onOpen }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-studio-muted" }, t);
    const link = (base, x) => h("a", { key: x.id, href: `/${base}/${x.id}`, target: "_blank", rel: "noreferrer" }, x.name);
    const join = (items) => items.reduce((acc, el, i) => (i ? acc.concat([", ", el]) : [el]), []);
    const setQ = qIds && qIds.length;
    const row = h("tr", null,
      h("td", null, h(Logo, { s })),
      h("td", { className: "cu-studio-namecell" },
        h("a", { href: "/studios/" + s.id, target: "_blank", rel: "noreferrer", className: "cu-studio-name" }, s.name),
        h("button", { type: "button", className: "cu-studio-info" + (info ? " active" : ""), title: "Details", onClick: () => setInfo(!info) }, "ⓘ"),
        s.children.length ? h("div", { className: "cu-studio-muted cu-studio-small" }, plural(s.children.length, "sub-studio")) : null),
      h("td", { className: "cu-studio-parent" }, s.parent ? link("studios", s.parent) : muted("–")),
      h("td", { className: "cu-studio-num" }, s.scenes),
      h("td", { className: "cu-studio-num" }, plays ? plays.get(s.id) || 0 : "…"),
      h("td", { className: "cu-studio-num" }, s.os),
      h("td", { className: "cu-studio-stars" }, S.fmtStars(s.rating)),
      h("td", { className: "cu-studio-actions" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(s) }, "Modify"),
        h("button", { type: "button", className: "btn btn-sm cu-qbtn " + (setQ ? "btn-outline-info" : "btn-outline-secondary"),
          title: setQ ? "In query_me.txt: " + S.QUERY_IDS.filter((q) => qIds.includes(q.id)).map((q) => q.title).join(", ") : "Add to query_me.txt",
          onClick: () => onQuery(s) }, "Query", h("span", { className: "cu-qcount" }, setQ ? qIds.length : ""))));
    if (!info) return row;
    return h(window.Cleanup.React.Fragment, null, row, h("tr", { className: "cu-studio-inforow" },
      h("td", { colSpan: COLS },
        h("div", { className: "cu-studio-infobox" },
          h("div", null, h("strong", null, "Aliases: "), s.aliases.length ? s.aliases.join(", ") : muted("none")),
          h("div", null, h("strong", null, "URLs: "), s.urls.length
            ? join(s.urls.map((u) => h("a", { key: u, href: u, target: "_blank", rel: "noreferrer" }, u))) : muted("none")),
          h("div", null, h("strong", null, "Details: "), s.details || muted("none")),
          h("div", null, h("strong", null, "Sub-studios: "), s.children.length ? join(s.children.map((c) => link("studios", c))) : muted("none")),
          h("div", null, h("strong", null, "Tags: "), s.tags.length ? join(s.tags.map((t) => link("tags", t))) : muted("none")),
          h("div", null, h("strong", null, "Stash IDs: "), s.stashIds.length
            ? s.stashIds.map((x) => `${x.stash_id} (${x.endpoint.replace(/^https?:\/\//, "").replace(/\/graphql$/, "")})`).join(", ") : muted("none")),
          h("div", null, h("button", { type: "button", className: "btn btn-sm btn-outline-info mt-1", onClick: () => onModify(s) }, "Edit"))))));
  }

  function Header({ label, k, sort, setSort, className }) {
    const active = sort[0] === k;
    return h("th", {
      className: "cu-studio-sortable " + (className || "") + (active ? " active" : ""),
      onClick: () => setSort([k, active && sort[1] === "desc" ? "asc" : active ? "desc" : (k === "name" || k === "parent") ? "asc" : "desc"]),
    }, label, active ? (sort[1] === "asc" ? " ▲" : " ▼") : "");
  }

  // ------------------------------------------------------------- page --
  S.Review = function Review(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;

    const [list, setList] = useState(props.initialStudios || null);
    const [plays, setPlays] = useState(props.initialPlays || null);
    const [error, setError] = useState(null);
    const [playsError, setPlaysError] = useState(null);
    const [view, setView] = useState(props.initialView || "recent");
    const [sort, setSort] = useState(viewOf(props.initialView || "recent").sort);
    const [few, setFew] = useState(String(DEFAULT_FEW));
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [saved, setSaved] = useState(snap("recent", null, DEFAULT_FEW, BLANK));
    const rv = C.useReview("studio");
    const [note, setNote] = useState(null);
    const [modify, setModify] = useState(null);
    const [queries, setQueries] = useState(new Map());
    const [queryFor, setQueryFor] = useState(null);
    const touched = useRef(false);

    useEffect(() => {
      if (props.initialStudios) return undefined;
      let alive = true;
      C.getConfig().then((cfg) => {
        if (!alive) return;
        const d = C.readDefault(cfg, CFG.all);
        let st;
        if (d) st = snap(d.view, d.sort, d.few, d.f);
        else {   // older versions saved only view, direction and the few-scenes number
          const v = viewOf(cfg[CFG.view]).id;
          const dir = cfg[CFG.dir] === "asc" || cfg[CFG.dir] === "desc" ? cfg[CFG.dir] : viewOf(v).sort[1];
          st = snap(v, [viewOf(v).sort[0], dir], cfg[CFG.few], BLANK);
        }
        setSaved(st);
        if (!touched.current) apply(st);
      }).catch(() => {});
      S.queryList().then((m) => { if (alive) setQueries(m); }).catch(() => {});
      S.loadStudios().then((ls) => {
        if (!alive) return;
        setList(ls);
        S.loadPlays().then((m) => { if (alive) setPlays(m); }).catch((e) => { if (alive) setPlaysError(e.message); });
      }).catch((e) => { if (alive) setError("Could not load your studios: " + e.message); });
      return () => { alive = false; };
    }, []);

    const fewN = Math.max(1, num(few) || DEFAULT_FEW);
    const q = search.trim().toLowerCase();
    const counts = useMemo(() => {
      if (!list) return {};
      const ctx = { few: fewN, plays };
      return Object.fromEntries(VIEWS.map((v) => [v.id, list.filter((s) => inView(v.id, s, ctx) && passFilters(s, f, rv) && matches(s, q)).length]));
    }, [list, fewN, plays, f, q, rv]);
    const rows = useMemo(() => {
      if (!list) return [];
      const ctx = { few: fewN, plays };
      return sortRows(list.filter((s) => inView(view, s, ctx) && passFilters(s, f, rv) && matches(s, q)), sort[0], sort[1], plays);
    }, [list, view, fewN, plays, f, q, sort, rv]);
    useEffect(() => { setShown(PAGE); }, [view, fewN, f, q, sort]);

    const pickView = (id) => { touched.current = true; setView(id); setSort(viewOf(id).sort); };
    const setFilter = (patch) => setF((cur) => Object.assign({}, cur, patch));
    const flip = () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); };

    // Make default keeps the whole sidebar: quick view, sort, the few-scenes number and every filter
    function apply(st) { setView(st.view); setSort(st.sort); setFew(String(st.few)); setF(st.f); }
    const current = snap(view, sort, fewN, f);
    async function makeDefault() {
      setNote(null);
      try {
        await C.saveDefault(CFG.all, current);
        setSaved(current);
        setNote(`Default saved: ${viewOf(view).label}` + (view === "few" ? ` (≤ ${fewN})` : "") + ", with the current sort and filters.");
      } catch (e) { setNote("Could not save the default: " + e.message); }
    }
    const isDefault = C.sameState(current, saved);

    // ------------------------------------------------------- changes --
    // a studio's parent / children changed: refresh everything that mentions it
    const reload = () => S.loadStudios().then(setList).catch(() => {});
    function afterSave(st, warn) {
      setModify(null);
      if (st) { setList((l) => l.map((x) => (x.id === st.id ? st : x))); reload(); }
      setNote(`Saved "${st ? st.name : "studio"}".` + (warn ? " " + warn : ""));
    }
    function afterMerge(src, dest, result) {
      setModify(null);
      setList((l) => l.filter((x) => x.id !== src.id).map((x) => (x.id === dest.id && result.dest ? result.dest : x)));
      setPlays((m) => { if (!m) return m; const n = new Map(m); n.set(dest.id, (n.get(dest.id) || 0) + (n.get(src.id) || 0)); n.delete(src.id); return n; });
      reload();
      setNote([`"${src.name}" merged into "${dest.name}".`].concat(result.warnings).join(" "));
    }
    function afterDelete(st, warn) {
      setModify(null);
      setList((l) => l.filter((x) => x.id !== st.id));
      reload();
      setNote(`"${st.name}" deleted.` + (warn ? " " + warn : ""));
    }
    function afterQuery(st, ids) {
      setQueries((m) => { const n = new Map(m); if (ids.length) n.set(S.queryKey(st.name), ids); else n.delete(S.queryKey(st.name)); return n; });
    }

    // ------------------------------------------------------- sidebar --
    const pair = (a, b) => h("div", { className: "cu-studio-pair" }, a, b);
    const numBox = (k, ph) => h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: ph,
      value: f[k], onChange: (e) => setFilter({ [k]: e.target.value }) });
    const side = h("div", { className: "cu-studio-side" },
      h("h4", null, "Studio Review"),
      h("input", { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-studio-label" }, "Quick views"),
      h("div", { className: "cu-studio-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-studio-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-studio-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-studio-count" }, list ? counts[v.id].toLocaleString() : "")),
          v.id === "few" ? h("span", { className: "cu-studio-few" }, "≤",
            h("input", { type: "number", min: 1, max: 999, value: few, className: "form-control form-control-sm",
              onChange: (e) => setFew(e.target.value), onFocus: () => { if (view !== "few") pickView("few"); } })) : null,
          view === v.id ? h("button", { type: "button", className: "cu-studio-dir", title: "Reverse order", onClick: flip },
            sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h("label", { className: "cu-studio-label" }, "Rating (stars)"),
      pair(...["rateMin", "rateMax"].map((k, i) => h("select", { key: k, className: "form-control form-control-sm", value: f[k],
        disabled: f.unrated, onChange: (e) => setFilter({ [k]: e.target.value }) },
        h("option", { value: "" }, i ? "To" : "From"), [1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: n }, "★".repeat(n)))))),
      h("label", { className: "cu-studio-check" },
        h("input", { type: "checkbox", checked: f.unrated, onChange: (e) => setFilter({ unrated: e.target.checked }) }), " Unrated only"),
      h("label", { className: "cu-studio-label" }, "Scenes"),
      pair(numBox("scenesMin", "Min"), numBox("scenesMax", "Max")),
      h("label", { className: "cu-studio-label" }, "Parent / sub-studios"),
      h("select", { className: "form-control form-control-sm", value: f.family, onChange: (e) => setFilter({ family: e.target.value }) },
        h("option", { value: "any" }, "Any"), h("option", { value: "parent" }, "Has a parent"),
        h("option", { value: "children" }, "Has sub-studios"), h("option", { value: "neither" }, "Neither")),
      h("label", { className: "cu-studio-label" }, "Image"),
      h("div", { className: "cu-studio-seg" }, [["any", "Any"], ["has", "Has"], ["none", "None"]].map(([k, l]) => h("button", {
        key: k, type: "button", className: "btn btn-sm " + (f.image === k ? "btn-primary" : "btn-secondary"),
        onClick: () => setFilter({ image: k }) }, l))),
      h("label", { className: "cu-studio-check mt-2" },
        h("input", { type: "checkbox", checked: f.review, onChange: (e) => setFilter({ review: e.target.checked }) }), " Needs review",
        h("span", { className: "cu-studio-count" }, rv ? ` (${rv.size})` : "")),
      h("label", { className: "cu-studio-label" }, "Sort"),
      pair(
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-studio-dirbtn", title: "Reverse", onClick: flip },
          sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    // ---------------------------------------------------------- main --
    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!list) main = h("div", { className: "cu-studio-muted" }, "Loading your studios…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-studio-summary" },
          plural(rows.length, "studio") + (rows.length > shown ? ` · showing ${shown}` : ""),
          !plays && !playsError ? h("span", { className: "cu-studio-muted" }, " · loading plays…") : null,
          playsError ? h("span", { className: "cu-studio-err" }, " · plays failed: " + playsError) : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1" }, note) : null,
        rows.length ? h("div", { key: "tbl", className: "table-responsive" },
          h("table", { className: "table table-sm cu-studio-table" },
            h("thead", null, h("tr", null,
              h("th", { className: "cu-studio-logocol" }),
              h(Header, { label: "Name", k: "name", sort, setSort }),
              h(Header, { label: "Parent", k: "parent", sort, setSort }),
              h(Header, { label: "Scenes", k: "scenes", sort, setSort, className: "cu-studio-num" }),
              h(Header, { label: "Plays", k: "plays", sort, setSort, className: "cu-studio-num" }),
              h(Header, { label: "O's", k: "os", sort, setSort, className: "cu-studio-num" }),
              h(Header, { label: "Rating", k: "rating", sort, setSort }),
              h("th", null))),
            h("tbody", null, rows.slice(0, shown).map((s) => h(Row, { key: s.id, s, plays, onModify: setModify,
              qIds: queries.get(S.queryKey(s.name)), onQuery: setQueryFor })))))
          : h("div", { key: "none", className: "cu-studio-muted mt-3" }, "No studios match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    return h("div", { className: "cu-studio-layout" }, side, h("div", { className: "cu-studio-main" }, main),
      modify && list && S.ModifyPanel ? h(S.ModifyPanel, { studio: modify, list, onClose: () => setModify(null),
        onSaved: afterSave, onMerged: afterMerge, onDeleted: afterDelete }) : null,
      queryFor ? h(C.QueryPopup, { title: queryFor.name, items: S.QUERY_IDS, ids: queries.get(S.queryKey(queryFor.name)) || [],
        onToggle: (qi, on) => S.querySet(queryFor.name, qi, on), onChange: (ids) => afterQuery(queryFor, ids),
        onClose: () => setQueryFor(null) }) : null);
  };
})();
