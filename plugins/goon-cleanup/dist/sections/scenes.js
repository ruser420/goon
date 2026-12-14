/*
 * Cleanup - Scenes section: registration + scene data shared by all Scenes pages.
 *
 * Each page lives in its own file (scenes-review.js, ...) and puts its component on
 * window.CleanupScenes (e.g. CleanupScenes.Review), looked up when the page is drawn.
 * Classes in this section start with cu-scenes-.
 */
(function () {
  "use strict";
  const S = (window.CleanupScenes = window.CleanupScenes || {});

  // ---------------------------------------------------------- loading --

  const FIELDS = `id title details date rating100 organized o_counter play_count created_at
    files { basename path size duration }
    paths { screenshot preview }
    studio { id name } performers { id name } tags { id name }`;

  // one page of scenes, sorted and filtered by Stash itself
  //   opts: { page, perPage, sort, dir ("asc"|"desc"), q, f (sidebar filters) }
  // -> { count, filesize, duration, scenes: [...] }
  // run a scene query; if Stash doesn't know the tags "excludes" field, switch to the fallback once
  async function withTagFallback(run) {
    try { return await run(); }
    catch (e) {
      if (S.legacyTags || !/excludes/i.test(e.message)) throw e;
      S.legacyTags = true;
      return run();
    }
  }

  S.withTagFallback = withTagFallback;

  S.loadPage = async function loadPage(opts) {
    const d = await withTagFallback(() => window.Cleanup.gql(
      `query($f: FindFilterType, $sf: SceneFilterType) {
        findScenes(filter: $f, scene_filter: $sf) { count filesize duration scenes { ${FIELDS} } } }`,
      { f: S.findFilter(opts), sf: S.sceneFilter(opts.f || {}, opts.extra, opts.review) }));
    const r = d.findScenes;
    return { count: r.count, filesize: r.filesize || 0, duration: r.duration || 0, scenes: r.scenes.map(S.shape) };
  };

  // how many scenes match (for the quick-view counts)
  S.countOnly = async function countOnly(f, extra, q, review) {
    const d = await withTagFallback(() => window.Cleanup.gql(
      "query($f: FindFilterType, $sf: SceneFilterType) { findScenes(filter: $f, scene_filter: $sf) { count } }",
      { f: Object.assign({ per_page: 1, page: 1 }, q ? { q } : {}), sf: S.sceneFilter(f, extra, review) }));
    return d.findScenes.count;
  };

  S.findFilter = (o) => Object.assign(
    { page: o.page || 1, per_page: o.perPage || 100, sort: o.sort || "created_at", direction: o.dir === "asc" ? "ASC" : "DESC" },
    o.q ? { q: o.q } : {});

  // sidebar filters -> Stash's SceneFilterType
  //   f: { lenMin, lenMax (minutes), rateMin, rateMax (stars 1-5), unrated (bool),
  //        organized, studio, tags, performers: "any" | "yes" | "no",
  //        hasTags [{id,name}], hasMode "all" | "any", notTags [{id,name}] }   (no sub-tags)
  //   extra: a view's own filter (e.g. O's > 0)
  //   review: names in review_me.txt (used when f.review is on): title is one of them, or - for a
  //   scene listed by its file name - the path contains it
  S.sceneFilter = function sceneFilter(f, extra, review) {
    const sf = Object.assign({}, extra || {});
    const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
    const lo = num(f.lenMin), hi = num(f.lenMax);
    if (lo != null && hi != null) sf.duration = { modifier: "BETWEEN", value: Math.round(lo * 60), value2: Math.round(hi * 60) };
    else if (lo != null) sf.duration = { modifier: "GREATER_THAN", value: Math.max(0, Math.round(lo * 60) - 1) };
    else if (hi != null) sf.duration = { modifier: "LESS_THAN", value: Math.round(hi * 60) + 1 };
    // rating: Stash stores 0-100 (1 star = 20); a half star in between counts with the lower star
    const rlo = num(f.rateMin), rhi = num(f.rateMax);
    if (f.unrated) sf.rating100 = { modifier: "IS_NULL", value: 0 };
    else if (rlo != null && rhi != null) sf.rating100 = { modifier: "BETWEEN", value: rlo * 20, value2: rhi * 20 + 19 };
    else if (rlo != null) sf.rating100 = { modifier: "GREATER_THAN", value: rlo * 20 - 1 };
    else if (rhi != null) sf.rating100 = { modifier: "LESS_THAN", value: rhi * 20 + 20 };
    if (f.organized === "yes") sf.organized = true;
    if (f.organized === "no") sf.organized = false;
    if (f.studio === "yes") sf.studios = { modifier: "NOT_NULL" };
    if (f.studio === "no") sf.studios = { modifier: "IS_NULL" };
    if (f.tags === "yes") sf.tag_count = { modifier: "GREATER_THAN", value: 0 };
    if (f.tags === "no") sf.tag_count = { modifier: "EQUALS", value: 0 };
    // Has / Doesn't have tags: one tags rule ("these, excluding those"). Older Stash without
    // "excludes": the exclusion goes in an AND sub-filter instead (S.legacyTags, set automatically).
    const inc = (f.hasTags || []).map((t) => t.id), exc = (f.notTags || []).map((t) => t.id);
    const incMod = f.hasMode === "any" ? "INCLUDES" : "INCLUDES_ALL";
    if (inc.length && exc.length) {
      if (S.legacyTags) {
        sf.tags = { value: inc, modifier: incMod, depth: 0 };
        sf.AND = { tags: { value: exc, modifier: "EXCLUDES", depth: 0 } };
      } else sf.tags = { value: inc, modifier: incMod, excludes: exc, depth: 0 };
    } else if (inc.length) sf.tags = { value: inc, modifier: incMod, depth: 0 };
    else if (exc.length) sf.tags = { value: exc, modifier: "EXCLUDES", depth: 0 };
    if (f.performers === "yes") sf.performer_count = { modifier: "GREATER_THAN", value: 0 };
    if (f.performers === "no") sf.performer_count = { modifier: "EQUALS", value: 0 };
    if (f.review) {
      // one OR chain: (title = a) OR (title = b) OR (path contains "c.mp4") ...; nothing listed = no scenes
      let chain = { id: { modifier: "EQUALS", value: 0 } };
      for (const n of [...(review || [])].reverse()) {
        const one = /\.[a-z0-9]{2,4}$/i.test(n) ? { path: { modifier: "INCLUDES", value: n } } : { title: { modifier: "EQUALS", value: n } };
        chain = Object.assign(one, { OR: chain });
      }
      if (sf.AND) sf.AND = Object.assign({}, sf.AND, { AND: chain }); else sf.AND = chain;
    }
    return sf;
  };

  // does an (edited) scene still match the sidebar filters? Checks what the Modify panel can
  // change: organized, studio, tags, performers, Has / Doesn't have tags.
  S.stillMatches = function stillMatches(sc, f) {
    const yn = (v, has) => v === "any" || !v || (v === "yes") === has;
    if (f.organized === "yes" && !sc.organized) return false;
    if (f.organized === "no" && sc.organized) return false;
    if (!yn(f.studio, !!sc.studio) || !yn(f.tags, sc.tags.length > 0) || !yn(f.performers, sc.performers.length > 0)) return false;
    const ids = new Set(sc.tags.map((t) => t.id));
    const inc = (f.hasTags || []).map((t) => t.id);
    if (inc.length && !(f.hasMode === "any" ? inc.some((id) => ids.has(id)) : inc.every((id) => ids.has(id)))) return false;
    if ((f.notTags || []).some((t) => ids.has(t.id))) return false;
    return true;
  };

  // a scene in the shape the pages use
  S.shape = function shape(s) {
    const file = (s.files || [])[0] || {};
    return {
      id: s.id,
      title: s.title || "",
      filename: file.basename || "",
      path: file.path || "",
      name: s.title || file.basename || `Scene ${s.id}`,
      details: s.details || "",
      date: s.date || "",
      rating: s.rating100 == null ? null : s.rating100,   // 0-100
      organized: !!s.organized,
      os: s.o_counter || 0,
      plays: s.play_count || 0,
      created: s.created_at || "",
      size: (s.files || []).reduce((n, x) => n + (x.size || 0), 0),
      duration: file.duration || 0,
      screenshot: (s.paths && s.paths.screenshot) || "",
      preview: (s.paths && s.paths.preview) || "",
      studio: s.studio || null,
      performers: s.performers || [],
      tags: s.tags || [],
    };
  };

  // one scene, fresh from Stash
  S.getScene = async function getScene(id) {
    const d = await window.Cleanup.gql(`query($id: ID!) { findScene(id: $id) { ${FIELDS} } }`, { id });
    return d.findScene ? S.shape(d.findScene) : null;
  };

  // ---------------------------------------------------------- changes --
  // Every change is written to the Cleanup log (data/goon/goon-cleanup/cleanup_log.txt).

  S.log = async function log(line) {
    try { await window.Cleanup.op("scenes.log", { line }); return true; }
    catch (e) { console.warn("[Goon Cleanup] log failed", e); return false; }
  };
  const logWarn = async (line) => ((await S.log(line)) ? "" : "Couldn't write the log file.");

  // fields: { title, date, details, studio (obj|null), performers [obj], tags [obj], organized }
  // -> { scene (fresh), warn }
  S.updateScene = async function updateScene(scene, fields) {
    await window.Cleanup.gql(`mutation($i: SceneUpdateInput!) { sceneUpdate(input: $i) { id } }`, { i: {
      id: scene.id,
      title: fields.title,
      date: fields.date || null,
      details: fields.details,
      studio_id: fields.studio ? fields.studio.id : null,
      performer_ids: fields.performers.map((p) => p.id),
      tag_ids: fields.tags.map((t) => t.id),
      organized: !!fields.organized,
    } });
    const changed = [];
    if (fields.title !== scene.title) changed.push("title");
    if ((fields.date || "") !== scene.date) changed.push("date");
    if (fields.details !== scene.details) changed.push("description");
    if ((fields.studio && fields.studio.id) !== (scene.studio && scene.studio.id)) changed.push("studio");
    const ids = (l) => l.map((x) => x.id).sort().join(",");
    if (ids(fields.performers) !== ids(scene.performers)) changed.push("performers");
    if (ids(fields.tags) !== ids(scene.tags)) changed.push("tags");
    if (!!fields.organized !== scene.organized) changed.push("organized");
    const warn = await logWarn(`EDIT    "${fields.title || scene.name}" (id ${scene.id}): ${changed.join(", ") || "no changes"}`);
    return { scene: await S.getScene(scene.id), warn };
  };

  // play history: +1 / -1 / reset. -> new play count
  S.changePlays = async function changePlays(scene, how) {
    const gql = window.Cleanup.gql;
    let count;
    if (how === "add") count = (await gql("mutation($id: ID!) { sceneAddPlay(id: $id) { count } }", { id: scene.id })).sceneAddPlay.count;
    else if (how === "remove") count = (await gql("mutation($id: ID!) { sceneDeletePlay(id: $id) { count } }", { id: scene.id })).sceneDeletePlay.count;
    else count = (await gql("mutation($id: ID!) { sceneResetPlayCount(id: $id) }", { id: scene.id })).sceneResetPlayCount;
    await S.log(`PLAYS   "${scene.name}" (id ${scene.id}): ${how} -> ${count}`);
    return count;
  };

  // delete the scene from Stash AND its video file + generated files from disk (can't be undone)
  S.deleteScene = async function deleteScene(scene) {
    await window.Cleanup.gql("mutation($i: SceneDestroyInput!) { sceneDestroy(input: $i) }",
      { i: { id: scene.id, delete_file: true, delete_generated: true } });
    return logWarn(`DELETE  "${scene.name}" (id ${scene.id}, ${S.fmtSize(scene.size)}) file: ${scene.path}`);
  };

  // ----------------------------------------------------- query_me.txt --
  // "scene | <text> | 80" lines in /plugins/data/global/query_me.txt: the row's quick Query adds 80,
  // (86 "scene from cleanup review" was dropped 2026-12-14; old lines with it are left as they are.)
  // Text: "Performer - Performer -- Title", else "Performer - Performer", else "Title",
  // else the filename broken apart into words.

  const JUNK = new Set(["mp4", "mkv", "avi", "wmv", "mov", "webm", "m4v", "flv", "ts", "hd", "uhd", "fhd", "sd", "4k", "8k",
    "hevc", "x264", "x265", "h264", "h265", "av1", "xxx", "web", "dl", "webrip", "webdl", "hdr", "fps", "60fps", "30fps"]);
  S.cleanFilename = function cleanFilename(name) {
    const base = String(name || "").replace(/\.[a-z0-9]{2,4}$/i, "");
    const words = base
      .replace(/([a-z])([A-Z])/g, "$1 $2")          // ExampleTitle -> Example Title
      .split(/[\s._\-\[\]()+,]+/)
      .map((w) => w.toLowerCase())
      .filter((w) => w && !JUNK.has(w) && !/^\d+$/.test(w) && !/^\d{3,4}[pi]$/.test(w));
    return words.join(" ") || base;
  };
  S.queryText = function queryText(scene) {
    const perf = scene.performers.map((p) => p.name).join(" - ");
    const title = (scene.title || "").trim();
    if (perf && title) return `${perf} -- ${title}`;
    return perf || title || S.cleanFilename(scene.filename);
  };
  S.queryKey = (scene) => S.queryText(scene).split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  // -> Set of the lowercase texts listed
  S.QUERY_IDS = [{ id: "80", title: "Scene lookup" }];
  S.QUERY_LOWEST = "80";
  // -> Map lowercase text -> [identifiers]
  S.queryList = async function queryList() {
    return new Map(Object.entries((await window.Cleanup.op("scenes.query_list", {})) || {}));
  };
  // -> identifiers now on that line
  S.querySet = async (scene, ident, on) => ((await window.Cleanup.op("scenes.query_set", { text: S.queryText(scene), ident, on: on ? "true" : "false" })).ids || []);

  // the confirm text for deleting a scene
  S.deleteText = (scene) => `Delete "${scene.name}"${scene.size ? ` (${S.fmtSize(scene.size)})` : ""}? `
    + "It's removed from Stash and its video file and generated files are deleted from disk. Can't be undone.";

  // find studios / performers / tags by name (most scenes first)
  const KINDS = { studio: ["findStudios", "studios"], performer: ["findPerformers", "performers"], tag: ["findTags", "tags"] };
  S.searchNames = async function searchNames(kind, q) {
    const [fn, list] = KINDS[kind];
    const gql = window.Cleanup.gql;
    const run = (sorted) => gql(`query($q: String!) { ${fn}(filter: { q: $q, per_page: 15${sorted ? ', sort: "scenes_count", direction: DESC' : ""} }) { ${list} { id name scene_count } } }`, { q });
    let d;
    try { d = await run(true); } catch (e) { d = await run(false); }
    return d[fn][list];
  };

  // --------------------------------------------------------- pickers --
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // search box for a studio / performer / tag (lives in goon-cleanup.js, shared with Performers)
  S.Picker = function Picker(props) { return h(window.Cleanup.NamePicker, props); };

  // --------------------------------------------------------- formats --

  S.fmtSize = function fmtSize(b) {
    if (!b) return "–";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)) + " " + u[i];
  };

  S.fmtLength = function fmtLength(sec) {
    if (!sec) return "–";
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  };

  S.fmtStars = (r) => (r == null ? "unrated" : "★".repeat(Math.floor(r / 20)) + (r % 20 >= 10 ? "½" : "") + ` (${(r / 20).toFixed(1).replace(/\.0$/, "")})`);
  S.fmtHours = (sec) => (sec ? Math.round(sec / 3600).toLocaleString() + " h" : "0 h");
  S.fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : "–");

  // ------------------------------------------------------- register --

  const page = (name) => function ScenesPage(props) {
    const C = window.Cleanup;
    return C.h(S[name] || C.UnderConstruction, props);
  };

  (window.CleanupQueue = window.CleanupQueue || []).push({
    id: "scenes",
    label: "Scenes",
    order: 10,
    pages: [
      { id: "review", label: "Review", component: page("Review") },
      { id: "files", label: "Files", component: page("Files") },   // scenes-files.js (replaces Librarian)
    ],
  });
})();
