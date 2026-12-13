/*
 * Goon UI - Stats (/goonstats; /insights still works), in place of Stash's statistics page.
 * Tabs: Library, Gooning, Review, Performers. The last-used tab is remembered
 * (localStorage goon-ui-insights-tab); /goonstats?tab=performers opens a tab directly.
 * Everything is worked out in the browser from a read of the library (in pages, side by side);
 * the last read is kept in this browser, so the page opens at once and refreshes behind it.
 * Charts are plain SVG.
 * Counts here are the whole library (the orientation filter does not apply).
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api || !api.register) return;
  const React = api.React, h = React.createElement;
  const { Link, Facts } = G.ui;
  const TABS = [["library", "Library"], ["gooning", "Gooning"], ["review", "Review"], ["performers", "Body Stats"]];
  const LS_TAB = "goon-ui-insights-tab";
  const DAY = 86400000;
  const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ------------------------------------------------------------------ data --
  // The library is read in pages, side by side, and the result is kept in this browser
  // (IndexedDB), so the page opens at once from the saved copy and refreshes behind it.
  const SCENE_F = `id title date created_at rating100 organized o_counter play_count play_duration
    last_played_at o_history play_history files { size duration height basename } studio { id name } paths { screenshot }
    performers { id } tags { id name }`;
  const PERF_F = `id name gender birthdate ethnicity country height_cm weight measurements fake_tits tattoos
    piercings favorite image_path scene_count o_counter rating100 details`;
  const PAGE = 1500;
  async function readAll(kind, fields) {
    const q = (page, per) => `query { ${kind}(filter: {page: ${page}, per_page: ${per}, sort: "id"}) { count ${kind === "findScenes" ? "scenes" : kind === "findPerformers" ? "performers" : kind === "findStudios" ? "studios" : "tags"} { ${fields} } } }`;
    const key = kind === "findScenes" ? "scenes" : kind === "findPerformers" ? "performers" : kind === "findStudios" ? "studios" : "tags";
    const first = (await G.gql(q(1, PAGE), null, { raw: true }))[kind];
    const pages = Math.ceil(first.count / PAGE);
    const rest = [];
    for (let p = 2; p <= pages; p++) rest.push(G.gql(q(p, PAGE), null, { raw: true }).then((r) => r[kind][key]));
    return first[key].concat(...(await Promise.all(rest)));
  }
  async function fetchRaw() {
    const [scenes, performers, studios, tags] = await Promise.all([
      readAll("findScenes", SCENE_F), readAll("findPerformers", PERF_F),
      readAll("findStudios", "id name scene_count image_path"), readAll("findTags", "id name scene_count image_path")]);
    return { findScenes: { scenes }, findPerformers: { performers }, findStudios: { studios }, findTags: { tags } };
  }
  function idb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open("goon-ui", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("cache");
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function cacheGet() {
    try {
      const db = await idb();
      return await new Promise((ok) => { const t = db.transaction("cache").objectStore("cache").get("insights"); t.onsuccess = () => ok(t.result || null); t.onerror = () => ok(null); });
    } catch (e) { return null; }
  }
  async function cachePut(v) {
    try { const db = await idb(); db.transaction("cache", "readwrite").objectStore("cache").put(v, "insights"); } catch (e) { console.warn("[Goon UI] insights cache", e); }
  }
  let fresh = null;   // one refresh per page load, shared by every visit to /insights
  function refresh(force) {
    if (!fresh || force) {
      fresh = fetchRaw().then((raw) => { const at = Date.now(); cachePut({ at, raw }); return { at, raw }; })
        .catch((e) => { fresh = null; throw e; });
    }
    return fresh;
  }
  // prepare() changes the objects it gets, so each use gets its own copy.
  const copy = (raw) => JSON.parse(JSON.stringify(raw));

  function parseM(m) {
    const r = String(m || "").match(/(\d+(?:\.\d+)?)\s*([A-Za-z]*)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
    if (!r) return {};
    let [b, w, hp] = [r[1], r[3], r[4]].map(Number);
    if (Math.max(b, w, hp) < 60) { b *= 2.54; w *= 2.54; hp *= 2.54; }
    return { bust: Math.round(b), waist: Math.round(w), hips: Math.round(hp), cup: r[2] ? r[2].toUpperCase() : null };
  }
  const CUPS = ["AA", "A", "B", "C", "D", "DD", "DDD", "E", "F", "FF", "G", "GG", "H", "HH", "I", "J", "K"];
  const cupN = (c) => { const i = CUPS.indexOf(String(c || "").toUpperCase()); return i < 0 ? null : i; };
  const natural = (f) => !f ? null : /^(n|no|natural)$/i.test(f) ? "Natural" : /^(y|yes|fake|augmented|enhanced)$/i.test(f) ? "Enhanced" : null;

  function prepare(d) {
    const scenes = d.findScenes.scenes, perfs = d.findPerformers.performers;
    const byPerf = new Map(perfs.map((p) => [p.id, Object.assign(p, parseM(p.measurements), { plays: 0, playSec: 0, cupN: null, age: G.fmt.age(p.birthdate), nat: natural(p.fake_tits) })]));
    perfs.forEach((p) => { p.cupN = cupN(p.cup); p.bmi = p.height_cm && p.weight ? p.weight / Math.pow(p.height_cm / 100, 2) : null;
      p.whr = p.waist && p.hips ? p.waist / p.hips : null; p.bwr = p.bust && p.waist ? p.bust / p.waist : null; });
    const os = [], plays = [];
    scenes.forEach((s) => {
      s.f = (s.files || [])[0] || {};
      s.performers.forEach((x) => { const p = byPerf.get(x.id); if (p) { p.plays += s.play_count || 0; p.playSec += s.play_duration || 0; } });
      (s.o_history || []).forEach((t) => { const dt = new Date(t); if (!isNaN(dt)) os.push(dt); });
      (s.play_history || []).forEach((t) => { const dt = new Date(t); if (!isNaN(dt)) plays.push(dt); });
    });
    os.sort((a, b) => a - b);
    return { scenes, perfs, byPerf, studios: d.findStudios.studios, tags: d.findTags.tags, os, plays };
  }

  // Orientation of a scene by the tags set in Settings > Goon UI > General.
  function oriOfFn() {
    const ot = (G.readLS("goon-ui.options", {}) || {}).orientationTags || {};
    const sets = { straight: new Set((ot.straight || []).map(String)), gay: new Set((ot.gay || []).map(String)), trans: new Set((ot.trans || []).map(String)) };
    const hasAny = (s, set) => set.size && s.tags.some((t) => set.has(String(t.id)));
    return (s) => hasAny(s, sets.gay) ? "Gay" : hasAny(s, sets.trans) ? "Trans" : hasAny(s, sets.straight) || !sets.straight.size ? "Straight" : "Other";
  }
  // Country codes as names (US -> United States)
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) { /* old browser */ }
  const countryName = (c) => { if (!c) return c; if (regionNames && /^[A-Za-z]{2}$/.test(c)) { try { return regionNames.of(c.toUpperCase()) || c; } catch (e) { return c; } } return c; };

  // ------------------------------------------------------------ bits of UI --
  function Tile(props) {
    return h("div", { className: "gu-in-tile" }, h("div", { className: "gu-in-tile-v" }, props.value), h("div", { className: "gu-in-tile-l" }, props.label),
      props.sub ? h("div", { className: "gu-in-tile-s gu-muted" }, props.sub) : null);
  }
  // Opening a whole list asks the page to read the library again, so it is fresh.
  const Fresh = React.createContext(() => {});
  // Every list shows its top 10; the card's title opens the whole list in a window over the
  // page. Lists register their full version with the card they sit in (FullCtx).
  const FullCtx = React.createContext(null);
  let fullSeq = 0;
  function useFull(on, label, render) {
    const reg = React.useContext(FullCtx);
    const ref = React.useRef(render);
    ref.current = render;
    const id = React.useRef(null);
    if (id.current == null) id.current = "l" + (++fullSeq);
    React.useEffect(() => {
      if (!reg || !on) return undefined;
      reg.add(id.current, label, () => ref.current());
      return () => reg.remove(id.current);
    }, [reg, on, label]);
  }
  function Card(props) {
    const lists = React.useRef(new Map());
    const [, bump] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const fresh = React.useContext(Fresh);
    const reg = React.useMemo(() => ({
      add: (k, label, render) => { lists.current.set(k, { label, render }); bump((n) => n + 1); },
      remove: (k) => { lists.current.delete(k); bump((n) => n + 1); },
    }), []);
    const items = Array.from(lists.current.values());
    const sub = props.sub ? h("span", { className: "gu-muted" }, " · " + props.sub) : null;
    return h("section", { className: "gu-in-card" + (props.wide ? " gu-in-card--wide" : "") },
      h("h6", null, items.length
        ? h("button", { type: "button", className: "gu-in-title-btn", title: "Show the whole list", onClick: () => { fresh(); setOpen(true); } },
          props.title, h("span", { className: "gu-in-title-more" }, " ›"))
        : props.title, sub),
      h(FullCtx.Provider, { value: reg }, props.children),
      open ? h(G.ui.Modal, { title: props.title, sub: props.sub, className: "gu-in-modal", onClose: () => setOpen(false) },
        h("div", { className: items.length > 1 ? "gu-in-modal-two" : "gu-in-modal-one" }, items.map((x, i) => h("div", { key: i },
          items.length > 1 && x.label ? h("div", { className: "gu-in-mini-h" }, x.label) : null, x.render())))) : null);
  }
  const FULL_CAP = 5000;   // a whole list stops here, so a huge library stays quick

  // Ticks in a whole-list window (Review only): pick rows, then add them to query_me.txt.
  const QUERY_IDS = { performer: [["60", "Find scenes"], ["61", "Find new scenes"], ["62", "Update card"]],
    studio: [["70", "Find scenes"], ["71", "Find new scenes"], ["72", "Update card"]], scene: [["80", "Lookup"]] };
  function usePick() {
    const [sel, setSel] = React.useState(() => new Set());
    const toggle = (k) => setSel((cur) => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n; });
    return { sel, setSel, toggle };
  }
  function QueryBar(props) {
    const kind = props.kind, opts = QUERY_IDS[kind];
    const [ids, setIds] = React.useState(() => new Set([opts[0][0]]));
    const [busy, setBusy] = React.useState(false);
    const texts = props.rows.filter((r) => props.pick.sel.has(r.key)).map((r) => r.text).filter(Boolean);
    const allOn = props.rows.length && props.rows.every((r) => props.pick.sel.has(r.key));
    const add = () => {
      setBusy(true);
      G.op("query.addMany", { kind, texts, idents: Array.from(ids) })
        .then((r) => { G.alertLine(`Query: ${r.count} added (${Array.from(ids).join(", ")})`); props.pick.setSel(new Set()); })
        .catch((e) => G.alertLine("Query: couldn't add - " + e.message)).finally(() => setBusy(false));
    };
    return h("div", { className: "gu-in-qbar" },
      h("label", { className: "gu-in-qall" }, h("input", { type: "checkbox", checked: !!allOn,
        onChange: () => props.pick.setSel(allOn ? new Set() : new Set(props.rows.map((r) => r.key))) }), " All"),
      opts.map(([k, l]) => h("label", { key: k, className: "gu-in-qid" }, h("input", { type: "checkbox", checked: ids.has(k),
        onChange: () => setIds((cur) => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n; }) }), " " + l + " ", h("span", { className: "gu-muted" }, k))),
      h("button", { type: "button", className: "btn btn-primary btn-sm", disabled: busy || !texts.length || !ids.size, onClick: add },
        texts.length ? `Add ${texts.length} to query` : "Add to query"));
  }
  // A ranked list: rows [label (node), value text, href, bar value]. Shows 5 until expanded.
  // Most / least first button (most first by default).
  function DirBtn(props) {
    return h("button", { type: "button", className: "gu-in-dir", title: props.asc ? "Least first - click for most first" : "Most first - click for least first",
      onClick: () => props.onChange(!props.asc) }, props.asc ? "↑ Least first" : "↓ Most first");
  }
  function Top(props) {
    const [asc, setAsc] = React.useState(false);
    let rows = props.rows.filter(Boolean);
    useFull(!props.arrow && rows.length > 0, props.label || "", () => h(TopRows, { rows: rows.slice(0, FULL_CAP), all: true }));
    if (props.arrow && asc) rows = rows.slice().reverse();
    if (!rows.length) return h("div", { className: "gu-muted" }, props.empty || "Nothing yet.");
    if (props.arrow) return h(React.Fragment, null, h("div", { className: "gu-in-sort" }, h(DirBtn, { asc, onChange: setAsc })),
      h(Top, Object.assign({}, props, { arrow: false, rows, key: asc ? "a" : "d" })));
    return h(TopRows, { rows: rows.slice(0, props.n || 10) });
  }
  function TopRows(props) {
    const rows = props.rows, all = props.all;
    const max = Math.max(...rows.map((r) => r[3] != null ? r[3] : 0), 1);
    return h("ol", { className: "gu-in-top" + (all ? " gu-in-top--all" : "") }, rows.map((r, i) => h("li", { key: i },
      all ? h("span", { className: "gu-in-top-i" }, i + 1) : null,
      h("span", { className: "gu-in-top-name" }, r[2] ? h(Link, { href: r[2] }, r[0]) : r[0]),
      h("span", { className: "gu-in-top-val" }, r[1]),
      r[3] != null ? h("span", { className: "gu-in-top-bar", style: { width: (100 * r[3] / max) + "%" } }) : null)));
  }

  // A ranked list with a "by" pick and an arrow for most / least first (most first by default).
  // sorts: [[key, label, () => rows, most first]]. The pick is remembered per list.
  function SortTop(props) {
    const lsKey = "goon-ui-stats-by-" + props.k;
    const [by, setBy] = React.useState(() => G.readLS(lsKey, props.sorts[0][0]));
    const [asc, setAsc] = React.useState(false);
    const cur = props.sorts.find((x) => x[0] === by) || props.sorts[0];
    const rows = React.useMemo(() => { const r = cur[2](); return asc ? r.slice().reverse() : r; }, [cur, asc, props.data]);
    return h(React.Fragment, null,
      h("div", { className: "gu-in-sort" },
        h("select", { className: "form-control gu-input", value: cur[0], "aria-label": "Sort by",
          onChange: (e) => { setBy(e.target.value); G.writeLS(lsKey, e.target.value); } },
          props.sorts.map((x) => h("option", { key: x[0], value: x[0] }, x[1]))),
        h(DirBtn, { asc, onChange: setAsc })),
      h(Top, { key: cur[0] + (asc ? "a" : "d"), rows }));
  }

  const GENDERS = [["FEMALE", "Female"], ["MALE", "Male"], ["TRANSGENDER_FEMALE", "Trans female"], ["TRANSGENDER_MALE", "Trans male"], ["NON_BINARY", "Non-binary"], ["INTERSEX", "Intersex"], ["", "Any"]];
  function GenderPick(props) {
    return h("label", { className: "gu-in-field gu-in-field--inline" }, h("span", null, "Gender"),
      h("select", { className: "form-control gu-input", value: props.value, onChange: (e) => props.onChange(e.target.value) },
        GENDERS.map(([k, l]) => h("option", { key: k, value: k }, l))));
  }
  function EthnicityPick(props) {
    const list = Array.from(new Set(props.perfs.map((p) => p.ethnicity).filter(Boolean))).sort();
    return h("label", { className: "gu-in-field gu-in-field--inline" }, h("span", null, "Ethnicity"),
      h("select", { className: "form-control gu-input", value: props.value, onChange: (e) => props.onChange(e.target.value) },
        h("option", { value: "" }, "Any"), list.map((k) => h("option", { key: k, value: k }, k))));
  }

  // Hover tooltip shared by the charts.
  function useTip() {
    const [tip, setTip] = React.useState(null);
    const on = (text) => ({ onMouseEnter: (e) => setTip({ text, x: e.clientX, y: e.clientY }), onMouseMove: (e) => setTip({ text, x: e.clientX, y: e.clientY }), onMouseLeave: () => setTip(null) });
    const node = tip ? api.ReactDOM.createPortal(h("div", { className: "gu-in-tip", style: { left: tip.x + 12, top: tip.y + 12 } }, tip.text), document.body) : null;
    return [on, node];
  }
  // The chart's own width in pixels, so text in the SVG is never stretched.
  function useWidth() {
    const ref = React.useRef(null);
    const [w, setW] = React.useState(600);
    React.useEffect(() => {
      if (!ref.current) return undefined;
      const ro = new ResizeObserver((e) => setW(Math.max(200, Math.round(e[0].contentRect.width))));
      ro.observe(ref.current);
      return () => ro.disconnect();
    }, []);
    return [ref, w];
  }
  // Vertical bars, one series. items: [{label, value, tip}]
  function Bars(props) {
    const [on, tipNode] = useTip();
    const [ref, W] = useWidth();
    const items = props.items, H = props.height || 140;
    const max = Math.max(1, ...items.map((x) => x.value));
    const bw = W / Math.max(1, items.length);
    const every = Math.ceil(items.length / Math.max(2, Math.floor(W / 70)));
    return h("div", { className: "gu-in-chart", ref },
      h("svg", { viewBox: `0 0 ${W} ${H + 18}`, width: W, height: H + 18, className: "gu-in-svg" },
        [0.5, 1].map((g) => h("line", { key: g, x1: 0, x2: W, y1: H - g * H, y2: H - g * H, className: "gu-in-grid" })),
        items.map((x, i) => {
          const bh = x.value ? Math.max(2, (x.value / max) * (H - 4)) : 0;
          return h("g", Object.assign({ key: i }, on(x.tip || `${x.label}: ${x.value}`)),
            h("rect", { x: i * bw, y: 0, width: bw, height: H, fill: "transparent" }),
            bh ? h("path", { className: "gu-in-bar", d: barPath(i * bw + 1, H, Math.max(1, bw - 2), bh) }) : null,
            i % every === 0 ? h("text", { x: i * bw + bw / 2, y: H + 13, className: "gu-in-axis", textAnchor: "middle" }, x.label) : null);
        }),
        h("line", { x1: 0, x2: W, y1: H, y2: H, className: "gu-in-base" })),
      h("div", { className: "gu-in-max gu-muted" }, "max " + max),
      tipNode);
  }
  function barPath(x, base, w, hgt) {
    const r = Math.min(4, w / 2, hgt);
    return `M${x} ${base}V${base - hgt + r}Q${x} ${base - hgt} ${x + r} ${base - hgt}H${x + w - r}Q${x + w} ${base - hgt} ${x + w} ${base - hgt + r}V${base}Z`;
  }
  // Line (one series) with a hover crosshair.
  function Line(props) {
    const pts = props.points, H = 120;
    const [ref, W] = useWidth();
    const [hover, setHover] = React.useState(null);
    if (!pts.length) return h("div", { className: "gu-muted", ref }, "Nothing yet.");
    const max = Math.max(0.01, ...pts.map((p) => p.value));
    const x = (i) => (i / Math.max(1, pts.length - 1)) * W, y = (v) => H - (v / max) * (H - 6);
    const d = pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.value).toFixed(1)).join("");
    const move = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1));
      setHover(Math.max(0, Math.min(pts.length - 1, i)));
    };
    const hp = hover != null ? pts[hover] : null;
    return h("div", { className: "gu-in-chart", ref },
      h("svg", { viewBox: `0 0 ${W} ${H + 4}`, width: W, height: H + 4, className: "gu-in-svg", onMouseMove: move, onMouseLeave: () => setHover(null) },
        [0.5, 1].map((g) => h("line", { key: g, x1: 0, x2: W, y1: H - g * (H - 6), y2: H - g * (H - 6), className: "gu-in-grid" })),
        h("path", { d, className: "gu-in-line" }),
        hp ? h("line", { x1: x(hover), x2: x(hover), y1: 0, y2: H, className: "gu-in-cross" }) : null),
      h("div", { className: "gu-in-linefoot gu-muted" }, hp ? `${hp.label}: ${hp.value.toFixed(2)} per day` : `${pts[0].label} – ${pts[pts.length - 1].label} · max ${max.toFixed(2)} per day`));
  }
  // Colour step for counts (one hue, light -> strong).
  const heat = (v, max) => !v ? "rgba(255,255,255,.06)" : `rgba(95,179,255,${(0.25 + 0.75 * Math.min(1, v / max)).toFixed(2)})`;

  // ----------------------------------------------------------------- dates --
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dowMon = (d) => (d.getDay() + 6) % 7;

  // ---------------------------------------------------------------- Library --
  function Library(props) {
    const { scenes, perfs, studios, tags } = props.d;
    const size = scenes.reduce((a, s) => a + (s.f.size || 0), 0), len = scenes.reduce((a, s) => a + (s.f.duration || 0), 0);
    const org = scenes.length ? Math.round(100 * scenes.filter((s) => s.organized).length / scenes.length) : 0;
    const sLink = (s) => [s.title || s.f.basename, null, "/scenes/" + s.id];
    const top = (arr, f) => arr.slice().sort((a, b) => f(b) - f(a));
    const res = { "4K": 0, "1440p": 0, "1080p": 0, "720p": 0, "Lower": 0 };
    scenes.forEach((s) => { const hh = s.f.height || 0; res[hh >= 2160 ? "4K" : hh >= 1440 ? "1440p" : hh >= 1080 ? "1080p" : hh >= 720 ? "720p" : "Lower"]++; });
    const months = [];
    const now = new Date();
    for (let i = 0; i < 24; i++) { const m = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ key: m.getFullYear() * 12 + m.getMonth(), label: MON[m.getMonth()] + (m.getMonth() === 0 ? " " + String(m.getFullYear()).slice(2) : ""), value: 0 }); }
    scenes.forEach((s) => { const c = new Date(s.created_at); const k = c.getFullYear() * 12 + c.getMonth(); const m = months.find((x) => x.key === k); if (m) m.value++; });
    // totals per performer / studio / tag, from their scenes
    const agg = React.useMemo(() => {
      const mk = () => new Map();
      const a = { perf: mk(), studio: mk(), tag: mk() };
      const add = (m, id, s) => { if (!id) return; const v = m.get(id) || { n: 0, dur: 0, size: 0, plays: 0, o: 0 };
        v.n++; v.dur += s.f.duration || 0; v.size += s.f.size || 0; v.plays += s.play_count || 0; v.o += s.o_counter || 0; m.set(id, v); };
      scenes.forEach((s) => { s.performers.forEach((p) => add(a.perf, p.id, s)); s.tags.forEach((t) => add(a.tag, t.id, s)); if (s.studio) add(a.studio, s.studio.id, s); });
      return a;
    }, [scenes]);
    // scenes by orientation, and by the ethnicities of their performers
    const { oriM, ethM, ethPerf } = React.useMemo(() => {
      const oriOf = oriOfFn(), byPerf = props.d.byPerf;
      const oriM = new Map(), ethM = new Map(), ethP = new Map();
      const add = (m, k, s) => { const v = m.get(k) || { n: 0, dur: 0, size: 0, plays: 0, o: 0 }; v.n++; v.dur += s.f.duration || 0; v.size += s.f.size || 0; v.plays += s.play_count || 0; v.o += s.o_counter || 0; m.set(k, v); };
      scenes.forEach((s) => {
        add(oriM, oriOf(s), s);
        const eth = new Set(); s.performers.forEach((x) => { const p = byPerf.get(x.id); if (p && p.ethnicity) eth.add(p.ethnicity); });
        eth.forEach((e) => add(ethM, e, s));
      });
      perfs.forEach((p) => { if (p.ethnicity) ethP.set(p.ethnicity, (ethP.get(p.ethnicity) || 0) + 1); });
      const ethPerf = Array.from(ethP.entries()).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, n.toLocaleString(), null, n]);
      return { oriM, ethM, ethPerf };
    }, [scenes, perfs]);
    const catSorts = (m) => {
      const by = (f, fmt) => () => Array.from(m.entries()).sort((a, b) => f(b[1]) - f(a[1])).map(([k, v]) => [k, fmt(f(v)), null, f(v)]);
      return [["count", "Scenes", by((v) => v.n, (x) => x.toLocaleString())], ["duration", "Scene duration", by((v) => v.dur, (x) => G.fmt.hours(x))],
        ["size", "File size", by((v) => v.size, (x) => G.fmt.size(x))], ["plays", "Plays", by((v) => v.plays, (x) => x.toLocaleString())], ["o", "O's", by((v) => v.o, (x) => x.toLocaleString())]];
    };
    const groupSorts = (list, m, base) => {
      const z = { n: 0, dur: 0, size: 0, plays: 0, o: 0 };
      const by = (f, fmt) => () => top(list, (x) => f(x, m.get(x.id) || z)).map((x) => { const v = f(x, m.get(x.id) || z); return [x.name, fmt(v), base + x.id, v]; });
      return [
        ["count", "Scene count", by((x, v) => x.scene_count != null ? x.scene_count : v.n, (v) => v.toLocaleString())],
        ["duration", "Scene duration", by((x, v) => v.dur, (v) => G.fmt.hours(v))],
        ["size", "File size", by((x, v) => v.size, (v) => G.fmt.size(v))],
        ["plays", "Plays", by((x, v) => v.plays, (v) => v.toLocaleString())],
        ["o", "O's", by((x, v) => v.o, (v) => v.toLocaleString())],
      ];
    };
    return h("div", { className: "gu-in-grid" },
      h("div", { className: "gu-in-tiles gu-in-card--wide" },
        h(Tile, { value: scenes.length.toLocaleString(), label: "Scenes" }), h(Tile, { value: perfs.length.toLocaleString(), label: "Performers" }),
        h(Tile, { value: studios.length.toLocaleString(), label: "Studios" }), h(Tile, { value: tags.length.toLocaleString(), label: "Tags" }),
        h(Tile, { value: G.fmt.size(size), label: "Total size" }), h(Tile, { value: G.fmt.hours(len), label: "Total length" }),
        h(Tile, { value: org + "%", label: "Organized" })),
      h(Card, { title: "Scenes" }, h(SortTop, { k: "scenes", data: scenes, sorts: [
        ["size", "File size", () => top(scenes, (s) => s.f.size || 0).map((s) => [s.title || s.f.basename, G.fmt.size(s.f.size), "/scenes/" + s.id, s.f.size])],
        ["duration", "Duration", () => top(scenes, (s) => s.f.duration || 0).map((s) => [s.title || s.f.basename, G.fmt.duration(s.f.duration), "/scenes/" + s.id, s.f.duration])],
        ["added", "Date added", () => top(scenes, (s) => new Date(s.created_at).getTime()).map((s) => sLink(s).slice(0, 1).concat([G.fmt.date(s.created_at), "/scenes/" + s.id]))],
        ["rating", "Rating", () => top(scenes.filter((s) => s.rating100), (s) => s.rating100).map((s) => [s.title || s.f.basename, "★".repeat(Math.round(s.rating100 / 20)), "/scenes/" + s.id, s.rating100])],
        ["plays", "Plays", () => top(scenes.filter((s) => s.play_count), (s) => s.play_count).map((s) => [s.title || s.f.basename, s.play_count, "/scenes/" + s.id, s.play_count])],
        ["o", "O's", () => top(scenes.filter((s) => s.o_counter), (s) => s.o_counter).map((s) => [s.title || s.f.basename, s.o_counter, "/scenes/" + s.id, s.o_counter])],
      ] })),
      h(Card, { title: "Performers" }, h(SortTop, { k: "performers", data: perfs, sorts: groupSorts(perfs, agg.perf, "/performers/") })),
      h(Card, { title: "Studios" }, h(SortTop, { k: "studios", data: studios, sorts: groupSorts(studios, agg.studio, "/studios/") })),
      h(Card, { title: "Tags" }, h(SortTop, { k: "tags", data: tags, sorts: groupSorts(tags, agg.tag, "/tags/") })),
      h(Card, { title: "Resolution" }, h(Top, { arrow: true, rows: Object.keys(res).sort((a, b) => res[b] - res[a]).map((k) => [k, `${res[k]} · ${scenes.length ? Math.round(100 * res[k] / scenes.length) : 0}%`, null, res[k]]) })),
      h(Card, { title: "Orientations", sub: "by the tags in Settings" }, h(SortTop, { k: "orientations", data: scenes, sorts: catSorts(oriM) })),
      h(Card, { title: "Ethnicities" }, h(SortTop, { k: "ethnicities", data: scenes, sorts: [["perfs", "Performers", () => ethPerf]].concat(catSorts(ethM)) })),
      h(Card, { title: "Scenes added per month", sub: "last 24 months, newest first", wide: true }, h(Bars, { items: months, bw: 24 })));
  }

  // ---------------------------------------------------------------- Gooning --
  function streaks(days) {
    // days: sorted unique day timestamps (local midnight)
    const runs = [];
    let start = null, prev = null;
    days.forEach((t) => {
      if (prev != null && Math.round((t - prev) / DAY) === 1) { prev = t; return; }
      if (start != null) runs.push({ start, end: prev, len: Math.round((prev - start) / DAY) + 1 });
      start = t; prev = t;
    });
    if (start != null) runs.push({ start, end: prev, len: Math.round((prev - start) / DAY) + 1 });
    let gap = 0, gapAt = null;
    for (let i = 1; i < runs.length; i++) { const g = Math.round((runs[i].start - runs[i - 1].end) / DAY) - 1; if (g > gap) { gap = g; gapAt = runs[i - 1].end; } }
    const today = startOfDay(new Date()).getTime();
    const last = runs[runs.length - 1];
    const current = last && (last.end === today || last.end === today - DAY) ? last.len : 0;
    return { runs, gap, gapAt, current, longest: runs.reduce((a, r) => Math.max(a, r.len), 0) };
  }

  function Calendar(props) {
    const [on, tipNode] = useTip();
    const counts = props.counts, end = startOfDay(new Date());
    const start = new Date(end.getTime() - 364 * DAY);
    const first = new Date(start.getTime() - dowMon(start) * DAY);
    const weeks = Math.ceil((end - first) / DAY / 7) + 1;
    const max = Math.max(1, ...Object.values(counts));
    const cells = [];
    for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
      const day = new Date(first.getTime() + (w * 7 + d) * DAY);
      if (day > end || day < start) continue;
      const v = counts[dayKey(day)] || 0;
      cells.push(h("rect", Object.assign({ key: w + "-" + d, x: 28 + (weeks - 1 - w) * 13, y: 14 + d * 13, width: 11, height: 11, rx: 2, fill: heat(v, max) },
        on(`${G.fmt.date(dayKey(day))}: ${v} O${v === 1 ? "" : "'s"}`))));
    }
    const monthLabels = [];
    for (let w = 0; w < weeks; w++) { const day = new Date(first.getTime() + w * 7 * DAY); if (day.getDate() <= 7) monthLabels.push(h("text", { key: "m" + w, x: 28 + (weeks - 1 - w) * 13, y: 9, className: "gu-in-axis" }, MON[day.getMonth()])); }
    return h("div", { className: "gu-in-chart gu-in-scroll" },
      h("svg", { width: 28 + weeks * 13, height: 14 + 7 * 13, className: "gu-in-cal" }, monthLabels,
        [0, 2, 4].map((d) => h("text", { key: d, x: 0, y: 23 + d * 13, className: "gu-in-axis" }, DOW[d])), cells), tipNode);
  }

  function DayHour(props) {
    const [on, tipNode] = useTip();
    const g = props.grid, max = Math.max(1, ...g.flat());
    return h("div", { className: "gu-in-chart gu-in-scroll" },
      h("svg", { width: 34 + 24 * 20, height: 16 + 7 * 20, className: "gu-in-cal" },
        [0, 3, 6, 9, 12, 15, 18, 21].map((hr) => h("text", { key: hr, x: 34 + hr * 20, y: 10, className: "gu-in-axis" }, hr)),
        DOW.map((dn, d) => h("text", { key: dn, x: 0, y: 30 + d * 20, className: "gu-in-axis" }, dn)),
        g.map((row, d) => row.map((v, hr) => h("rect", Object.assign({ key: d + "-" + hr, x: 34 + hr * 20, y: 16 + d * 20, width: 18, height: 18, rx: 3, fill: heat(v, max) },
          on(`${DOW[d]} ${hr}:00–${hr + 1}:00: ${v} O${v === 1 ? "" : "'s"}`)))))), tipNode);
  }

  function Gooning(props) {
    const { scenes, perfs, byPerf, os } = props.d;
    const [period, setPeriod] = React.useState("month");
    const watched = scenes.reduce((a, s) => a + (s.play_duration || 0), 0);
    const plays = scenes.reduce((a, s) => a + (s.play_count || 0), 0), oc = scenes.reduce((a, s) => a + (s.o_counter || 0), 0);
    // most played / O'd by tag, performer, ethnicity, country, orientation
    const add = (m, k, s) => { if (!k) return; const v = m.get(k) || { plays: 0, o: 0 }; v.plays += s.play_count || 0; v.o += s.o_counter || 0; m.set(k, v); };
    const [gender, setGender] = React.useState(() => G.readLS("goon-ui-stats-gender", "FEMALE"));
    React.useEffect(() => { G.writeLS("goon-ui-stats-gender", gender); }, [gender]);
    const oriOf = oriOfFn();
    const tagM = new Map(), perfM = new Map(), ethM = new Map(), ctyM = new Map(), oriM = new Map();
    scenes.forEach((s) => {
      s.tags.forEach((t) => add(tagM, t.id + "|" + t.name, s));
      const eth = new Set(), cty = new Set();
      s.performers.forEach((x) => { const p = byPerf.get(x.id); if (!p) return; if (!gender || p.gender === gender) add(perfM, p.id + "|" + p.name, s); if (p.ethnicity) eth.add(p.ethnicity); if (p.country) cty.add(countryName(p.country)); });
      eth.forEach((e) => add(ethM, e, s)); cty.forEach((c) => add(ctyM, c, s));
      add(oriM, oriOf(s), s);
    });
    const rank = (m, key, base) => Array.from(m.entries()).filter(([, v]) => v[key] > 0).sort((a, b) => b[1][key] - a[1][key])
      .map(([k, v]) => { const [id, name] = k.indexOf("|") > 0 ? k.split("|") : [null, k]; return [name, v[key], base && id ? base + id : null, v[key]]; });
    const pair = (title, m, base, extra) => h(Card, { title }, extra ? h("div", { className: "gu-in-form" }, extra) : null, h("div", { className: "gu-in-two" },
      h("div", null, h("div", { className: "gu-in-mini-h" }, "Played"), h(Top, { arrow: true, label: "Played", rows: rank(m, "plays", base) })),
      h("div", null, h("div", { className: "gu-in-mini-h" }, "O's"), h(Top, { arrow: true, label: "O's", rows: rank(m, "o", base) }))));

    // O history
    const counts = {};
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    os.forEach((d) => { const k = dayKey(d); counts[k] = (counts[k] || 0) + 1; grid[dowMon(d)][d.getHours()]++; });
    const days = Array.from(new Set(os.map((d) => startOfDay(d).getTime()))).sort((a, b) => a - b);
    // most O's in one day, and in one week (Monday to Sunday)
    let bestDay = null, bestDayN = 0;
    Object.keys(counts).forEach((k) => { if (counts[k] > bestDayN) { bestDayN = counts[k]; bestDay = k; } });
    const weeks = {};
    os.forEach((d) => { const k = dayKey(new Date(startOfDay(d).getTime() - dowMon(d) * DAY)); weeks[k] = (weeks[k] || 0) + 1; });
    let bestWeek = null, bestWeekN = 0;
    Object.keys(weeks).forEach((k) => { if (weeks[k] > bestWeekN) { bestWeekN = weeks[k]; bestWeek = k; } });
    const st = streaks(days);
    const periodItems = (() => {
      const now = new Date(), items = [];
      if (period === "week") {
        const thisMon = startOfDay(new Date(now.getTime() - dowMon(now) * DAY)).getTime();
        for (let i = 25; i >= 0; i--) { const s = thisMon - i * 7 * DAY; items.push({ s, e: s + 7 * DAY, label: G.fmt.date(dayKey(new Date(s))).replace(/,? \d{4}$/, ""), value: 0 }); }
      } else if (period === "month") {
        for (let i = 23; i >= 0; i--) { const m = new Date(now.getFullYear(), now.getMonth() - i, 1); items.push({ s: m.getTime(), e: new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime(), label: MON[m.getMonth()] + (m.getMonth() === 0 ? " " + String(m.getFullYear()).slice(2) : ""), value: 0 }); }
      } else {
        const y0 = os.length ? os[0].getFullYear() : now.getFullYear();
        for (let y = y0; y <= now.getFullYear(); y++) items.push({ s: new Date(y, 0, 1).getTime(), e: new Date(y + 1, 0, 1).getTime(), label: String(y), value: 0 });
      }
      os.forEach((d) => { const t = d.getTime(); const it = items.find((x) => t >= x.s && t < x.e); if (it) it.value++; });
      items.reverse();   // newest first: the current week / month / year on the left
      return items.map((x) => Object.assign(x, { tip: `${x.label}: ${x.value} O${x.value === 1 ? "" : "'s"}` }));
    })();
    // 30-day rolling average, last 180 days
    const trend = [];
    const today = startOfDay(new Date()).getTime();
    for (let i = 179; i >= 0; i--) {
      const t = today - i * DAY;
      let n = 0;
      for (let j = 0; j < 30; j++) n += counts[dayKey(new Date(t - j * DAY))] || 0;
      trend.push({ label: G.fmt.date(dayKey(new Date(t))), value: n / 30 });
    }
    const gaps = []; for (let i = 1; i < os.length; i++) gaps.push((os[i] - os[i - 1]) / DAY);
    const argmax = (arr) => arr.indexOf(Math.max(...arr));
    const byDow = grid.map((r) => r.reduce((a, b) => a + b, 0)), byHour = Array.from({ length: 24 }, (_, hr) => grid.reduce((a, r) => a + r[hr], 0));
    const byMonth = Array(12).fill(0); os.forEach((d) => byMonth[d.getMonth()]++);
    const longestRuns = st.runs.slice().sort((a, b) => b.len - a.len).slice(0, 8);
    const maxRun = Math.max(1, ...longestRuns.map((r) => r.len));

    return h("div", { className: "gu-in-grid" },
      h("div", { className: "gu-in-tiles gu-in-card--wide" },
        h(Tile, { value: G.fmt.hours(watched), label: "Watched" }), h(Tile, { value: plays.toLocaleString(), label: "Plays" }),
        h(Tile, { value: oc.toLocaleString(), label: "O's" }),
        h(Tile, { value: bestDayN, label: "Most in a day", sub: bestDay ? G.fmt.date(bestDay) : null }),
        h(Tile, { value: bestWeekN, label: "Most in a week", sub: bestWeek ? "week of " + G.fmt.date(bestWeek) : null }),
        h(Tile, { value: st.current + " d", label: "Current streak" }),
        h(Tile, { value: st.longest + " d", label: "Longest streak" }), h(Tile, { value: st.gap + " d", label: "Longest gap" })),
      pair("Tags", tagM, "/tags/"), pair("Performers", perfM, "/performers/", h(GenderPick, { value: gender, onChange: setGender })), pair("Ethnicities", ethM), pair("Countries", ctyM), pair("Orientations", oriM),
      h(Card, { title: "Averages" }, h(Facts, { rows: [
        ["Days between O's", gaps.length ? (gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(1) : "–"],
        ["Busiest day", os.length ? DOW[argmax(byDow)] : "–"],
        ["Busiest hour", os.length ? `${argmax(byHour)}:00–${argmax(byHour) + 1}:00` : "–"],
        ["Busiest month", os.length ? MON[argmax(byMonth)] : "–"],
        ["First O on record", os.length ? G.fmt.date(dayKey(os[0])) : "–"],
      ] })),
      h(Card, { title: "O's per day", sub: "last 12 months, newest first", wide: true }, os.length ? h(Calendar, { counts }) : h("div", { className: "gu-muted" }, "No O's with a date yet.")),
      h(Card, { title: "O's per " + period, sub: "newest first", wide: true },
        h("div", { className: "gu-tabs gu-in-subtabs" }, [["week", "Week"], ["month", "Month"], ["year", "Year"]].map(([k, l]) =>
          h("button", { key: k, type: "button", className: "gu-tab" + (period === k ? " gu-tab-on" : ""), onClick: () => setPeriod(k) }, l))),
        h(Bars, { items: periodItems, bw: period === "year" ? 40 : 22 })),
      h(Card, { title: "Day and hour", wide: true }, h(DayHour, { grid })),
      h(Card, { title: "30-day average", sub: "last 6 months", wide: true }, h(Line, { points: trend })),
      h(Card, { title: "Longest streaks", wide: true }, longestRuns.length ? h("div", { className: "gu-in-runs" }, longestRuns.map((r, i) => h("div", { key: i, className: "gu-in-run" },
        h("span", { className: "gu-in-run-d" }, `${G.fmt.date(dayKey(new Date(r.start)))} – ${G.fmt.date(dayKey(new Date(r.end)))}`),
        h("span", { className: "gu-in-run-bar", style: { width: (100 * r.len / maxRun) + "%" } }),
        h("span", { className: "gu-in-run-n" }, r.len + " day" + (r.len === 1 ? "" : "s"))))) : h("div", { className: "gu-muted" }, "No streaks yet.")));
  }

  // ----------------------------------------------------------------- Review --
  // rows: [name, href, thumbnail, sort value]. Sorted by the value, most first; the arrow flips it.
  // rows: [name, href, thumbnail, sort value, query text]. props.kind: the query type (scene,
  // performer, studio) - its whole-list window gets ticks and "Add to query".
  function List(props) {
    return h(Card, { title: props.title, sub: String(props.rows.length) }, h(ListBody, props));
  }
  function ListBody(props) {
    const [asc, setAsc] = React.useState(false);
    const sorted = props.rows.slice().sort((a, b) => (asc ? 1 : -1) * ((a[3] || 0) - (b[3] || 0)));
    useFull(sorted.length > 0, "", () => h(ListRows, { rows: sorted.slice(0, FULL_CAP), pics: props.pics, round: props.round, kind: props.kind, all: true }));
    return h(React.Fragment, null,
      props.rows.length > 1 ? h("div", { className: "gu-in-sort" }, h("span", { className: "gu-muted gu-in-sort-l" }, props.by), h(DirBtn, { asc, onChange: setAsc })) : null,
      props.rows.length ? h(ListRows, { rows: sorted.slice(0, 10), pics: props.pics, round: props.round })
        : h("div", { className: "gu-muted" }, "None - all done."));
  }
  function ListRows(props) {
    const pick = usePick();
    const sel = !!(props.all && props.kind);
    const item = (r) => h(React.Fragment, null,
      props.pics ? h("span", { className: "gu-in-thumb" + (props.round ? " gu-in-thumb--round" : "") }, r[2] ? h("img", { src: r[2], alt: "", loading: "lazy" }) : null) : null,
      h("span", null, r[0]));
    return h(React.Fragment, null,
      sel ? h(QueryBar, { kind: props.kind, pick, rows: props.rows.map((r) => ({ key: r[1], text: r[4] })) }) : null,
      h("ul", { className: "gu-in-list gu-in-list--pics" + (props.all ? " gu-in-list--all" : "") }, props.rows.map((r) => h("li", { key: r[1] },
        sel ? h("label", { className: "gu-in-sel" }, h("input", { type: "checkbox", checked: pick.sel.has(r[1]), onChange: () => pick.toggle(r[1]) })) : null,
        h(Link, { href: r[1] }, item(r))))));
  }
  const ORG_SORTS = [["u", "Not organized", (r) => r.u], ["o", "Organized", (r) => r.o], ["pct", "% organized", (r) => r.pct], ["n", "Scenes", (r) => r.o + r.u],
    ["plays", "Plays", (r) => r.p.plays || 0], ["oc", "O's", (r) => r.p.o_counter || 0], ["name", "Name", null]];
  function Review(props) {
    const { scenes, perfs, studios, tags, byPerf } = props.d;
    const qScene = (s) => G.sceneQueryText({ title: s.title, files: [s.f], performers: s.performers.map((x) => byPerf.get(x.id)).filter(Boolean) });
    const sn = (s) => [s.title || s.f.basename, "/scenes/" + s.id, s.paths && s.paths.screenshot, new Date(s.created_at).getTime(), qScene(s)];
    const noImg = (p) => !p || /default=true/.test(p);
    const pic = (x) => noImg(x.image_path) ? null : x.image_path;
    const org = new Map();
    scenes.forEach((s) => s.performers.forEach((x) => { const v = org.get(x.id) || { o: 0, u: 0 }; s.organized ? v.o++ : v.u++; org.set(x.id, v); }));
    const rows = Array.from(org.entries()).filter(([, v]) => v.u > 0).map(([id, v]) => ({ p: byPerf.get(id), o: v.o, u: v.u, pct: Math.round(100 * v.o / (v.o + v.u)) })).filter((r) => r.p);
    return h("div", { className: "gu-in-grid" },
      h(List, { pics: true, kind: "scene", title: "Scenes without performers", by: "Newest added", rows: scenes.filter((s) => !s.performers.length).map(sn) }),
      h(List, { pics: true, kind: "scene", title: "Scenes without tags", by: "Newest added", rows: scenes.filter((s) => !s.tags.length).map(sn) }),
      h(List, { pics: true, kind: "scene", title: "Scenes without a studio", by: "Newest added", rows: scenes.filter((s) => !s.studio).map(sn) }),
      h(List, { title: "Tags without an image", by: "Scenes", rows: tags.filter((t) => noImg(t.image_path)).map((t) => [t.name, "/tags/" + t.id, null, t.scene_count]) }),
      h(List, { kind: "studio", title: "Studios without an image", by: "Scenes", rows: studios.filter((t) => noImg(t.image_path)).map((t) => [t.name, "/studios/" + t.id, null, t.scene_count, t.name]) }),
      h(List, { kind: "performer", title: "Performers without a photo", by: "Scenes", round: true, rows: perfs.filter((p) => noImg(p.image_path)).map((p) => [p.name, "/performers/" + p.id, null, p.scene_count, p.name]) }),
      h(List, { pics: true, kind: "performer", title: "Performers without details", by: "Scenes", round: true, rows: perfs.filter((p) => !p.details).map((p) => [p.name, "/performers/" + p.id, pic(p), p.scene_count, p.name]) }),
      h(Card, { title: "Performers to organize", sub: String(rows.length), wide: true }, h(OrgBody, { rows, pic })));
  }
  function OrgBody(props) {
    const [sort, setSort] = React.useState(() => G.readLS("goon-ui-stats-org-sort", "u"));
    const [asc, setAsc] = React.useState(false);
    React.useEffect(() => { G.writeLS("goon-ui-stats-org-sort", sort); }, [sort]);
    const rows = props.rows.slice();
    const cur = ORG_SORTS.find((x) => x[0] === sort) || ORG_SORTS[0];
    rows.sort(cur[2] ? (a, b) => (asc ? 1 : -1) * (cur[2](a) - cur[2](b)) || b.u - a.u : (a, b) => (asc ? -1 : 1) * a.p.name.localeCompare(b.p.name));
    useFull(rows.length > 0, "", () => h(OrgTable, { rows: rows.slice(0, FULL_CAP), pic: props.pic, all: true }));
    return h(React.Fragment, null,
      h("div", { className: "gu-in-sort" },
        h("select", { className: "form-control gu-input", value: cur[0], "aria-label": "Sort by", onChange: (e) => setSort(e.target.value) },
          ORG_SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h(DirBtn, { asc, onChange: setAsc })),
      rows.length ? h(OrgTable, { rows: rows.slice(0, 10), pic: props.pic }) : h("div", { className: "gu-muted" }, "Every performer's scenes are organized."));
  }
  function OrgTable(props) {
    const pick = usePick();
    const sel = !!props.all, pic = props.pic;
    return h(React.Fragment, null,
      sel ? h(QueryBar, { kind: "performer", pick, rows: props.rows.map((r) => ({ key: r.p.id, text: r.p.name })) }) : null,
      h("div", { className: props.all ? "gu-in-table-all" : "" }, h("table", { className: "gu-in-table" },
        h("thead", null, h("tr", null, (sel ? [""] : []).concat(["Performer", "Organized", "Not organized", "%", "Plays", "O's", ""]).map((x, i) => h("th", { key: i }, x)))),
        h("tbody", null, props.rows.map((r) => h("tr", { key: r.p.id },
          sel ? h("td", null, h("input", { type: "checkbox", checked: pick.sel.has(r.p.id), onChange: () => pick.toggle(r.p.id) })) : null,
          h("td", null, h(Link, { href: "/performers/" + r.p.id, className: "gu-in-pname" },
            h("span", { className: "gu-in-thumb gu-in-thumb--round" }, pic(r.p) ? h("img", { src: r.p.image_path, alt: "", loading: "lazy" }) : null), r.p.name)),
          h("td", null, r.o), h("td", null, r.u),
          h("td", null, h("span", { className: "gu-in-pct" }, h("span", { style: { width: r.pct + "%" } })), " ", r.pct + "%"),
          h("td", null, r.p.plays || 0), h("td", null, r.p.o_counter || 0),
          h("td", null, h(Link, { href: "/cleanup/scenes/review?performer=" + r.p.id }, "Cleanup"))))))));
  }

  // ------------------------------------------------------------- Performers --
  const BODY = [["height_cm", "Height", "cm"], ["weight", "Weight", "kg"], ["bust", "Bust", "cm"], ["waist", "Waist", "cm"], ["hips", "Hips", "cm"]];
  const SHAPES = { "": "Any shape", hourglass: "Hourglass", pear: "Pear", apple: "Apple", straight: "Straight" };
  function shapeOf(p) {
    if (!p.bust || !p.waist || !p.hips) return null;
    if (p.waist / p.hips <= 0.75 && Math.abs(p.bust - p.hips) <= 0.06 * p.hips) return "hourglass";
    if (p.hips > p.bust * 1.06) return "pear";
    if (p.waist / p.hips > 0.85 && p.bust >= p.hips) return "apple";
    return "straight";
  }
  const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const pctile = (arr, v) => arr.length ? Math.round(100 * arr.filter((x) => x <= v).length / arr.length) : null;
  function dist(a, b, keys) {
    let n = 0, s = 0;
    keys.forEach(([k, scale]) => { if (a[k] != null && b[k] != null) { s += Math.pow((a[k] - b[k]) / scale, 2); n++; } });
    return n ? Math.sqrt(s / n) : Infinity;
  }
  const SCALES = [["height_cm", 8], ["weight", 6], ["bust", 6], ["waist", 5], ["hips", 6], ["cupN", 1.5]];

  function PerfRow(props) {
    const p = props.p;
    return h("li", { className: "gu-in-prow" }, props.i ? h("span", { className: "gu-in-top-i" }, props.i) : null, h(Link, { href: "/performers/" + p.id },
      h("img", { src: p.image_path, alt: "", loading: "lazy" }), h("span", null, p.name)),
      h("span", { className: "gu-muted" }, props.note || [p.height_cm && p.height_cm + " cm", p.measurements].filter(Boolean).join(" · ")));
  }
  // Filters shared by the Performers tab's sections: gender (Female to start), ethnicity, age.
  function useFilter(key, withAge) {
    const [f, setF] = React.useState(() => G.readLS("goon-ui-stats-" + key, { gender: "FEMALE", eth: "", ageMin: "", ageMax: "" }));
    React.useEffect(() => { G.writeLS("goon-ui-stats-" + key, f); }, [f]);
    const set = (k) => (v) => setF(Object.assign({}, f, { [k]: v }));
    const test = (p) => (!f.gender || p.gender === f.gender) && (!f.eth || p.ethnicity === f.eth)
      && (!withAge || ((num(f.ageMin) == null || (p.age != null && p.age >= num(f.ageMin))) && (num(f.ageMax) == null || (p.age != null && p.age <= num(f.ageMax)))));
    const bar = (perfs) => h(React.Fragment, null,
      h(GenderPick, { value: f.gender, onChange: set("gender") }), h(EthnicityPick, { perfs, value: f.eth, onChange: set("eth") }),
      withAge ? h("label", { className: "gu-in-field gu-in-field--inline" }, h("span", null, "Age"),
        h("span", { className: "gu-in-range" },
          h("input", { className: "form-control gu-input", placeholder: "from", value: f.ageMin, onChange: (e) => set("ageMin")(e.target.value) }),
          h("input", { className: "form-control gu-input", placeholder: "to", value: f.ageMax, onChange: (e) => set("ageMax")(e.target.value) }))) : null);
    return { test, bar };
  }
  // A performer list: its top 10, and the whole list from the card's title.
  function PList(props) {
    const rows = props.rows;
    useFull(rows.length > 0, props.label || "", () => h("ul", { className: "gu-in-plist gu-in-plist--all" }, rows.slice(0, FULL_CAP).map((r, i) =>
      h(PerfRow, { key: r.p.id, p: r.p, note: r.note, i: i + 1 }))));
    if (!rows.length) return h("div", { className: "gu-muted" }, props.empty || "No performers.");
    return h("ul", { className: "gu-in-plist" }, rows.slice(0, props.n || 10).map((r) =>
      h(PerfRow, { key: r.p.id, p: r.p, note: r.note })));
  }

  // ------------------------------------------------------------ body finder --
  // Each box takes a value ("closest first", within the proximity bar) or a range ("34-36":
  // inside it counts as a match). Units: inches / feet'inches / pounds, or cm / kg.
  const EMPTY_Q = { height_cm: "", weight: "", bust: "", waist: "", hips: "", cup: "", shape: "" };
  const IMPERIAL = (() => { try { return /^en-(US|LR|MM)$/i.test(navigator.language); } catch (e) { return true; } })();
  function toCm(k, v, imp) {   // one typed value -> cm / kg
    v = String(v).trim();
    if (!v) return null;
    if (k === "height_cm") {
      const ft = v.match(/^(\d+)\s*'\s*(\d+(?:\.\d+)?)?\s*"?$/);
      if (ft) return Math.round((Number(ft[1]) * 12 + Number(ft[2] || 0)) * 2.54);
      const n = Number(v); if (isNaN(n)) return null;
      return imp && n < 100 ? Math.round(n * 2.54) : n;
    }
    const n = Number(v); if (isNaN(n)) return null;
    if (k === "weight") return imp ? Math.round(n * 0.4536) : n;
    return imp || n < 60 ? Math.round(n * 2.54) : n;   // bust / waist / hips
  }
  // "34" -> {v: 86}; "34-36" -> {lo: 86, hi: 91, v: 89}
  function parseBox(k, text, imp) {
    const t = String(text || "").trim();
    if (!t) return null;
    if (k === "cup") {
      const r = t.toUpperCase().split(/\s*[-–]\s*/);
      const a = cupN(r[0]), b = r[1] != null ? cupN(r[1]) : null;
      if (a == null) return null;
      return b != null ? { lo: Math.min(a, b), hi: Math.max(a, b), v: (a + b) / 2 } : { v: a };
    }
    const parts = t.split(/\s*[-–]\s*(?=\d)/);
    const a = toCm(k, parts[0], imp), b = parts[1] != null ? toCm(k, parts[1], imp) : null;
    if (a == null) return null;
    return b != null ? { lo: Math.min(a, b), hi: Math.max(a, b), v: (a + b) / 2 } : { v: a };
  }
  const TOL = [0.3, 0.6, 1, 1.6, 2.5];
  function findBodies(perfs, q, tol, imp) {
    const want = {};
    [["height_cm", "height_cm"], ["weight", "weight"], ["bust", "bust"], ["waist", "waist"], ["hips", "hips"], ["cup", "cupN"]].forEach(([box, k]) => { const w = parseBox(box, q[box], imp); if (w) want[k] = w; });
    const keys = SCALES.filter(([k]) => want[k]);
    if (!keys.length && !q.shape) return { want, res: null };
    const res = perfs.map((p) => {
      let n = 0, sum = 0, ok = true;
      keys.forEach(([k, scale]) => {
        const w = want[k], x = p[k];
        if (x == null) { ok = false; return; }
        const d = w.lo != null ? (x < w.lo ? w.lo - x : x > w.hi ? x - w.hi : 0) : x - w.v;
        sum += Math.pow(d / scale, 2); n++;
      });
      return { p, d: ok ? (n ? Math.sqrt(sum / n) : 0) : Infinity };
    }).filter((r) => r.d <= TOL[tol] && (!q.shape || shapeOf(r.p) === q.shape)).sort((a, b) => a.d - b.d);
    return { want, res };
  }
  // A clear (✕) button at the end of a text box
  function ClearBox(props) {
    return h("span", { className: "gu-in-clearbox" + (props.wide ? " gu-in-clearbox--wide" : "") },
      h("input", { className: "form-control gu-input", value: props.value, placeholder: props.placeholder, onChange: (e) => props.onChange(e.target.value) }),
      props.value ? h("button", { type: "button", className: "gu-in-clear", title: "Clear", onClick: () => props.onChange("") }, "✕") : null);
  }

  function BodyFinder(props) {
    const fl = useFilter("finder", true);
    const perfs = props.perfs.filter(fl.test);
    const { q, setQ, imp, setImp } = props;
    const [tol, setTol] = React.useState(2);
    const { want, res } = findBodies(perfs, q, tol, imp);
    const field = (k, label, ph) => h("label", { key: k, className: "gu-in-field" }, h("span", null, label),
      h(ClearBox, { value: q[k], placeholder: ph, onChange: (v) => setQ(Object.assign({}, q, { [k]: v })) }));
    const any = Object.keys(q).some((k) => q[k]);
    const fig = { bust: want.bust && Math.round(want.bust.v), waist: want.waist && Math.round(want.waist.v), hips: want.hips && Math.round(want.hips.v) };
    const hcm = want.height_cm ? Math.round(want.height_cm.v) : null;
    const scale = hcm ? Math.max(0.8, Math.min(1.15, hcm / 168)) : 1;
    return h(Card, { title: "Body finder", wide: true },
      h("div", { className: "gu-in-form" }, fl.bar(props.perfs),
        h("label", { className: "gu-in-field gu-in-field--inline" }, h("span", null, "Units"),
          h("select", { className: "form-control gu-input", value: imp ? "in" : "cm", onChange: (e) => setImp(e.target.value === "in") },
            h("option", { value: "in" }, "in · ft'in · lb"), h("option", { value: "cm" }, "cm · kg")))),
      h("div", { className: "gu-in-finder" },
        G.body ? h("div", { className: "gu-in-finder-fig" }, h("div", { style: { transform: `scale(${scale})`, transformOrigin: "bottom center" } },
          h(G.body.Figure, { m: fig, heightCm: hcm, measure: true }))) : null,
        h("div", { className: "gu-in-finder-main" },
          h("div", { className: "gu-in-form" },
            field("height_cm", "Height", imp ? "5'6 or 5'4-5'8" : "168 or 160-170"), field("weight", "Weight", imp ? "lb" : "kg"),
            field("bust", "Bust", imp ? "34 or 34-36" : "86"), field("waist", "Waist", imp ? "25" : "64"), field("hips", "Hips", imp ? "36" : "91"),
            field("cup", "Cup", "C or C-DD"),
            h("label", { className: "gu-in-field" }, h("span", null, "Shape"), h("select", { className: "form-control gu-input", value: q.shape, onChange: (e) => setQ(Object.assign({}, q, { shape: e.target.value })) },
              Object.keys(SHAPES).map((k) => h("option", { key: k, value: k }, SHAPES[k])))),
            h("label", { className: "gu-in-field gu-in-field--wide" }, h("span", null, "Proximity: " + ["exact", "close", "near", "loose", "very loose"][tol]),
              h("input", { type: "range", min: 0, max: 4, step: 1, value: tol, onChange: (e) => setTol(Number(e.target.value)) })),
            any ? h("button", { type: "button", className: "btn btn-secondary btn-sm gu-in-clearall", onClick: () => setQ(EMPTY_Q) }, "Clear all") : null),
          h("div", { className: "gu-muted gu-in-hint" }, "Type a value (closest first) or a range like 34-36 (anything inside counts). The figure follows what you type; a range uses its middle."),
          res ? h(PList, { empty: "No performers match - loosen the proximity or widen a range.", rows: res.map((r) => ({ p: r.p,
            note: [r.p.height_cm && r.p.height_cm + " cm", r.p.weight && r.p.weight + " kg", r.p.measurements, r.p.bmi && "BMI " + r.p.bmi.toFixed(1)].filter(Boolean).join(" · ") })) }) : null,
          res && res.length > 10 ? h("div", { className: "gu-muted gu-in-hint" }, `Closest 10 of ${res.length} - the title shows them all.`) : null)));
  }
  const num = (v) => v === "" || v == null || isNaN(Number(v)) ? null : Number(v);

  const PLACES = ["arm", "wrist", "hand", "finger", "shoulder", "back", "lower back", "neck", "chest", "breast", "nipple", "rib", "stomach", "navel", "hip", "thigh", "leg", "ankle", "foot", "butt", "ear", "nose", "lip", "tongue", "eyebrow", "genital"];
  function MarkSearch(props) {
    const [text, setText] = React.useState(""), [place, setPlace] = React.useState(""), [kind, setKind] = React.useState("both");
    const t = text.trim().toLowerCase();
    const hit = (s) => { s = String(s || "").toLowerCase(); return s && (!t || s.indexOf(t) >= 0) && (!place || s.indexOf(place === "genital" ? "genit" : place) >= 0 || (place === "genital" && /clit|hood|labia|vagina|penis/.test(s))); };
    const res = t || place ? props.perfs.filter((p) => (kind !== "piercing" && hit(p.tattoos)) || (kind !== "tattoo" && hit(p.piercings))) : [];
    return h(Card, { title: "Tattoos and piercings" },
      h("div", { className: "gu-in-form" },
        h("label", { className: "gu-in-field gu-in-field--wide" }, h("span", null, "Text"), h(ClearBox, { wide: true, placeholder: "rose, script, stars…", value: text, onChange: setText })),
        h("label", { className: "gu-in-field" }, h("span", null, "Where"), h("select", { className: "form-control gu-input", value: place, onChange: (e) => setPlace(e.target.value) },
          h("option", { value: "" }, "Anywhere"), PLACES.map((x) => h("option", { key: x, value: x }, x[0].toUpperCase() + x.slice(1))))),
        h("label", { className: "gu-in-field" }, h("span", null, "Kind"), h("select", { className: "form-control gu-input", value: kind, onChange: (e) => setKind(e.target.value) },
          h("option", { value: "both" }, "Both"), h("option", { value: "tattoo" }, "Tattoos"), h("option", { value: "piercing" }, "Piercings")))),
      t || place ? h(PList, { empty: "No performers found.", rows: res.map((p) => ({ p,
        note: [p.tattoos && "Tattoos: " + p.tattoos, p.piercings && "Piercings: " + p.piercings].filter(Boolean).join(" · ") })) }) : null);
  }

  function Compare(props) {
    const perfs = props.perfs;
    // picking a performer fills the body finder with their numbers (in its units)
    const fill = (x) => {
      if (!props.fill) return;
      const imp = props.imp, r = (v) => v == null ? "" : String(Math.round(v));
      const ftin = (cm) => { const t = Math.round(cm / 2.54); return Math.floor(t / 12) + "'" + (t % 12); };
      props.fill({ height_cm: x.height_cm ? (imp ? ftin(x.height_cm) : r(x.height_cm)) : "", weight: x.weight ? r(imp ? x.weight / 0.4536 : x.weight) : "",
        bust: x.bust ? r(imp ? x.bust / 2.54 : x.bust) : "", waist: x.waist ? r(imp ? x.waist / 2.54 : x.waist) : "", hips: x.hips ? r(imp ? x.hips / 2.54 : x.hips) : "",
        cup: x.cup || "", shape: "" });
    };
    const [q, setQ] = React.useState(""), [id, setId] = React.useState(null);
    const p = id && perfs.find((x) => x.id === id);
    const favs = perfs.filter((x) => x.favorite);
    const matches = q.trim() && !p ? perfs.filter((x) => x.name.toLowerCase().indexOf(q.trim().toLowerCase()) >= 0).slice(0, 8) : [];
    const traits = BODY.concat([["cupN", "Cup", ""], ["age", "Age", "yrs"]]);
    // Works for you: each trait's average over performers, weighted by their O's
    const works = {};
    traits.forEach(([k]) => {
      let s = 0, w = 0;
      perfs.forEach((x) => { if (x[k] != null && x.o_counter) { s += x[k] * x.o_counter; w += x.o_counter; } });
      works[k] = w ? s / w : null;
    });
    const show = (k, v) => v == null ? "–" : k === "cupN" ? (CUPS[Math.round(v)] || "–") : Math.round(v);
    const like = p ? perfs.filter((x) => x.id !== p.id).map((x) => ({ x, d: dist(p, x, SCALES) })).filter((r) => isFinite(r.d)).sort((a, b) => a.d - b.d).slice(0, 5) : [];
    return h(Card, { title: "Library comparison", wide: true },
      h("div", { className: "gu-in-form" }, h("label", { className: "gu-in-field gu-in-field--wide" }, h("span", null, "Performer"),
        h(ClearBox, { wide: true, placeholder: "Type a name", value: p ? p.name : q, onChange: (v) => { setId(null); setQ(v); } }))),
      p ? h("div", { className: "gu-muted gu-in-hint" }, "Their numbers are filled into the body finder.") : null,
      matches.length ? h("ul", { className: "gu-in-pick" }, matches.map((x) => h("li", { key: x.id }, h("button", { type: "button", onClick: () => { setId(x.id); fill(x); } }, x.name)))) : null,
      p ? h("div", { className: "gu-in-two" },
        h("div", null, h("div", { className: "gu-in-mini-h" }, `Against your ${favs.length} favourite${favs.length === 1 ? "" : "s"}`),
          h("table", { className: "gu-in-table" }, h("thead", null, h("tr", null, ["", p.name, "Favourites (median)", "Percentile", "Works for you"].map((x, i) => h("th", { key: i }, x)))),
            h("tbody", null, traits.map(([k, label, unit]) => {
              const vals = favs.map((x) => x[k]).filter((v) => v != null);
              const pc = p[k] != null ? pctile(vals, p[k]) : null;
              return h("tr", { key: k }, h("td", null, label), h("td", null, show(k, p[k]), p[k] != null && unit ? " " + unit : ""),
                h("td", null, show(k, med(vals))), h("td", null, pc == null ? "–" : pc + "th"), h("td", null, show(k, works[k])));
            }))),
          h("div", { className: "gu-muted gu-in-hint" }, "Works for you: the average of each trait over all performers, weighted by your O's with them.")),
        h("div", null, h("div", { className: "gu-in-mini-h" }, "Built like them"), like.length ? h("ul", { className: "gu-in-plist" }, like.map((r) => h(PerfRow, { key: r.x.id, p: r.x }))) : h("div", { className: "gu-muted" }, "Not enough body data."))) : null);
  }

  // Averages, spread and range of each body measurement.
  function BodyStats(props) {
    const fl = useFilter("body", false);
    const perfs = props.perfs.filter(fl.test);
    const stat = (k) => { const v = perfs.map((p) => p[k]).filter((x) => x != null).sort((a, b) => a - b); if (!v.length) return null;
      const avg = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - avg) * (b - avg), 0) / v.length);
      return { n: v.length, avg, sd, min: v[0], max: v[v.length - 1], med: v[Math.floor(v.length / 2)] }; };
    const S = {}; ["height_cm", "weight", "bust", "waist", "hips", "cupN", "bmi", "age"].forEach((k) => { S[k] = stat(k); });
    const r = (x) => x == null ? null : Math.round(x);
    const line = (k, unit, label) => { const x = S[k]; if (!x) return [label, null];
      return [label, h("span", null, h("strong", null, (k === "bmi" ? x.avg.toFixed(1) : r(x.avg)) + (unit ? " " + unit : "")),
        h("span", { className: "gu-muted" }, ` ± ${x.sd.toFixed(1)} · ${k === "bmi" ? x.min.toFixed(1) : r(x.min)}–${k === "bmi" ? x.max.toFixed(1) : r(x.max)} · ${x.n} known`))]; };
    const nat = perfs.filter((p) => p.nat === "Natural").length, enh = perfs.filter((p) => p.nat === "Enhanced").length;
    const tat = perfs.filter((p) => p.tattoos && !/^(none|no)$/i.test(p.tattoos)).length;
    const known = perfs.filter((p) => p.tattoos != null && p.tattoos !== "").length;
    return h(Card, { title: "Body stats", sub: `${perfs.length} performers`, wide: true },
      h("div", { className: "gu-in-form" }, fl.bar(props.perfs)),
      h("div", null,
        h("div", null,
          h(Facts, { rows: [
            line("height_cm", "cm", "Height"), line("weight", "kg", "Weight"),
            line("bust", "cm", "Bust"), line("waist", "cm", "Waist"), line("hips", "cm", "Hips"),
            ["Cup", S.cupN ? h("span", null, h("strong", null, CUPS[Math.round(S.cupN.avg)]), h("span", { className: "gu-muted" }, ` · ${CUPS[S.cupN.min]}–${CUPS[S.cupN.max]} · ${S.cupN.n} known`)) : null],
            line("bmi", "", "BMI"), line("age", "yrs", "Age"),
            ["Natural / enhanced", `${nat} / ${enh}`], ["Tattooed / not", `${tat} / ${Math.max(0, known - tat)}`],
          ] }),
          h("div", { className: "gu-muted gu-in-hint" }, "Average ± spread · smallest–biggest · how many have it filled in."))));
  }

  // Count of things in a tattoo / piercing description ("rose on hip, stars on wrist" = 2)
  const marks = (t) => { t = String(t || "").trim(); if (!t || /^(none|no|n\/a|-)$/i.test(t)) return 0; return t.split(/\s*(?:[,;\/|]|\band\b|\n)\s*/i).filter(Boolean).length; };
  const EXTREMES = [["height_cm", "Height", (p) => p.height_cm, (p) => p.height_cm + " cm"], ["weight", "Weight", (p) => p.weight, (p) => p.weight + " kg"],
    ["bust", "Bust", (p) => p.bust, (p) => p.bust + " cm"], ["waist", "Waist", (p) => p.waist, (p) => p.waist + " cm"], ["hips", "Hips", (p) => p.hips, (p) => p.hips + " cm"],
    ["cupN", "Cup", (p) => p.cupN, (p) => p.cup], ["bmi", "BMI", (p) => p.bmi, (p) => p.bmi.toFixed(1)], ["whr", "Waist:hip", (p) => p.whr, (p) => p.whr.toFixed(2)],
    ["age", "Age", (p) => p.age, (p) => p.age + " yrs"],
    ["tattoos", "Tattoos", (p) => p.tattoos ? marks(p.tattoos) : null, (p) => marks(p.tattoos) + " · " + p.tattoos],
    ["piercings", "Piercings", (p) => p.piercings ? marks(p.piercings) : null, (p) => marks(p.piercings) + " · " + p.piercings],
    ["scenes", "Scenes", (p) => p.scene_count, (p) => p.scene_count + " scenes"], ["o", "O's", (p) => p.o_counter || 0, (p) => (p.o_counter || 0) + " O's"],
    ["plays", "Plays", (p) => p.plays, (p) => p.plays + " plays"]];
  function Extremes(props) {
    const fl = useFilter("extremes", true);
    const perfs = props.perfs.filter(fl.test);
    const [pick, setPick] = React.useState(() => G.readLS("goon-ui-stats-extreme", "height_cm"));
    const [asc, setAsc] = React.useState(false);
    React.useEffect(() => { G.writeLS("goon-ui-stats-extreme", pick); }, [pick]);
    const cur = EXTREMES.find((x) => x[0] === pick) || EXTREMES[0];
    const rows = perfs.filter((p) => cur[2](p) != null).sort((a, b) => (asc ? 1 : -1) * (cur[2](a) - cur[2](b)));
    return h(Card, { title: "Biggest and smallest", wide: true },
      h("div", { className: "gu-in-form" }, fl.bar(props.perfs)),
      h("div", { className: "gu-tabs gu-in-subtabs" }, EXTREMES.map(([k, l]) => h("button", { key: k, type: "button", className: "gu-tab" + (pick === k ? " gu-tab-on" : ""), onClick: () => setPick(k) }, l))),
      h("div", { className: "gu-in-sort" }, h(DirBtn, { asc, onChange: setAsc })),
      h(PList, { key: pick + asc, rows: rows.map((p) => ({ p, note: cur[3](p) })) }));
  }

  function Performers(props) {
    const perfs = props.d.perfs;
    const [q, setQ] = React.useState(EMPTY_Q);
    const [imp, setImpS] = React.useState(() => G.readLS("goon-ui-stats-units", IMPERIAL ? "in" : "cm") === "in");
    const setImp = (v) => { setImpS(v); G.writeLS("goon-ui-stats-units", v ? "in" : "cm"); setQ(EMPTY_Q); };
    return h("div", { className: "gu-in-grid" }, h(Extremes, { perfs }), h(BodyFinder, { perfs, q, setQ, imp, setImp }), h(MarkSearch, { perfs }),
      h(Compare, { perfs, imp, fill: (v) => { setQ(v); } }), h(BodyStats, { perfs }));
  }

  // ------------------------------------------------------------------- page --
  function Insights() {
    const fromUrl = new URLSearchParams(location.search).get("tab");
    const [tab, setTab] = React.useState(TABS.some((t) => t[0] === fromUrl) ? fromUrl : (G.readLS(LS_TAB, "library") || "library"));
    const [d, setD] = React.useState(null), [err, setErr] = React.useState(null);
    const [at, setAt] = React.useState(null), [busy, setBusy] = React.useState(true);
    const [, tick] = React.useState(0);
    const run = (force) => {
      setBusy(true); setErr(null);
      refresh(force).then((r) => { setD(prepare(copy(r.raw))); setAt(r.at); })
        .catch((e) => setErr(e.message)).finally(() => setBusy(false));
    };
    React.useEffect(() => {
      let ok = true;
      cacheGet().then((c) => { if (ok && c && c.raw) { setD((cur) => cur || prepare(copy(c.raw))); setAt((cur) => cur || c.at); } });
      run(false);
      const t = setInterval(() => tick((n) => n + 1), 30000);
      return () => { ok = false; clearInterval(t); };
    }, []);
    React.useEffect(() => { G.writeLS(LS_TAB, tab); }, [tab]);
    const ago = at ? Math.round((Date.now() - at) / 60000) : null;
    const status = busy ? (d ? "Updating…" : "") : ago == null ? "" : ago < 1 ? "Up to date" : `Updated ${ago < 60 ? ago + " min" : Math.round(ago / 60) + " h"} ago`;
    const Body = { library: Library, gooning: Gooning, review: Review, performers: Performers }[tab] || Library;
    return h("div", { className: "gu-in" },
      h("div", { className: "gu-in-head" }, h("h2", null, "Stats"),
        h("div", { className: "gu-in-status" }, h("span", { className: "gu-muted" }, status),
          h("button", { type: "button", className: "btn btn-secondary btn-sm", disabled: busy, title: "Read the library again", onClick: () => run(true) }, "Refresh"))),
      h("div", { className: "gu-tabs" }, TABS.map(([k, l]) => h("button", { key: k, type: "button", className: "gu-tab" + (tab === k ? " gu-tab-on" : ""), onClick: () => setTab(k) }, l))),
      err && !d ? h("div", { className: "gu-muted gu-in-loading" }, "Couldn't read the library: " + err)
        : !d ? h("div", { className: "gu-muted gu-in-loading" }, "Reading the library…")
          : h(Fresh.Provider, { value: () => { if (!busy) run(true); } }, h(Body, { d })));
  }
  api.register.route("/goonstats", Insights);
  api.register.route("/insights", Insights);
})();
