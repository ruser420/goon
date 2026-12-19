/*
 * Goon Cleanup - main page file (core).
 *
 * The "Cleanup" button in Stash's top bar, the /cleanup page, the category bar,
 * the section registry and helpers shared by every section.
 *
 * Sections live in dist/sections/<name>.js and register themselves:
 *   (window.CleanupQueue = window.CleanupQueue || []).push({
 *     id: "tags", label: "Tags", order: 40,
 *     component: optional - page for a section without sub-pages,
 *     pages: [{ id: "review", label: "Review", component: optional }],
 *   });
 * A page or section without a component shows "Under construction".
 * Load order doesn't matter. Inside components, use window.Cleanup (helpers below).
 *
 * Addresses: /cleanup/<section>/<page>  (never under /plugin/ - refresh would 404)
 */
(function () {
  "use strict";

  const PLUGIN_ID = "goon-cleanup";   // the plugin id (folder + <id>.yml) - used for operations and settings
  const BASE = "/cleanup";
  const SETTINGS_ADDRESS = "/settings?tab=interface#goon-cleanup";   // the "Goon Cleanup" tab in Stash's Settings (settings.js)
  const DEFAULT_PATH = "/cleanup/tags/review";
  // the last category / page opened is where the Cleanup button and /cleanup go next time
  // (kept in this browser)
  const LAST_KEY = "goon-cleanup-last";
  function lastPath() {
    try { const p = window.localStorage.getItem(LAST_KEY); if (p && /^\/cleanup\/[a-z]+\/[a-z]+$/.test(p)) return p; } catch (e) { /* no storage */ }
    return DEFAULT_PATH;
  }
  function rememberPath(p) { try { window.localStorage.setItem(LAST_KEY, p); } catch (e) { /* no storage */ } }

  const api = window.PluginApi;
  if (!api) {
    console.error("[Goon Cleanup] PluginApi not found");
    return;
  }
  const React = api.React;
  const { useState, useEffect } = React;
  const h = React.createElement;

  // ------------------------------------------------------------ helpers --

  async function gql(query, variables) {
    const r = await fetch("/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: variables || {} }),
    });
    const j = await r.json();
    if (j.errors && j.errors.length) throw new Error(j.errors.map((e) => e.message).join("; "));
    return j.data;
  }

  // quick call to scripts/backend.py; mode is "<section>.<action>" (or "ping")
  async function op(mode, args) {
    const d = await gql(
      "mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
      { p: PLUGIN_ID, a: Object.assign({ mode }, args || {}) }
    );
    return d.runPluginOperation;
  }

  // Cleanup's saved choices (e.g. default views), kept in Stash's own plugin settings.
  // Only things saved on purpose go here - pages otherwise open fresh every time.
  async function getConfig() {
    let d;
    try {
      d = await gql("query($i: [ID!]) { configuration { plugins(include: $i) } }", { i: [PLUGIN_ID] });
    } catch (e) {
      d = await gql("{ configuration { plugins } }");
    }
    const all = (d.configuration && d.configuration.plugins) || {};
    return Object.assign({}, all[PLUGIN_ID] || {});
  }

  async function setConfig(patch) {
    const next = Object.assign(await getConfig(), patch);
    await gql("mutation($p: ID!, $i: Map!) { configurePlugin(plugin_id: $p, input: $i) }", { p: PLUGIN_ID, i: next });
    return next;
  }

  // Cleanup's settings (only on its own ⚙ page - kept in Stash's plugin settings store, not
  // listed on Settings > Plugins), with their defaults
  const SETTINGS_DEFAULTS = { searxngUrl: "", webSearchWords: "nude photoshoot", webMinHeight: 600, webResults: 20,
    studioSearchWords: "logo", studioMinWidth: 300, studioPngOnly: true,
    tagSearchWords: "gif", tagMinWidth: 200, tagGifOnly: true };
  async function getSettings() {
    const c = await getConfig();
    const out = {};
    for (const [k, d] of Object.entries(SETTINGS_DEFAULTS)) {
      const v = c[k];
      if (typeof d === "number") out[k] = v === "" || v == null || isNaN(Number(v)) || Number(v) <= 0 ? d : Number(v);
      else if (typeof d === "boolean") out[k] = v == null || v === "" ? d : (v === true || v === "true");
      else out[k] = v == null ? d : String(v);
    }
    return out;
  }

  function navigate(path, replace) {
    if (replace) window.history.replaceState({}, "", path);
    else window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  // current address; re-renders on navigation
  function usePath() {
    const [path, setPath] = useState(window.location.pathname);
    useEffect(() => {
      const f = () => setPath(window.location.pathname);
      window.addEventListener("popstate", f);
      return () => window.removeEventListener("popstate", f);
    }, []);
    return path;
  }

  // a link that navigates inside Stash (middle-click still opens a new tab)
  function Link({ to, className, children }) {
    return h("a", {
      href: to, className,
      onClick: (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(to);
      },
    }, children);
  }

  // ------------------------------------------------- name search box --
  // Find a studio / performer / tag by name (most scenes first); optionally create a new tag.
  //   h(Cleanup.NamePicker, { kind: "tag"|"performer"|"studio", exclude: [ids], onPick({id,name}),
  //                           placeholder, allowCreate })
  const KINDS = { studio: ["findStudios", "studios"], performer: ["findPerformers", "performers"], tag: ["findTags", "tags"] };
  async function searchNames(kind, q) {
    const [fn, list] = KINDS[kind];
    const run = (sorted) => gql(`query($q: String!) { ${fn}(filter: { q: $q, per_page: 15${sorted ? ', sort: "scenes_count", direction: DESC' : ""} }) { ${list} { id name scene_count } } }`, { q });
    let d;
    try { d = await run(true); } catch (e) { d = await run(false); }
    return d[fn][list];
  }
  async function createTag(name) {
    const d = await gql("mutation($n: String!) { tagCreate(input: { name: $n }) { id name } }", { n: name });
    try { await op("tags.log", { line: `NEW     "${name}" (id ${d.tagCreate.id})` }); } catch (e) { /* log is best effort */ }
    return d.tagCreate;
  }

  function NamePicker({ kind, exclude, onPick, placeholder, allowCreate }) {
    const [q, setQ] = useState("");
    const [list, setList] = useState([]);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    useEffect(() => {
      const s = q.trim();
      if (s.length < 2) { setList([]); return undefined; }
      let alive = true;
      const t = setTimeout(() => {
        searchNames(kind, s).then((r) => { if (alive) setList(r); }).catch(() => { if (alive) setList([]); });
      }, 250);
      return () => { alive = false; clearTimeout(t); };
    }, [q, kind]);
    const s = q.trim();
    const exact = list.some((x) => x.name.toLowerCase() === s.toLowerCase());
    const pick = (x) => { onPick({ id: x.id, name: x.name }); setQ(""); setErr(null); };
    async function create() {
      setBusy(true); setErr(null);
      try { pick(await createTag(s)); } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    return h("div", { className: "cu-picker" },
      h(Search, { className: "form-control form-control-sm", value: q, placeholder: placeholder || `add a ${kind}…`,
        onChange: (e) => setQ(e.target.value) }),
      s.length >= 2 ? h("div", { className: "cu-picklist" },
        list.filter((x) => !(exclude || []).includes(x.id)).map((x) => h("button", {
          key: x.id, type: "button", className: "cu-pick", onClick: () => pick(x) },
          h("span", null, x.name), h("span", { className: "cu-pick-count" }, plural(x.scene_count || 0, "scene")))),
        allowCreate && kind === "tag" && !exact ? h("button", { type: "button", className: "cu-pick cu-pick-new", disabled: busy, onClick: create },
          busy ? "Creating…" : `+ Create tag "${s}"`) : null,
        !list.length && !(allowCreate && kind === "tag") ? h("div", { className: "cu-pick-none" }, "No matches.") : null,
        err ? h("div", { className: "cu-pick-err" }, err) : null) : null);
  }

  // ------------------------------------------------------ Query buttons --
  // query_me.txt lines are "TYPE | TEXT | IDENTIFIERS" (shared with Goon UI and Goon Browser).
  // Quick (every list row): one click adds the type's lowest identifier; "Queried ✓" when the
  // line has it (a line without identifiers counts) - clicking again takes just that one off.
  //   h(Cleanup.QueryButton, { ids: [on ids], lowest: "60", onToggle: (ident, on) -> Promise })
  function QueryButton({ ids, lowest, onToggle, disabled }) {
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const list = ids || [];
    const on = list.includes(lowest);
    async function click() {
      setBusy(true); setErr(null);
      try { await onToggle(lowest, !on); } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    const tip = err || (on ? `In query_me.txt (${list.join(" - ")}) - click to take ${lowest} off`
      : list.length ? `In query_me.txt (${list.join(" - ")}) - click to add ${lowest}` : `Add to query_me.txt (${lowest})`);
    return h("button", { type: "button", disabled: busy || disabled, title: tip,
      className: "btn btn-sm cu-qbtn " + (err ? "btn-outline-danger" : on ? "btn-outline-info" : "btn-outline-secondary"),
      onClick: click }, busy ? "Saving…" : err ? "Failed" : on ? "Queried ✓" : "Query");
  }

  // With options (cards and detail views only): "Query…" opens tickboxes for every identifier of
  // the type; each tick saves straight away.
  //   h(Cleanup.QueryOptions, { title, items: [{ id, title }], ids, onToggle: (ident, on) -> Promise })
  function QueryOptions({ title, items, ids, onToggle, className }) {
    const [open, setOpen] = useState(false);
    const list = ids || [];
    return h(React.Fragment, null,
      h("button", { type: "button", title: list.length ? "In query_me.txt: " + items.filter((q) => list.includes(q.id)).map((q) => `${q.id} ${q.title}`).join(", ") : "Add to query_me.txt with a choice of identifiers",
        className: "btn btn-sm cu-qbtn " + (list.length ? "btn-outline-info " : "btn-outline-secondary ") + (className || ""), onClick: () => setOpen(true) },
        "Query…", h("span", { className: "cu-qcount" }, list.length || "")),
      open ? h(QueryPopup, { title, items, ids: list, onToggle, onClose: () => setOpen(false) }) : null);
  }
  function QueryPopup({ title, items, ids, onToggle, onClose }) {
    const [busy, setBusy] = useState(null);
    const [err, setErr] = useState(null);
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape") onClose(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [onClose]);
    async function toggle(item, on) {
      setBusy(item.id); setErr(null);
      try { await onToggle(item.id, on); } catch (e) { setErr(e.message); }
      setBusy(null);
    }
    return h("div", { className: "cu-qback", onClick: onClose },
      h("div", { className: "cu-qbox", onClick: (e) => e.stopPropagation() },
        h("div", { className: "cu-qhead" }, h("strong", null, title),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onClose }, "Close")),
        items.map((q) => h("label", { key: q.id, className: "cu-qrow" },
          h("input", { type: "checkbox", checked: ids.includes(q.id), disabled: !!busy, onChange: (e) => toggle(q, e.target.checked) }),
          ` ${q.title} `, h("span", { className: "cu-qmuted" }, q.id), busy === q.id ? h("span", { className: "cu-qmuted" }, " saving…") : null)),
        err ? h("div", { className: "cu-qerr" }, err) : null,
        h("div", { className: "cu-qmuted cu-qsmall" }, "Saved to query_me.txt for Goon Browser.")));
  }

  // --------------------------------------------- saved page defaults --
  // "Make default" keeps a page's whole sidebar (quick view, sort, every filter) as one JSON value
  // in Stash's plugin settings:  Cleanup.readDefault(cfg, key) -> object | null,
  // Cleanup.saveDefault(key, obj).  Same state check: Cleanup.sameState(a, b).
  function readDefault(cfg, key) {
    const v = cfg && cfg[key];
    if (!v) return null;
    if (typeof v === "object") return v;
    try { return JSON.parse(v); } catch (e) { return null; }
  }
  async function saveDefault(key, obj) { await setConfig({ [key]: JSON.stringify(obj) }); }
  const sameState = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // --------------------------------------------------- review_me.txt --
  // Shared "needs review" list (/plugins/data/global/review_me.txt): "scene | Example Title".
  // Every page and Modify panel sees the same list; a change re-draws everything using it.
  //   Cleanup.useReview(kind) -> Set of lowercase names (null while loading)
  //   h(Cleanup.ReviewTick, { kind, name })  "Needs review" tickbox, saves straight away
  //   Cleanup.reviewKey(name)  how names are compared
  const reviewSets = {};
  const reviewSubs = new Set();
  const reviewKey = (s) => String(s || "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  function reviewStore(kind, names) {
    reviewSets[kind] = new Set((names || []).map(reviewKey));
    reviewSubs.forEach((f) => f());
    return reviewSets[kind];
  }
  async function reviewLoad(kind) { return reviewStore(kind, await op("review.list", { kind })); }
  async function reviewSet(kind, name, on) {
    const r = await op("review.set", { kind, name, on: on ? "true" : "false" });
    return reviewStore(kind, r.names);
  }
  function useReview(kind) {
    const [, tick] = useState(0);
    useEffect(() => {
      const f = () => tick((n) => n + 1);
      reviewSubs.add(f);
      reviewLoad(kind).catch((e) => console.warn("[Goon Cleanup] review list", e));
      return () => { reviewSubs.delete(f); };
    }, [kind]);
    return reviewSets[kind] || null;
  }
  function ReviewTick({ kind, name, className }) {
    const set = useReview(kind);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const on = !!(set && set.has(reviewKey(name)));
    async function toggle(v) {
      setBusy(true); setErr(null);
      try { await reviewSet(kind, name, v); } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    return h("div", { className: "cu-review-tick " + (className || "") },
      h("label", { title: "Listed in review_me.txt" },
        h("input", { type: "checkbox", checked: on, disabled: busy || !set, onChange: (e) => toggle(e.target.checked) }),
        " Needs review", busy ? h("span", { className: "cu-review-muted" }, " saving…") : null),
      err ? h("div", { className: "cu-review-err" }, err) : null);
  }

  // ------------------------------------------------- still until hover --
  // An <img> that shows its first frame and plays only while the mouse is over it (animated GIFs).
  // The first frame is drawn once on a canvas from the loaded <img> itself: one download per
  // picture (loading="lazy" is kept), nothing is re-encoded, and pictures from other sites work
  // too (the canvas is only shown, never read). Big pictures are drawn at most 640px. Same props as <img>.
  const STILL_MAX = 640;
  function HoverImg(props) {
    const [over, setOver] = useState(false);
    const [size, setSize] = useState(null);      // { w, h } of the still once the picture is in
    const img = React.useRef(null);
    const can = React.useRef(null);
    useEffect(() => { img.current = null; setSize(null); }, [props.src]);
    useEffect(() => {
      const c = can.current, im = img.current;
      if (!c || !im || !size) return;
      try { c.getContext("2d").drawImage(im, 0, 0, size.w, size.h); } catch (e) { setSize(null); }
    }, [size, over]);
    const enter = (e) => { setOver(true); if (props.onMouseEnter) props.onMouseEnter(e); };
    const leave = (e) => { setOver(false); if (props.onMouseLeave) props.onMouseLeave(e); };
    if (size && !over) {
      return h("canvas", { ref: can, width: size.w, height: size.h, className: props.className, style: props.style,
        title: props.title, "aria-hidden": "true", onMouseEnter: enter });
    }
    return h("img", Object.assign({}, props, {
      onMouseEnter: enter, onMouseLeave: leave,
      onLoad: (e) => {
        const t = e.target;
        if (!img.current && t.naturalWidth && t.naturalHeight) {
          const k = Math.min(1, STILL_MAX / Math.max(t.naturalWidth, t.naturalHeight));
          img.current = t;
          setSize({ w: Math.max(1, Math.round(t.naturalWidth * k)), h: Math.max(1, Math.round(t.naturalHeight * k)) });
        }
        if (props.onLoad) props.onLoad(e);
      },
    }));
  }

  // ------------------------------------------------- query list picker --
  // A pull-down in a page's sidebar (like Goon Browser's "Search from query list"), showing only
  // the query_me.txt lines of one type with one identifier (performer 62, studio 72, tag 42).
  // Click a name -> onPick(name) (the page searches for it); × takes that identifier off the line
  // (the line goes when nothing is left). The KEY line in query_me.txt names the identifier.
  //   h(Cleanup.QueryPick, { section: "performers", ident: "62", fallback: "update performer card", onPick })
  // review: true = the Review pages' look ("Review from query list (N)"; a picked line gets
  // "Done - remove" / "× Keep" under it, like Goon Browser's query pull-down)
  function QueryPick({ section, ident, fallback, onPick, review }) {
    const [picked, setPicked] = useState(null);
    const [open, setOpen] = useState(false);
    const [data, setData] = useState(null);      // { entries: [{ text, ids }], name }
    const [err, setErr] = useState(null);
    const [filter, setFilter] = useState("");
    const [busy, setBusy] = useState("");
    const ref = React.useRef(null);
    const load = () => op(`${section}.query_entries`, { ident }).then((r) => { setData(r); setErr(null); }).catch((e) => setErr(e.message));
    useEffect(() => { load(); }, [section, ident]);   // eslint-disable-line
    useEffect(() => {
      if (!open) return undefined;
      const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
      document.addEventListener("mousedown", close);
      return () => document.removeEventListener("mousedown", close);
    }, [open]);
    async function remove(t) {
      setBusy(t);
      try {
        await op(`${section}.query_set`, { name: t, text: t, ident, on: "false" }); await load();
        if (picked && picked.toLowerCase() === t.toLowerCase()) setPicked(null);
      } catch (e) { setErr(e.message); }
      setBusy("");
    }
    const list = data ? data.entries : [];
    const f = filter.trim().toLowerCase();
    const shown = f ? list.filter((x) => x.text.toLowerCase().includes(f)) : list;
    const name = (data && data.name) || fallback || "";
    return h("div", { className: "cu-qp", ref },
      h("button", { type: "button", className: "btn btn-secondary btn-sm cu-qp-btn", title: `query_me.txt lines with ${ident}`,
        onClick: () => { if (!open) load(); setOpen(!open); } },
        review ? h("span", { className: "cu-qp-label" }, `Review from query list (${data ? list.length : "…"})`)
          : h("span", { className: "cu-qp-label" }, `Query list · ${ident}${name ? " " + name : ""}`),
        h("span", null, review ? (open ? "▴" : "▾") : data ? `${list.length} ${open ? "▴" : "▾"}` : "…")),
      open ? h("div", { className: "cu-qp-pop" },
        list.length > 8 ? h(Search, { className: "form-control form-control-sm", value: filter, autoFocus: true, placeholder: "filter…",
          onChange: (e) => setFilter(e.target.value) }) : null,
        err ? h("div", { className: "cu-qp-err" }, err) : null,
        h("div", { className: "cu-qp-list" },
          shown.map((x) => h("div", { key: x.text, className: "cu-qp-item" },
            h("button", { type: "button", className: "cu-qp-pick", title: `Search for "${x.text}"` + (x.ids.length > 1 ? ` (line has ${x.ids.join(" - ")})` : ""),
              onClick: () => { onPick(x.text); setPicked(x.text); setOpen(false); } }, x.text),
            h("button", { type: "button", className: "cu-qp-x", disabled: busy === x.text,
              title: `Done: take ${ident} off this line in query_me.txt (the line goes when nothing is left; a .bak is kept)`,
              onClick: () => remove(x.text) }, busy === x.text ? "…" : "×"))),
          !shown.length ? h("div", { className: "cu-qp-none" }, list.length ? "No matches." : `No lines with ${ident} in query_me.txt.`) : null)) : null,
      review && picked ? h("div", { className: "cu-qp-picked" },
        h("div", { className: "cu-qp-picked-text", title: picked }, h("small", null, ident), " ", picked),
        h("div", { className: "cu-qp-picked-row" },
          h("button", { type: "button", className: "btn btn-outline-danger btn-sm", disabled: busy === picked,
            title: `Done with this one: take ${ident} off its line in query_me.txt (the line goes when nothing is left; a .bak is kept)`,
            onClick: () => remove(picked) }, busy === picked ? "Removing…" : "Done - remove"),
          h("button", { type: "button", className: "btn btn-secondary btn-sm", title: "Keep it in the list",
            onClick: () => setPicked(null) }, "× Keep"))) : null);
  }

  // ------------------------------------------------------- search box --
  // A text box with an × that clears it (shown while there's text). Same props as <input>, plus
  // onClear (default: onChange with an empty value). Margin classes (mt-1 ...) go on the wrapper.
  function Search(props) {
    const p = Object.assign({}, props);
    delete p.onClear;
    const cls = String(props.className || "");
    const margins = cls.split(/\s+/).filter((c) => /^m[tblrxy]?-\d$/.test(c));
    p.className = cls.split(/\s+/).filter((c) => c && !margins.includes(c)).concat("cu-search-in").join(" ");
    const clear = (e) => {
      const box = e.currentTarget.parentNode.querySelector("input");
      if (props.onClear) props.onClear();
      else if (props.onChange) props.onChange({ target: { value: "" }, currentTarget: { value: "" }, preventDefault() {} });
      if (box) box.focus();
    };
    return h("span", { className: ["cu-search"].concat(margins).join(" ") },
      h("input", p),
      props.value ? h("button", { type: "button", className: "cu-search-x", title: "Clear", tabIndex: -1,
        onMouseDown: (e) => e.preventDefault(), onClick: clear }, "×") : null);
  }

  function UnderConstruction({ title }) {
    return h("div", { className: "cu-construction" },
      h("div", { className: "cu-construction-icon" }, "🚧"),
      h("h4", null, "Under construction"),
      title ? h("div", { className: "cu-construction-what" }, title) : null);
  }

  // one section's crash must not take down the page, the bar or other sections
  class ErrorBoundary extends React.Component {
    constructor(props) { super(props); this.state = { error: null }; }
    static getDerivedStateFromError(error) { return { error }; }
    componentDidCatch(error) { console.error("[Goon Cleanup]", error); }
    render() {
      if (this.state.error) {
        return h("div", { className: "alert alert-danger cu-error" },
          h("strong", null, "This page hit an error: "), String(this.state.error.message || this.state.error));
      }
      return this.props.children;
    }
  }

  // ----------------------------------------------------------- registry --

  // ONE route only: Stash's "/cleanup" route also matches every address below it, and
  // Stash draws every matching route - extra routes made the page show up several times.
  const sections = [];
  const listeners = new Set();

  function registerSection(def) {
    if (!def || !def.id) return;
    const i = sections.findIndex((s) => s.id === def.id);
    if (i >= 0) sections[i] = def; else sections.push(def);
    sections.sort((a, b) => (a.order || 0) - (b.order || 0));
    listeners.forEach((f) => f());
  }

  // ---------------------------------------------------------------- page --

  function NavBar({ sec, pageId }) {
    const pages = sec ? sec.pages || [] : [];
    return h("div", { className: "cu-nav" },
      h("div", { className: "cu-nav-main" },
        sections.map((s) => h(Link, {
          key: s.id, to: `${BASE}/${s.id}`,
          className: "cu-nav-link" + (sec && sec.id === s.id ? " active" : ""),
        }, s.label))),
      pages.length ? h("div", { className: "cu-nav-divider" }) : null,
      pages.length ? h("div", { className: "cu-nav-sub" },
        pages.map((p) => h(Link, {
          key: p.id, to: `${BASE}/${sec.id}/${p.id}`,
          className: "cu-nav-link" + (p.id === pageId ? " active" : ""),
        }, p.label))) : null,
      h(Link, { to: SETTINGS_ADDRESS, className: "cu-nav-link cu-nav-gear" },
        h("span", { title: "Cleanup settings (Stash Settings › Goon Cleanup)" }, "⚙")));
  }

  // the browser tab says "Stash - Cleanup" while a Cleanup page is open (put back if Stash
  // changes it; Stash's own title returns when you leave). "Stash" follows Goon UI's "Name in the
  // browser tab" setting when Goon UI is installed.
  const tabTitle = () => (window.GoonUI && typeof window.GoonUI.tabName === "function" ? window.GoonUI.tabName() || "Stash" : "Stash") + " - Cleanup";
  function useTabTitle() {
    useEffect(() => {
      const before = document.title;
      let want = tabTitle();
      const set = () => { if (document.title !== want) document.title = want; };
      const renamed = () => { want = tabTitle(); set(); };
      set();
      const el = document.querySelector("head > title");
      const mo = el ? new MutationObserver(set) : null;
      if (mo) mo.observe(el, { childList: true, characterData: true, subtree: true });
      const t = setInterval(renamed, 1000);   // Stash may replace the <title> element itself
      window.addEventListener("goon-ui-tabname", renamed);
      return () => {
        if (mo) mo.disconnect(); clearInterval(t); window.removeEventListener("goon-ui-tabname", renamed);
        if (document.title === want) document.title = before;
      };
    }, []);
  }

  function CleanupPage() {
    const path = usePath();
    const [, setTick] = useState(0);
    useTabTitle();
    useEffect(() => {
      const f = () => setTick((n) => n + 1);
      listeners.add(f);
      return () => listeners.delete(f);
    }, []);

    const parts = path.replace(/\/+$/, "").split("/").slice(2);   // after "/cleanup"
    const sec = sections.find((s) => s.id === parts[0]) || null;
    const pages = sec ? sec.pages || [] : [];
    const page = sec && parts[1] ? pages.find((p) => p.id === parts[1]) || null : null;

    // /cleanup -> default page; /cleanup/<section> -> its first page
    const isSettings = parts[0] === "settings" && parts.length === 1;
    let redirect = null;
    if (!parts.length) redirect = lastPath();
    else if (sec && pages.length && !parts[1]) redirect = `${BASE}/${sec.id}/${pages[0].id}`;
    else if (isSettings) redirect = SETTINGS_ADDRESS;   // the settings live in Stash's Settings now
    useEffect(() => { if (redirect) navigate(redirect, true); }, [redirect]);
    const here = sec && page && parts.length === 2 ? `${BASE}/${sec.id}/${page.id}` : null;
    useEffect(() => { if (here) rememberPath(here); }, [here]);

    let body;
    if (redirect) body = null;
    else if (!sec || (parts[1] && !page) || parts.length > 2) {
      body = h("div", { className: "cu-construction" },
        h("h4", null, "Page not found"),
        h(Link, { to: DEFAULT_PATH }, "Back to Cleanup"));
    } else {
      const Comp = (page ? page.component : sec.component) || UnderConstruction;
      const title = page ? `${sec.label} › ${page.label}` : sec.label;
      body = h(ErrorBoundary, { key: path }, h(Comp, { title, path }));
    }

    return h("div", { className: "cleanup-page container-fluid" },
      h(NavBar, { sec, pageId: page ? page.id : null }),
      h("div", { className: "cu-body" }, body));
  }

  // -------------------------------------------------------------- expose --

  window.Cleanup = {
    HoverImg, Search, QueryPick,
    PLUGIN_ID, BASE, React, h,
    gql, op, getConfig, setConfig, navigate, usePath, Link, UnderConstruction, ErrorBoundary,
    NamePicker, searchNames, createTag, QueryButton, QueryOptions,
    getSettings, SETTINGS_DEFAULTS, readDefault, saveDefault, sameState, useReview, ReviewTick, reviewKey, reviewLoad, reviewSet,
  };

  api.register.route(BASE, CleanupPage);
  const queued = Array.isArray(window.CleanupQueue) ? window.CleanupQueue : [];
  window.CleanupQueue = { push: registerSection };
  queued.forEach(registerSection);

  // --------------------------------------------------- top-bar button --
  // Broom + "Cleanup", right after Goon Browser's "Browser" button (first if that's missing).
  // Re-added / moved back if Stash redraws the bar.
  function addNavButton() {
    const bar = document.querySelector(".navbar-buttons");
    if (!bar) return;
    const browser = document.getElementById("goon-browser-nav");
    const after = browser && browser.parentNode === bar ? browser : null;
    let b = document.getElementById("goon-cleanup-nav");
    if (b) {
      if (after && after.nextSibling !== b) bar.insertBefore(b, after.nextSibling);
      return;
    }
    b = document.createElement("button");
    b.id = "goon-cleanup-nav";
    b.type = "button";
    b.className = "btn nav-link d-flex align-items-center";
    b.title = "Goon Cleanup";
    b.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px">' +
      '<path d="M21 3l-8.5 8.5"/>' +
      '<path d="M10.5 9.5l4 4-2 2c-1 3.5-4 6-8.5 6.5.5-4.5 3-7.5 6.5-8.5z"/>' +
      '<path d="M7 17.5l2-2"/><path d="M9.5 19.5l1.5-1.5"/></svg>' +
      "<span>Cleanup</span>";
    b.addEventListener("click", () => navigate(lastPath()));
    bar.insertBefore(b, after ? after.nextSibling : bar.firstChild);
  }
  addNavButton();
  new MutationObserver(addNavButton).observe(document.body, { childList: true, subtree: true });
})();
