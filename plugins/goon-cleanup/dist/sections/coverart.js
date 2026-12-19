/*
 * Cleanup - Coverart parts shared by Performers, Studios and Tags › Coverart.
 *
 *   window.CleanupCoverart = { Modify, Confirm, Tile, setCover, undoPick, ids, close, matchWhy, shortUrl }
 *
 * Each page passes an adapter `A` that says how its items work:
 *   A.section       "performers" | "studios" | "tags"  (backend mode prefix: <section>.cover_*, <section>.log)
 *   A.noun          "performer" | "studio" | "tag"
 *   A.still         true = GIFs show their first frame and play while the mouse is over them
 *   A.webOnly       true = no stash-boxes: the Web search runs straight away and is the only source
 *                   (sources / search / full / stashIds / nearInfo not needed)
 *   A.logo          true = wide logo tiles (object-fit contain) instead of portrait photos
 *   A.getItem(id)   fresh item from Stash  ({ id, name, aliases, hasImage, imagePath, scenes, ... })
 *   A.setImage(id, url)   save the image on the item (URL or data: address)
 *   A.log(line)     write a Cleanup log line -> true / false
 *   A.sources()     -> [{ kind: "box", endpoint, name }]   (stash-boxes)
 *   A.search(src, query, item) -> [result]   result: { name, aliases, remote_site_id, images: [] }
 *   A.full(src, result) -> result with all its images
 *   A.stashIds(item) -> [{ endpoint, stash_id }]
 *   A.headInfo(item) -> text under the name in Modify
 *   A.nearInfo(result) -> text on a near-result card
 *   A.web(cfg)      -> { words, minHeight, minWidth, png, gif }
 *                   png / gif: default for the PNG only / GIF only box; null = no such box
 *                   (no GIF box = GIFs left out; GIF box unticked = GIFs and stills)
 *
 * Saved earlier images: data/goon/goon-cleanup/coverart/<section>/<id>/ (scripts/common.py).
 * Classes start with cu-cov-.
 */
