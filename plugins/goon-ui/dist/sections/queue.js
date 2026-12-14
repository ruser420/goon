/*
 * Goon UI - the Queue page (/queue), opened by the eye button in the top bar.
 *
 *   The Queue is the shared list in watch_later.txt (it was called Watch later). The page shows
 *   the queued scenes as Home-style cards (✕ takes one off), sorted by a pick with an up/down
 *   arrow (order added by default), then a divider and recommended scenes like the queued ones
 *   (Settings > Goon UI > Queue; a switch hides them). Play now plays the queue in the order
 *   shown, Shuffle in a random order; both carry on into the recommended scenes.
 *
 *   The player fills the screen: ← / → 10 seconds, click (or Space) pauses, ↑ next scene,
 *   ↓ previous, Esc back to the Queue page. Clicking a card plays from that scene on, in the
 *   order shown. A scene counts as played after 30 seconds.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const SS = "goon-ui.queue";

  const SORTS = [["custom", "Custom"], ["added", "Order added"], ["title", "Title"], ["date", "Release date"], ["duration", "Length"],
    ["play_count", "Plays"], ["o_counter", "O's"], ["rating", "Rating"]];
  const val = {
    title: (s) => (s.title || ((s.files || [])[0] || {}).basename || "").toLowerCase(),
    date: (s) => s.date || "",
    duration: (s) => ((s.files || [])[0] || {}).duration || 0,
    play_count: (s) => s.play_count || 0,
    o_counter: (s) => s.o_counter || 0,
    rating: (s) => s.rating100 || 0,
  };
  function sortScenes(list, order, by, dir, custom) {
    const pos = new Map(order.map((id, i) => [String(id), i]));
    if (by === "custom") {
      // the saved custom order; scenes queued since then follow, in the order added
      const cpos = new Map((custom || []).map((id, i) => [String(id), i]));
      const at = (s) => (cpos.has(String(s.id)) ? cpos.get(String(s.id)) : 1e6 + pos.get(String(s.id)));
      const out = list.slice().sort((a, b) => at(a) - at(b));
      return dir === "desc" ? out.reverse() : out;
    }
    const f = val[by];
    const out = list.slice().sort((a, b) => {
      if (!f) return pos.get(String(a.id)) - pos.get(String(b.id));
      const x = f(a), y = f(b);
      return x < y ? -1 : x > y ? 1 : pos.get(String(a.id)) - pos.get(String(b.id));
    });
    return dir === "desc" ? out.reverse() : out;
  }
  function shuffle(a) {
    const out = a.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
  const ss = {
    get() { try { return JSON.parse(sessionStorage.getItem(SS)) || null; } catch (e) { return null; } },
    set(v) { try { sessionStorage.setItem(SS, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  // ----------------------------------------------------------------- player --
  function Player(props) {
    const list = props.list;
    const [i, setI] = React.useState(props.start || 0);
    const [src, setSrc] = React.useState(null);
    const [label, setLabel] = React.useState(true);
    const [paused, setPaused] = React.useState(false);
    const vid = React.useRef(null), box = React.useRef(null);
    const played = React.useRef(new Set()), watched = React.useRef(0), last = React.useRef(null);
    const s = list[i];
    const go = (n) => { if (n < 0) return; if (n >= list.length) { props.onClose(); return; } setI(n); };

    React.useEffect(() => {
      let ok = true;
      setSrc(null); watched.current = 0; last.current = null; setLabel(true);
      G.gql(`query($id: ID!) { findScene(id: $id) { paths { stream } } }`, { id: s.id }, { raw: true })
        .then((r) => ok && setSrc(r.findScene && r.findScene.paths.stream)).catch((e) => G.alertLine(e.message));
      const t = setTimeout(() => ok && setLabel(false), 3500);
      return () => { ok = false; clearTimeout(t); };
    }, [i]);

    React.useEffect(() => {
      const onKey = (e) => {
        const v = vid.current;
        if (e.key === "Escape") { e.preventDefault(); props.onClose(); return; }
        if (!v) return;
        if (e.key === "ArrowRight") { e.preventDefault(); v.currentTime = Math.min((v.duration || 1e9) - 0.5, v.currentTime + 10); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 10); }
        else if (e.key === "ArrowUp") { e.preventDefault(); go(i + 1); }
        else if (e.key === "ArrowDown") { e.preventDefault(); go(i - 1); }
        else if (e.key === " ") { e.preventDefault(); v.paused ? v.play() : v.pause(); }
        else return;
        e.stopPropagation();
      };
      // Esc in full screen only leaves full screen: that closes the player too.
      const onFs = () => { if (!document.fullscreenElement) props.onClose(); };
      window.addEventListener("keydown", onKey, true);
      document.addEventListener("fullscreenchange", onFs);
      return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("fullscreenchange", onFs); };
    }, [i]);

    // 30 seconds watched (not skipped) counts as a play, once per scene per session
    const onTime = () => {
      const v = vid.current;
      if (!v) return;
      const t = v.currentTime;
      if (last.current != null && t > last.current && t - last.current < 2) watched.current += t - last.current;
      last.current = t;
      if (watched.current >= 30 && !played.current.has(s.id)) {
        played.current.add(s.id);
        G.gql("mutation($id: ID!) { sceneAddPlay(id: $id) { count } }", { id: s.id }, { raw: true }).catch((e) => console.warn("[Goon UI] queue play", e));
      }
    };
    const f = (s.files || [])[0] || {};
    return api.ReactDOM.createPortal(h("div", { className: "gu-qp", ref: box },
      src ? h("video", { key: s.id, ref: vid, src, autoPlay: true, playsInline: true, className: "gu-qp-video",
        onClick: () => { const v = vid.current; if (v) v.paused ? v.play() : v.pause(); },
        onPlay: () => setPaused(false), onPause: () => setPaused(true),
        onEnded: () => go(i + 1), onTimeUpdate: onTime }) : h("div", { className: "gu-qp-wait gu-muted" }, "Loading…"),
      label || paused ? h("div", { className: "gu-qp-label" },
        h("div", { className: "gu-qp-title" }, s.title || f.basename),
        h("div", { className: "gu-qp-sub" }, `${i + 1} of ${list.length}` + (i >= props.queued ? " · recommended" : "") +
          " · ← → 10 s · click pauses · ↑ next · ↓ back · Esc closes")) : null,
      paused ? h("div", { className: "gu-qp-paused" }, G.icon("play", 64)) : null), document.body);
  }

  // ------------------------------------------------------------------- page --
  function QueuePage() {
    const all = G.useOptions();
    const o = Object.assign({}, G.DEFAULTS.queue, (all && all.queue) || {});
    const watch = G.watch.use();
    const order = Array.from(watch).map(String);
    const orderKey = order.join(",");
    const [scenes, setScenes] = React.useState(null);
    const [rec, setRec] = React.useState(() => { const v = ss.get(); return v && v.rec ? v.rec : null; });
    const [play, setPlay] = React.useState(null);   // {list, start, queued}

    // the queued scenes (kept when one is taken off, read again when one is added)
    React.useEffect(() => {
      let ok = true;
      G.watch.ready().then(() => {
        const ids = Array.from(G.watch.ids()).map(String);
        if (!ids.length) return { findScenes: { scenes: [] } };
        return G.gql(`query($ids: [ID!]) { findScenes(ids: $ids, filter: {per_page: -1}) { scenes { ${G.SCENE_FIELDS} } } }`, { ids }, { raw: true });
      }).then((r) => ok && setScenes(r.findScenes.scenes)).catch((e) => { console.warn("[Goon UI] queue", e); ok && setScenes([]); });
      return () => { ok = false; };
    }, [orderKey]);

    // recommended: like a random queued scene, never one already queued; kept for this visit
    const recKey = JSON.stringify([o.recommended, o.weights, o.genders, o.watched]);
    React.useEffect(() => {
      if (!scenes || !G.recommend) return undefined;
      const saved = ss.get();
      if (saved && saved.key === recKey && saved.rec) { setRec(saved.rec); return undefined; }
      let ok = true;
      G.recommend(o, Number(o.recommended) || 0, scenes, new Set(order)).then((r) => {
        if (!ok) return;
        setRec(r); ss.set({ key: recKey, rec: r });
      }).catch((e) => { console.warn("[Goon UI] queue recommended", e); ok && setRec([]); });
      return () => { ok = false; };
    }, [!!scenes, recKey]);

    // drag a card to move it; the new order shows until the sort changes, Save as custom keeps it
    const [draft, setDraft] = React.useState(null);   // scene ids in the dragged order
    const dragId = React.useRef(null);
    React.useEffect(() => { setDraft(null); }, [o.sort, o.direction]);
    const sorted = scenes ? sortScenes(scenes.filter((s) => watch.has(String(s.id))), order, o.sort, o.direction, o.custom) : [];
    const queued = draft ? (() => {
      const byId = new Map(sorted.map((s) => [String(s.id), s]));
      const out = draft.filter((id) => byId.has(id)).map((id) => byId.get(id));
      return out.concat(sorted.filter((s) => draft.indexOf(String(s.id)) < 0));
    })() : sorted;
    const moveOver = (overId) => {
      const from = dragId.current;
      if (!from || from === overId) return;
      const ids = queued.map((s) => String(s.id));
      const i = ids.indexOf(from), j = ids.indexOf(overId);
      if (i < 0 || j < 0) return;
      ids.splice(i, 1); ids.splice(j, 0, from);
      setDraft(ids);
    };
    const dragProps = (s) => ({
      key: s.id, className: "gu-queue-drag" + (dragId.current === String(s.id) ? " gu-queue-dragging" : ""), draggable: true,
      onDragStart: (e) => { dragId.current = String(s.id); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(s.id)); } catch (er) { /* old browser */ } },
      onDragEnter: (e) => { e.preventDefault(); moveOver(String(s.id)); },
      onDragOver: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; },
      onDrop: (e) => { e.preventDefault(); },
      onDragEnd: () => { dragId.current = null; setDraft((d) => (d ? d.slice() : d)); },
    });
    const saveCustom = () => {
      G.saveOptions({ queue: { custom: queued.map((s) => String(s.id)), sort: "custom", direction: "asc" } });
      setDraft(null);
      G.alertLine("Saved as Custom order");
    };
    const recs = o.hideRecommended ? [] : (rec || []).filter((s) => !watch.has(String(s.id)));
    // from: start at this scene of the list (a card clicked), else at the first
    const start = (list, from) => {
      const full = list.concat(recs);
      if (!full.length) return;
      try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); } catch (e) { /* no full screen */ }
      const at = from ? Math.max(0, full.findIndex((x) => String(x.id) === String(from.id))) : 0;
      setPlay({ list: full, start: at, queued: list.length });
    };
    const pick = (s) => start(queued, s);
    const close = () => {
      setPlay(null);
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    };
    const remove = (s) => G.watch.toggle(s.id, s.title).catch((e) => G.alertLine(e.message));

    return h("div", { className: "gu-home gu-queue" },
      h("div", { className: "gu-queue-bar" },
        h("h2", { className: "gu-queue-h" }, G.icon("eye", 22), " Queue", h("span", { className: "gu-muted" }, " · " + queued.length)),
        h("button", { type: "button", className: "btn btn-primary btn-sm", disabled: !queued.length && !recs.length, onClick: () => start(queued) },
          G.icon("play", 14), " Play now"),
        h("button", { type: "button", className: "btn btn-secondary btn-sm", disabled: !queued.length, onClick: () => start(shuffle(queued)) },
          G.icon("shuffle", 14), " Shuffle"),
        h("select", { className: "form-control gu-input gu-queue-sort", value: o.sort, "aria-label": "Sort the queue",
          onChange: (e) => G.saveOptions({ queue: { sort: e.target.value } }) }, SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-secondary btn-sm", title: o.direction === "desc" ? "Descending - click for ascending" : "Ascending - click for descending",
          onClick: () => G.saveOptions({ queue: { direction: o.direction === "desc" ? "asc" : "desc" } }) }, o.direction === "desc" ? "↓ Descending" : "↑ Ascending"),
        h("button", { type: "button", className: "btn btn-secondary btn-sm" + (draft ? " gu-queue-save-on" : ""), disabled: !queued.length,
          title: "Keep the order shown (drag cards to move them) as the Custom sort", onClick: saveCustom }, G.icon("check", 14), " Save as custom"),
        h("label", { className: "gu-check gu-queue-hide" },
          h("input", { type: "checkbox", checked: !!o.hideRecommended, onChange: (e) => G.saveOptions({ queue: { hideRecommended: e.target.checked } }) }),
          h("span", null, "Hide recommended"))),
      !scenes ? h("div", { className: "gu-muted gu-queue-empty" }, "Loading the queue…")
        : h("div", { className: "gu-home-grid" },
          queued.map((s) => h("div", dragProps(s), h(G.cards.Mini, { scene: s, counts: true, autoPreview: true, onPick: pick, onRemove: remove, removeTitle: "Take off the Queue" }))),
          recs.map((s, i) => h(G.cards.Mini, { key: "r" + s.id, scene: s, counts: true, autoPreview: true, onPick: pick, className: "gu-queue-rec" + (i === 0 && queued.length ? " gu-home-first" : "") }))),
      scenes && !queued.length ? h("div", { className: "gu-muted gu-queue-empty" }, "Nothing queued yet - add scenes with Queue on the player page or the ⋮ menu on a scene card.") : null,
      play ? h(Player, { list: play.list, start: play.start, queued: play.queued, onClose: close }) : null);
  }

  api.register.route("/queue", QueuePage);
})();
