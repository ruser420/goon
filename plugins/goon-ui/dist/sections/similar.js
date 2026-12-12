/*
 * Goon UI - similar scenes and the small picture-only scene card.
 *
 * G.similar.find(sceneId, settings, {count, skip, exclude}) -> [scene]
 *   settings = {weights: {performers, tags, studio, filename, o, plays, rating, date, length} (0-5),
 *               genders: [GENDER, ...] (empty = all), watched: 0|25|50|75|100}
 * Candidates are scenes that share a performer, a tag or the studio with the scene (the
 * orientation filter applies, as they are fetched like any scene list). Each gets a score:
 * every factor gives 0-1, times its weight. "watched" is the share of the list that may be
 * scenes already played. The scene itself is never in the list.
 *
 * G.cards.Mini: picture, a tiny duration badge, a small name and an ⓘ - Home and Similar use it.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const C = G.cards || (G.cards = {});

  const FIELDS = `id title date rating100 o_counter play_count organized
    files { duration size basename } paths { screenshot preview }
    studio { id name parent_studio { id } } performers { id name gender } tags { id name }`;
  G.SCENE_FIELDS = FIELDS;

  const cache = new Map();
  async function candidates(s) {
    const key = s.id;
    if (cache.has(key)) return cache.get(key);
    const ors = [];
    if (s.performers.length) ors.push({ performers: { value: s.performers.map((p) => p.id), modifier: "INCLUDES" } });
    if (s.tags.length) ors.push({ tags: { value: s.tags.map((t) => t.id), modifier: "INCLUDES", depth: 0 } });
    if (s.studio) ors.push({ studios: { value: [s.studio.id], modifier: "INCLUDES", depth: 0 } });
    let filter = null;
    ors.forEach((f) => { filter = filter ? Object.assign({}, f, { OR: filter }) : f; });
    const q = `query($f: SceneFilterType, $p: Int) { findScenes(scene_filter: $f, filter: {per_page: $p, sort: "random"}) { scenes { ${FIELDS} } } }`;
    let list = filter ? (await G.gql(q, { f: filter, p: 600 })).findScenes.scenes : [];
    if (list.length < 60) {   // few related scenes: add some random ones so the list can fill
      const more = (await G.gql(q, { f: null, p: 120 })).findScenes.scenes;
      const seen = new Set(list.map((x) => x.id));
      list = list.concat(more.filter((x) => !seen.has(x.id)));
    }
    const out = list.filter((x) => String(x.id) !== String(s.id));
    cache.set(key, out);
    return out;
  }

  const dur = (x) => ((x.files || [])[0] || {}).duration || 0;
  const year = (x) => (x.date ? Number(String(x.date).slice(0, 4)) + Number(String(x.date).slice(5, 7) || 6) / 12 : null);

  // Keywords of a file name: words of 3+ letters, without extensions, sizes, codecs or numbers.
  const JUNK = new Set(["mp4", "mkv", "avi", "wmv", "mov", "webm", "m4v", "flv", "hd", "uhd", "fhd", "4k", "8k", "hevc",
    "x264", "x265", "h264", "h265", "av1", "xxx", "web", "webrip", "webdl", "hdr", "fps", "60fps", "30fps", "the", "and",
    "with", "for", "from", "her", "his", "scene", "part", "full", "video", "clip", "mp4", "1080p", "720p", "2160p", "480p"]);
  const kwCache = new Map();
  function keywords(x) {
    if (kwCache.has(x.id)) return kwCache.get(x.id);
    const name = ((x.files || [])[0] || {}).basename || "";
    const words = new Set(name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[^A-Za-z0-9]+/).map((w) => w.toLowerCase()).filter((w) => w.length >= 3 && !JUNK.has(w) && !/^\d+[a-z]?$/.test(w)));
    kwCache.set(x.id, words);
    return words;
  }

  function score(s, list, set) {
    const w = Object.assign({ performers: 5, tags: 4, studio: 2, filename: 2, o: 2, plays: 1, rating: 3, date: 1, length: 1 }, set.weights || {});
    const genders = (set.genders || []).filter(Boolean);
    const mine = s.performers.filter((p) => !genders.length || genders.indexOf(p.gender) >= 0).map((p) => p.id);
    const tags = new Set(s.tags.map((t) => t.id));
    const maxO = Math.max(1, ...list.map((x) => x.o_counter || 0));
    const maxP = Math.max(1, ...list.map((x) => x.play_count || 0));
    const y = year(s), d = dur(s);
    return list.map((x) => {
      const f = {};
      f.performers = mine.length ? x.performers.filter((p) => mine.indexOf(p.id) >= 0).length / mine.length : 0;
      const xt = x.tags.map((t) => t.id);
      const both = xt.filter((t) => tags.has(t)).length;
      const union = new Set(xt.concat(Array.from(tags))).size;
      f.tags = union ? both / union : 0;
      f.studio = s.studio && x.studio ? (x.studio.id === s.studio.id ? 1
        : (x.studio.parent_studio && (x.studio.parent_studio.id === s.studio.id || (s.studio.parent_studio && x.studio.parent_studio.id === s.studio.parent_studio.id))) ? 0.5 : 0) : 0;
      f.o = Math.log1p(x.o_counter || 0) / Math.log1p(maxO);
      f.plays = Math.log1p(x.play_count || 0) / Math.log1p(maxP);
      f.rating = x.rating100 != null ? x.rating100 / 100 : 0.4;
      const ka = keywords(s), kb = keywords(x);
      let shared = 0; kb.forEach((k) => { if (ka.has(k)) shared++; });
      f.filename = ka.size && kb.size ? shared / Math.min(ka.size, kb.size) : 0;
      const xy = year(x);
      f.date = y != null && xy != null ? Math.max(0, 1 - Math.abs(y - xy) / 10) : 0;
      const xd = dur(x);
      f.length = d && xd ? Math.max(0, 1 - Math.abs(d - xd) / Math.max(d, xd)) : 0;
      let total = 0;
      Object.keys(f).forEach((k) => { total += f[k] * (Number(w[k]) || 0); });
      return { scene: x, score: total + Math.random() * 0.01 };
    }).sort((a, b) => b.score - a.score);
  }

  // Scored, then the played / not played mix applied over the whole ranking.
  function mix(ranked, watched) {
    const share = Math.max(0, Math.min(100, Number(watched == null ? 50 : watched))) / 100;
    const played = ranked.filter((r) => (r.scene.play_count || 0) > 0);
    const fresh = ranked.filter((r) => !((r.scene.play_count || 0) > 0));
    const out = [];
    let p = 0, f = 0;
    while (p < played.length || f < fresh.length) {
      const freshLeft = f < fresh.length, playedLeft = p < played.length && share > 0;
      if (!freshLeft && !playedLeft) break;
      // a played scene goes in while the list stays within the share (or nothing new is left)
      if (playedLeft && (!freshLeft || (p + 1) / (out.length + 1) <= share + 1e-9)) out.push(played[p++]);
      else out.push(fresh[f++]);
    }
    return out.map((r) => r.scene);
  }

  async function sceneOf(id) {
    const d = await G.gql(`query($id: ID!) { findScene(id: $id) { ${FIELDS} } }`, { id }, { raw: true });
    return d.findScene;
  }

  async function find(sceneOrId, set, opts) {
    opts = opts || {};
    const s = typeof sceneOrId === "object" ? sceneOrId : await sceneOf(sceneOrId);
    if (!s) return [];
    const ex = new Set((opts.exclude || []).map(String));
    const list = (await candidates(s)).filter((x) => !ex.has(String(x.id)));
    const ranked = mix(score(s, list, set || {}), (set || {}).watched);
    return ranked.slice(opts.skip || 0, (opts.skip || 0) + (opts.count || 12));
  }
  G.similar = { find, sceneOf, FIELDS };

  // -------------------------------------------------------------- mini card --
  // Previews: hover on desktop. On a phone (no hover): press and hold a card, and on Home
  // (autoPreview) the card nearest the middle of the screen plays by itself while scrolling.
  // Nothing plays while SFW is on.
  const TOUCH = window.matchMedia("(hover: none)");
  const feed = { els: new Map(), active: null, subs: new Set(), raf: 0 };
  function pickActive() {
    feed.raf = 0;
    const mid = window.innerHeight * 0.45;
    let best = null, bestD = Infinity;
    feed.els.forEach((el, key) => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight || !r.height) return;
      const d = Math.abs((r.top + r.bottom) / 2 - mid);
      if (d < bestD) { bestD = d; best = key; }
    });
    if (best !== feed.active) { feed.active = best; feed.subs.forEach((f) => f(best)); }
  }
  const schedule = () => { if (!feed.raf) feed.raf = requestAnimationFrame(pickActive); };
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  function useFeed(key, ref, on) {
    const [active, setActive] = React.useState(false);
    React.useEffect(() => {
      if (!on || !ref.current) return undefined;
      feed.els.set(key, ref.current);
      const sub = (k) => setActive(k === key);
      feed.subs.add(sub);
      schedule();
      return () => { feed.els.delete(key); feed.subs.delete(sub); if (feed.active === key) feed.active = null; };
    }, [key, on]);
    return on && active;
  }

  function Mini(props) {
    const s = props.scene;
    const file = (s.files || [])[0] || {};
    const [hover, setHover] = React.useState(false);
    const [held, setHeld] = React.useState(false);
    const ref = React.useRef(null);
    const hold = React.useRef({ t: 0, fired: false });
    const sfw = G.sfw && G.sfw.use ? G.sfw.use() : false;
    const inFeed = useFeed("m" + s.id + (props.className || ""), ref, !!props.autoPreview && TOUCH.matches);
    const href = "/scenes/" + s.id + (props.query || "");
    const play = !sfw && s.paths && s.paths.preview && (hover || held || inFeed);
    const touchStart = () => { hold.current.fired = false; clearTimeout(hold.current.t);
      hold.current.t = setTimeout(() => { hold.current.fired = true; setHeld(true); }, 350); };
    const touchEnd = () => { clearTimeout(hold.current.t); if (held) setTimeout(() => setHeld(false), 50); };
    return h("div", { className: "gu-mini" + (props.className ? " " + props.className : "") },
      h("a", { href, ref, className: "gu-mini-pic",
        onMouseEnter: () => { if (!TOUCH.matches) setHover(true); }, onMouseLeave: () => setHover(false),
        onTouchStart: touchStart, onTouchMove: () => clearTimeout(hold.current.t), onTouchEnd: touchEnd, onTouchCancel: touchEnd,
        onContextMenu: (e) => { if (TOUCH.matches) e.preventDefault(); },
        onClick: (e) => {
          if (hold.current.fired) { e.preventDefault(); hold.current.fired = false; return; }   // a hold only previews
          if (e.metaKey || e.ctrlKey || e.button === 1) return; e.preventDefault(); G.navigate(href);
        } },
        h("img", { src: s.paths && s.paths.screenshot, alt: "", loading: "lazy", draggable: false }),
        play ? h("video", { src: s.paths.preview, autoPlay: true, muted: true, loop: true, playsInline: true }) : null,
        file.duration ? h("span", { className: "gu-mini-dur" }, G.fmt.duration(file.duration)) : null),
      h("div", { className: "gu-mini-line" },
        h("span", { className: "gu-mini-name", title: s.title || file.basename }, s.title || file.basename),
        C.SceneInfo ? h(C.SceneInfo, { scene: s }) : null));
  }
  C.Mini = Mini;
})();
