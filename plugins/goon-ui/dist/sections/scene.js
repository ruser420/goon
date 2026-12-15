/*
 * Goon UI - scene page.
 *   Player about 75% wide with its controls below the video, no preview strip; Random and O
 *   buttons added to the controls; volume and speed remembered; ←/→ always skip 10 seconds.
 *   Below it: title, date, studio, rating, O's, plays, length, size; performers with photo;
 *   compact tags; then one "File info" section with Markers and Edit inside it (these
 *   are Stash's own panels, so they work as in Stash); then 12 similar scenes and More.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const { Stars, Link } = G.ui;

  const ROUTE = /^\/scenes\/(\d+)(\/|$)/;
  const sceneId = () => { const m = location.pathname.match(ROUTE); return m ? m[1] : null; };
  const typing = (el) => el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));

  const Q = `query($id: ID!) { findScene(id: $id) { id title details date rating100 o_counter play_count organized
    files { duration size width height basename frame_rate video_codec } studio { id name }
    performers { id name image_path gender } tags { id name } } }`;

  // ------------------------------------------------------------------ keys --
  window.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !sceneId() || typing(e.target)) return;
    if (document.querySelector(".modal.show, .gu-modal-back")) return;
    const v = document.querySelector("#VideoJsPlayer video, .scene-player-container video");
    if (!v) return;
    e.preventDefault(); e.stopImmediatePropagation();
    v.currentTime = Math.max(0, Math.min((v.duration || Infinity) - 0.1, v.currentTime + (e.key === "ArrowLeft" ? -10 : 10)));
  }, true);

  // ------------------------------------------- remembered volume and speed --
  const seen = new WeakSet();
  function remember(v) {
    if (seen.has(v)) return;
    seen.add(v);
    let applying = false;
    const apply = () => {
      const s = G.readLS("goon-ui.player", {});
      applying = true;
      if (typeof s.volume === "number") v.volume = s.volume;
      if (typeof s.muted === "boolean") v.muted = s.muted;
      if (typeof s.rate === "number" && s.rate > 0) { v.playbackRate = s.rate; v.defaultPlaybackRate = s.rate; }
      setTimeout(() => { applying = false; }, 300);
    };
    const save = () => {
      if (applying) return;
      G.writeLS("goon-ui.player", { volume: v.volume, muted: v.muted, rate: v.playbackRate });
    };
    v.addEventListener("loadedmetadata", apply);
    v.addEventListener("play", () => { if (v.playbackRate === 1) apply(); }, { once: true });
    v.addEventListener("volumechange", save);
    v.addEventListener("ratechange", save);
    apply();
  }

  // ------------------------------------------------- extra player buttons --
  function svg(path, fill) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="${fill ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  }
  async function randomScene(current) {
    const d = await G.gql(`query { findScenes(filter: {per_page: 2, sort: "random_${Math.floor(Math.random() * 1e8)}"}) { scenes { id } } }`);
    const s = d.findScenes.scenes.find((x) => String(x.id) !== String(current));
    if (s) G.navigate("/scenes/" + s.id + "?autoplay=true");
  }
  function addButtons(bar, id) {
    if (bar.querySelector(".gu-vjs-random")) { bar.dataset.guScene = id; return; }
    bar.dataset.guScene = id;
    const mk = (cls, title, html) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "vjs-control vjs-button " + cls; b.title = title; b.innerHTML = html;
      return b;
    };
    // iPhone Safari has no full screen for page elements, only for the video itself:
    // the full-screen button then opens the video's own full-screen player.
    bar.addEventListener("click", (e) => {
      const fs = e.target.closest && e.target.closest(".vjs-fullscreen-control");
      if (!fs) return;
      const root = bar.closest(".video-js");
      const v = root && root.querySelector("video");
      const canPage = document.fullscreenEnabled || document.webkitFullscreenEnabled;
      if (!canPage && v && v.webkitEnterFullscreen) {
        e.preventDefault(); e.stopPropagation();
        try { v.webkitEnterFullscreen(); } catch (er) { console.warn("[Goon UI] full screen", er); }
      }
    }, true);
    const rnd = mk("gu-vjs-random", "Random scene", svg("M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"));
    rnd.addEventListener("click", (e) => { e.stopPropagation(); randomScene(bar.dataset.guScene).catch((er) => G.alertLine(er.message)); });
    const next = bar.querySelector(".vjs-icon-next-item");
    (next && next.nextSibling ? bar.insertBefore(rnd, next.nextSibling) : bar.appendChild(rnd));
  }

  // Add an O now; the History tab and the O count refresh.
  function addO(id) {
    return G.gql("mutation($id: ID!) { sceneAddO(id: $id) { count } }", { id }, { raw: true })
      .then(() => window.dispatchEvent(new CustomEvent("gu-scene-refresh")));
  }

  // ------------------------------------------------------------ info panel --
  function Info(props) {
    const [d, setD] = React.useState(null);
    const [tick, setTick] = React.useState(0);
    const [busyO, setBusyO] = React.useState(false);
    const watch = G.watch.use();
    React.useEffect(() => {
      let ok = true;
      G.gql(Q, { id: props.id }, { raw: true }).then((r) => { if (ok) setD(r.findScene); }).catch(() => ok && setD(false));
      return () => { ok = false; };
    }, [props.id, tick]);
    React.useEffect(() => {
      const again = () => setTick((t) => t + 1);
      window.addEventListener("gu-scene-refresh", again);
      return () => window.removeEventListener("gu-scene-refresh", again);
    }, []);
    if (!d) return null;
    const f = (d.files || [])[0] || {};
    const res = f.height ? (f.height >= 2160 ? "4K" : f.height >= 1440 ? "1440p" : f.height >= 1080 ? "1080p" : f.height >= 720 ? "720p" : f.height + "p") : null;
    const on = watch.has(String(d.id));
    const bits = [
      d.date ? G.fmt.date(d.date) : null,
      d.studio ? h(Link, { href: "/studios/" + d.studio.id }, d.studio.name) : null,
      f.duration ? G.fmt.duration(f.duration) : null,
      f.size ? G.fmt.size(f.size) : null,
      res,
    ].filter(Boolean);
    return h("div", { className: "gu-scene-info" },
      h("h1", { className: "gu-scene-title" }, d.title || f.basename),
      h("div", { className: "gu-scene-sub" }, bits.map((b, i) => h(React.Fragment, { key: i }, i ? h("span", { className: "gu-dot" }, "·") : null, b))),
      h("div", { className: "gu-scene-row" },
        h(Stars, { value: d.rating100, size: 20, onChange: (r) => G.rate("scene", d.id, r).then(() => setTick((t) => t + 1)).catch((e) => G.alertLine(e.message)) }),
        h("button", { type: "button", className: "gu-pill gu-pill-btn", title: "Add an O", disabled: busyO,
          onClick: () => { setBusyO(true); addO(d.id).then(() => setTick((t) => t + 1)).catch((e) => G.alertLine(e.message)).finally(() => setBusyO(false)); } },
          G.icon("drop", 14), d.o_counter || 0, h("span", { className: "gu-pill-plus" }, "+")),
        h("span", { className: "gu-pill", title: "Plays" }, G.icon("play", 12), d.play_count || 0),
        h("button", { type: "button", className: "btn btn-secondary btn-sm" + (on ? " active" : ""),
          onClick: () => G.watch.toggle(d.id, d.title || f.basename).catch((e) => G.alertLine(e.message)) },
          G.icon(on ? "check" : "eye", 14), on ? " Queued" : " Queue"),
        h(G.ui.QueryButton, { kind: "scene", text: G.sceneQueryText(d), options: true })),
      d.details ? h("p", { className: "gu-scene-details" }, d.details) : null,
      d.performers.length ? h("div", { className: "gu-scene-perfs" }, d.performers.map((p) =>
        h(Link, { key: p.id, href: "/performers/" + p.id, className: "gu-scene-perf" },
          h("img", { src: p.image_path, alt: "", loading: "lazy" }), h("span", null, p.name)))) : null,
      d.tags.length ? h("div", { className: "gu-pf-tags gu-scene-tags" }, d.tags.map((t) =>
        h(Link, { key: t.id, href: "/tags/" + t.id, className: "gu-tagchip" }, t.name))) : null);
  }

  // The "File info" section: our buttons switch Stash's own (hidden) tabs.
  const SUBS = [["scene-file-info-panel", "File info"], ["scene-markers-panel", "Markers"], ["scene-edit-panel", "Edit"]];
  function stashTab(key) { return document.querySelector(`.scene-tabs .nav-link[data-rb-event-key="${key}"]`); }
  // Closed by default; a click on "File info" opens or closes it (the tabs inside it too).
  // Our own History tab sits after Stash's: every play and O of this scene, newest first.
  function Tabs(props) {
    const [, force] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const [hist, setHist] = React.useState(false);
    React.useEffect(() => { setOpen(false); setHist(false); }, [props.id]);
    React.useEffect(() => {
      document.documentElement.classList.toggle("gu-scene-closed", !open);
      document.documentElement.classList.toggle("gu-scene-hist", open && hist);
      const t = setInterval(() => force((n) => n + 1), 600);
      return () => clearInterval(t);
    }, [open, hist]);
    const active = (document.querySelector(".scene-tabs .nav-link.active") || {}).dataset;
    const act = active && active.rbEventKey;
    return h("div", { className: "gu-scene-sec" + (open ? " open" : "") },
      h("button", { type: "button", className: "gu-scene-toggle", onClick: () => setOpen(!open), "aria-expanded": open },
        G.icon("chevRight", 16), h("span", null, "File info")),
      open ? h("div", { className: "gu-tabs gu-scene-tabs" },
        SUBS.filter(([k]) => stashTab(k)).map(([k, label]) =>
          h("button", { key: k, type: "button", className: "gu-tab" + (!hist && act === k ? " gu-tab-on" : ""),
            onClick: () => { setHist(false); const a = stashTab(k); if (a) a.click(); force((n) => n + 1); } }, label)),
        h("button", { key: "hist", type: "button", className: "gu-tab" + (hist ? " gu-tab-on" : ""), onClick: () => setHist(true) }, "History"),
        !hist && act === "scene-edit-panel" ? h(Organized, { id: props.id }) : null) : null,
      open && hist ? h(History, { id: props.id }) : null);
  }

  // Organized switch, shown beside the tabs while Edit is open (Stash's edit form has none).
  function Organized(props) {
    const [on, setOn] = React.useState(null);
    React.useEffect(() => {
      let ok = true;
      G.gql(`query($id: ID!) { findScene(id: $id) { organized } }`, { id: props.id }, { raw: true })
        .then((r) => ok && setOn(!!(r.findScene && r.findScene.organized))).catch(() => {});
      return () => { ok = false; };
    }, [props.id]);
    if (on == null) return null;
    const flip = () => {
      const v = !on;
      setOn(v);
      G.gql(`mutation($id: ID!, $v: Boolean) { sceneUpdate(input: {id: $id, organized: $v}) { id organized } }`, { id: props.id, v }, { raw: true })
        .then(() => window.dispatchEvent(new CustomEvent("gu-scene-refresh")))
        .catch((e) => { setOn(!v); G.alertLine(e.message); });
    };
    return h("label", { className: "gu-scene-org", title: "Mark the scene as organized" },
      h("input", { type: "checkbox", checked: on, onChange: flip }), " Organized");
  }

  function History(props) {
    const [d, setD] = React.useState(null);
    const [tick, setTick] = React.useState(0);
    const [busy, setBusy] = React.useState(false);
    React.useEffect(() => {
      let ok = true;
      G.gql(`query($id: ID!) { findScene(id: $id) { play_count o_counter play_duration last_played_at play_history o_history } }`, { id: props.id }, { raw: true })
        .then((r) => ok && setD(r.findScene)).catch(() => ok && setD({ error: true }));
      return () => { ok = false; };
    }, [props.id, tick]);
    React.useEffect(() => {
      const again = () => setTick((t) => t + 1);
      window.addEventListener("gu-scene-refresh", again);
      return () => window.removeEventListener("gu-scene-refresh", again);
    }, []);
    if (!d) return h("div", { className: "gu-scene-hist gu-muted" }, "Loading…");
    if (d.error) return h("div", { className: "gu-scene-hist gu-muted" }, "Couldn't read the history.");
    const ev = (d.play_history || []).map((t) => ({ t, k: "Played" })).concat((d.o_history || []).map((t) => ({ t, k: "O" })))
      .sort((a, b) => new Date(b.t) - new Date(a.t));
    const when = (t) => { const x = new Date(t); return x.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) + " · " + x.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };
    // One play or O removed (Stash deletes the entry with that exact time).
    const del = (e) => {
      setBusy(true);
      const m = e.k === "O" ? "sceneDeleteO" : "sceneDeletePlay";
      G.gql(`mutation($id: ID!, $t: [Timestamp!]) { ${m}(id: $id, times: $t) { count } }`, { id: props.id, t: [e.t] }, { raw: true })
        .then(() => window.dispatchEvent(new CustomEvent("gu-scene-refresh")))
        .catch((er) => G.alertLine(er.message)).finally(() => setBusy(false));
    };
    return h("div", { className: "gu-scene-hist" },
      h("div", { className: "gu-scene-hist-sum gu-muted" },
        `${d.play_count || 0} plays · ${d.o_counter || 0} O's` + (d.play_duration ? ` · ${G.fmt.duration(d.play_duration)} watched` : "")),
      ev.length ? h("ol", { className: "gu-scene-hist-list" }, ev.map((e, i) => h("li", { key: e.k + e.t + i },
        h("span", { className: "gu-scene-hist-k" + (e.k === "O" ? " gu-scene-hist-o" : "") }, e.k === "O" ? G.icon("drop", 13) : G.icon("play", 13), e.k),
        h("span", null, when(e.t)),
        h("button", { type: "button", className: "gu-scene-hist-del", disabled: busy, title: e.k === "O" ? "Delete this O" : "Delete this play",
          onClick: () => del(e) }, "✕"))))
        : h("div", { className: "gu-muted" }, "No plays or O's yet."));
  }

  // ------------------------------------------------------------- similar --
  function Similar(props) {
    const o = G.useOptions();
    const [list, setList] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [done, setDone] = React.useState(false);
    const set = (o && o.similar) || {};
    React.useEffect(() => {
      let ok = true;
      setList(null); setDone(false);
      G.similar.find(props.id, set, { count: 12 }).then((r) => { if (ok) { setList(r); setDone(r.length < 12); } }).catch((e) => { console.warn("[Goon UI] similar", e); ok && setList([]); });
      return () => { ok = false; };
    }, [props.id, JSON.stringify(set)]);
    const more = () => {
      setBusy(true);
      G.similar.find(props.id, set, { count: 12, skip: list.length }).then((r) => { setList(list.concat(r)); setDone(r.length < 12); })
        .finally(() => setBusy(false));
    };
    if (list && !list.length) return null;
    return h("div", { className: "gu-similar" },
      h("h5", { className: "gu-similar-title" }, "Similar scenes"),
      !list ? h("div", { className: "gu-muted" }, "Finding similar scenes…")
        : h("div", { className: "gu-mini-grid" }, list.map((s) => h(G.cards.Mini, { key: s.id, scene: s, counts: true }))),
      list && !done ? h("div", { className: "gu-similar-more" },
        h("button", { type: "button", className: "btn btn-secondary", disabled: busy, onClick: more }, busy ? "Loading…" : "More")) : null);
  }

  // ------------------------------------------------------------------- place --
  const hosts = {};
  function host(id, cls) {
    if (!hosts[id]) { hosts[id] = document.createElement("div"); hosts[id].id = id; if (cls) hosts[id].className = cls; }
    return hosts[id];
  }
  let shown = null, lastTab = null;
  G.keepPlaced(() => {
    const id = sceneId();
    const player = id && document.querySelector(".scene-player-container");
    const row = player && player.parentElement;
    const tabs = row && row.querySelector(":scope > .scene-tabs");
    document.documentElement.classList.toggle("gu-scene-on", !!(player && tabs));
    if (!player || !tabs) {
      Object.values(hosts).forEach((el) => el.parentNode && el.remove());
      shown = null;
      return;
    }
    const info = host("gu-scene"), sec = host("gu-scene-sec"), sim = host("gu-similar-host");
    if (info.parentNode !== row) row.insertBefore(info, tabs);
    if (sec.parentNode !== tabs) tabs.insertBefore(sec, tabs.firstChild);
    if (sim.parentNode !== row.parentNode || sim.previousSibling !== row) row.parentNode.insertBefore(sim, row.nextSibling);

    const v = player.querySelector("video");
    if (v) remember(v);
    const bar = player.querySelector(".vjs-control-bar");
    if (bar) addButtons(bar, id);

    if (shown !== id) {
      shown = id;
      G.mount(info, Info, { id, key: id });
      G.mount(sec, Tabs, { id });
      G.mount(sim, Similar, { id, key: id });
      const fi = stashTab("scene-file-info-panel");
      if (fi && !fi.classList.contains("active")) fi.click();
      lastTab = null;
      // Stash scrolls the page down to the player as it loads; keep the top in view unless
      // the user has scrolled themselves.
      let touched = false;
      const mark = () => { touched = true; };
      ["wheel", "touchmove", "keydown", "mousedown"].forEach((ev) => window.addEventListener(ev, mark, { once: true, capture: true }));
      [100, 400, 1000, 1800].forEach((ms) => setTimeout(() => { if (!touched && sceneId() === id && window.scrollY) window.scrollTo(0, 0); }, ms));
    }
    const act = document.querySelector(".scene-tabs .nav-link.active");
    const key = act && act.dataset.rbEventKey;
    if (lastTab === "scene-edit-panel" && key !== lastTab) window.dispatchEvent(new CustomEvent("gu-scene-refresh"));
    // Stash opens Details by default (and after Edit's Save): show File info instead.
    if (key === "scene-details-panel") { const fi = stashTab("scene-file-info-panel"); if (fi) fi.click(); }
    lastTab = key;
  });
})();
