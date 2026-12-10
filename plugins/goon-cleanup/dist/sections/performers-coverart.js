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
 * Classes start with cu-perf-cov-.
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

  // ------------------------------------------------------ name matching --
  // "Jane-Doe " / "jane doe" / "Jané Doe" -> "janedoe"
  const flat = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 3;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // same once case, spaces and punctuation are ignored; or one typo (two for long names)
  function close(a, b) {
    const x = flat(a), y = flat(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const n = Math.min(x.length, y.length);
    const d = n >= 4 ? lev(x, y) : 9;
    return (n >= 8 && d <= 2) || (n >= 4 && d <= 1);
  }
  const aliasList = (v) => (Array.isArray(v) ? v : String(v || "").split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean);
  // -> "linked" | "name" | "alias" | null
  function matchWhy(names, r, src, stashIds) {
    if (src.kind === "box" && r.remote_site_id && stashIds.some((s) => s.endpoint === src.endpoint && s.stash_id === r.remote_site_id)) return "linked";
    if (close(names[0], r.name)) return "name";
    const theirs = [r.name].concat(aliasList(r.aliases));
    if (names.some((n) => theirs.some((t) => close(n, t)))) return "alias";
    return null;
  }

  // ---------------------------------------------------- saving / undo --

  const blobToData = (blob) => new Promise((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(fr.result);
    fr.onerror = () => bad(new Error("Couldn't read the image"));
    fr.readAsDataURL(blob);
  });

  P.coverIds = async () => new Set((await window.Cleanup.op("performers.cover_ids", {})) || []);
  P.coverList = async (id) => (await window.Cleanup.op("performers.cover_list", { id })) || [];
  P.coverDelete = (id, file) => window.Cleanup.op("performers.cover_delete", { id, file });
  P.coverClear = (id) => window.Cleanup.op("performers.cover_clear", { id });

  // pick = { url (web address or data:), source (text for the log / history) }
  // -> { performer (fresh), warn }
  P.setCover = async function setCover(p, pick) {
    const C = window.Cleanup;
    // 1. keep the current image first - if that fails, nothing changes
    if (p.hasImage && p.imagePath) {
      let cur = { source: "" };
      try { cur = await C.op("performers.cover_current", { id: p.id }); } catch (e) { /* unknown source */ }
      const r = await fetch(p.imagePath, { credentials: "include" });
      if (!r.ok) throw new Error(`Couldn't read the current image (HTTP ${r.status}), nothing was changed.`);
      const data = await blobToData(await r.blob());
      await C.op("performers.cover_keep", { id: p.id, data, source: cur.source || "" });
    }
    // 2. set the new one (Stash downloads a web address itself)
    await C.gql("mutation($i: PerformerUpdateInput!) { performerUpdate(input: $i) { id } }", { i: { id: p.id, image: pick.url } });
    const warns = [];
    try { await C.op("performers.cover_current", { id: p.id, source: pick.source.replace(/^(Undo|Previously used): /, "") }); } catch (e) { warns.push("Couldn't note where the image came from."); }
    if (!(await P.log(`COVER   "${p.name}" (id ${p.id}): ${pick.source}`))) warns.push("Couldn't write the log file.");
    return { performer: await P.getPerformer(p.id), warn: warns.join(" ") };
  };

  // -> pick for the last saved image, or null
  P.coverUndoPick = async function coverUndoPick(p) {
    const l = await P.coverList(p.id);
    if (!l.length) return null;
    return { url: l[0].data, source: "Undo: " + (l[0].source || `earlier image (${fmtStamp(l[0].saved)})`), undo: true };
  };
  const fmtStamp = (s) => (/^\d{8}-\d{6}/.test(s || "") ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(9, 11)}:${s.slice(11, 13)}` : s || "");

  // ----------------------------------------------------------- pieces --

  // an image tile: picture + source + size; click = pick
  // minHeight: hide it once loaded if it's smaller (web thumbnails)
  function Tile({ url, label, onPick, onRemove, title, minHeight, onHidden }) {
    const { useState } = window.Cleanup.React;
    const [dims, setDims] = useState(null);
    const [bad, setBad] = useState(false);
    if (bad) return null;
    const loaded = (e) => {
      const t = e.target;
      if (minHeight && t.naturalHeight < minHeight) { setBad(true); if (onHidden) onHidden(url); return; }
      setDims(`${t.naturalWidth}×${t.naturalHeight}`);
    };
    return h("div", { className: "cu-perf-cov-tile", title: title || label },
      h("button", { type: "button", className: "cu-perf-cov-tilepick", onClick: () => onPick(dims) },
        h("img", { src: url, alt: "", referrerPolicy: "no-referrer", loading: "lazy",
          onLoad: loaded, onError: () => { setBad(true); if (onHidden) onHidden(url); } }),
        h("div", { className: "cu-perf-cov-tilecap" }, h("span", null, label), h("span", { className: "cu-perf-cov-dim" }, dims || ""))),
      onRemove ? h("button", { type: "button", className: "cu-perf-cov-x", title: "Remove this saved image", onClick: onRemove }, "✕") : null);
  }

  // old next to new, Save / Cancel
  function Confirm({ p, pick, onCancel, onSaved }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [dims, setDims] = useState({});
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !busy) onCancel(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [busy, onCancel]);
    async function save() {
      setBusy(true); setErr(null);
      try { const r = await P.setCover(p, pick); onSaved(r.performer, r.warn, pick); }
      catch (e) { setErr(e.message); setBusy(false); }
    }
    const side = (label, src, k) => h("div", { className: "cu-perf-cov-cside" },
      h("div", { className: "cu-perf-cov-clabel" }, label, dims[k] ? h("span", { className: "cu-perf-cov-dim" }, " " + dims[k]) : null),
      src ? h("img", { src, alt: "", referrerPolicy: "no-referrer",
        onLoad: (e) => { const t = e.target; setDims((d) => Object.assign({}, d, { [k]: `${t.naturalWidth}×${t.naturalHeight}` })); } })
        : h("div", { className: "cu-perf-cov-cnone" }, "No image"));
    return h("div", { className: "cu-perf-cov-back", onClick: () => { if (!busy) onCancel(); } },
      h("div", { className: "cu-perf-cov-cbox", onClick: (e) => e.stopPropagation() },
        h("h5", null, pick.undo ? `Undo: put the earlier image back on ${p.name}?` : `New image for ${p.name}?`),
        h("div", { className: "cu-perf-cov-cpair" },
          side("Current", p.hasImage ? p.imagePath : null, "cur"),
          h("div", { className: "cu-perf-cov-arrow" }, "→"),
          side("New", pick.url, "new")),
        h("div", { className: "cu-perf-cov-csrc" }, pick.source.length > 140 ? pick.source.slice(0, 140) + "…" : pick.source),
        p.hasImage ? h("div", { className: "cu-perf-muted cu-perf-small" }, "The current image is kept for Undo and Previously used.") : null,
        err ? h("div", { className: "cu-perf-err mt-2" }, err) : null,
        h("div", { className: "cu-perf-cov-cfoot" },
          h("button", { type: "button", className: "btn btn-secondary", disabled: busy, onClick: onCancel }, "Cancel"),
          h("button", { type: "button", className: "btn btn-primary", disabled: busy, onClick: save }, busy ? "Saving…" : "Save"))));
  }

  // --------------------------------------------------------- Modify --

  function shortUrl(u) {
    if (/^data:/.test(u)) return "uploaded file";
    try { return new URL(u).host; } catch (e) { return u; }
  }

  P.CoverModify = function CoverModify({ p, onBack, onSaved }) {
    const C = window.Cleanup;
    const { useState, useEffect, useRef } = C.React;
    const [query, setQuery] = useState(p.name);
    const [runQuery, setRunQuery] = useState(p.name);
    const [sources, setSources] = useState(null);        // [{ src, status, error, matches: [{r, why}], near: [r], loaded: {key: true} }]
    const [images, setImages] = useState([]);           // [{ url, src, entry }]
    const [paste, setPaste] = useState("");
    const [pick, setPick] = useState(null);
    const [history, setHistory] = useState(null);
    const [cfg, setCfg] = useState(null);           // plugin settings (SearXNG server etc.)
    const [web, setWeb] = useState(null);           // null = not asked | { status, images, error, skipped }
    const [webHidden, setWebHidden] = useState({}); // web images hidden in the page (too small / won't load)
    const webRun = useRef(0);
    const [clearAsk, setClearAsk] = useState(false);
    const [histErr, setHistErr] = useState(null);
    const run = useRef(0);
    const fileRef = useRef(null);

    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !pick) onBack(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [pick, onBack]);

    useEffect(() => {
      let alive = true;
      P.coverList(p.id).then((l) => { if (alive) setHistory(l); }).catch((e) => { if (alive) { setHistory([]); setHistErr(e.message); } });
      return () => { alive = false; };
    }, [p.id]);

    function addImages(src, r, urls) {
      setImages((cur) => {
        const seen = new Set(cur.map((x) => x.url));
        const add = [];
        for (const u of urls || []) if (u && !seen.has(u)) { seen.add(u); add.push({ url: u, src: src.name, entry: r.name }); }
        return add.length ? cur.concat(add) : cur;
      });
    }
    const patch = (i, ch) => setSources((l) => l && l.map((s, j) => (j === i ? Object.assign({}, s, typeof ch === "function" ? ch(s) : ch) : s)));

    // search every source; each fills in as it answers
    useEffect(() => {
      const me = ++run.current;
      setImages([]); setSources(null);
      (async () => {
        let cur = { stash_ids: [] };
        try { cur = await P.fillCurrent(p.id); } catch (e) { /* no stash ids */ }
        const srcs = await P.fillSources();
        if (me !== run.current) return;
        setSources(srcs.map((src) => ({ src, status: "loading", matches: [], near: [], loaded: {} })));
        const names = [runQuery, p.name].concat(p.aliases);
        srcs.forEach(async (src, i) => {
          try {
            const res = await P.fillSearch(src, runQuery);
            if (me !== run.current) return;
            let hits = res.map((r) => ({ r, why: matchWhy(names, r, src, cur.stash_ids || []) })).filter((x) => x.why);
            if (hits.some((x) => x.why === "linked")) hits = hits.filter((x) => x.why === "linked");
            hits = hits.slice(0, 3);
            patch(i, { status: hits.length ? "loading" : "done", matches: hits, near: hits.length ? [] : res.slice(0, 12) });
            for (const x of hits) {
              const full = await P.fillFull(src, x.r);
              if (me !== run.current) return;
              addImages(src, full, full.images);
            }
            patch(i, { status: "done" });
          } catch (e) {
            if (me === run.current) patch(i, { status: "error", error: e.message });
          }
        });
      })().catch(() => { if (me === run.current) setSources([]); });
    }, [p.id, runQuery]);

    useEffect(() => { C.getSettings().then(setCfg).catch(() => setCfg(Object.assign({}, C.SETTINGS_DEFAULTS))); }, []);

    // Web (SearXNG): only when the Web chip is clicked; a new search re-runs it if it was loaded
    async function loadWeb() {
      if (!cfg) return;
      if (!cfg.searxngUrl) { C.navigate(C.BASE + "/settings"); return; }
      const me = ++webRun.current;
      setWeb({ status: "loading", images: [] }); setWebHidden({});
      try {
        const r = await C.op("web.search", { url: cfg.searxngUrl, query: `${runQuery} ${cfg.webSearchWords}`.trim(),
          count: cfg.webResults, min_height: cfg.webMinHeight, gifs: "false" });
        if (me === webRun.current) setWeb({ status: "done", images: r.images || [], skipped: r.skipped || 0 });
      } catch (e) { if (me === webRun.current) setWeb({ status: "error", images: [], error: e.message }); }
    }
    useEffect(() => { if (web) loadWeb(); }, [runQuery]);   // eslint-disable-line

    async function loadNear(i, s, r, k) {
      patch(i, (x) => ({ loaded: Object.assign({}, x.loaded, { [k]: "loading" }) }));
      const me = run.current;
      try {
        const full = await P.fillFull(s.src, r);
        if (me !== run.current) return;
        addImages(s.src, full, full.images);
        patch(i, (x) => ({ loaded: Object.assign({}, x.loaded, { [k]: (full.images || []).length ? "done" : "empty" }) }));
      } catch (e) { patch(i, (x) => ({ loaded: Object.assign({}, x.loaded, { [k]: "empty" }) })); }
    }

    function upload(e) {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      blobToData(f).then((data) => setPick({ url: data, source: `Uploaded file: ${f.name}` })).catch(() => {});
    }
    function usePaste() {
      const u = paste.trim();
      if (!/^https?:\/\//i.test(u)) return;
      setPick({ url: u, source: `URL: ${u}` });
    }
    async function removeHist(file) {
      setHistErr(null);
      try { await P.coverDelete(p.id, file); setHistory((l) => l.filter((x) => x.file !== file)); P.log(`COVER-  "${p.name}" (id ${p.id}): removed saved image ${file}`); }
      catch (e) { setHistErr(e.message); }
    }
    async function clearHist() {
      setHistErr(null); setClearAsk(false);
      try { await P.coverClear(p.id); setHistory([]); P.log(`COVER-  "${p.name}" (id ${p.id}): cleared all saved images`); }
      catch (e) { setHistErr(e.message); }
    }

    const WHY = { linked: "linked", name: "match", alias: "alias match" };
    const webQuery = `${runQuery} ${cfg ? cfg.webSearchWords : ""}`.trim();
    const webShown = web ? web.images.filter((x) => !webHidden[x.url]) : [];
    const webChip = h("button", { key: "web", type: "button", disabled: !cfg || (web && web.status === "loading"),
      className: "cu-perf-cov-src cu-perf-cov-webchip cu-perf-cov-src-" + (!web ? "idle" : web.status === "error" ? "err" : web.status === "loading" ? "wait" : webShown.length ? "ok" : "near"),
      title: cfg && !cfg.searxngUrl ? "Set up your SearXNG server in Cleanup's Settings" : web && web.error ? web.error
        : `Search the web for "${webQuery}"`,
      onClick: loadWeb },
      "Web ", !cfg ? "" : !cfg.searxngUrl ? "· set up in ⚙" : !web ? "· load" : web.status === "loading" ? "…"
        : web.status === "error" ? "failed" : `✓ ${webShown.length}`);
    const status = sources == null ? h("span", { className: "cu-perf-muted" }, "Finding your stash-boxes…")
      : !sources.length ? h("span", { className: "cu-perf-muted" }, "No stash-boxes are set up in Stash (Settings > Metadata Providers).")
        : sources.map((s) => h("span", { key: s.src.name, className: "cu-perf-cov-src cu-perf-cov-src-" + (s.status === "error" ? "err" : s.matches.length ? "ok" : s.status === "loading" ? "wait" : "near"),
          title: s.error || (s.matches.length ? s.matches.map((m) => `${m.r.name} (${WHY[m.why]})`).join(", ") : "") },
          s.src.name, " ", s.status === "loading" ? "…" : s.status === "error" ? "failed" : s.matches.length
            ? "✓ " + images.filter((x) => x.src === s.src.name).length : s.near.length ? `no match · ${s.near.length} near` : "nothing found"));

    const nearSources = (sources || []).map((s, i) => [s, i]).filter(([s]) => s.status !== "error" && !s.matches.length && s.near.length);

    return h("div", { className: "cu-perf-cov-modify" },
      h("div", { className: "cu-perf-cov-mhead" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onBack }, "← Back"),
        p.hasImage ? h("img", { className: "cu-perf-cov-mcur", src: p.imagePath, alt: "" }) : h("div", { className: "cu-perf-cov-mcur cu-perf-nothumb" }, "–"),
        h("div", null,
          h("h4", { className: "m-0" }, p.name),
          h("div", { className: "cu-perf-muted cu-perf-small" }, plural(p.scenes, "scene") + (p.disambiguation ? ` · ${p.disambiguation}` : "")
            + (p.aliases.length ? ` · aka ${p.aliases.slice(0, 4).join(", ")}${p.aliases.length > 4 ? "…" : ""}` : "")))),

      h("div", { className: "cu-perf-cov-tools" },
        h("form", { className: "cu-perf-cov-tool", onSubmit: (e) => { e.preventDefault(); if (query.trim()) setRunQuery(query.trim()); } },
          h("input", { className: "form-control form-control-sm", value: query, placeholder: "Search name…", onChange: (e) => setQuery(e.target.value) }),
          h("button", { type: "submit", className: "btn btn-sm btn-primary" }, "Search")),
        h("form", { className: "cu-perf-cov-tool", onSubmit: (e) => { e.preventDefault(); usePaste(); } },
          h("input", { className: "form-control form-control-sm", value: paste, placeholder: "Paste image URL…", onChange: (e) => setPaste(e.target.value) }),
          h("button", { type: "submit", className: "btn btn-sm btn-secondary", disabled: !/^https?:\/\//i.test(paste.trim()) }, "Use URL")),
        h("div", { className: "cu-perf-cov-tool cu-perf-cov-toolfile" },
          h("input", { type: "file", accept: "image/*", ref: fileRef, style: { display: "none" }, onChange: upload }),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => fileRef.current && fileRef.current.click() }, "Upload file…"))),

      h("div", { className: "cu-perf-cov-status" }, webChip, status),

      h("div", { className: "cu-perf-cov-grid cu-perf-cov-imgs" },
        images.map((x) => h(Tile, { key: x.url, url: x.url, label: x.src, title: `${x.src}: ${x.entry}`,
          onPick: () => setPick({ url: x.url, source: `${x.src} (${x.entry}): ${x.url}` }) }))),
      sources && sources.length && !images.length && sources.every((s) => s.status !== "loading")
        ? h("div", { className: "cu-perf-muted mt-2" }, "No images yet. Pick one of the near results below, or search for another name.") : null,

      web ? h("div", { className: "cu-perf-cov-web" },
        h("h5", null, "Web", h("span", { className: "cu-perf-muted cu-perf-small" },
          web.status === "loading" ? " searching…" : web.status === "error" ? "" : ` · "${webQuery}" · ${webShown.length} shown`
            + (web.skipped + Object.keys(webHidden).length ? `, ${web.skipped + Object.keys(webHidden).length} too small or blocked` : ""))),
        web.status === "error" ? h("div", { className: "cu-perf-err" }, web.error) : null,
        h("div", { className: "cu-perf-cov-grid" }, web.images.map((x) => h(Tile, { key: x.url, url: x.url, minHeight: cfg.webMinHeight,
          label: shortUrl(x.page || x.url), title: `${x.title || ""}\n${x.page || x.url}`,
          onHidden: (u) => setWebHidden((m) => (m[u] ? m : Object.assign({}, m, { [u]: true }))),
          onPick: () => setPick({ url: x.url, source: `Web (${shortUrl(x.page || x.url)}): ${x.url}` }) }))),
        web.status === "done" && !webShown.length ? h("div", { className: "cu-perf-muted" }, "No web images big enough. Try another search name, or lower the minimum height in ⚙ Settings.") : null) : null,

      nearSources.length ? h("div", { className: "cu-perf-cov-near" },
        h("h5", null, "Near results"),
        nearSources.map(([s, i]) => h("div", { key: s.src.name, className: "cu-perf-cov-nearsrc" },
          h("div", { className: "cu-perf-cov-nearname" }, s.src.name),
          h("div", { className: "cu-perf-cov-nearrow" }, s.near.map((r, k) => {
            const st = s.loaded[k];
            const img = (r.images || [])[0];
            const yr = (r.birthdate || "").slice(0, 4);
            return h("button", { key: k, type: "button", className: "cu-perf-cov-nearcard" + (st ? " active" : ""), disabled: !!st,
              onClick: () => loadNear(i, s, r, k) },
              img ? h("img", { src: img, alt: "", referrerPolicy: "no-referrer", loading: "lazy" }) : h("div", { className: "cu-perf-noimg" }, "no image"),
              h("div", { className: "cu-perf-cov-nearinfo" },
                h("strong", null, r.name),
                r.disambiguation ? h("div", null, r.disambiguation) : null,
                h("div", { className: "cu-perf-muted" }, [yr, r.country ? P.countryName(r.country) : ""].filter(Boolean).join(" · ")),
                st ? h("div", { className: "cu-perf-muted" }, st === "loading" ? "loading…" : st === "empty" ? "no images" : "added above") : null));
          }))))) : null,

      h("div", { className: "cu-perf-cov-hist" },
        h("div", { className: "cu-perf-cov-histhead" },
          h("h5", null, "Previously used"),
          history && history.length ? (clearAsk
            ? h("span", null, "Delete all saved images? ",
              h("button", { type: "button", className: "btn btn-sm btn-danger", onClick: clearHist }, "Clear all"), " ",
              h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setClearAsk(false) }, "Cancel"))
            : h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", onClick: () => setClearAsk(true) }, "Clear all")) : null),
        histErr ? h("div", { className: "cu-perf-err" }, histErr) : null,
        history == null ? h("div", { className: "cu-perf-muted" }, "Loading…")
          : !history.length ? h("div", { className: "cu-perf-muted cu-perf-small" }, "None yet. When you replace this performer's image, the old one is kept here.")
            : h("div", { className: "cu-perf-cov-grid" }, history.map((x) => h(Tile, { key: x.file, url: x.data,
              label: fmtStamp(x.saved), title: x.source ? `${shortUrl(x.source.replace(/^.*?(https?:\/\/\S+).*$/, "$1"))}\n${x.source}` : "Saved earlier image",
              onPick: () => setPick({ url: x.data, source: "Previously used: " + (x.source || fmtStamp(x.saved)) }),
              onRemove: () => removeHist(x.file) })))),

      pick ? h(Confirm, { p, pick, onCancel: () => setPick(null), onSaved }) : null);
  };

  // ------------------------------------------------------------ card --

  function Card({ p, hasHistory, onModify, onUndo }) {
    const { useState } = window.Cleanup.React;
    const [info, setInfo] = useState(false);
    const muted = (t) => h("span", { className: "cu-perf-muted" }, t);
    const line = (k, v) => h("div", null, h("strong", null, k + ": "), v || muted("none"));
    return h("div", { className: "cu-perf-cov-card" },
      h("button", { type: "button", className: "cu-perf-cov-cardimg", title: "Modify", onClick: () => onModify(p) },
        p.hasImage && p.imagePath ? h("img", { src: p.imagePath, loading: "lazy", alt: "" }) : h("div", { className: "cu-perf-cov-empty" }, "No image")),
      h("div", { className: "cu-perf-cov-cardbody" },
        h("div", { className: "cu-perf-cov-cardname" },
          h("a", { href: "/performers/" + p.id, target: "_blank", rel: "noreferrer", className: "cu-perf-name" }, p.name),
          p.favorite ? h("span", { className: "cu-perf-fav", title: "Favorite" }, " ★") : null,
          h("button", { type: "button", className: "cu-perf-info" + (info ? " active" : ""), title: "Details", onClick: () => setInfo(!info) }, "ⓘ")),
        h("div", { className: "cu-perf-cov-cardfoot" },
          h("span", { className: "cu-perf-muted cu-perf-small" }, plural(p.scenes, "scene")),
          h("button", { type: "button", className: "btn btn-sm btn-outline-info", onClick: () => onModify(p) }, "Modify")),
        info ? h("div", { className: "cu-perf-cov-info" },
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
      P.coverIds().then((s) => { if (alive) setHistIds(s); }).catch(() => {});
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
        const pick = await P.coverUndoPick(p);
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
      h("input", { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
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
        note ? h("div", { key: "note", className: "alert alert-info py-1 cu-perf-cov-note" }, note.text,
          note.undo ? h("button", { type: "button", className: "btn btn-sm btn-outline-light ml-2", onClick: () => undo(note.undo) }, "↶ Undo") : null) : null,
        rows.length ? h("div", { key: "grid", className: "cu-perf-cov-cards" }, rows.slice(0, shown).map((p) => h(Card, { key: p.id, p,
          hasHistory: histIds.has(p.id), onModify: setModify, onUndo: undo })))
          : h("div", { key: "none", className: "cu-perf-muted mt-3" }, "No performers match."),
        rows.length > shown ? h("button", { key: "more", type: "button", className: "btn btn-secondary w-100 my-3",
          onClick: () => setShown(shown + PAGE) }, `Show ${Math.min(PAGE, rows.length - shown)} more`) : null,
      ];
    }

    // Modify takes the place of the sidebar + grid; the grid stays loaded underneath (same scroll on Back)
    return h("div", null,
      h("div", { className: "cu-perf-layout", style: modify ? { display: "none" } : null }, side, h("div", { className: "cu-perf-main" }, main)),
      modify ? h(P.CoverModify, { key: modify.id, p: modify, onBack: () => setModify(null), onSaved: afterSave }) : null,
      undoPick ? h(Confirm, { p: undoPick.p, pick: undoPick.pick, onCancel: () => setUndoPick(null), onSaved: afterSave }) : null);
  };
})();
