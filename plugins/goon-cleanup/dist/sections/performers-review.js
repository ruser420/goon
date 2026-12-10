/*
 * Cleanup - Performers › Review.
 *
 * Same layout as Tags › Review: sidebar (search, quick views, Make default,
 * gender / age / rating / scenes / favorites / country / image filters, sort) + table
 * (image, name ⓘ, rating, scenes, O's, plays, age, gender M/F/T/N).
 * Row: Modify (side panel, performers-modify.js: fill / edit / merge / delete) and Query (pop-up:
 * Find scenes / Find new scenes / Update performer card -> query_me.txt; "Query (n)" when set).
 * All performers load at once; plays are added up from scenes in the background.
 * Classes start with cu-perf-.
 */
(function () {
  "use strict";
  const P = (window.CleanupPerformers = window.CleanupPerformers || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  const VIEWS = [
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "few", label: "Few scenes", sort: ["scenes", "asc"] },
    { id: "scenes", label: "Most scenes", sort: ["scenes", "desc"] },
    { id: "os", label: "Most O's", sort: ["os", "desc"] },
    { id: "plays", label: "Most plays", sort: ["plays", "desc"] },
    { id: "rated", label: "Highest rated", sort: ["rating", "desc"] },
    { id: "fav", label: "Favorites", sort: ["name", "asc"] },
    { id: "unorg", label: "Unorganized", sort: ["created", "desc"] },
    { id: "all", label: "All performers", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["scenes", "Scenes"], ["os", "O's"], ["plays", "Plays"],
    ["rating", "Rating"], ["age", "Age"], ["ethnicity", "Ethnicity"]];
  const GENDERS = ["F", "T", "M", "N"];
  const PAGE = 100;
  const DEFAULT_FEW = 3;
  const CFG = { all: "performersReviewDefault", view: "performersReviewView", dir: "performersReviewDir", few: "performersReviewFew" };
  const BLANK = { genders: { M: true, F: true, T: true, N: true }, ageMin: "", ageMax: "", rateMin: "", rateMax: "",
    unrated: false, scenesMin: "", scenesMax: "", favorites: false, country: "", ethnicity: "", image: "any", review: false };
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const viewOf = (id) => VIEWS.find((v) => v.id === id) || VIEWS[0];
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, few, f) {
    const v = viewOf(view);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    return { view: v.id, sort: [k, dir], few: Math.max(1, num(few) || DEFAULT_FEW),
      f: Object.assign({}, BLANK, f || {}, { genders: Object.assign({}, BLANK.genders, (f && f.genders) || {}) }) };
  }

  function inView(view, p, ctx) {
    switch (view) {
      case "few": return p.scenes >= 1 && p.scenes <= ctx.few;
      case "os": return p.os > 0;
      case "plays": return !ctx.plays || (ctx.plays.get(p.id) || 0) > 0;
      case "rated": return p.rating != null;
      case "fav": return p.favorite;
      case "unorg": return p.unorganized;
      default: return true;
    }
  }

  function passFilters(p, f, rv) {
    if (f.review && !(rv && rv.has(window.Cleanup.reviewKey(p.name)))) return false;
    if (!f.genders[p.g]) return false;
    const aMin = num(f.ageMin), aMax = num(f.ageMax);
    if ((aMin != null || aMax != null) && p.age == null) return false;
    if (aMin != null && p.age < aMin) return false;
    if (aMax != null && p.age > aMax) return false;
    if (f.unrated) { if (p.rating != null) return false; }
    else {
      const rMin = num(f.rateMin), rMax = num(f.rateMax);
      if ((rMin != null || rMax != null) && p.rating == null) return false;
      if (rMin != null && p.rating < rMin * 20) return false;
      if (rMax != null && p.rating > rMax * 20 + 19) return false;
    }
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && p.scenes < sMin) return false;
    if (sMax != null && p.scenes > sMax) return false;
    if (f.favorites && !p.favorite) return false;
    if (f.country && p.country !== f.country) return false;
    if (f.ethnicity && p.ethnicity !== f.ethnicity) return false;
    if (f.image === "has" && !p.hasImage) return false;
    if (f.image === "none" && p.hasImage) return false;
    return true;
  }

  const matches = (p, q) => !q || p.name.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q));

  function sortValue(key, p, plays) {
    switch (key) {
      case "created": return p.created;
      case "scenes": return p.scenes;
      case "os": return p.os;
      case "plays": return plays ? plays.get(p.id) || 0 : 0;
      case "rating": return p.rating == null ? -1 : p.rating;
      case "age": return p.age == null ? -1 : p.age;
      case "ethnicity": return p.ethnicity || "~";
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

  function Thumb({ p }) {
    return p.hasImage && p.imagePath
      ? h("img", { className: "cu-perf-thumb", src: p.imagePath, loading: "lazy", alt: "" })
      : h("div", { className: "cu-perf-thumb cu-perf-nothumb", title: "No image" }, "–");
  }

  const COLS = 10;

  // the Query pop-up (shared, goon-cleanup.js): three tickboxes, each saves straight away
  function QueryPopup({ p, ids, onChange, onClose }) {
    return h(window.Cleanup.QueryPopup, { title: p.name, items: P.QUERY_IDS, ids,
      onToggle: (q, on) => P.querySet(p.name, q, on), onChange: (newIds) => onChange(p, newIds), onClose });
  }

  function Row({ p, plays, onModify, qIds, onQuery }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-perf-muted" }, t);
    const row = h("tr", null,
      h("td", null, h(Thumb, { p })),
      h("td", { className: "cu-perf-namecell" },
        h("a", { href: "/performers/" + p.id, target: "_blank", rel: "noreferrer", className: "cu-perf-name" }, p.name),
        p.favorite ? h("span", { className: "cu-perf-fav", title: "Favorite" }, " ★") : null,
        h("button", { type: "button", className: "cu-perf-info" + (info ? " active" : ""), title: "Details",
          onClick: () => setInfo(!info) }, "ⓘ"),
        p.disambiguation ? h("div", { className: "cu-perf-muted cu-perf-small" }, p.disambiguation) : null),
      h("td", { className: "cu-perf-num" }, p.scenes),
      h("td", { className: "cu-perf-num" }, plays ? plays.get(p.id) || 0 : "…"),
      h("td", { className: "cu-perf-num" }, p.os),
      h("td", { className: "cu-perf-num" }, p.age == null ? "–" : p.age),
      h("td", { className: "cu-perf-center", title: p.gender ? P.GENDER_NAMES[p.gender] : "Not set" }, p.g),
      h("td", { className: "cu-perf-eth" }, p.ethnicity || h("span", { className: "cu-perf-muted" }, "–")),
      h("td", { className: "cu-perf-stars" }, P.fmtStars(p.rating)),
      h("td", { className: "cu-perf-actions" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(p) }, "Modify"),
        h("button", { type: "button", className: "btn btn-sm cu-perf-qbtn " + (qIds && qIds.length ? "btn-outline-info" : "btn-outline-secondary"),
          title: qIds && qIds.length ? "In query_me.txt: " + P.QUERY_IDS.filter((q) => qIds.includes(q.id)).map((q) => q.title).join(", ") : "Add to query_me.txt",
          onClick: () => onQuery(p) }, "Query",
        h("span", { className: "cu-perf-qcount" }, qIds && qIds.length ? qIds.length : ""))));
    if (!info) return row;
    const link = (base, x) => h("a", { key: x.id, href: `/${base}/${x.id}`, target: "_blank", rel: "noreferrer" }, x.name);
    const join = (items) => items.reduce((acc, el, i) => (i ? acc.concat([", ", el]) : [el]), []);
    return h(window.Cleanup.React.Fragment, null, row, h("tr", { className: "cu-perf-inforow" },
      h("td", { colSpan: COLS },
        h("div", { className: "cu-perf-infobox" },
          h("div", null, h("strong", null, "Aliases: "), p.aliases.length ? p.aliases.join(", ") : muted("none")),
          h("div", null, h("strong", null, "Birthday: "), p.birthdate || muted("none")),
          h("div", null, h("strong", null, "Country: "), p.country ? P.countryName(p.country) : muted("none")),
          h("div", null, h("strong", null, "Ethnicity: "), p.ethnicity || muted("none")),
          h("div", null, h("strong", null, "Disambiguation: "), p.disambiguation || muted("none")),
          h("div", null, h("strong", null, "Description: "), p.details || muted("none")),
          h("div", null, h("strong", null, "URLs: "), p.urls.length
            ? join(p.urls.map((u) => h("a", { key: u, href: u, target: "_blank", rel: "noreferrer" }, u))) : muted("none")),
          h("div", null, h("strong", null, "Tags: "), p.tags.length ? join(p.tags.map((t) => link("tags", t))) : muted("none")),
          h("div", null, h("button", { type: "button", className: "btn btn-sm btn-outline-info mt-1", onClick: () => onModify(p) }, "Edit"))))));
  }

  function Header({ label, k, sort, setSort, className }) {
    const active = sort[0] === k;
    return h("th", {
      className: "cu-perf-sortable " + (className || "") + (active ? " active" : ""),
      onClick: () => setSort([k, active && sort[1] === "desc" ? "asc" : active ? "desc" : k === "name" ? "asc" : "desc"]),
    }, label, active ? (sort[1] === "asc" ? " ▲" : " ▼") : "");
  }

  // ------------------------------------------------------------- page --

  P.Review = function Review(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;

    const [list, setList] = useState(props.initialPerformers || null);
    const [plays, setPlays] = useState(props.initialPlays || null);
    const [error, setError] = useState(null);
    const [playsError, setPlaysError] = useState(null);
    const [view, setView] = useState(props.initialView || "recent");
    const [sort, setSort] = useState(viewOf(props.initialView || "recent").sort);
    const [few, setFew] = useState(String(DEFAULT_FEW));
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [shown, setShown] = useState(PAGE);
    const [saved, setSaved] = useState(snap("recent", viewOf("recent").sort, DEFAULT_FEW, BLANK));
    const rv = C.useReview("performer");
    const [note, setNote] = useState(null);
    const [modify, setModify] = useState(null);   // performer whose Modify panel is open
    const [queries, setQueries] = useState(new Map());   // lowercase name -> identifiers in query_me.txt
    const [queryFor, setQueryFor] = useState(null);      // performer whose Query pop-up is open
    const touched = useRef(false);

    useEffect(() => {
      if (props.initialPerformers) return undefined;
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
      P.queryList().then((m) => { if (alive) setQueries(m); }).catch(() => {});
      P.loadPerformers().then((ps) => {
        if (!alive) return;
        setList(ps);
        P.loadPlays().then((m) => { if (alive) setPlays(m); }).catch((e) => { if (alive) setPlaysError(e.message); });
      }).catch((e) => { if (alive) setError("Could not load your performers: " + e.message); });
      return () => { alive = false; };
    }, []);

    const fewN = Math.max(1, num(few) || DEFAULT_FEW);
    const q = search.trim().toLowerCase();
    const countries = useMemo(() => (list ? P.countryOptions(list) : []), [list]);
    const ethnicities = useMemo(() => (list ? P.ethnicityOptions(list) : []), [list]);

    const counts = useMemo(() => {
      if (!list) return {};
      const ctx = { few: fewN, plays };
      return Object.fromEntries(VIEWS.map((v) => [v.id, list.filter((p) => inView(v.id, p, ctx) && passFilters(p, f, rv) && matches(p, q)).length]));
    }, [list, fewN, plays, f, q, rv]);

    const rows = useMemo(() => {
      if (!list) return [];
      const ctx = { few: fewN, plays };
      return sortRows(list.filter((p) => inView(view, p, ctx) && passFilters(p, f, rv) && matches(p, q)), sort[0], sort[1], plays);
    }, [list, view, fewN, plays, f, q, sort, rv]);

    useEffect(() => { setShown(PAGE); }, [view, fewN, f, q, sort]);

    // ------------------------------------------------------- changes --
    function afterSave(np, warn) {
      setModify(null);   // Save changes / Update performer close the panel
      if (np) setList((l) => l.map((x) => (x.id === np.id ? np : x)));
      setNote(`Saved "${np ? np.name : "performer"}".` + (warn ? " " + warn : ""));
    }
    function afterMerge(src, dest, result) {
      setModify(null);
      setList((l) => l.filter((x) => x.id !== src.id).map((x) => (x.id === dest.id && result.dest ? result.dest : x)));
      setPlays((m) => {
        if (!m) return m;
        const n = new Map(m);
        n.set(dest.id, (n.get(dest.id) || 0) + (n.get(src.id) || 0));
        n.delete(src.id);
        return n;
      });
      setNote([`"${src.name}" merged into "${dest.name}".`].concat(result.warnings).join(" "));
    }
    function afterQuery(qp, ids) {
      setQueries((m) => { const n = new Map(m); if (ids.length) n.set(P.queryKey(qp.name), ids); else n.delete(P.queryKey(qp.name)); return n; });
    }

    function afterDelete(dp, warn) {
      setModify(null);
      setList((l) => l.filter((x) => x.id !== dp.id));
      setNote(`"${dp.name}" deleted.` + (warn ? " " + warn : ""));
    }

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
        setNote(`Default saved: ${viewOf(view).label}` + (view === "few" ? ` (≤ ${fewN})` : "") + `, sorted by ${(SORTS.find(([k]) => k === sort[0]) || [0, sort[0]])[1]}, with the current filters.`);
      } catch (e) { setNote("Could not save the default: " + e.message); }
    }
    const isDefault = C.sameState(current, saved);
    const needsPlays = sort[0] === "plays" || view === "plays";

    // ------------------------------------------------------- sidebar --
    const pair = (a, b) => h("div", { className: "cu-perf-pair" }, a, b);
    const numBox = (k, ph) => h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: ph,
      value: f[k], onChange: (e) => setFilter({ [k]: e.target.value }) });
    const side = h("div", { className: "cu-perf-side" },
      h("h4", null, "Performer Review"),
      h("input", { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),

      h("label", { className: "cu-perf-label" }, "Quick views"),
      h("div", { className: "cu-perf-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-perf-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-perf-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-perf-count" }, list ? counts[v.id].toLocaleString() : "")),
          v.id === "few" ? h("span", { className: "cu-perf-few" }, "≤",
            h("input", { type: "number", min: 1, max: 999, value: few, className: "form-control form-control-sm",
              onChange: (e) => setFew(e.target.value), onFocus: () => { if (view !== "few") pickView("few"); } })) : null,
          view === v.id ? h("button", { type: "button", className: "cu-perf-dir", title: "Reverse order", onClick: flip },
            sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),

      h("label", { className: "cu-perf-label" }, "Gender"),
      h("div", { className: "cu-perf-genders" }, GENDERS.map((g) => h("label", { key: g,
        title: { M: "Male", F: "Female", T: "Trans (male or female)", N: "Not set / other" }[g] },
        h("input", { type: "checkbox", checked: !!f.genders[g],
          onChange: (e) => setFilter({ genders: Object.assign({}, f.genders, { [g]: e.target.checked }) }) }), " " + g))),
      h("label", { className: "cu-perf-label" }, "Age"),
      pair(numBox("ageMin", "From"), numBox("ageMax", "To")),
      h("label", { className: "cu-perf-label" }, "Rating (stars)"),
      pair(...["rateMin", "rateMax"].map((k, i) => h("select", { key: k, className: "form-control form-control-sm", value: f[k],
        disabled: f.unrated, onChange: (e) => setFilter({ [k]: e.target.value }) },
        h("option", { value: "" }, i ? "To" : "From"),
        [1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: n }, "★".repeat(n)))))),
      h("label", { className: "cu-perf-check" },
        h("input", { type: "checkbox", checked: f.unrated, onChange: (e) => setFilter({ unrated: e.target.checked }) }), " Unrated only"),
      h("label", { className: "cu-perf-label" }, "Scenes"),
      pair(numBox("scenesMin", "Min"), numBox("scenesMax", "Max")),
      h("label", { className: "cu-perf-label" }, "Country"),
      h("select", { className: "form-control form-control-sm", value: f.country, onChange: (e) => setFilter({ country: e.target.value }) },
        h("option", { value: "" }, "Any"), countries.map((c) => h("option", { key: c.value, value: c.value }, c.label))),
      h("label", { className: "cu-perf-label" }, "Ethnicity"),
      h("select", { className: "form-control form-control-sm", value: f.ethnicity, onChange: (e) => setFilter({ ethnicity: e.target.value }) },
        h("option", { value: "" }, "Any"), ethnicities.map((x) => h("option", { key: x.value, value: x.value }, x.label))),
      h("label", { className: "cu-perf-label" }, "Image"),
      h("div", { className: "cu-perf-seg" }, [["any", "Any"], ["has", "Has"], ["none", "None"]].map(([k, l]) => h("button", {
        key: k, type: "button", className: "btn btn-sm " + (f.image === k ? "btn-primary" : "btn-secondary"),
        onClick: () => setFilter({ image: k }) }, l))),
      h("label", { className: "cu-perf-check mt-2" },
        h("input", { type: "checkbox", checked: f.favorites, onChange: (e) => setFilter({ favorites: e.target.checked }) }), " Favorites only"),
      h("label", { className: "cu-perf-check" },
        h("input", { type: "checkbox", checked: f.review, onChange: (e) => setFilter({ review: e.target.checked }) }), " Needs review",
        h("span", { className: "cu-perf-count" }, rv ? ` (${rv.size})` : "")),

      h("label", { className: "cu-perf-label" }, "Sort"),
      pair(
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-perf-dirbtn", title: "Reverse", onClick: flip },
          sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    // ---------------------------------------------------------- main --
    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!list) main = h("div", { className: "cu-perf-muted" }, "Loading your performers…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-perf-summary" },
          plural(rows.length, "performer") + (rows.length > shown ? ` · showing ${shown}` : ""),
          !plays && !playsError ? h("span", { className: "cu-perf-muted" }, " · loading plays…") : null,
          playsError ? h("span", { className: "cu-perf-err" }, " · plays failed: " + playsError) : null,
          needsPlays && !plays && !playsError ? h("span", { className: "cu-perf-muted" }, " (plays sort starts when they've loaded)") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1" }, note) : null,
        rows.length ? h("div", { key: "tbl", className: "table-responsive" },
          h("table", { className: "table table-sm cu-perf-table" },
            h("thead", null, h("tr", null,
              h("th", { className: "cu-perf-thumbcol" }),
              h(Header, { label: "Name", k: "name", sort, setSort }),
              h(Header, { label: "Scenes", k: "scenes", sort, setSort, className: "cu-perf-num" }),
              h(Header, { label: "Plays", k: "plays", sort, setSort, className: "cu-perf-num" }),
              h(Header, { label: "O's", k: "os", sort, setSort, className: "cu-perf-num" }),
              h(Header, { label: "Age", k: "age", sort, setSort, className: "cu-perf-num" }),
              h("th", { className: "cu-perf-center", title: "Gender: F / T (trans) / M / N (not set or other)" }, "G"),
              h(Header, { label: "Ethnicity", k: "ethnicity", sort, setSort }),
              h(Header, { label: "Rating", k: "rating", sort, setSort }),
              h("th", null))),
            h("tbody", null, rows.slice(0, shown).map((p) => h(Row, { key: p.id, p, plays, onModify: setModify, qIds: queries.get(P.queryKey(p.name)), onQuery: setQueryFor })))))
          : h("div", { key: "none", className: "cu-perf-muted mt-3" }, "No performers match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    return h("div", { className: "cu-perf-layout" }, side, h("div", { className: "cu-perf-main" }, main),
      modify && list && P.ModifyPanel ? h(P.ModifyPanel, { performer: modify, list, onClose: () => setModify(null),
        onSaved: afterSave, onMerged: afterMerge, onDeleted: afterDelete }) : null,
      queryFor ? h(QueryPopup, { p: queryFor, ids: queries.get(P.queryKey(queryFor.name)) || [], onChange: afterQuery,
        onClose: () => setQueryFor(null) }) : null);
  };
})();
