/*
 * Cleanup - Scenes › Review.
 *
 * S1: VIEW ONLY. Same layout as Tags › Review: sidebar (search, quick views, Make default,
 * length / rating / organized / studio / tags / performers / has tags / doesn't have tags filters,
 * sort, per page) + scene table
 * with hover previews and ⓘ details (Edit). Stash does the sorting, filtering and paging.
 * Row: select tickbox, Modify (side panel, scenes-modify.js), Delete (asks first; also deletes the
 * file) and Query (adds the scene to /plugins/data/global/query_me.txt). Delete selected deletes
 * the ticked scenes one by one (a failure skips that scene, the rest go on).
 * Classes start with cu-scenes-.
 */
(function () {
  "use strict";
  const S = (window.CleanupScenes = window.CleanupScenes || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  // quick views: a sort (and maybe a filter of their own)
  const VIEWS = [
    { id: "recent", label: "Recently added", sort: ["created_at", "desc"] },
    { id: "os", label: "Most O's", sort: ["o_counter", "desc"], extra: { o_counter: { modifier: "GREATER_THAN", value: 0 } } },
    { id: "plays", label: "Most plays", sort: ["play_count", "desc"], extra: { play_count: { modifier: "GREATER_THAN", value: 0 } } },
    { id: "size", label: "Largest file", sort: ["filesize", "desc"] },
    { id: "all", label: "All scenes", sort: ["title", "asc"] },
  ];
  const SORTS = [["created_at", "Added"], ["title", "Title"], ["date", "Scene date"], ["duration", "Length"],
    ["filesize", "Size"], ["rating", "Rating"], ["o_counter", "O's"], ["play_count", "Plays"], ["organized", "Organized"]];
  const PER_PAGE = [100, 250, 500, 1000];
  const BLANK = { lenMin: "", lenMax: "", rateMin: "", rateMax: "", unrated: false, organized: "any", studio: "any", tags: "any", performers: "any",
    hasTags: [], hasMode: "all", notTags: [], review: false };
  const CFG = { all: "scenesReviewDefault", view: "scenesReviewView", dir: "scenesReviewDir", per: "scenesReviewPerPage" };
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const viewOf = (id) => VIEWS.find((v) => v.id === id) || VIEWS[0];
  // one page state, always in the same shape (so "is this the default?" is a plain compare)
  function snap(view, sort, per, f) {
    const v = viewOf(view);
    const k = sort && SORTS.some(([x]) => x === sort[0]) ? sort[0] : v.sort[0];
    const dir = sort && (sort[1] === "asc" || sort[1] === "desc") ? sort[1] : v.sort[1];
    return { view: v.id, sort: [k, dir], per: PER_PAGE.includes(Number(per)) ? Number(per) : 100, f: Object.assign({}, BLANK, f || {}) };
  }

  // ----------------------------------------------------------- pieces --

  // still image; plays Stash's preview clip while hovered (stays on the still if there's no clip)
  function Preview({ s }) {
    const { useState } = window.Cleanup.React;
    const [hover, setHover] = useState(false);
    const [noClip, setNoClip] = useState(false);
    const still = s.screenshot
      ? h("img", { src: s.screenshot, loading: "lazy", alt: "" })
      : h("div", { className: "cu-scenes-noimg" }, "no image");
    return h("a", {
      className: "cu-scenes-preview", href: "/scenes/" + s.id, target: "_blank", rel: "noreferrer",
      onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
    }, still,
    hover && s.preview && !noClip ? h("video", {
      src: s.preview, loop: true, playsInline: true, preload: "auto",
      // React doesn't pass "muted" through, and browsers only autoplay muted video
      ref: (el) => {
        if (el && !el.dataset.started) {
          el.dataset.started = "1"; el.muted = true; el.defaultMuted = true;
          const p = el.play(); if (p && p.catch) p.catch(() => {});
        }
      },
      onError: () => setNoClip(true),
    }) : null);
  }

  function Toggle3({ label, value, onChange, names }) {
    return [
      h("label", { key: "l", className: "cu-scenes-label" }, label),
      h("div", { key: "b", className: "cu-scenes-seg" },
        [["any", "Any"], ["yes", (names || [])[0] || "Has"], ["no", (names || [])[1] || "None"]].map(([k, l]) => h("button", {
          key: k, type: "button", className: "btn btn-sm " + (value === k ? "btn-primary" : "btn-secondary"),
          onClick: () => onChange(k) }, l))),
    ];
  }

  const COLS = 10;

  const tagChips = (items, onX) => (items.length ? h("div", { className: "cu-scenes-chips" },
    items.map((x) => h("span", { key: x.id, className: "cu-scenes-chip" }, x.name,
      h("button", { type: "button", title: "Remove", onClick: () => onX(x) }, "×")))) : null);

  // Query button: adds the scene to query_me.txt, then says what happened
  function QueryButton({ s }) {
    const { useState } = window.Cleanup.React;
    const [state, setState] = useState(null);   // null | "busy" | "added" | "updated" | "exists" | "error"
    const [err, setErr] = useState("");
    async function run() {
      setState("busy");
      try { setState(await S.addQuery(s)); } catch (e) { setErr(e.message); setState("error"); }
    }
    const label = { busy: "Adding…", added: "Added ✓", updated: "Added ✓", exists: "Already listed", error: "Failed" }[state] || "Query";
    const tip = state === "error" ? err : `Add "scene | ${S.queryText(s)} | ${S.QUERY_ID}" to query_me.txt`;
    return h("button", { type: "button", title: tip, disabled: state === "busy",
      className: "btn btn-sm " + (state === "error" ? "btn-outline-danger" : state ? "btn-outline-success" : "btn-outline-secondary"),
      onClick: run }, label);
  }

  function Row({ s, busy, picked, onPick, onModify, onDelete }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const [confirmDel, setConfirmDel] = useState(false);
    const actions = confirmDel
      ? h("div", { className: "cu-scenes-confirm" },
        h("div", { className: "cu-scenes-warn" }, S.deleteText(s)),
        h("div", { className: "cu-scenes-row cu-scenes-right mt-1" },
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => setConfirmDel(false) }, "Cancel"),
          h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy,
            onClick: () => onDelete(s).then((ok) => { if (!ok) setConfirmDel(false); }) }, busy ? "Deleting…" : "Delete")))
      : [
        h("button", { key: "m", type: "button", className: "btn btn-sm btn-outline-info", disabled: busy, onClick: () => onModify(s) }, "Modify"),
        h("button", { key: "d", type: "button", className: "btn btn-sm btn-outline-danger", disabled: busy, onClick: () => setConfirmDel(true) }, "Delete"),
        h(QueryButton, { key: "q", s }),
      ];
    const row = h("tr", { className: picked ? "cu-scenes-picked" : null },
      h("td", { className: "cu-scenes-center" },
        h("input", { type: "checkbox", className: "cu-scenes-tick", checked: picked, disabled: busy, onChange: () => onPick(s.id) })),
      h("td", { className: "cu-scenes-thumbcell" }, h(Preview, { s })),
      h("td", { className: "cu-scenes-namecell" },
        h("a", { href: "/scenes/" + s.id, target: "_blank", rel: "noreferrer", className: "cu-scenes-name" }, s.name),
        h("button", { type: "button", className: "cu-scenes-info" + (info ? " active" : ""), title: "Details",
          onClick: () => setInfo(!info) }, "ⓘ"),
        s.title && s.filename ? h("div", { className: "cu-scenes-muted cu-scenes-small", title: s.path }, s.filename) : null),
      h("td", { className: "cu-scenes-center" }, s.organized
        ? h("span", { className: "cu-scenes-yes", title: "Organized" }, "✓") : h("span", { className: "cu-scenes-no", title: "Not organized" }, "✗")),
      h("td", { className: "cu-scenes-num" }, S.fmtLength(s.duration)),
      h("td", { className: "cu-scenes-num" }, S.fmtSize(s.size)),
      h("td", { className: "cu-scenes-num" }, s.plays),
      h("td", { className: "cu-scenes-num" }, s.os),
      h("td", { className: "cu-scenes-num" }, S.fmtDate(s.created)),
      h("td", { className: "cu-scenes-actions" }, actions));
    if (!info) return row;
    const link = (base, x) => h("a", { key: x.id, href: `/${base}/${x.id}`, target: "_blank", rel: "noreferrer" }, x.name);
    const join = (items) => items.reduce((acc, el, i) => (i ? acc.concat([", ", el]) : [el]), []);
    return h(window.Cleanup.React.Fragment, null, row, h("tr", { className: "cu-scenes-inforow" },
      h("td", { colSpan: COLS },
        h("div", { className: "cu-scenes-infobox" },
          h("div", null, h("strong", null, "Description: "),
            s.details || h("span", { className: "cu-scenes-muted" }, "none")),
          h("div", null, h("strong", null, "Performers: "),
            s.performers.length ? join(s.performers.map((p) => link("performers", p))) : h("span", { className: "cu-scenes-muted" }, "none")),
          h("div", null, h("strong", null, "Tags: "),
            s.tags.length ? join(s.tags.map((t) => link("tags", t))) : h("span", { className: "cu-scenes-muted" }, "none")),
          h("div", null, h("strong", null, "Studio: "),
            s.studio ? link("studios", s.studio) : h("span", { className: "cu-scenes-muted" }, "none")),
          h("div", null, h("strong", null, "Date: "), s.date || h("span", { className: "cu-scenes-muted" }, "none")),
          h("div", null, h("strong", null, "Rating: "), S.fmtStars(s.rating)),
          h("div", { className: "cu-scenes-muted cu-scenes-small" }, s.path),
          h("div", null, h("button", { type: "button", className: "btn btn-sm btn-outline-info mt-1", onClick: () => onModify(s) }, "Edit"))))));
  }

  function Header({ label, k, sort, setSort, className }) {
    const active = sort[0] === k;
    return h("th", {
      className: "cu-scenes-sortable " + (className || "") + (active ? " active" : ""),
      onClick: () => setSort([k, active && sort[1] === "desc" ? "asc" : active ? "desc" : k === "title" ? "asc" : "desc"]),
    }, label, active ? (sort[1] === "asc" ? " ▲" : " ▼") : "");
  }

  // ------------------------------------------------------------- page --

  // the filter fields of the Review sidebar (length ... Doesn't have tags); Scenes › Files uses them too
  S.FilterFields = function FilterFields({ f, setFilter, rv }) {
    return h("div", null,
      h("label", { className: "cu-scenes-label" }, "Length (minutes)"),
      h("div", { className: "cu-scenes-pair" },
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "From", value: f.lenMin,
          onChange: (e) => setFilter({ lenMin: e.target.value }) }),
        h("input", { type: "number", min: 0, className: "form-control form-control-sm", placeholder: "To", value: f.lenMax,
          onChange: (e) => setFilter({ lenMax: e.target.value }) })),
      h("label", { className: "cu-scenes-label" }, "Rating (stars)"),
      h("div", { className: "cu-scenes-pair" },
        ["rateMin", "rateMax"].map((k, i) => h("select", { key: k, className: "form-control form-control-sm", value: f[k],
          disabled: f.unrated, onChange: (e) => setFilter({ [k]: e.target.value }) },
          h("option", { value: "" }, i ? "To" : "From"),
          [1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: n }, "★".repeat(n)))))),
      h("label", { className: "cu-scenes-check" },
        h("input", { type: "checkbox", checked: f.unrated, onChange: (e) => setFilter({ unrated: e.target.checked }) }), " Unrated only"),
      h("label", { className: "cu-scenes-check" },
        h("input", { type: "checkbox", checked: f.review, onChange: (e) => setFilter({ review: e.target.checked }) }), " Needs review",
        h("span", { className: "cu-scenes-muted" }, rv ? ` (${rv.size})` : "")),
      h(Toggle3, { label: "Organized", value: f.organized, names: ["Yes", "No"], onChange: (v) => setFilter({ organized: v }) }),
      h(Toggle3, { label: "Studio", value: f.studio, onChange: (v) => setFilter({ studio: v }) }),
      h(Toggle3, { label: "Tags", value: f.tags, onChange: (v) => setFilter({ tags: v }) }),
      h(Toggle3, { label: "Performers", value: f.performers, onChange: (v) => setFilter({ performers: v }) }),

      h("label", { className: "cu-scenes-label" }, "Has tags",
        f.hasTags.length > 1 ? h("span", { className: "cu-scenes-mode" },
          [["all", "All"], ["any", "Any"]].map(([k, l]) => h("button", { key: k, type: "button",
            className: f.hasMode === k ? "active" : "", title: k === "all" ? "Scene has every tag" : "Scene has at least one",
            onClick: () => setFilter({ hasMode: k }) }, l))) : null),
      tagChips(f.hasTags, (t) => setFilter({ hasTags: f.hasTags.filter((x) => x.id !== t.id) })),
      h(S.Picker, { kind: "tag", placeholder: "add a tag…", exclude: f.hasTags.concat(f.notTags).map((t) => t.id),
        onPick: (t) => setFilter({ hasTags: f.hasTags.concat([t]) }) }),
      h("label", { className: "cu-scenes-label" }, "Doesn't have tags"),
      tagChips(f.notTags, (t) => setFilter({ notTags: f.notTags.filter((x) => x.id !== t.id) })),
      h(S.Picker, { kind: "tag", placeholder: "add a tag…", exclude: f.hasTags.concat(f.notTags).map((t) => t.id),
        onPick: (t) => setFilter({ notTags: f.notTags.concat([t]) }) }));
  };
  // shared with Scenes › Files: quick views, sorts, per page, blank filters, one-state helper
  S.reviewKit = { VIEWS, SORTS, PER_PAGE, BLANK, snap, viewOf };

  S.Review = function Review(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useRef } = C.React;

    const [view, setView] = useState("recent");
    const [sort, setSort] = useState(viewOf("recent").sort);
    const [per, setPer] = useState(100);
    const [f, setF] = useState(BLANK);
    const [search, setSearch] = useState("");
    const [q, setQ] = useState("");
    const [saved, setSaved] = useState(snap("recent", null, 100, BLANK));
    const rv = C.useReview("scene");
    const rvNames = f.review && rv ? [...rv].sort() : null;
    const rvKey = rvNames ? rvNames.join("\n") : "";
    const waitRv = f.review && !rv;   // the list waits for review_me.txt
    const [data, setData] = useState(props.initialData || null);   // { count, filesize, duration, scenes, page }
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [counts, setCounts] = useState({});
    const [note, setNote] = useState(null);
    const [modify, setModify] = useState(null);    // scene whose Modify panel is open
    const [busyIds, setBusyIds] = useState({});    // scenes being deleted from their row
    const [picked, setPicked] = useState({});      // ticked scene ids
    const [bulk, setBulk] = useState(null);        // null | "ask" | { done, total, failed: [] }
    const [ready, setReady] = useState(!!props.initialData);   // saved defaults read
    const req = useRef(0);
    const touched = useRef(false);

    // saved defaults first, then the list
    useEffect(() => {
      if (props.initialData) return;
      C.getConfig().then((cfg) => {
        if (touched.current) return;
        const d = C.readDefault(cfg, CFG.all);
        let st;
        if (d) st = snap(d.view, d.sort, d.per, d.f);
        else {   // older versions saved only view, direction and per page
          const v = viewOf(cfg[CFG.view]).id;
          const dir = cfg[CFG.dir] === "asc" ? "asc" : cfg[CFG.dir] === "desc" ? "desc" : viewOf(v).sort[1];
          st = snap(v, [viewOf(v).sort[0], dir], cfg[CFG.per], BLANK);
        }
        setSaved(st);
        apply(st);
      }).catch(() => {}).finally(() => setReady(true));
    }, []);

    // typing in search waits a moment before asking Stash
    useEffect(() => {
      const t = setTimeout(() => setQ(search.trim()), 300);
      return () => clearTimeout(t);
    }, [search]);

    const extra = viewOf(view).extra;
    const opts = (page) => ({ page, perPage: per, sort: sort[0], dir: sort[1], q, f, extra, review: rvNames });

    // first page whenever the list changes
    useEffect(() => {
      if (!ready || props.initialData || waitRv) return;
      const id = ++req.current;
      setLoading(true); setError(null);
      S.loadPage(opts(1)).then((r) => {
        if (id === req.current) setData(Object.assign(r, { page: 1 }));
      }).catch((e) => { if (id === req.current) setError("Could not load scenes: " + e.message); })
        .finally(() => { if (id === req.current) setLoading(false); });
    }, [ready, view, sort, per, q, f, rvKey, waitRv]);

    // quick-view counts (with the current filters and search)
    useEffect(() => {
      if (!ready || props.initialData || waitRv) return undefined;
      let alive = true;
      Promise.all(VIEWS.map((v) => S.countOnly(f, v.extra, q, rvNames).catch(() => null))).then((ns) => {
        if (alive) setCounts(Object.fromEntries(VIEWS.map((v, i) => [v.id, ns[i]])));
      });
      return () => { alive = false; };
    }, [ready, q, f, rvKey, waitRv]);

    function more() {
      const id = ++req.current;
      setLoading(true);
      S.loadPage(opts(data.page + 1)).then((r) => {
        if (id === req.current) setData(Object.assign({}, r, { scenes: data.scenes.concat(r.scenes), page: data.page + 1 }));
      }).catch((e) => { if (id === req.current) setError("Could not load more: " + e.message); })
        .finally(() => { if (id === req.current) setLoading(false); });
    }

    // ------------------------------------------------------- changes --
    const patchScene = (id, fn) => setData((d) => d && Object.assign({}, d, { scenes: d.scenes.map((x) => (x.id === id ? fn(x) : x)) }));
    const dropScene = (sc) => setData((d) => d && Object.assign({}, d, {
      scenes: d.scenes.filter((x) => x.id !== sc.id), count: Math.max(0, d.count - 1),
      filesize: Math.max(0, d.filesize - sc.size), duration: Math.max(0, d.duration - sc.duration) }));

    // a list-only removal (the scene isn't deleted, it just doesn't fit the view any more)
    const hideScene = (sc) => {
      dropScene(sc);
      setPicked((p) => { const n = Object.assign({}, p); delete n[sc.id]; return n; });
    };
    function afterSave(sc, warn) {
      setModify(null);   // Save changes closes the panel
      if (!sc) { setNote("Saved." + (warn ? " " + warn : "")); return; }
      const fits = S.stillMatches(sc, f);
      if (fits) patchScene(sc.id, () => sc); else hideScene(sc);
      setNote(`Saved "${sc.name}".` + (fits ? "" : " It no longer matches the filters, so it's off the list.") + (warn ? " " + warn : ""));
    }
    function afterPlays(id, count) {
      setModify((m) => (m && m.id === id ? Object.assign({}, m, { plays: count }) : m));
      const sc = data && data.scenes.find((x) => x.id === id);
      if (sc && view === "plays" && count === 0) {
        hideScene(sc);
        setNote(`"${sc.name}" has no plays now, so it's off the Most plays list.`);
      } else patchScene(id, (x) => Object.assign({}, x, { plays: count }));
    }
    function afterDelete(sc, warn) {
      setModify(null);
      dropScene(sc);
      setNote(`"${sc.name}" and its file deleted.` + (warn ? " " + warn : ""));
    }
    // delete from a row: true = gone, false = failed (message shown)
    async function rowDelete(sc) {
      setBusyIds((b) => Object.assign({}, b, { [sc.id]: true }));
      let ok = false;
      try { afterDelete(sc, await S.deleteScene(sc)); ok = true; }
      catch (e) { setNote(`Could not delete "${sc.name}": ${e.message}`); }
      setBusyIds((b) => { const n = Object.assign({}, b); delete n[sc.id]; return n; });
      return ok;
    }

    // --------------------------------------------- tick + delete selected --
    const shown = data ? data.scenes : [];
    const pickedList = shown.filter((x) => picked[x.id]);
    const togglePick = (id) => setPicked((p) => { const n = Object.assign({}, p); if (n[id]) delete n[id]; else n[id] = true; return n; });
    const allPicked = shown.length > 0 && pickedList.length === shown.length;
    const pickAll = () => setPicked(allPicked ? {} : Object.fromEntries(shown.map((x) => [x.id, true])));
    // a new list clears the ticks
    useEffect(() => { setPicked({}); setBulk(null); }, [view, sort, per, q, f]);

    async function deleteSelected() {
      const list = pickedList.slice();
      const failed = [];
      setBulk({ done: 0, total: list.length, failed });
      for (let i = 0; i < list.length; i++) {
        const sc = list[i];
        try {
          await S.deleteScene(sc);
          dropScene(sc);
          setPicked((p) => { const n = Object.assign({}, p); delete n[sc.id]; return n; });
        } catch (e) { failed.push(`${sc.name}: ${e.message}`); }
        setBulk({ done: i + 1, total: list.length, failed: failed.slice() });
      }
      const ok = list.length - failed.length;
      setNote(`Deleted ${plural(ok, "scene")} and their files.` + (failed.length ? ` ${failed.length} failed - see below.` : ""));
      setBulk(failed.length ? { done: list.length, total: list.length, failed } : null);
    }
    const pickedSize = pickedList.reduce((n, x) => n + x.size, 0);
    const running = bulk && typeof bulk === "object" && bulk.done < bulk.total;

    const pickBar = data && data.scenes.length ? h("div", { key: "pick", className: "cu-scenes-pickbar" },
      pickedList.length ? [
        h("span", { key: "n" }, `${plural(pickedList.length, "scene")} selected · ${S.fmtSize(pickedSize)}`),
        bulk === "ask"
          ? h("span", { key: "a", className: "cu-scenes-confirm cu-scenes-bulkask" },
            h("span", { className: "cu-scenes-warn" }, `Delete ${plural(pickedList.length, "scene")} and their video files (${S.fmtSize(pickedSize)}) `
              + "from Stash and disk? Generated files are deleted too. Can't be undone. "),
            h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setBulk(null) }, "Cancel"),
            h("button", { type: "button", className: "btn btn-sm btn-danger", onClick: deleteSelected }, "Delete them"))
          : running ? h("span", { key: "r", className: "cu-scenes-warn" }, `Deleting ${bulk.done + 1} of ${bulk.total}…`)
            : [h("button", { key: "d", type: "button", className: "btn btn-sm btn-outline-danger", onClick: () => setBulk("ask") }, "Delete selected"),
              h("button", { key: "c", type: "button", className: "btn btn-sm btn-secondary", onClick: () => setPicked({}) }, "Clear")],
      ] : h("span", { className: "cu-scenes-muted" }, "Tick scenes to delete several at once."),
      bulk && typeof bulk === "object" && bulk.failed.length ? h("div", { className: "cu-scenes-err" },
        "Not deleted: " + bulk.failed.join(" · ")) : null) : null;

    const pickView = (id) => { touched.current = true; setView(id); setSort(viewOf(id).sort); };
    const setFilter = (patch) => { touched.current = true; setF((cur) => Object.assign({}, cur, patch)); };

    // Make default keeps the whole sidebar: quick view, sort, per page and every filter
    function apply(st) { setView(st.view); setSort(st.sort); setPer(st.per); setF(st.f); }
    const current = snap(view, sort, per, f);
    async function makeDefault() {
      setNote(null);
      try {
        await C.saveDefault(CFG.all, current);
        setSaved(current);
        setNote(`Default saved: ${viewOf(view).label}, ${per} per page, with the current sort and filters.`);
      } catch (e) { setNote("Could not save the default: " + e.message); }
    }
    const isDefault = C.sameState(current, saved);

    // ------------------------------------------------------- sidebar --
    const side = h("div", { className: "cu-scenes-side" },
      h("h4", null, "Scene Review"),
      h("input", { className: "form-control form-control-sm", value: search, placeholder: "Search titles & filenames…",
        onChange: (e) => setSearch(e.target.value) }),

      h("label", { className: "cu-scenes-label" }, "Quick views"),
      h("div", { className: "cu-scenes-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-scenes-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-scenes-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label),
            h("span", { className: "cu-scenes-count" }, counts[v.id] == null ? "" : counts[v.id].toLocaleString())),
          view === v.id ? h("button", { type: "button", className: "cu-scenes-dir", title: "Reverse order",
            onClick: () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); } },
          sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),

      h(S.FilterFields, { f, setFilter, rv }),

      h("label", { className: "cu-scenes-label" }, "Sort"),
      h("div", { className: "cu-scenes-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0],
          onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-scenes-dirbtn", title: "Reverse",
          onClick: () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); } }, sort[1] === "asc" ? "▲" : "▼")),
      h("label", { className: "cu-scenes-label" }, "Per page"),
      h("select", { className: "form-control form-control-sm", value: per,
        onChange: (e) => { touched.current = true; setPer(Number(e.target.value)); } },
        PER_PAGE.map((n) => h("option", { key: n, value: n }, n))),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3",
        title: "Back to your saved default", onClick: () => { touched.current = true; apply(saved); setSearch(""); } }, "Reset filters"));

    // ---------------------------------------------------------- main --
    let main;
    if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!data) main = h("div", { className: "cu-scenes-muted" }, "Loading scenes…");
    else {
      main = [
        h("div", { key: "sum", className: "cu-scenes-summary" },
          plural(data.count, "scene"), ` · ${S.fmtSize(data.filesize)} · ${S.fmtHours(data.duration)}`,
          data.scenes.length < data.count ? ` · showing ${data.scenes.length.toLocaleString()}` : "",
          loading ? h("span", { className: "cu-scenes-muted" }, " · loading…") : null),
        note ? h("div", { key: "note", className: "alert alert-info py-1" }, note) : null,
        pickBar,
        data.scenes.length ? h("div", { key: "tbl", className: "table-responsive" },
          h("table", { className: "table table-sm cu-scenes-table" + (loading ? " cu-scenes-dim" : "") },
            h("thead", null, h("tr", null,
              h("th", { className: "cu-scenes-center" },
                h("input", { type: "checkbox", className: "cu-scenes-tick", checked: allPicked, title: "Select all shown",
                  disabled: !!running, onChange: pickAll })),
              h("th", { className: "cu-scenes-thumbcol" }),
              h(Header, { label: "Title / filename", k: "title", sort, setSort }),
              h(Header, { label: "Org", k: "organized", sort, setSort, className: "cu-scenes-center" }),
              h(Header, { label: "Length", k: "duration", sort, setSort, className: "cu-scenes-num" }),
              h(Header, { label: "Size", k: "filesize", sort, setSort, className: "cu-scenes-num" }),
              h(Header, { label: "Plays", k: "play_count", sort, setSort, className: "cu-scenes-num" }),
              h(Header, { label: "O's", k: "o_counter", sort, setSort, className: "cu-scenes-num" }),
              h(Header, { label: "Added", k: "created_at", sort, setSort, className: "cu-scenes-num" }),
              h("th", null))),
            h("tbody", null, data.scenes.map((s) => h(Row, { key: s.id, s, busy: !!busyIds[s.id] || !!running, picked: !!picked[s.id], onPick: togglePick, onModify: setModify, onDelete: rowDelete }))))) : h("div", { key: "none", className: "cu-scenes-muted mt-3" }, "No scenes match."),
        data.scenes.length < data.count ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          disabled: loading, onClick: more }, loading ? "Loading…" : `Show ${Math.min(per, data.count - data.scenes.length).toLocaleString()} more`) : null,
      ];
    }

    return h("div", { className: "cu-scenes-layout" }, side, h("div", { className: "cu-scenes-main" }, main),
      modify && S.ModifyPanel ? h(S.ModifyPanel, { scene: modify, onClose: () => setModify(null),
        onSaved: afterSave, onPlays: afterPlays, onDeleted: afterDelete }) : null);
  };
})();
