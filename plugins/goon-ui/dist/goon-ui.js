/*
 * Goon UI - core: shared helpers for every section file (dist/sections/*.js).
 *
 * Plain JavaScript using Stash's built-in React (window.PluginApi), no build step.
 * Talks to scripts/backend.py through Stash's runPluginOperation.
 *
 *   GoonUI.gql(query, vars, {raw})  GraphQL; raw = skip the orientation filter
 *   GoonUI.op(mode, args)           call scripts/backend.py
 *   GoonUI.options                  the saved options (defaults filled in)
 *   GoonUI.saveOptions(patch)       merge + save, tells subscribers
 *   GoonUI.onOptions(fn)            fn(options) after every change
 *   GoonUI.navigate(path)           in-app navigation
 *   GoonUI.mount(el, component, props)   render a React tree into a DOM node
 *   GoonUI.icon(name, size)         small SVG icons as React elements
 *   GoonUI.ui.Stars / Modal / Popover  small shared components
 *
 * The base files (dist/base, from Sticky) put window.GoonUI in place first; this adds to it.
 */
(function () {
  "use strict";

  const PLUGIN_ID = "goon-ui";
  const api = window.PluginApi;
  if (!api || !window.GoonUI) {
    console.error("[Goon UI] PluginApi or base not found");
    return;
  }
  const G = window.GoonUI;
  const React = api.React;
  const h = React.createElement;

  // ---------------------------------------------------------------- GraphQL --
  // Our own requests carry goonRaw so the orientation filter (sections/orientation.js) can
  // leave them alone when asked.
  async function gql(query, variables, opts) {
    const init = {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: variables || {} }),
    };
    if (opts && opts.raw) init.goonRaw = true;
    const r = await fetch("/graphql", init);
    const j = await r.json();
    if (j.errors && j.errors.length) throw new Error(j.errors.map((e) => e.message).join("; "));
    return j.data;
  }

  async function op(mode, args) {
    const d = await gql(
      "mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
      { p: PLUGIN_ID, a: Object.assign({ mode }, args || {}) },
      { raw: true }
    );
    return d.runPluginOperation;
  }

  function navigate(path) {
    window.history.pushState({ key: Math.random().toString(36).slice(2, 10) }, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  // ------------------------------------------------------------- navigation --
  // How we got to the current page: "reload", "load" (typed / opened), "push" (a link or
  // button) or "pop" (Back / Forward). Random orders keep their seed only on "pop".
  let lastNav = (() => {
    try { const t = performance.getEntriesByType("navigation")[0].type; return t === "reload" ? "reload" : t === "back_forward" ? "pop" : "load"; }
    catch (e) { return "load"; }
  })();
  // every history entry gets a key (a first visit has none), so a page can tell its own entry
  if (!(window.history.state && window.history.state.key)) {
    window.history.replaceState(Object.assign({}, window.history.state || {}, { key: Math.random().toString(36).slice(2, 10) }), "");
  }
  let justPushed = false;
  const realPush = window.history.pushState.bind(window.history);
  window.history.pushState = function () {
    lastNav = "push"; justPushed = true; setTimeout(() => { justPushed = false; }, 0);
    const r = realPush.apply(null, arguments);
    setTimeout(() => window.dispatchEvent(new Event("gu-push")), 0);
    return r;
  };
  // capture: runs before the router's own listener draws the page
  window.addEventListener("popstate", () => { if (!justPushed) lastNav = "pop"; }, true);
  // A refresh of a list sorted at random gets a new random order (Stash keeps the seed in the
  // address, so it would show the same order again).
  // Stash reads the address when the list appears, so the new seed is handed over through
  // the router once the list is there.
  if (lastNav === "reload" && /[?&]sortby=random_\d+/.test(window.location.search)) {
    const t0 = Date.now();
    const tick = () => {
      if (!document.querySelector(".item-list-container")) { if (Date.now() - t0 < 15000) setTimeout(tick, 100); return; }
      const url = window.location.pathname + window.location.search.replace(/([?&]sortby=random_)\d+/, "$1" + Math.floor(Math.random() * 1e8)) + window.location.hash;
      window.history.replaceState(window.history.state, "", url);
      justPushed = true; setTimeout(() => { justPushed = false; }, 0);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
      lastNav = "reload";
    };
    tick();
  }

  // ---------------------------------------------------------------- options --
  const WEIGHTS = { performers: 5, tags: 4, studio: 2, filename: 2, o: 2, plays: 1, rating: 3, date: 1, length: 1 };
  const DEFAULTS = {
    orientationDefault: "straight",
    orientationTags: { straight: [], gay: [], trans: [] },   // tag ids per orientation (blank = none)
    orientationExclude: { straight: false, gay: false, trans: false },   // also leave out the others' tags
    tabName: "",   // name in the browser tab instead of "Stash" (blank = Stash)
    orientationViewer: "man",   // Performers list: man = Straight shows women, Gay men
    home: {
      recommended: 6, perPage: 40, sort: "random", direction: "desc",
      favoritesOnly: false, watchLaterOnly: false, includeTags: [], excludeTags: [],
      playMin: "", playMax: "",
      weights: Object.assign({}, WEIGHTS), genders: [], watched: 50, recent: 2, recentShare: 10,
    },
    similar: { weights: Object.assign({}, WEIGHTS), genders: [], watched: 50 },
    // The Queue page (/queue): queue scenes per page, then recommended scenes like them.
    queue: { custom: [], skim: { intro: 30, play: 2, gap: 30, end: 10 }, recommended: 12, hideRecommended: false, sort: "added", direction: "asc",
      weights: Object.assign({}, WEIGHTS), genders: [], watched: 50 },
    phoneDefaults: {},   // saved-filter defaults for phones, by list (sections/phonedefaults.js)
  };
  const LS_OPTIONS = "goon-ui.options";

  function merge(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    Object.keys(over || {}).forEach((k) => {
      const v = over[k];
      if (v && typeof v === "object" && !Array.isArray(v) && base && typeof base[k] === "object" && !Array.isArray(base[k])) {
        out[k] = merge(base[k], v);
      } else if (v !== undefined) {
        out[k] = v;
      }
    });
    return out;
  }

  let options = merge(DEFAULTS, readLS(LS_OPTIONS, {}));
  const optionListeners = [];
  function readLS(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function tellOptions() { optionListeners.slice().forEach((fn) => { try { fn(options); } catch (e) { console.warn("[Goon UI] options listener", e); } }); }

  const optionsReady = op("options.get").then((saved) => {
    options = merge(DEFAULTS, saved || {});
    writeLS(LS_OPTIONS, options);
    tellOptions();
    return options;
  }).catch((e) => { console.warn("[Goon UI] couldn't read options", e); return options; });

  let saveTimer = null;
  function saveOptions(patch) {
    options = merge(options, patch);
    writeLS(LS_OPTIONS, options);
    tellOptions();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      op("options.set", { options }).catch((e) => console.warn("[Goon UI] couldn't save options", e));
    }, 300);
    return options;
  }

  // Browser tab: Stash's "Scenes | Stash" shows the chosen name instead of "Stash".
  let titleBusy = false, lastName = "Stash";
  function applyTitle() {
    if (titleBusy) return;
    const name = String(options.tabName || "").trim() || "Stash";
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const t = document.title, next = t.replace(new RegExp("(^|\\s)(Stash|" + esc(lastName) + ")$"), "$1" + name);
    lastName = name;
    if (next !== t) { titleBusy = true; document.title = next; titleBusy = false; }
  }
  optionListeners.push(applyTitle);
  // For other Goon plugins' own tab titles ("Stash - Cleanup"): GoonUI.tabName() -> the chosen name;
  // a "goon-ui-tabname" event fires on window when it changes.
  let tabNameShown = null;
  optionListeners.push(() => {
    const n = String(options.tabName || "").trim() || "Stash";
    if (tabNameShown !== null && n !== tabNameShown) window.dispatchEvent(new CustomEvent("goon-ui-tabname", { detail: n }));
    tabNameShown = n;
  });
  new MutationObserver(applyTitle).observe(document.head, { subtree: true, childList: true, characterData: true });
  applyTitle();

  function useOptions() {
    const [o, set] = React.useState(options);
    React.useEffect(() => {
      optionListeners.push(set);
      return () => { const i = optionListeners.indexOf(set); if (i >= 0) optionListeners.splice(i, 1); };
    }, []);
    return o;
  }

  // ------------------------------------------------------------------ mount --
  function mount(el, component, props) {
    const RD = api.ReactDOM;
    if (RD.createRoot) {
      if (!el._guRoot) el._guRoot = RD.createRoot(el);
      el._guRoot.render(h(component, props || {}));
    } else {
      RD.render(h(component, props || {}), el);
    }
    return el;
  }

  // Keeps one of our elements in place inside markup Stash redraws: place(el) is called
  // whenever the page changes and must put el back where it belongs (returns nothing).
  function keepPlaced(place) {
    let queued = false;
    const run = () => { queued = false; try { place(); } catch (e) { console.warn("[Goon UI] place", e); } };
    run();
    new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); setTimeout(run, 150); } })
      .observe(document.body, { childList: true, subtree: true });
  }

  // ------------------------------------------------------------------ icons --
  const PATHS = {
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
    info: "M12 8h.01M11 12h1v5h1M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
    dots: "M12 5h.01M12 12h.01M12 19h.01",
    clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
    close: "M6 6l12 12M18 6L6 18",
    chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
    tasks: "M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11",
    menu: "M4 6h16M4 12h16M4 18h16",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    eyeOff: "M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.1 6.1C3.6 7.8 2 12 2 12s4 7 10 7a10 10 0 0 0 4.2-.9",
    search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
    plus: "M12 5v14M5 12h14",
    check: "M5 12l5 5L20 7",
    chevDown: "M6 9l6 6 6-6",
    chevLeft: "M15 18l-6-6 6-6",
    chevRight: "M9 18l6-6-6-6",
    play: "M7 4l13 8-13 8z",
    shuffle: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5",
    skipBack: "M11 17l-5-5 5-5M18 17l-5-5 5-5",
    skipFwd: "M13 17l5-5-5-5M6 17l5-5-5-5",
    drop: "M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z",
    star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z",
    venus: "M12 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 15v6M9 18h6",
    mars: "M10 20a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM14 10l6-6M15 4h5v5",
    trans: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 16v6M9.5 19h5M15 9l5-5M16 4h4v4M9 9L4 4M8 4H4v4",
    all: "M4 5h16M4 12h16M4 19h16",
  };
  function icon(name, size, extra) {
    const p = PATHS[name] || PATHS.info;
    return h("svg", Object.assign({
      xmlns: "http://www.w3.org/2000/svg", width: size || 16, height: size || 16, viewBox: "0 0 24 24",
      fill: name === "star" || name === "play" || name === "drop" ? "currentColor" : "none",
      stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round",
      className: "gu-icon gu-icon-" + name, "aria-hidden": "true",
    }, extra || {}), h("path", { d: p }));
  }

  // ------------------------------------------------------------- formatting --
  function fmtDuration(sec) {
    sec = Math.round(sec || 0);
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return hh ? `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${mm}:${String(ss).padStart(2, "0")}`;
  }
  function fmtHours(sec) {
    const hrs = (sec || 0) / 3600;
    return hrs >= 10 ? `${Math.round(hrs)} h` : `${hrs.toFixed(1)} h`;
  }
  function fmtSize(bytes) {
    let n = bytes || 0, i = 0;
    const u = ["B", "KiB", "MiB", "GiB", "TiB"];
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
  }
  function age(birthdate) {
    if (!birthdate) return null;
    const b = new Date(birthdate + "T00:00:00"), n = new Date();
    let a = n.getFullYear() - b.getFullYear();
    if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
    return a;
  }
  function cmToFtIn(cm) {
    if (!cm) return "";
    const inches = Math.round(cm / 2.54);
    return `${Math.floor(inches / 12)}' ${inches % 12}"`;
  }
  function fmtDate(d) {
    if (!d) return "";
    const dt = new Date(d.length <= 10 ? d + "T00:00:00" : d);
    return isNaN(dt) ? d : dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  // --------------------------------------------------------- shared UI bits --
  // 5 stars; value is Stash's rating100 (0-100) shown as whole stars.
  function Stars(props) {
    const [hover, setHover] = React.useState(0);
    const value = props.value == null ? 0 : Math.round(props.value / 20);
    const shown = hover || value;
    const locked = !props.onChange;
    return h("span", {
      className: "gu-stars" + (locked ? " gu-stars--locked" : ""),
      title: props.title || (locked ? "Rating" : "Click a star to rate"),
      onMouseLeave: () => setHover(0),
    }, [1, 2, 3, 4, 5].map((n) => h("button", {
      key: n, type: "button", className: "gu-star" + (n <= shown ? " gu-star--on" : ""), disabled: locked,
      onMouseEnter: () => !locked && setHover(n),
      onClick: (e) => { e.preventDefault(); e.stopPropagation(); if (!locked) props.onChange(n === value ? null : n * 20); },
      "aria-label": n + " star" + (n > 1 ? "s" : ""),
    }, icon("star", props.size || 16))));
  }

  function Modal(props) {
    React.useEffect(() => {
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); props.onClose(); } };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    }, []);
    return api.ReactDOM.createPortal(h("div", { className: "gu-modal-back", onClick: props.onClose },
      h("div", { className: "gu-modal " + (props.className || ""), onClick: (e) => e.stopPropagation(), role: "dialog" },
        h("div", { className: "gu-modal-head" },
          h("div", null, h("div", { className: "gu-modal-title" }, props.title), props.sub ? h("div", { className: "gu-modal-sub" }, props.sub) : null),
          h("button", { type: "button", className: "gu-round-btn", onClick: props.onClose, "aria-label": "Close" }, icon("close", 16))),
        h("div", { className: "gu-modal-body" }, props.children))), document.body);
  }

  // A pop-out anchored to a button; closes on outside click / Esc.
  function usePopover() {
    const [open, setOpen] = React.useState(false);
    const ref = React.useRef(null), popRef = React.useRef(null);   // popRef: a pop-up drawn elsewhere (portal)
    React.useEffect(() => {
      if (!open) return undefined;
      const onDown = (e) => {
        if (popRef.current && popRef.current.contains(e.target)) return;
        if (ref.current && !ref.current.contains(e.target)) setOpen(false);
      };
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
      document.addEventListener("mousedown", onDown, true);
      document.addEventListener("touchstart", onDown, true);
      window.addEventListener("keydown", onKey, true);
      return () => {
        document.removeEventListener("mousedown", onDown, true);
        document.removeEventListener("touchstart", onDown, true);
        window.removeEventListener("keydown", onKey, true);
      };
    }, [open]);
    return { open, setOpen, ref, popRef };
  }


  // ⓘ button + pop-out drawn at page level (cards clip their own overflow). Clicks never reach
  // the card's link. render() is called only while open, so data can load lazily.
  function InfoButton(props) {
    const [pos, setPos] = React.useState(null);
    const btn = React.useRef(null), box = React.useRef(null);
    const close = () => setPos(null);
    React.useEffect(() => {
      if (!pos) return undefined;
      const onDown = (e) => { if (box.current && !box.current.contains(e.target) && btn.current && !btn.current.contains(e.target)) close(); };
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
      document.addEventListener("mousedown", onDown, true);
      document.addEventListener("touchstart", onDown, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("scroll", close, true);
      return () => {
        document.removeEventListener("mousedown", onDown, true);
        document.removeEventListener("touchstart", onDown, true);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("scroll", close, true);
      };
    }, [!!pos]);
    const open = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (pos) return close();
      const r = btn.current.getBoundingClientRect();
      const w = Math.min(320, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
      const below = r.bottom + 8, above = window.innerHeight - r.top + 8;
      setPos(r.bottom < window.innerHeight * 0.55 ? { left, top: below, width: w } : { left, bottom: above, width: w });
    };
    const stop = (e) => { e.stopPropagation(); };
    return h(React.Fragment, null,
      h("button", { type: "button", ref: btn, className: "gu-info-btn" + (pos ? " gu-info-btn--on" : ""), title: props.label || "More information",
        onClick: open, onMouseDown: stop, onTouchStart: stop }, icon("info", props.size || 15)),
      pos ? api.ReactDOM.createPortal(h("div", { ref: box, className: "gu-pop gu-info-pop", style: pos, onClick: stop },
        props.title ? h("div", { className: "gu-info-title" }, props.title) : null,
        props.render ? props.render(close) : props.children), document.body) : null);
  }
  // A label / value grid for pop-outs and panels; rows with an empty value are left out.
  function Facts(props) {
    const rows = (props.rows || []).filter((r) => r && r[1] != null && r[1] !== "" && !(Array.isArray(r[1]) && !r[1].length));
    return h("dl", { className: "gu-facts" }, rows.map((r, i) => h(React.Fragment, { key: i },
      h("dt", null, r[0]), h("dd", null, r[1]))));
  }
  function Link(props) {
    return h("a", Object.assign({}, props, { onClick: (e) => { if (e.metaKey || e.ctrlKey || e.button === 1) return; e.preventDefault(); e.stopPropagation(); if (props.onNav) props.onNav(); navigate(props.href); } }), props.children);
  }

  // Scene search text, as Goon Cleanup writes it: "Performer - Performer -- Title", else the
  // performers, else the title, else the file name broken into words.
  const JUNK = new Set(["mp4", "mkv", "avi", "wmv", "mov", "webm", "m4v", "flv", "ts", "hd", "uhd", "fhd", "sd", "4k", "8k",
    "hevc", "x264", "x265", "h264", "h265", "av1", "xxx", "web", "dl", "webrip", "webdl", "hdr", "fps", "60fps", "30fps"]);
  function sceneQueryText(s) {
    const perf = (s.performers || []).map((p) => p.name).join(" - ");
    const title = (s.title || "").trim();
    if (perf && title) return `${perf} -- ${title}`;
    if (perf || title) return perf || title;
    const name = ((s.files || [])[0] || {}).basename || "";
    const base = name.replace(/\.[a-z0-9]{2,4}$/i, "");
    return base.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s._\-\[\]()+,]+/).map((w) => w.toLowerCase())
      .filter((w) => w && !JUNK.has(w) && !/^\d+$/.test(w) && !/^\d{3,4}[pi]$/.test(w)).join(" ") || base;
  }
  // Query buttons (same as Goon Cleanup, query_me.txt "TYPE | TEXT | IDENTIFIERS").
  // Quick: "Query" adds the type's lowest identifier (60 / 70 / 80); "Queried ✓" when the line has
  // it (a line with no number counts as having it); clicking again takes just that number off.
  // props.options: a ▾ beside it opens every identifier of the type as tickboxes (cards, detail pages).
  const QUERY_SETS = {
    performer: [["60", "Find scenes"], ["61", "Find new scenes"], ["62", "Update performer card"]],
    studio: [["70", "Find scenes"], ["71", "Find new scenes"], ["72", "Update studio card"]],
    scene: [["80", "Scene lookup"]],
    tag: [["42", "Update tag card"]],
  };
  function QueryButton(props) {
    const pop = usePopover();
    const [ids, setIds] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const sets = QUERY_SETS[props.kind] || [];
    const low = (sets[0] || [])[0];
    React.useEffect(() => {
      let ok = true;
      op("query.get", { kind: props.kind, text: props.text }).then((r) => ok && setIds(r.ids || [])).catch(() => ok && setIds([]));
      return () => { ok = false; };
    }, [props.kind, props.text]);
    const toggle = (ident, on) => {
      setBusy(true);
      return op("query.toggle", { kind: props.kind, text: props.text, ident, on })
        .then((r) => { setIds(r.ids || []); alertLine((on ? "Query + " : "Query - ") + (r.line || props.text)); })
        .catch((er) => alertLine(er.message)).finally(() => setBusy(false));
    };
    const quickOn = !!(ids && ids.indexOf(low) >= 0);
    const quick = (e) => { e.preventDefault(); e.stopPropagation(); toggle(low, !quickOn); };
    const others = ids ? ids.filter((i) => i !== low).length : 0;
    const options = props.options && sets.length > 1;   // scenes have one identifier: no ▾
    return h("span", { className: "gu-query" + (options ? " btn-group" : ""), ref: pop.ref },
      h("button", {
        type: "button", disabled: busy || ids == null, onClick: quick,
        className: "btn btn-secondary btn-sm gu-query-btn" + (quickOn ? " gu-query-btn--set" : ""),
        title: quickOn ? `In query_me.txt with ${low} - click to take ${low} off` : `Add to the search list (query_me.txt) with ${low}`,
      }, quickOn ? "Queried ✓" : "Query"),
      options ? h("button", {
        type: "button", disabled: ids == null, className: "btn btn-secondary btn-sm gu-query-more" + (others ? " gu-query-btn--set" : ""),
        title: "Query with options (all identifiers)", onClick: (e) => { e.preventDefault(); e.stopPropagation(); pop.setOpen(!pop.open); },
      }, others ? h("span", { className: "gu-query-count" }, ids.length) : null, "▾") : null,
      options && pop.open ? api.ReactDOM.createPortal(h("div", { ref: pop.popRef, className: "gu-pop gu-query-pop", style: popPos(pop.ref.current), onClick: (e) => e.stopPropagation() },
        h("div", { className: "gu-pop-title" }, "Search list"),
        sets.map(([ident, label]) => h("label", { key: ident, className: "gu-check" },
          h("input", { type: "checkbox", disabled: busy || ids == null, checked: !!(ids && ids.indexOf(ident) >= 0),
            onChange: (e) => toggle(ident, e.target.checked) }),
          h("span", null, label), h("span", { className: "gu-muted" }, " " + ident)))), document.body) : null);
  }
  // A pop-up drawn on the page body (never cut off by its card or header), under its button.
  function popPos(anchor) {
    if (!anchor) return {};
    const r = anchor.getBoundingClientRect(), w = 240;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = window.innerHeight - r.bottom > 200;
    return below ? { position: "fixed", left, top: r.bottom + 4, width: w } : { position: "fixed", left, top: "auto", bottom: window.innerHeight - r.top + 4, width: w };
  }

  let toastTimer = null;
  function alertLine(text) {
    let el = document.getElementById("gu-toast");
    if (!el) { el = document.createElement("div"); el.id = "gu-toast"; document.body.appendChild(el); }
    el.textContent = text;
    el.classList.add("gu-toast-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("gu-toast-on"), 3500);
  }

  // Rate a scene / performer / studio (rating100, null clears).
  function rate(kind, id, rating100) {
    const m = { scene: "sceneUpdate(input: {id: $id, rating100: $r})", performer: "performerUpdate(input: {id: $id, rating100: $r})", studio: "studioUpdate(input: {id: $id, rating100: $r})" }[kind];
    return gql(`mutation($id: ID!, $r: Int) { ${m} { id rating100 } }`, { id, r: rating100 }, { raw: true });
  }

  // The Queue (was Watch later): one shared list (watch_later.txt), cached here and refreshed when the tab comes back.
  let watchIds = new Set(readLS("goon-ui.watch", []));
  const watchListeners = [];
  function loadWatch() {
    return op("watch.list").then((r) => { watchIds = new Set(r.ids || []); writeLS("goon-ui.watch", [...watchIds]); watchListeners.forEach((f) => f(watchIds)); })
      .catch((e) => console.warn("[Goon UI] watch later", e));
  }
  const watchReady = loadWatch();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadWatch(); });
  function toggleWatch(id, title) {
    const on = !watchIds.has(String(id));
    return op("watch.toggle", { id: String(id), title: title || "", on }).then(() => {
      if (on) watchIds.add(String(id)); else watchIds.delete(String(id));
      writeLS("goon-ui.watch", [...watchIds]);
      watchListeners.forEach((f) => f(watchIds));
      alertLine(on ? "Added to Queue" : "Removed from Queue");
      return on;
    });
  }
  function clearWatch() {
    return op("watch.clear").then((r) => {
      watchIds = new Set(); writeLS("goon-ui.watch", []);
      watchListeners.forEach((f) => f(watchIds));
      alertLine("Queue cleared");
      return r;
    });
  }
  function useWatch() {
    const [s, set] = React.useState(watchIds);
    React.useEffect(() => {
      const f = (n) => set(new Set(n));
      watchListeners.push(f);
      return () => { const i = watchListeners.indexOf(f); if (i >= 0) watchListeners.splice(i, 1); };
    }, []);
    return s;
  }

  // Queue button (eye): adds the scene to the Queue / takes it off.
  function QueueButton(props) {
    const ids = useWatch();
    const on = ids.has(String(props.id));
    return h("button", {
      type: "button", className: "btn btn-secondary btn-sm gu-queue-btn" + (on ? " active" : ""),
      title: on ? "In your Queue - click to take it off" : "Add to your Queue",
      onClick: (e) => { e.preventDefault(); e.stopPropagation(); toggleWatch(props.id, props.title).catch((er) => alertLine(er.message)); },
    }, icon(on ? "check" : "eye", 14), on ? " Queued" : " Queue");
  }

  function isPhone() { return window.matchMedia("(max-width: 767.98px)").matches; }

  Object.assign(G, {
    id: PLUGIN_ID, gql, op, navigate, mount, keepPlaced, icon,
    optionsReady, saveOptions, useOptions,
    onOptions: (fn) => optionListeners.push(fn), DEFAULTS,
    readLS, writeLS, isPhone, alertLine, rate, tabName: () => String(options.tabName || "").trim() || "Stash",
    fmt: { duration: fmtDuration, hours: fmtHours, size: fmtSize, age, cmToFtIn, date: fmtDate },
    sceneQueryText, lastNav: () => lastNav, entryKey: () => (window.history.state && window.history.state.key) || "", ui: { Stars, Modal, usePopover, QueryButton, QueueButton, InfoButton, Facts, Link },
    watch: { toggle: toggleWatch, clear: clearWatch, use: useWatch, has: (id) => watchIds.has(String(id)), ids: () => Array.from(watchIds), ready: () => watchReady },
  });
  Object.defineProperty(G, "options", { get: () => options, configurable: true });
})();
