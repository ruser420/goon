/*
 * Cleanup - Tags › Review.
 *
 * Sidebar (search, quick views - Recently added first and the default -, few-scenes box, filters, sort, Make default) + tag table.
 * Row: ⓘ details (Keep tickbox - a mark only you set -, aliases, description), Modify (side
 * panel, tags-merge.js: merge / rename / aliases) and Delete (with confirm).
 * Kept filter (Any / Only kept / Not kept) is saved with Make default.
 * Classes start with cu-tags-.
 */
(function () {
  "use strict";
  const T = (window.CleanupTags = window.CleanupTags || {});

  // window.Cleanup is read when drawing (goon-cleanup.js may load after this file)
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  const VIEWS = [
    { id: "recent", label: "Recently added", sort: ["created", "desc"] },
    { id: "few", label: "Few scenes", sort: ["scenes", "asc"] },
    { id: "dupes", label: "Possible duplicates", sort: ["group", "asc"] },
    { id: "unused", label: "Unused (0 scenes)", sort: ["name", "asc"] },
    { id: "used", label: "Most used", sort: ["scenes", "desc"] },
    { id: "os", label: "Most O's", sort: ["os", "desc"] },
    { id: "watched", label: "Most watched", sort: ["plays", "desc"] },
    { id: "noimg", label: "No image", sort: ["scenes", "desc"] },
    { id: "all", label: "All tags", sort: ["name", "asc"] },
  ];
  const SORTS = [["name", "Name"], ["created", "Added"], ["scenes", "Scenes"], ["os", "O's"], ["plays", "Plays"],
    ["image", "Image"], ["group", "Duplicate group"]];
  const PAGE = 100;
  const DEFAULT_VIEW = "recent";
  const DEFAULT_FEW = 3;
  const CFG_VIEW = "tagsReviewView";   // saved by "Make default"
  const CFG_FEW = "tagsReviewFew";
  const CFG_KEPT = "tagsReviewKept";
  const CFG_DIR = "tagsReviewDir";
  const CFG_OLD_HIDE = "tagsReviewHideKept";   // older versions: true = "not"
  const KEPT_VALUES = ["any", "only", "not"];
  const BLANK = { scenesMin: "", scenesMax: "", osMin: "", osMax: "", image: "any", family: "any",
    favorites: false, kept: "any", withSubs: false, review: false };
  const CFG_ALL = "tagsReviewDefault";   // the whole sidebar, saved by "Make default" (1.0.2+)

  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, few, f) {
    const v = VIEWS.find((x) => x.id === view) || VIEWS.find((x) => x.id === DEFAULT_VIEW);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    const ff = Object.assign({}, BLANK, f || {});
    if (!KEPT_VALUES.includes(ff.kept)) ff.kept = "any";
    return { view: v.id, sort: [k, dir], few: Math.max(1, num(few) || DEFAULT_FEW), f: ff };
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // does a tag belong in a quick view?
  function inView(view, t, ctx) {
    switch (view) {
      case "few": return t.scenes >= 1 && t.scenes <= ctx.few;
      case "dupes": return ctx.groupOf.has(t.id);
      case "unused": return t.scenes === 0 && !t.children.length;   // parents with sub-tags aren't unused
      case "noimg": return !t.hasImage;
      default: return true;   // recent, used, os, watched, all
    }
  }

  function keptOk(t, keptFilter) {
    if (keptFilter === "only") return t.kept;
    if (keptFilter === "not") return !t.kept;
    return true;
  }

  function passFilters(t, f, totals, rv) {
    if (f.review && !(rv && rv.has(window.Cleanup.reviewKey(t.name)))) return false;
    const sMin = num(f.scenesMin), sMax = num(f.scenesMax);
    if (sMin != null && t.scenes < sMin) return false;
    if (sMax != null && t.scenes > sMax) return false;
    const oMin = num(f.osMin), oMax = num(f.osMax);
    if (totals && (oMin != null || oMax != null)) {
      const o = (totals.get(t.id) || { os: 0 }).os;
      if (oMin != null && o < oMin) return false;
      if (oMax != null && o > oMax) return false;
    }
    if (f.image === "has" && !t.hasImage) return false;
    if (f.image === "none" && t.hasImage) return false;
    if (f.family === "parent" && !t.parents.length) return false;
    if (f.family === "children" && !t.children.length) return false;
    if (f.family === "neither" && (t.parents.length || t.children.length)) return false;
    if (f.favorites && !t.favorite) return false;
    return true;
  }

  function matchesSearch(t, q) {
    if (!q) return true;
    return t.name.toLowerCase().includes(q) || t.aliases.some((a) => a.toLowerCase().includes(q));
  }

  function sortValue(key, t, totals, groupOf) {
    switch (key) {
      case "created": return t.created;
      case "scenes": return t.scenes;
      case "os": return totals ? (totals.get(t.id) || { os: 0 }).os : 0;
      case "plays": return totals ? (totals.get(t.id) || { plays: 0 }).plays : 0;
      case "image": return t.hasImage ? 1 : 0;
      case "group": return groupOf.has(t.id) ? groupOf.get(t.id) : 1e9;
      default: return null;
    }
  }

  function sortRows(rows, key, dir, totals, groupOf) {
    const m = dir === "desc" ? -1 : 1;
    return rows.slice().sort((a, b) => {
      if (key !== "name") {
        const va = sortValue(key, a, totals, groupOf), vb = sortValue(key, b, totals, groupOf);
        const d = typeof va === "string" ? va.localeCompare(vb) : va - vb;
        if (d) return d * m;
        // inside a duplicate group: biggest first
        if (key === "group" && b.scenes !== a.scenes) return b.scenes - a.scenes;
        return a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name) * m;
    });
  }

  // ------------------------------------------------------------ pieces --

  function Thumb({ t }) {
    return t.hasImage && t.imagePath
      ? h(window.Cleanup.HoverImg, { className: "cu-tags-thumb", src: t.imagePath, loading: "lazy", alt: "" })
      : h("div", { className: "cu-tags-thumb cu-tags-nothumb", title: "No image" }, "–");
  }

  function Suggestion({ index, t }) {
    const list = T.suggest(index, t, 5);
    if (!list.length) return h("span", { className: "cu-tags-muted" }, "–");
    const top = list[0];
    const tip = list.map((s) => `${s.tag.name} (${plural(s.tag.scenes, "scene")}) - ${s.why}`).join("\n");
    return h("span", { title: "Suggestions:\n" + tip },
      "→ ", h("span", { className: "cu-tags-sugg-name" }, top.tag.name),
      h("span", { className: "cu-tags-muted" }, ` ${top.tag.scenes}`),
      top.why !== "similar" ? h("span", { className: "cu-tags-why cu-tags-why-" + top.why }, top.why) : null);
  }

  const COLS = 8;   // table columns (for the details row)

  function KeepBox({ t, busy, onKeep, label }) {
    return h("label", { className: "cu-tags-keepwrap", title: t.kept ? "Kept - untick to clear" : "Tick to keep this tag" },
      h("input", { type: "checkbox", className: "cu-tags-keep", checked: t.kept, disabled: busy, onChange: () => onKeep(t) }),
      label ? " " + label : null);
  }

  function Row({ t, index, totals, groupStart, busy, onMerge, onKeep, onDelete, qIds, onQuery }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const [confirmDel, setConfirmDel] = useState(false);
    const nameOf = (id) => (index.byId.get(id) || { name: "?" }).name;
    const parentNames = t.parents.map(nameOf);
    const tot = totals ? totals.get(t.id) || { os: 0, plays: 0 } : null;

    const actions = confirmDel
      ? h("span", { className: "cu-tags-confirm" },
        h("span", { className: "cu-tags-warn" }, `Delete "${t.name}"` + (t.scenes ? ` from ${plural(t.scenes, "scene")}` : "") + "? Can't be undone. "),
        h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy,
          onClick: () => onDelete(t).then((ok) => { if (!ok) setConfirmDel(false); }) }, busy ? "Deleting…" : "Delete"),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => setConfirmDel(false) }, "Cancel"))
      : [
        h("button", { key: "m", type: "button", className: "btn btn-sm btn-outline-info", disabled: busy,
          onClick: () => onMerge(t) }, "Modify"),
        h("button", { key: "d", type: "button", className: "btn btn-sm btn-outline-danger", disabled: busy,
          onClick: () => setConfirmDel(true) }, "Delete"),
        onQuery ? h(window.Cleanup.QueryButton, { key: "q", ids: qIds || [], lowest: T.QUERY_LOWEST, onToggle: (ident, on) => onQuery(t, ident, on) }) : null,
      ];

    const row = h("tr", { className: (groupStart ? "cu-tags-groupstart " : "") + (t.kept ? "cu-tags-kept" : ""),
      title: t.kept ? "Kept" : null },
      h("td", null, h(Thumb, { t })),
      h("td", { className: "cu-tags-namecell" },
        h("a", { href: "/tags/" + t.id, target: "_blank", rel: "noreferrer", className: "cu-tags-name" }, t.name),
        t.favorite ? h("span", { className: "cu-tags-fav", title: "Favorite" }, " ★") : null,
        h("button", { type: "button", className: "cu-tags-info" + (info ? " active" : ""), title: "Details",
          onClick: () => setInfo(!info) }, "ⓘ"),
        parentNames.length ? h("div", { className: "cu-tags-muted cu-tags-small" }, "in: " + parentNames.join(", ")) : null),
      h("td", { className: "cu-tags-num" }, t.scenes),
      h("td", { className: "cu-tags-num" }, tot ? tot.plays : "…"),
      h("td", { className: "cu-tags-num" }, tot ? tot.os : "…"),
      h("td", { className: "cu-tags-center" }, t.hasImage
        ? h("span", { className: "cu-tags-yes" }, "✓") : h("span", { className: "cu-tags-no" }, "✗")),
      h("td", { className: "cu-tags-sugg" }, h(Suggestion, { index, t })),
      h("td", { className: "cu-tags-actions" }, actions));

    if (!info) return row;
    const details = h("tr", { className: "cu-tags-inforow" },
      h("td", { colSpan: COLS },
        h("div", { className: "cu-tags-infobox" },
          h("div", { className: "cu-tags-infokeep" }, h(KeepBox, { t, busy, onKeep, label: "Keep" })),
          h("div", null, h("strong", null, "Aliases: "),
            t.aliases.length ? t.aliases.join(", ") : h("span", { className: "cu-tags-muted" }, "none")),
          h("div", null, h("strong", null, "Description: "),
            t.description ? t.description : h("span", { className: "cu-tags-muted" }, "none")),
          h("div", null, h("strong", null, "Parents: "),
            parentNames.length ? parentNames.join(", ") : h("span", { className: "cu-tags-muted" }, "none")),
          t.children.length ? h("div", null, h("strong", null, "Sub-tags: "), t.children.map(nameOf).join(", ")) : null,
          h("div", null, h(window.Cleanup.Link, { to: "/cleanup/tags/hierarchy?tag=" + t.id }, "Edit in Hierarchy →")))));
    return h(window.Cleanup.React.Fragment, null, row, details);
  }

  function Header({ label, k, sort, setSort, className }) {
    const active = sort[0] === k;
    return h("th", {
      className: "cu-tags-sortable " + (className || "") + (active ? " active" : ""),
      onClick: () => setSort([k, active && sort[1] === "asc" ? "desc" : active ? "asc" : k === "name" ? "asc" : "desc"]),
    }, label, active ? (sort[1] === "asc" ? " ▲" : " ▼") : "");
  }

  // ------------------------------------------------------------- page --

  T.Review = function Review(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo, useRef } = C.React;

    const [tags, setTags] = useState(props.initialTags || null);
    const [stats, setStats] = useState(props.initialStats || null);
    const [error, setError] = useState(null);
    const [statsError, setStatsError] = useState(null);
    const [saved, setSaved] = useState(snap(DEFAULT_VIEW, null, DEFAULT_FEW, BLANK));
    const rv = C.useReview("tag");
    const [view, setView] = useState(props.initialView || DEFAULT_VIEW);
    const [few, setFew] = useState(String(DEFAULT_FEW));
    const [search, setSearch] = useState("");
    const [f, setF] = useState(BLANK);
    const [sort, setSort] = useState(VIEWS.find((v) => v.id === (props.initialView || DEFAULT_VIEW)).sort);
    const [shown, setShown] = useState(PAGE);
    const [note, setNote] = useState(null);
    const [mergeTag, setMergeTag] = useState(null);   // tag whose Merge panel is open
    const [busyIds, setBusyIds] = useState({});        // tags with a Keep change running
    const [queries, toggleQuery] = T.useQueries();
    const touched = useRef(false);   // user changed the view before the saved default arrived

    // load: saved default view, tags, then scene stats (O's / plays) in the background
    useEffect(() => {
      if (props.initialTags) return undefined;
      let alive = true;
      C.getConfig().then((cfg) => {
        if (!alive) return;
        const d = C.readDefault(cfg, CFG_ALL);
        let st;
        if (d) st = snap(d.view, d.sort, d.few, d.f);
        else {   // older versions saved view, few, kept and direction only
          const v = VIEWS.some((x) => x.id === cfg[CFG_VIEW]) ? cfg[CFG_VIEW] : DEFAULT_VIEW;
          const kept = KEPT_VALUES.includes(cfg[CFG_KEPT]) ? cfg[CFG_KEPT]
            : (cfg[CFG_OLD_HIDE] === true || cfg[CFG_OLD_HIDE] === "true") ? "not" : "any";
          const vs = VIEWS.find((x) => x.id === v).sort;
          const dir = cfg[CFG_DIR] === "asc" || cfg[CFG_DIR] === "desc" ? cfg[CFG_DIR] : vs[1];
          st = snap(v, [vs[0], dir], cfg[CFG_FEW], { kept });
        }
        setSaved(st);
        if (!touched.current) apply(st);
      }).catch(() => {});
      T.loadTags().then((ts) => {
        if (!alive) return;
        setTags(ts);
        T.loadSceneStats().then((s) => { if (alive) setStats(s); })
          .catch((e) => { if (alive) setStatsError(e.message); });
      }).catch((e) => { if (alive) setError("Could not load your tags: " + e.message); });
      return () => { alive = false; };
    }, []);

    const index = useMemo(() => (tags ? T.buildIndex(tags) : null), [tags]);
    const dupes = useMemo(() => (index ? T.dupeGroups(index) : { groups: [], groupOf: new Map() }), [index]);
    const totals = useMemo(() => (tags && stats ? T.tagTotals(tags, stats, f.withSubs) : null), [tags, stats, f.withSubs]);
    const fewN = Math.max(1, num(few) || DEFAULT_FEW);
    const q = search.trim().toLowerCase();

    const counts = useMemo(() => {
      const out = {};
      if (!tags) return out;
      const ctx = { few: fewN, groupOf: dupes.groupOf };
      for (const v of VIEWS) out[v.id] = tags.filter((t) => keptOk(t, f.kept) && inView(v.id, t, ctx)).length;
      return out;
    }, [tags, fewN, dupes, f.kept]);

    const rows = useMemo(() => {
      if (!tags) return [];
      const ctx = { few: fewN, groupOf: dupes.groupOf };
      const list = tags.filter((t) => keptOk(t, f.kept) && inView(view, t, ctx)
        && matchesSearch(t, q) && passFilters(t, f, totals, rv));
      return sortRows(list, sort[0], sort[1], totals, dupes.groupOf);
    }, [tags, view, fewN, dupes, q, f, totals, sort, rv]);

    // a new list starts at the top
    useEffect(() => { setShown(PAGE); }, [view, fewN, q, f, sort]);

    const pickView = (id) => {
      touched.current = true;
      setView(id);
      setSort(VIEWS.find((v) => v.id === id).sort);
    };
    const setFilter = (patch) => setF((cur) => Object.assign({}, cur, patch));

    // Make default keeps the whole sidebar: quick view, sort, the few-scenes number and every filter
    function apply(st) { setView(st.view); setSort(st.sort); setFew(String(st.few)); setF(st.f); }
    const current = snap(view, sort, fewN, f);
    async function makeDefault() {
      setNote(null);
      try {
        await C.saveDefault(CFG_ALL, current);
        setSaved(current);
        setNote(`Default saved: ${VIEWS.find((v) => v.id === view).label}` + (view === "few" ? ` (≤ ${fewN})` : "") + ", with the current sort and filters.");
      } catch (e) { setNote("Could not save the default: " + e.message); }
    }
    // ------------------------------------------------------- actions --
    function afterMerge(src, dest, result) {
      setMergeTag(null);
      setTags((ts) => T.afterMergeTags(ts, src, dest, result));
      // O's / plays: the merged scenes now count for dest
      setStats((ss) => ss && ss.map((s) => (s.tags.includes(src.id)
        ? Object.assign({}, s, { tags: [...new Set(s.tags.map((id) => (id === src.id ? dest.id : id)))] }) : s)));
      setNote([`"${src.name}" merged into "${dest.name}".`].concat(result.warnings).join(" "));
    }

    // deleted from the Modify panel
    function afterPanelDelete(t, warn) {
      setMergeTag(null);
      setTags((ts) => T.afterDeleteTags(ts, t));
      setStats((ss) => ss && ss.map((s) => (s.tags.includes(t.id)
        ? Object.assign({}, s, { tags: s.tags.filter((id) => id !== t.id) }) : s)));
      setNote(`"${t.name}" deleted.` + (warn ? " " + warn : ""));
    }

    function afterEdit(t, name, aliases, warn, description) {
      setTags((ts) => T.afterEditTags(ts, t.id, name, aliases, description));
      setMergeTag(null);   // Save changes closes the panel
      setNote((name !== t.name ? `"${t.name}" renamed to "${name}".` : `"${name}" saved.`) + (warn ? " " + warn : ""));
    }

    async function toggleKeep(t) {
      setBusyIds((b) => Object.assign({}, b, { [t.id]: true }));
      try {
        await T.setKept(t, !t.kept);
        setTags((ts) => ts.map((x) => (x.id === t.id ? Object.assign({}, x, { kept: !t.kept }) : x)));
        setNote(t.kept ? `"${t.name}" is no longer kept.` : `"${t.name}" is kept.` + (f.kept === "not" ? " (Hidden by the Kept filter.)" : ""));
      } catch (e) {
        setNote(`Could not ${t.kept ? "unkeep" : "keep"} "${t.name}": ${e.message}`);
      }
      setBusyIds((b) => { const n = Object.assign({}, b); delete n[t.id]; return n; });
    }

    // true = deleted (row goes away); false = failed (message shown)
    async function deleteTag(t) {
      setBusyIds((b) => Object.assign({}, b, { [t.id]: true }));
      let ok = false;
      try {
        const warn = await T.deleteTag(t);
        ok = true;
        setTags((ts) => T.afterDeleteTags(ts, t));
        setStats((ss) => ss && ss.map((s) => (s.tags.includes(t.id)
          ? Object.assign({}, s, { tags: s.tags.filter((id) => id !== t.id) }) : s)));
        setNote(`"${t.name}" deleted.` + (warn ? " " + warn : ""));
      } catch (e) {
        setNote(`Could not delete "${t.name}": ${e.message}`);
      }
      setBusyIds((b) => { const n = Object.assign({}, b); delete n[t.id]; return n; });
      return ok;
    }

    const isDefault = C.sameState(current, saved);
    const needsStats = ["os", "plays"].includes(sort[0]) || num(f.osMin) != null || num(f.osMax) != null;

    // ------------------------------------------------------- sidebar --
    const side = h("div", { className: "cu-tags-side" },
      h("h4", null, "Tag Review"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),

      h("label", { className: "cu-tags-label" }, "Quick views"),
      h("div", { className: "cu-tags-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-tags-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-tags-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-tags-count" }, tags ? counts[v.id] : "")),
          v.id === "few" ? h("span", { className: "cu-tags-few" }, "≤",
            h("input", { type: "number", min: 1, max: 999, value: few, className: "form-control form-control-sm",
              title: "How many scenes count as \"few\"",
              onChange: (e) => setFew(e.target.value), onFocus: () => { if (view !== "few") pickView("few"); } })) : null,
          view === v.id ? h("button", { type: "button", className: "cu-tags-dir", title: "Reverse order",
            onClick: () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); } },
          sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h(window.Cleanup.QueryPick, { section: "tags", ident: "42", fallback: "", review: true,
        onPick: (t) => { setSearch(t); pickView("all"); } }),

      h("label", { className: "cu-tags-label" }, "Scenes"),
      h("div", { className: "cu-tags-pair" },
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "Min", value: f.scenesMin,
          onChange: (e) => setFilter({ scenesMin: e.target.value }) }),
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "Max", value: f.scenesMax,
          onChange: (e) => setFilter({ scenesMax: e.target.value }) })),
      h("label", { className: "cu-tags-label" }, "O's"),
      h("div", { className: "cu-tags-pair" },
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "Min", value: f.osMin,
          onChange: (e) => setFilter({ osMin: e.target.value }) }),
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "Max", value: f.osMax,
          onChange: (e) => setFilter({ osMax: e.target.value }) })),
      h("label", { className: "cu-tags-label" }, "Image"),
      h("div", { className: "cu-tags-seg" },
        [["any", "Any"], ["has", "Has"], ["none", "None"]].map(([k, l]) => h("button", {
          key: k, type: "button", className: "btn btn-sm " + (f.image === k ? "btn-primary" : "btn-secondary"),
          onClick: () => setFilter({ image: k }) }, l))),
      h("label", { className: "cu-tags-label" }, "Parent / sub-tags"),
      h("select", { className: "form-control form-control-sm", value: f.family, onChange: (e) => setFilter({ family: e.target.value }) },
        h("option", { value: "any" }, "Any"),
        h("option", { value: "parent" }, "Has a parent"),
        h("option", { value: "children" }, "Has sub-tags"),
        h("option", { value: "neither" }, "Neither")),
      h("div", { className: "cu-tags-checks" },
        h("label", null, h("input", { type: "checkbox", checked: f.favorites, onChange: (e) => setFilter({ favorites: e.target.checked }) }), " Favorites only"),
        h("label", null, h("input", { type: "checkbox", checked: f.review, onChange: (e) => setFilter({ review: e.target.checked }) }), " Needs review",
          h("span", { className: "cu-tags-count" }, rv ? ` (${rv.size})` : "")),
        h("label", { title: "A scene's O's and plays also count for the parent tags of its tags" },
          h("input", { type: "checkbox", checked: f.withSubs, onChange: (e) => setFilter({ withSubs: e.target.checked }) }), " Include sub-tags in O's & plays"),
      ),
      h("label", { className: "cu-tags-label" }, "Kept"),
      h("div", { className: "cu-tags-seg" },
        [["any", "Any"], ["only", "Only kept"], ["not", "Not kept"]].map(([k, l]) => h("button", {
          key: k, type: "button", className: "btn btn-sm " + (f.kept === k ? "btn-primary" : "btn-secondary"),
          title: "Saved with Make default",
          onClick: () => setFilter({ kept: k }) }, l))),

      h("label", { className: "cu-tags-label" }, "Sort"),
      h("div", { className: "cu-tags-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0], onChange: (e) => setSort([e.target.value, sort[1]]) },
          SORTS.filter(([k]) => k !== "group" || view === "dupes").map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-tags-dir", title: "Reverse",
          onClick: () => setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]) }, sort[1] === "asc" ? "▲" : "▼")),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { apply(saved); setSearch(""); } }, "Reset filters"));

    // ---------------------------------------------------------- main --
    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!tags) main = h("div", { className: "cu-tags-muted" }, "Loading your tags…");
    else {
      const visible = rows.slice(0, shown);
      main = [
        h("div", { key: "sum", className: "cu-tags-summary" },
          plural(rows.length, "tag") + (rows.length > shown ? ` · showing ${shown}` : ""),
          !stats && !statsError ? h("span", { className: "cu-tags-muted" }, " · loading O's & plays…") : null,
          statsError ? h("span", { className: "cu-tags-err" }, " · O's & plays failed: " + statsError) : null,
          needsStats && !stats && !statsError ? h("span", { className: "cu-tags-muted" }, " (sorting/filtering by O's or plays starts when they've loaded)") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1" }, note) : null,
        rows.length ? h("div", { key: "tbl", className: "table-responsive" },
          h("table", { className: "table table-sm cu-tags-table" },
            h("thead", null, h("tr", null,
              h("th", { className: "cu-tags-thumbcol" }),
              h(Header, { label: "Name", k: "name", sort, setSort }),
              h(Header, { label: "Scenes", k: "scenes", sort, setSort, className: "cu-tags-num" }),
              h(Header, { label: "Plays", k: "plays", sort, setSort, className: "cu-tags-num" }),
              h(Header, { label: "O's", k: "os", sort, setSort, className: "cu-tags-num" }),
              h(Header, { label: "Img", k: "image", sort, setSort, className: "cu-tags-center" }),
              h("th", { title: "Best merge target (hover for more)" }, "Suggested"),
              h("th", null))),
            h("tbody", null, visible.map((t, i) => h(Row, { qIds: queries.get(T.queryKey(t.name)), onQuery: toggleQuery,
              key: t.id, t, index, totals, busy: !!busyIds[t.id], onMerge: setMergeTag, onKeep: toggleKeep, onDelete: deleteTag,
              groupStart: view === "dupes" && sort[0] === "group" && i > 0
                && dupes.groupOf.get(t.id) !== dupes.groupOf.get(visible[i - 1].id),
            }))))) : h("div", { key: "none", className: "cu-tags-muted mt-3" }, "No tags match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    return h("div", { className: "cu-tags-layout" }, side, h("div", { className: "cu-tags-main" }, main),
      mergeTag && index && T.MergePanel
        ? h(T.MergePanel, { tag: mergeTag, index, onClose: () => setMergeTag(null), onDone: afterMerge, onSaved: afterEdit, onDeleted: afterPanelDelete }) : null);
  };
})();