(function () {
  "use strict";
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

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
  const op = (A, action, args) => window.Cleanup.op(`${A.section}.cover_${action}`, args || {});
  const ids = async (A) => new Set((await op(A, "ids")) || []);
  const list = async (A, id) => (await op(A, "list", { id })) || [];
  const fmtStamp = (s) => (/^\d{8}-\d{6}/.test(s || "") ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(9, 11)}:${s.slice(11, 13)}` : s || "");
  function shortUrl(u) {
    if (/^data:/.test(u)) return "uploaded file";
    try { return new URL(u).host; } catch (e) { return u; }
  }

  // pick = { url (web address or data:), source (text for the log / history) } -> { item (fresh), warn }
  async function setCover(A, p, pick) {
    // 1. keep the current image first - if that fails, nothing changes
    if (p.hasImage && p.imagePath) {
      let cur = { source: "" };
      try { cur = await op(A, "current", { id: p.id }); } catch (e) { /* unknown source */ }
      const r = await fetch(p.imagePath, { credentials: "include" });
      if (!r.ok) throw new Error(`Couldn't read the current image (HTTP ${r.status}), nothing was changed.`);
      await op(A, "keep", { id: p.id, data: await blobToData(await r.blob()), source: cur.source || "" });
    }
    // 2. set the new one. A web picture is downloaded by Cleanup's backend (with a browser's
    //    headers - some sites refuse Stash's own downloader, "http error 403") and handed to
    //    Stash as data; if that fails, Stash is given the address as before.
    if (/^https?:\/\//i.test(pick.url)) {
      let data = null, why = "";
      try { data = (await window.Cleanup.op("web.fetch", { url: pick.url, referer: pick.page || "" })).data; }
      catch (e) { why = e.message; }
      try { await A.setImage(p.id, data || pick.url); }
      catch (e) { throw new Error(why ? `${why}. Stash couldn't get it either: ${e.message}` : e.message); }
    } else if (/^\//.test(pick.url)) {
      // a picture from Stash itself (scene screenshot / preview): Stash can't download its own
      // relative address, so the browser reads it and hands it over as data
      const r = await fetch(pick.url, { credentials: "include" });
      if (!r.ok) throw new Error(`Couldn't read that picture (HTTP ${r.status})`);
      await A.setImage(p.id, await blobToData(await r.blob()));
    } else {
      await A.setImage(p.id, pick.url);
    }
    const warns = [];
    try { await op(A, "current", { id: p.id, source: pick.source.replace(/^(Undo|Previously used): /, "") }); }
    catch (e) { warns.push("Couldn't note where the image came from."); }
    if (!(await A.log(`COVER   "${p.name}" (id ${p.id}): ${pick.source}`))) warns.push("Couldn't write the log file.");
    return { item: await A.getItem(p.id), warn: warns.join(" ") };
  }

  // -> pick for the last saved image, or null
  async function undoPick(A, p) {
    const l = await list(A, p.id);
    if (!l.length) return null;
    return { url: l[0].data, source: "Undo: " + (l[0].source || `earlier image (${fmtStamp(l[0].saved)})`), undo: true };
  }

  // ----------------------------------------------------------- pieces --

  // an image tile: picture + source + size; click = pick. min: { height, width } hides it once
  // loaded if it's smaller (web thumbnails)
  // thumb (web results on GIF pages): the search engine's small preview is shown, and the full
  // picture is only downloaded while the mouse is over the tile - far less to download and keep
  // in memory. size: { width, height } as the search reported it.
  function Tile({ url, label, onPick, onRemove, title, min, onHidden, logo, still, thumb, size }) {
    const { useState } = window.Cleanup.React;
    const [dims, setDims] = useState(null);
    const [bad, setBad] = useState(false);
    const [over, setOver] = useState(false);
    if (bad) return null;
    if (thumb) {
      const known = size && size.width && size.height ? `${size.width}×${size.height}` : "";
      return h("div", { className: "cu-cov-tile" + (logo ? " cu-cov-logo" : ""), title: title || label },
        h("button", { type: "button", className: "cu-cov-tilepick", onClick: () => onPick(known),
          onMouseEnter: () => setOver(true), onMouseLeave: () => setOver(false) },
          h("img", { src: over ? url : thumb, alt: "", referrerPolicy: "no-referrer", loading: "lazy",
            onError: () => { if (over) setOver(false); else { setBad(true); if (onHidden) onHidden(url); } } }),
          h("div", { className: "cu-cov-tilecap" }, h("span", null, label), h("span", { className: "cu-cov-dim" }, known))));
    }
    const hide = () => { setBad(true); if (onHidden) onHidden(url); };
    const loaded = (e) => {
      const t = e.target;
      if (min && ((min.height && t.naturalHeight < min.height) || (min.width && t.naturalWidth < min.width))) { hide(); return; }
      setDims(`${t.naturalWidth}×${t.naturalHeight}`);
    };
    return h("div", { className: "cu-cov-tile" + (logo ? " cu-cov-logo" : ""), title: title || label },
      h("button", { type: "button", className: "cu-cov-tilepick", onClick: () => onPick(dims) },
        h(still ? window.Cleanup.HoverImg : "img", { src: url, alt: "", referrerPolicy: "no-referrer", loading: "lazy", onLoad: loaded, onError: hide }),
        h("div", { className: "cu-cov-tilecap" }, h("span", null, label), h("span", { className: "cu-cov-dim" }, dims || ""))),
      onRemove ? h("button", { type: "button", className: "cu-cov-x", title: "Remove this saved image", onClick: onRemove }, "✕") : null);
  }

  // old next to new, Save / Cancel
  function Confirm({ A, p, pick, onCancel, onSaved }) {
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
      try { const r = await setCover(A, p, pick); onSaved(r.item, r.warn, pick); }
      catch (e) { setErr(e.message); setBusy(false); }
    }
    const side = (label, src, k) => h("div", { className: "cu-cov-cside" },
      h("div", { className: "cu-cov-clabel" }, label, dims[k] ? h("span", { className: "cu-cov-dim" }, " " + dims[k]) : null),
      src ? h("img", { src, alt: "", referrerPolicy: "no-referrer", className: A.logo ? "cu-cov-clogo" : "",
        onLoad: (e) => { const t = e.target; setDims((d) => Object.assign({}, d, { [k]: `${t.naturalWidth}×${t.naturalHeight}` })); } })
        : h("div", { className: "cu-cov-cnone" }, "No image"));
    return h("div", { className: "cu-cov-back", onClick: () => { if (!busy) onCancel(); } },
      h("div", { className: "cu-cov-cbox", onClick: (e) => e.stopPropagation() },
        h("h5", null, pick.undo ? `Undo: put the earlier image back on ${p.name}?` : `New image for ${p.name}?`),
        h("div", { className: "cu-cov-cpair" },
          side("Current", p.hasImage ? p.imagePath : null, "cur"),
          h("div", { className: "cu-cov-arrow" }, "→"),
          side("New", pick.url, "new")),
        h("div", { className: "cu-cov-csrc" }, pick.source.length > 140 ? pick.source.slice(0, 140) + "…" : pick.source),
        p.hasImage ? h("div", { className: "cu-cov-muted cu-cov-small" }, "The current image is kept for Undo and Previously used.") : null,
        err ? h("div", { className: "cu-cov-err mt-2" }, err) : null,
        h("div", { className: "cu-cov-cfoot" },
          h("button", { type: "button", className: "btn btn-secondary", disabled: busy, onClick: onCancel }, "Cancel"),
          h("button", { type: "button", className: "btn btn-primary", disabled: busy, onClick: save }, busy ? "Saving…" : "Save"))));
  }

  // --------------------------------------------------------- Videos --
  // Pictures from the item's own scenes: each scene's screenshot, its animated preview (Stash's
  // preview .webp, when generated) and "Frames": 8 stills grabbed from the video in the browser
  // (full size, at 10% ... 90% of the way through). 24 scenes at a time, newest first; Load more.
  const VID_PAGE = 24;
  const VID_FIELDS = "id title date paths { screenshot webp stream } files { basename duration width height }";
  async function loadScenes(A, p, page) {
    const crit = { value: [p.id], modifier: "INCLUDES" };
    if (A.section !== "performers") crit.depth = 0;
    const d = await window.Cleanup.gql(`query($f: FindFilterType, $sf: SceneFilterType) { findScenes(filter: $f, scene_filter: $sf) { count scenes { ${VID_FIELDS} } } }`,
      { f: { page, per_page: VID_PAGE, sort: "created_at", direction: "DESC" }, sf: { [A.section]: crit } });
    return d.findScenes;
  }
  // 8 frames from a scene's video, as data addresses (JPEG, at most 1920px wide)
  function grabFrames(src, duration, n) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.muted = true; v.preload = "auto"; v.playsInline = true;
      const out = [];
      let i = 0;
      const times = () => { const d = v.duration && isFinite(v.duration) ? v.duration : duration || 0; return Array.from({ length: n }, (_, k) => d * (k + 1) / (n + 1)); };
      let ts = null;
      const done = () => { v.removeAttribute("src"); v.load(); resolve(out); };
      const fail = () => { v.removeAttribute("src"); try { v.load(); } catch (e) { /* gone */ } if (out.length) resolve(out); else reject(new Error("Couldn't read this video in the browser")); };
      const timer = setTimeout(fail, 60000);
      v.addEventListener("error", () => { clearTimeout(timer); fail(); });
      v.addEventListener("loadedmetadata", () => { ts = times(); if (!ts.length || !ts[0]) { clearTimeout(timer); fail(); return; } v.currentTime = ts[0]; });
      v.addEventListener("seeked", () => {
        try {
          const k = Math.min(1, 1920 / (v.videoWidth || 1920));
          const c = document.createElement("canvas");
          c.width = Math.round((v.videoWidth || 1280) * k); c.height = Math.round((v.videoHeight || 720) * k);
          c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
          out.push({ t: ts[i], url: c.toDataURL("image/jpeg", 0.92) });
        } catch (e) { /* skip this one */ }
        i += 1;
        if (i < ts.length) v.currentTime = ts[i]; else { clearTimeout(timer); done(); }
      });
      v.src = src;
    });
  }
  const fmtTime = (t) => { t = Math.round(t || 0); const h2 = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60; return (h2 ? h2 + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };

  function Videos({ A, p, onPick }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [state, setState] = useState({ status: "loading", scenes: [], count: 0, page: 1 });
    const [extra, setExtra] = useState({});   // scene id -> { status, frames: [{t, url}], error }
    useEffect(() => {
      let alive = true;
      loadScenes(A, p, 1).then((r) => { if (alive) setState({ status: "done", scenes: r.scenes, count: r.count, page: 1 }); })
        .catch((e) => { if (alive) setState({ status: "error", scenes: [], count: 0, page: 1, error: e.message }); });
      return () => { alive = false; };
    }, [p.id]);
    async function more() {
      setState((x) => Object.assign({}, x, { status: "more" }));
      try {
        const r = await loadScenes(A, p, state.page + 1);
        setState((x) => Object.assign({}, x, { status: "done", scenes: x.scenes.concat(r.scenes), page: x.page + 1 }));
      } catch (e) { setState((x) => Object.assign({}, x, { status: "done", moreErr: e.message })); }
    }
    async function frames(sc) {
      setExtra((m) => Object.assign({}, m, { [sc.id]: Object.assign({}, m[sc.id] || {}, { status: "loading", frames: [] }) }));
      try {
        const fr = await grabFrames(sc.paths.stream, (sc.files[0] || {}).duration, 8);
        setExtra((m) => Object.assign({}, m, { [sc.id]: Object.assign({}, m[sc.id] || {}, { status: "done", frames: fr }) }));
      } catch (e) { setExtra((m) => Object.assign({}, m, { [sc.id]: Object.assign({}, m[sc.id] || {}, { status: "error", frames: [], error: e.message }) })); }
    }
    const title = (sc) => sc.title || ((sc.files[0] || {}).basename) || "scene " + sc.id;
    const tiles = [];
    for (const sc of state.scenes) {
      const nm = title(sc);
      if (sc.paths.screenshot) tiles.push(h(Tile, { key: "s" + sc.id, url: sc.paths.screenshot, label: "Screenshot", title: nm, logo: A.logo,
        onPick: () => onPick({ url: sc.paths.screenshot, source: `Screenshot of scene "${nm}" (id ${sc.id})` }) }));
      const ex = extra[sc.id];
      if (ex && ex.showWebp && sc.paths.webp) tiles.push(h(Tile, { key: "w" + sc.id, url: sc.paths.webp, label: "Preview", title: nm, logo: A.logo, still: A.still,
        onPick: () => onPick({ url: sc.paths.webp, source: `Animated preview of scene "${nm}" (id ${sc.id})` }) }));
      if (ex && ex.frames) ex.frames.forEach((fr, k) => tiles.push(h(Tile, { key: "f" + sc.id + "-" + k, url: fr.url, label: fmtTime(fr.t), title: nm, logo: A.logo,
        onPick: () => onPick({ url: fr.url, source: `Frame at ${fmtTime(fr.t)} of scene "${nm}" (id ${sc.id})` }) })));
    }
    return h("div", { className: "cu-cov-web cu-cov-vids" },
      h("div", { className: "cu-cov-webhead" }, h("h5", null, "From videos"),
        h("span", { className: "cu-cov-muted cu-cov-small" }, state.status === "loading" ? "loading scenes…" : state.status === "error" ? ""
          : `${plural(state.count, "scene")}${state.count > state.scenes.length ? `, ${state.scenes.length} shown` : ""}`)),
      state.status === "error" ? h("div", { className: "cu-cov-err" }, state.error) : null,
      state.status !== "loading" && !state.count && state.status !== "error" ? h("div", { className: "cu-cov-muted" }, `No scenes with this ${A.noun}.`) : null,
      state.scenes.length ? h("div", { className: "cu-cov-vidlist" }, state.scenes.map((sc) => {
        const ex = extra[sc.id] || {};
        return h("div", { key: sc.id, className: "cu-cov-vidrow" },
          h("a", { href: "/scenes/" + sc.id, target: "_blank", rel: "noreferrer", className: "cu-cov-vidname", title: "Open the scene in a new window" }, title(sc)),
          sc.paths.webp ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary" + (ex.showWebp ? " active" : ""),
            title: "Add the scene's animated preview to the pictures below",
            onClick: () => setExtra((m) => Object.assign({}, m, { [sc.id]: Object.assign({}, m[sc.id] || {}, { showWebp: !(m[sc.id] || {}).showWebp }) })) }, "Preview") : null,
          h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", disabled: ex.status === "loading" || ex.status === "done",
            title: "Grab 8 full-size frames from the video", onClick: () => frames(sc) },
            ex.status === "loading" ? "Frames…" : ex.status === "done" ? `${ex.frames.length} frames` : "Frames"),
          ex.status === "error" ? h("span", { className: "cu-cov-err cu-cov-small" }, ex.error) : null);
      })) : null,
      h("div", { className: "cu-cov-grid" + (A.logo ? " cu-cov-logos" : "") }, tiles),
      state.scenes.length < state.count ? h("div", { className: "cu-cov-more" },
        state.moreErr ? h("div", { className: "cu-cov-err mb-1" }, state.moreErr) : null,
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: state.status === "more", onClick: more },
          state.status === "more" ? "Loading more…" : "Load more scenes")) : null);
  }

  // --------------------------------------------------------- Modify --
  // Takes the place of the page's sidebar + grid. Search box, Paste URL, Upload file; Web chip
  // (SearXNG, only when clicked - straight away when A.webOnly) with its own editable search;
  // every stash-box searched straight away; near results; Previously used.
  function Modify({ A, p, onBack, onSaved }) {
    const C = window.Cleanup;
    const { useState, useEffect, useRef } = C.React;
    const [query, setQuery] = useState(p.name);
    const [runQuery, setRunQuery] = useState(p.name);
    const [sources, setSources] = useState(null);   // [{ src, status, error, matches: [{r, why}], near: [r], loaded: {k: state} }]
    const [images, setImages] = useState([]);      // [{ url, src, entry }]
    const [paste, setPaste] = useState("");
    const [pick, setPick] = useState(null);
    const [history, setHistory] = useState(null);
    const [clearAsk, setClearAsk] = useState(false);
    const [histErr, setHistErr] = useState(null);
    const [cfg, setCfg] = useState(null);           // plugin settings (SearXNG server etc.)
    const [web, setWeb] = useState(null);           // null = not asked | { status, images, error, skipped }
    const [webHidden, setWebHidden] = useState({}); // web images hidden in the page (too small / won't load)
    const [png, setPng] = useState(null);           // PNG only box (studios)
    const [gif, setGif] = useState(null);           // GIF only box (tags)
    const [webText, setWebText] = useState(null);   // the Web search as edited in its own box (null = name + search words)
    const [webEdit, setWebEdit] = useState("");
    const run = useRef(0);
    const webRun = useRef(0);
    const [vids, setVids] = useState(false);       // the Videos panel is open
    const fileRef = useRef(null);

    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !pick) onBack(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [pick, onBack]);

    useEffect(() => {
      let alive = true;
      list(A, p.id).then((l) => { if (alive) setHistory(l); }).catch((e) => { if (alive) { setHistory([]); setHistErr(e.message); } });
      C.getSettings().catch(() => Object.assign({}, C.SETTINGS_DEFAULTS)).then((s) => {
        if (!alive) return;
        setCfg(s);
        const w = A.web(s);
        setPng(w.png == null ? null : !!w.png);
        setGif(w.gif == null ? null : !!w.gif);
      });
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

    // search every stash-box; each fills in as it answers
    useEffect(() => {
      const me = ++run.current;
      setImages([]); setSources(A.webOnly ? [] : null);
      if (A.webOnly) return;
      (async () => {
        let stashIds = [];
        try { stashIds = await A.stashIds(p); } catch (e) { /* none */ }
        const srcs = await A.sources();
        if (me !== run.current) return;
        setSources(srcs.map((src) => ({ src, status: "loading", matches: [], near: [], loaded: {} })));
        const names = [runQuery, p.name].concat(p.aliases || []);
        srcs.forEach(async (src, i) => {
          try {
            const res = await A.search(src, runQuery, p, stashIds);
            if (me !== run.current) return;
            let hits = res.map((r) => ({ r, why: matchWhy(names, r, src, stashIds) })).filter((x) => x.why);
            if (hits.some((x) => x.why === "linked")) hits = hits.filter((x) => x.why === "linked");
            hits = hits.slice(0, 3);
            patch(i, { status: hits.length ? "loading" : "done", matches: hits, near: hits.length ? [] : res.slice(0, 12) });
            for (const x of hits) {
              const full = await A.full(src, x.r);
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

    // Web (SearXNG): only when the Web chip is clicked (straight away when A.webOnly);
    // a new search, the PNG / GIF box or the Web section's own search box re-runs it
    const defaultWebQuery = (rq, c) => `${rq} ${c ? A.web(c).words : ""}`.trim();
    async function loadWeb(o) {
      o = o || {};
      if (!cfg) return;
      if (!cfg.searxngUrl) { C.navigate(C.BASE + "/settings"); return; }
      const w = A.web(cfg);
      // the PNG / GIF boxes' state may not be in yet on the first search: use the settings then
      const usePng = o.png != null ? o.png : png != null ? png : w.png == null ? null : !!w.png;
      const useGif = o.gif != null ? o.gif : gif != null ? gif : w.gif == null ? null : !!w.gif;
      const q = o.query || (webText != null ? webText : defaultWebQuery(runQuery, cfg));
      const me = ++webRun.current;
      const args = { url: cfg.searxngUrl, query: q, count: cfg.webResults,
        min_height: w.minHeight || 0, min_width: w.minWidth || 0,
        gifs: useGif == null ? "false" : useGif ? "true" : "any", png: usePng ? "true" : "false" };
      setWeb({ status: "loading", images: [], query: q }); setWebHidden({}); setWebEdit(q);
      try {
        const r = await C.op("web.search", args);
        if (me === webRun.current) setWeb({ status: "done", images: r.images || [], skipped: r.skipped || 0, query: q, args, next: r.next || null });
      } catch (e) { if (me === webRun.current) setWeb({ status: "error", images: [], error: e.message, query: q }); }
    }
    // Load more: the same search, from where the last answer stopped; new pictures go below
    async function loadMore() {
      if (!web || !web.next || !web.args || web.more) return;
      const me = webRun.current;
      setWeb((x) => Object.assign({}, x, { more: true, moreErr: null }));
      try {
        const r = await C.op("web.search", Object.assign({}, web.args, web.next));
        if (me !== webRun.current) return;
        setWeb((x) => {
          const seen = new Set(x.images.map((i) => i.url));
          const add = (r.images || []).filter((i) => !seen.has(i.url));
          return Object.assign({}, x, { more: false, images: x.images.concat(add), skipped: (x.skipped || 0) + (r.skipped || 0),
            next: add.length || (r.images || []).length ? r.next || null : null });
        });
      } catch (e) { if (me === webRun.current) setWeb((x) => Object.assign({}, x, { more: false, moreErr: e.message })); }
    }
    // a new name search starts the Web search over from name + search words
    useEffect(() => { setWebText(null); if (web) loadWeb({ query: defaultWebQuery(runQuery, cfg) }); }, [runQuery]);   // eslint-disable-line
    // web-only pages (Tags) search the web as soon as the settings are in
    useEffect(() => { if (A.webOnly && cfg && cfg.searxngUrl && !web) loadWeb(); }, [cfg]);   // eslint-disable-line
    function searchWeb(e) {
      e.preventDefault();
      const q = webEdit.trim();
      if (!q) return;
      setWebText(q); loadWeb({ query: q });
    }

    async function loadNear(i, s, r, k) {
      patch(i, (x) => ({ loaded: Object.assign({}, x.loaded, { [k]: "loading" }) }));
      const me = run.current;
      try {
        const full = await A.full(s.src, r);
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
      if (/^https?:\/\//i.test(u)) setPick({ url: u, source: `URL: ${u}` });
    }
    async function removeHist(file) {
      setHistErr(null);
      try { await op(A, "delete", { id: p.id, file }); setHistory((l) => l.filter((x) => x.file !== file)); A.log(`COVER-  "${p.name}" (id ${p.id}): removed saved image ${file}`); }
      catch (e) { setHistErr(e.message); }
    }
    async function clearHist() {
      setHistErr(null); setClearAsk(false);
      try { await op(A, "clear", { id: p.id }); setHistory([]); A.log(`COVER-  "${p.name}" (id ${p.id}): cleared all saved images`); }
      catch (e) { setHistErr(e.message); }
    }

    const WHY = { linked: "linked", name: "match", alias: "alias match" };
    const w = cfg ? A.web(cfg) : null;
    const webQuery = web && web.query ? web.query : webText != null ? webText : defaultWebQuery(runQuery, cfg);
    const webMin = w ? { height: w.minHeight || 0, width: w.minWidth || 0 } : null;
    const webShown = web ? web.images.filter((x) => !webHidden[x.url]) : [];
    const webChip = h("button", { key: "web", type: "button", disabled: !cfg || (web && web.status === "loading"),
      className: "cu-cov-src cu-cov-webchip cu-cov-src-" + (!web ? "idle" : web.status === "error" ? "err" : web.status === "loading" ? "wait" : webShown.length ? "ok" : "near"),
      title: cfg && !cfg.searxngUrl ? "Set up your SearXNG server in Cleanup's Settings" : web && web.error ? web.error : `Search the web for "${webQuery}"`,
      onClick: () => loadWeb() },
      "Web ", !cfg ? "" : !cfg.searxngUrl ? "· set up in ⚙" : !web ? "· load" : web.status === "loading" ? "…"
        : web.status === "error" ? "failed" : `✓ ${webShown.length}`);
    const vidChip = h("button", { key: "vids", type: "button", className: "cu-cov-src cu-cov-webchip cu-cov-src-" + (vids ? "ok" : "idle"),
      title: `Screenshots, animated previews and frames from this ${A.noun}'s scenes`, onClick: () => setVids(!vids) },
      "Videos ", vids ? "✓" : "· load");
    const pngBox = png == null ? null : h("label", { key: "png", className: "cu-cov-pngbox", title: "Web: only PNG files (logos with a transparent background)" },
      h("input", { type: "checkbox", checked: png, onChange: (e) => { setPng(e.target.checked); if (web) loadWeb({ png: e.target.checked }); } }), " PNG only");
    const gifBox = gif == null ? null : h("label", { key: "gif", className: "cu-cov-pngbox", title: "Web: only GIF files (animated); untick for GIFs and still images" },
      h("input", { type: "checkbox", checked: gif, onChange: (e) => { setGif(e.target.checked); if (web) loadWeb({ gif: e.target.checked }); } }), " GIF only");
    const webNeedsSetup = A.webOnly && cfg && !cfg.searxngUrl;
    const status = A.webOnly ? null : sources == null ? h("span", { className: "cu-cov-muted" }, "Finding your stash-boxes…")
      : !sources.length ? h("span", { className: "cu-cov-muted" }, "No stash-boxes are set up in Stash (Settings > Metadata Providers).")
        : sources.map((s) => h("span", { key: s.src.name, className: "cu-cov-src cu-cov-src-" + (s.status === "error" ? "err" : s.matches.length ? "ok" : s.status === "loading" ? "wait" : "near"),
          title: s.error || (s.matches.length ? s.matches.map((m) => `${m.r.name} (${WHY[m.why]})`).join(", ") : "") },
          s.src.name, " ", s.status === "loading" ? "…" : s.status === "error" ? "failed" : s.matches.length
            ? "✓ " + images.filter((x) => x.src === s.src.name).length : s.near.length ? `no match · ${s.near.length} near` : "nothing found"));
    const nearSources = (sources || []).map((s, i) => [s, i]).filter(([s]) => s.status !== "error" && !s.matches.length && s.near.length);
    const minText = w ? [w.minHeight ? `${w.minHeight}px tall` : "", w.minWidth ? `${w.minWidth}px wide` : ""].filter(Boolean).join(" / ") : "";

    return h("div", { className: "cu-cov-modify" },
      h("div", { className: "cu-cov-mhead" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onBack }, "← Back"),
        p.hasImage ? h(A.still ? C.HoverImg : "img", { className: "cu-cov-mcur" + (A.logo ? " cu-cov-mlogo" : ""), src: p.imagePath, alt: "" })
          : h("div", { className: "cu-cov-mcur cu-cov-mnone" + (A.logo ? " cu-cov-mlogo" : "") }, "–"),
        h("div", { className: "cu-cov-mtext" },
          h("h4", { className: "m-0" }, A.link ? h("a", { href: A.link(p), target: "_blank", rel: "noreferrer", className: "cu-cov-mname", title: "Open in a new window" }, p.name) : p.name),
          h("div", { className: "cu-cov-muted cu-cov-small" }, A.headInfo(p)),
          A.headMore ? A.headMore(p) : null)),

      h("div", { className: "cu-cov-tools" },
        A.webOnly ? h("div", { className: "cu-cov-tool" }) : h("form", { className: "cu-cov-tool", onSubmit: (e) => { e.preventDefault(); if (query.trim()) setRunQuery(query.trim()); } },
          h(window.Cleanup.Search, { className: "form-control form-control-sm", value: query, placeholder: "Search name…", onChange: (e) => setQuery(e.target.value) }),
          h("button", { type: "submit", className: "btn btn-sm btn-primary" }, "Search")),
        h("form", { className: "cu-cov-tool", onSubmit: (e) => { e.preventDefault(); usePaste(); } },
          h(window.Cleanup.Search, { className: "form-control form-control-sm", value: paste, placeholder: "Paste image URL…", onChange: (e) => setPaste(e.target.value) }),
          h("button", { type: "submit", className: "btn btn-sm btn-secondary", disabled: !/^https?:\/\//i.test(paste.trim()) }, "Use URL")),
        h("div", { className: "cu-cov-tool cu-cov-toolfile" },
          h("input", { type: "file", accept: "image/*", ref: fileRef, style: { display: "none" }, onChange: upload }),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => fileRef.current && fileRef.current.click() }, "Upload file…"))),

      h("div", { className: "cu-cov-status" }, webChip, vidChip, pngBox, gifBox, status),
      webNeedsSetup ? h("div", { className: "cu-cov-muted mt-2" }, "Images come from web search only: set up your SearXNG server in ⚙ Settings › General.") : null,

      h("div", { className: "cu-cov-grid cu-cov-imgs" + (A.logo ? " cu-cov-logos" : "") },
        images.map((x) => h(Tile, { key: x.url, url: x.url, label: x.src, title: `${x.src}: ${x.entry}`, logo: A.logo, still: A.still,
          onPick: () => setPick({ url: x.url, source: `${x.src} (${x.entry}): ${x.url}` }) }))),
      !A.webOnly && sources && sources.length && !images.length && sources.every((s) => s.status !== "loading")
        ? h("div", { className: "cu-cov-muted mt-2" }, "No images yet. Pick one of the near results below, try Web, or search for another name.") : null,

      web ? h("div", { className: "cu-cov-web" },
        h("div", { className: "cu-cov-webhead" },
          h("h5", null, "Web"),
          h("form", { className: "cu-cov-webq", onSubmit: searchWeb },
            h(window.Cleanup.Search, { className: "form-control form-control-sm", value: webEdit, title: "Exactly what is sent to SearXNG; change it and search again",
              onChange: (e) => setWebEdit(e.target.value) }),
            h("button", { type: "submit", className: "btn btn-sm btn-primary", disabled: web.status === "loading" || !webEdit.trim() }, "Search")),
          h("span", { className: "cu-cov-muted cu-cov-small" },
            web.status === "loading" ? "searching…" : web.status === "error" ? ""
              : `${png ? "PNG only · " : ""}${gif ? "GIF only · " : ""}${webShown.length} shown`
                + (web.skipped + Object.keys(webHidden).length ? `, ${web.skipped + Object.keys(webHidden).length} too small or blocked` : ""))),
        web.status === "error" ? h("div", { className: "cu-cov-err" }, web.error) : null,
        h("div", { className: "cu-cov-grid" + (A.logo ? " cu-cov-logos" : "") }, web.images.map((x) => h(Tile, { key: x.url, url: x.url, min: webMin, logo: A.logo, still: A.still,
          thumb: A.still ? x.thumb : "", size: { width: x.width, height: x.height },
          label: shortUrl(x.page || x.url), title: `${x.title || ""}\n${x.page || x.url}`,
          onHidden: (u) => setWebHidden((m) => (m[u] ? m : Object.assign({}, m, { [u]: true }))),
          onPick: () => setPick({ url: x.url, page: x.page, source: `Web (${shortUrl(x.page || x.url)}): ${x.url}` }) }))),
        web.status === "done" && web.next && webShown.length ? h("div", { className: "cu-cov-more" },
          web.moreErr ? h("div", { className: "cu-cov-err mb-1" }, web.moreErr) : null,
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: !!web.more, onClick: loadMore },
            web.more ? "Loading more…" : "Load more")) : null,
        web.status === "done" && !webShown.length ? h("div", { className: "cu-cov-muted" },
          `No web images${minText ? ` big enough (at least ${minText}${png ? ", PNG" : ""}${gif ? ", GIF" : ""})` : png ? " (PNG)" : gif ? " (GIF)" : ""}. Try another search${png ? ", untick PNG only" : ""}${gif ? ", untick GIF only" : ""}${minText ? ", or lower the minimum in ⚙ Settings" : ""}.`) : null) : null,

      vids ? h(Videos, { A, p, onPick: setPick }) : null,

      nearSources.length ? h("div", { className: "cu-cov-near" },
        h("h5", null, "Near results"),
        nearSources.map(([s, i]) => h("div", { key: s.src.name, className: "cu-cov-nearsrc" },
          h("div", { className: "cu-cov-nearname" }, s.src.name),
          h("div", { className: "cu-cov-nearrow" }, s.near.map((r, k) => {
            const st = s.loaded[k];
            const img = (r.images || [])[0];
            return h("button", { key: k, type: "button", className: "cu-cov-nearcard" + (st ? " active" : "") + (A.logo ? " cu-cov-nearlogo" : ""),
              disabled: !!st, onClick: () => loadNear(i, s, r, k) },
              img ? h("img", { src: img, alt: "", referrerPolicy: "no-referrer", loading: "lazy" }) : h("div", { className: "cu-cov-noimg" }, "no image"),
              h("div", { className: "cu-cov-nearinfo" },
                h("strong", null, r.name),
                h("div", { className: "cu-cov-muted" }, A.nearInfo(r)),
                st ? h("div", { className: "cu-cov-muted" }, st === "loading" ? "loading…" : st === "empty" ? "no images" : "added above") : null));
          }))))) : null,

      h("div", { className: "cu-cov-hist" },
        h("div", { className: "cu-cov-histhead" },
          h("h5", null, "Previously used"),
          history && history.length ? (clearAsk
            ? h("span", null, "Delete all saved images? ",
              h("button", { type: "button", className: "btn btn-sm btn-danger", onClick: clearHist }, "Clear all"), " ",
              h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setClearAsk(false) }, "Cancel"))
            : h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", onClick: () => setClearAsk(true) }, "Clear all")) : null),
        histErr ? h("div", { className: "cu-cov-err" }, histErr) : null,
        history == null ? h("div", { className: "cu-cov-muted" }, "Loading…")
          : !history.length ? h("div", { className: "cu-cov-muted cu-cov-small" }, `None yet. When you replace this ${A.noun}'s image, the old one is kept here.`)
            : h("div", { className: "cu-cov-grid" + (A.logo ? " cu-cov-logos" : "") }, history.map((x) => h(Tile, { key: x.file, url: x.data, logo: A.logo, still: A.still,
              label: fmtStamp(x.saved), title: x.source || "Saved earlier image",
              onPick: () => setPick({ url: x.data, source: "Previously used: " + (x.source || fmtStamp(x.saved)) }),
              onRemove: () => removeHist(x.file) })))),

      pick ? h(Confirm, { A, p, pick, onCancel: () => setPick(null), onSaved }) : null);
  }

  window.CleanupCoverart = { Modify, Confirm, Tile, setCover, undoPick, ids, close, matchWhy, shortUrl, plural };
})();
