/*
 * Cleanup - Scenes › Files: a file browser for scene files that renames / moves them where your
 * Files patterns say (replaces the Librarian plugin; same pattern language, scripts/naming.py).
 *
 * Left: Check whole library, History (Undo), the folder tree (file counts; ● = a file shown from
 * there needs moving), then the same filters as Scenes › Review (quick views, ★ Make default -
 * the whole sidebar but search and folder -, every filter, Show all / needs moving / problems,
 * sort, per page). Right: the scenes Stash finds (newest first by default), one row per file:
 * thumbnail, name, its folder, size, length, resolution, organized, and where the file belongs.
 * Picking a folder narrows the list to it (and its sub-folders when ticked) and lists its sub-folders. Tick files -> "Move where they belong" or "Move to folder…";
 * ✎ renames one file by hand. Every move goes through Stash (moveFiles) and can be undone.
 * Also: window.CleanupFiles.SettingsTab - the Files tab of Cleanup's ⚙ Settings.
 * Classes start with cu-files-.
 */
(function () {
  "use strict";
  const S = (window.CleanupScenes = window.CleanupScenes || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const C = () => window.Cleanup;
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const BATCH = 25;          // scenes per move call
  const PLAN_MAX = 400;      // scenes worked out at once for the folder on screen

  // ------------------------------------------------------------ helpers --
  const sepOf = (p) => (String(p).indexOf("\\") !== -1 && String(p).indexOf("/") === -1 ? "\\" : "/");
  function splitPath(p) {
    const s = String(p || "");
    const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
    return i === -1 ? { folder: "", name: s } : { folder: s.slice(0, i), name: s.slice(i + 1) };
  }
  const trimSep = (p) => String(p || "").replace(/[\\/]+$/, "");
  const under = (path, folder) => { const f = trimSep(folder); return path === f || path.startsWith(f + "/") || path.startsWith(f + "\\"); };
  function fmtSize(b) {
    if (!b) return "";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0, n = b;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
  }
  function fmtDur(s) {
    if (!s) return "";
    s = Math.round(s);
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return (hh ? hh + ":" + String(mm).padStart(2, "0") : mm) + ":" + String(ss).padStart(2, "0");
  }
  function resLabel(w, h2) {
    if (!w || !h2) return "";
    const n = Math.min(w, h2);
    for (const [lim, l] of [[3840, "8K"], [1920, "4K"], [1440, "1440p"], [1080, "1080p"], [720, "720p"], [540, "540p"], [480, "480p"], [360, "360p"], [240, "240p"]]) if (n >= lim) return l;
    return n + "p";
  }
  // one id for every move of one action, so Undo takes them all back together
  const newRun = (kind) => `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${kind}-${Math.floor(Math.random() * 9000 + 1000)}`;
  // a path shown relative to the library folder it is in
  function rel(p, roots) {
    for (const r of roots) if (under(p, r) && p !== trimSep(r)) return p.slice(trimSep(r).length + 1);
    return p;
  }

  // folder tree: { path, name, children: Map, count (files inside, all levels) }
  function buildTree(files, roots) {
    const top = new Map();
    const node = (path, name) => ({ path, name, children: new Map(), count: 0 });
    const rootList = roots.map(trimSep).sort((a, b) => b.length - a.length);
    for (const f of files) {
      const root = rootList.find((r) => under(f.folder, r)) || f.folder.split(/[\\/]/).slice(0, 2).join("/") || "/";
      if (!top.has(root)) top.set(root, node(root, root));
      let n = top.get(root);
      n.count++;
      const restPath = f.folder.slice(root.length).replace(/^[\\/]+/, "");
      if (!restPath) continue;
      let acc = root;
      for (const part of restPath.split(/[\\/]/)) {
        acc = acc + sepOf(root) + part;
        if (!n.children.has(part)) n.children.set(part, node(acc, part));
        n = n.children.get(part);
        n.count++;
      }
    }
    for (const r of roots.map(trimSep)) if (!top.has(r)) top.set(r, node(r, r));
    return Array.from(top.values()).sort((a, b) => a.path.localeCompare(b.path));
  }
  function findNode(tree, path) {
    const p = trimSep(path);
    for (const t of tree) {
      if (t.path === p) return t;
      if (under(p, t.path)) {
        let n = t;
        for (const part of p.slice(t.path.length).replace(/^[\\/]+/, "").split(/[\\/]/)) {
          n = n.children.get(part);
          if (!n) return null;
        }
        return n;
      }
    }
    return null;
  }

  // ------------------------------------------------------------ tree view --
  function Tree({ nodes, cur, open, setOpen, onPick, flagged }) {
    return h("ul", { className: "cu-files-tree" }, nodes.map((n) => {
      const kids = Array.from(n.children.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      const isOpen = open.has(n.path);
      const flag = flagged && Array.from(flagged).some((f) => under(f, n.path));
      return h("li", { key: n.path },
        h("div", { className: "cu-files-tnode" + (cur === n.path ? " active" : "") },
          kids.length ? h("button", { type: "button", className: "cu-files-twisty", onClick: () => setOpen(n.path, !isOpen) }, isOpen ? "▾" : "▸")
            : h("span", { className: "cu-files-twisty" }),
          h("button", { type: "button", className: "cu-files-tname", title: n.path, onClick: () => onPick(n.path) },
            h("span", null, "📁 " + n.name), flag ? h("span", { className: "cu-files-dot", title: "Something in here needs moving" }) : null,
            h("span", { className: "cu-files-count" }, n.count.toLocaleString()))),
        isOpen && kids.length ? h(Tree, { nodes: kids, cur, open, setOpen, onPick, flagged }) : null);
    }));
  }

  // ------------------------------------------------------------ dialogs --
  function MoveTo({ files, folders, onCancel, onDone }) {
    const { useState } = C().React;
    const [dest, setDest] = useState(files.length ? files[0].folder : "");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function go() {
      setBusy(true); setErr(null);
      const results = [];
      const run = newRun("manual");
      try {
        for (const f of files) {
          const r = await C().op("files.move_file", { file: f.id, folder: dest.trim(), basename: f.name, from: f.path, scene: f.scene.id, title: f.scene.title, run });
          results.push(...r.results);
        }
        onDone(results);
      } catch (e) { setErr(e.message); setBusy(false); }
    }
    return h("div", { className: "cu-files-back", onClick: () => !busy && onCancel() },
      h("div", { className: "cu-files-box", onClick: (e) => e.stopPropagation() },
        h("h5", null, `Move ${plural(files.length, "file")} to a folder`),
        h("div", { className: "cu-files-muted cu-files-small" }, "The names stay the same. A folder that doesn't exist yet is made (inside a library folder only)."),
        h("input", { className: "form-control form-control-sm mt-2", list: "cu-files-folders", value: dest, onChange: (e) => setDest(e.target.value), autoFocus: true }),
        h("datalist", { id: "cu-files-folders" }, folders.map((f) => h("option", { key: f, value: f }))),
        err ? h("div", { className: "cu-files-err mt-2" }, err) : null,
        h("div", { className: "cu-files-boxfoot" },
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: onCancel }, "Cancel"),
          h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !dest.trim(), onClick: go }, busy ? "Moving…" : "Move"))));
  }

  function History({ onBack, onChanged }) {
    const { useState, useEffect } = C().React;
    const [runs, setRuns] = useState(null);
    const [err, setErr] = useState(null);
    const [openRun, setOpenRun] = useState(null);
    const [busy, setBusy] = useState(null);
    const load = () => C().op("files.runs", { limit: 50 }).then(setRuns).catch((e) => setErr(e.message));
    useEffect(() => { load(); }, []);
    async function undo(r) {
      setBusy(r.run); setErr(null);
      try {
        const res = await C().op("files.undo", { run: r.run });
        const bad = res.results.filter((x) => !x.ok);
        if (bad.length) setErr(`${plural(bad.length, "file")} couldn't be moved back: ${bad[0].error}`);
        await load(); onChanged();
      } catch (e) { setErr(e.message); }
      setBusy(null);
    }
    const KIND = { auto: "Auto-rename", bulk: "Moved", manual: "By hand", undo: "Undo", download: "Download (Goon Browser)" };
    return h("div", { className: "cu-files-panel" },
      h("div", { className: "cu-files-panelhead" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onBack }, "← Back"),
        h("h5", { className: "m-0" }, "History")),
      h("div", { className: "cu-files-muted cu-files-small mb-2" }, "Every move Cleanup made, newest first. Undo moves a run's files back where they were (only files that are still where Cleanup put them)."),
      err ? h("div", { className: "cu-files-err mb-2" }, err) : null,
      runs == null ? h("div", { className: "cu-files-muted" }, "Loading…")
        : !runs.length ? h("div", { className: "cu-files-muted" }, "Nothing moved yet.")
          : runs.map((r) => h("div", { key: r.run, className: "cu-files-run" },
            h("div", { className: "cu-files-runhead" },
              h("button", { type: "button", className: "cu-files-runtoggle", onClick: () => setOpenRun(openRun === r.run ? null : r.run) },
                (openRun === r.run ? "▾ " : "▸ ") + `${r.at} · ${KIND[r.kind] || r.kind} · ${plural(r.moved, "file")}` + (r.failed ? ` · ${r.failed} failed` : "")),
              r.kind === "undo" ? null : r.undone ? h("span", { className: "cu-files-muted cu-files-small" }, "undone")
                : r.moved ? h("button", { type: "button", className: "btn btn-sm btn-outline-warning", disabled: !!busy, onClick: () => undo(r) }, busy === r.run ? "Undoing…" : "↶ Undo") : null),
            openRun === r.run ? h("div", { className: "cu-files-runitems" }, r.items.map((x, i) => h("div", { key: i, className: x.ok ? "" : "cu-files-err" },
              h("div", { className: "cu-files-from" }, x.from), h("div", { className: "cu-files-to" }, "→ " + x.to + (x.error ? `  (${x.error})` : ""))))) : null)));
  }

  // the whole library at once: what needs moving, what can't be worked out
  function Check({ roots, onBack, onMoved }) {
    const { useState, useEffect } = C().React;
    const [res, setRes] = useState(null);
    const [err, setErr] = useState(null);
    const [prog, setProg] = useState(null);   // { done, total, failed }
    const [note, setNote] = useState(null);
    const scan = () => { setRes(null); setErr(null); C().op("files.scan", {}).then(setRes).catch((e) => setErr(e.message)); };
    useEffect(scan, []);
    async function moveAll() {
      const ids = res.need.map((p) => p.sceneId);
      const run = newRun("bulk");
      let failed = 0, moved = 0;
      setProg({ done: 0, total: ids.length, failed: 0 });
      for (let i = 0; i < ids.length; i += BATCH) {
        try {
          const r = await C().op("files.move", { ids: ids.slice(i, i + BATCH), kind: "bulk", run });
          moved += r.results.filter((x) => x.ok).length; failed += r.results.filter((x) => !x.ok).length;
        } catch (e) { failed += Math.min(BATCH, ids.length - i); }
        setProg({ done: Math.min(ids.length, i + BATCH), total: ids.length, failed });
      }
      setProg(null);
      setNote(`${plural(moved, "file")} moved` + (failed ? `, ${failed} not moved (see History)` : "") + ".");
      onMoved(); scan();
    }
    const SKIP = { not_organized: "not organized", no_files: "no files", nothing_to_change: "both patterns are {current}" };
    return h("div", { className: "cu-files-panel" },
      h("div", { className: "cu-files-panelhead" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: !!prog, onClick: onBack }, "← Back"),
        h("h5", { className: "m-0" }, "Whole library")),
      note ? h("div", { className: "alert alert-info py-1" }, note) : null,
      err ? h("div", { className: "cu-files-err" }, err)
        : !res ? h("div", { className: "cu-files-muted" }, "Working out where every scene belongs…")
          : h("div", null,
            h("div", { className: "cu-files-summary" },
              `${plural(res.total, "scene")}: ${res.inPlace.toLocaleString()} in place, ${res.need.length.toLocaleString()} to move, ${res.errors.length.toLocaleString()} with problems`
              + (Object.keys(res.skipped).length ? ", skipped: " + Object.entries(res.skipped).map(([k, n]) => `${n.toLocaleString()} ${SKIP[k] || k}`).join(", ") : "") + "."),
            res.need.length ? h("div", { className: "my-2" },
              h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: !!prog, onClick: moveAll },
                prog ? `Moving… ${prog.done.toLocaleString()} / ${prog.total.toLocaleString()} scenes` : `Move ${plural(res.need.length, "scene")} where they belong`),
              prog ? h("div", { className: "cu-files-bar" }, h("div", { style: { width: `${(100 * prog.done) / prog.total}%` } })) : null) : null,
            res.need.length ? h("h6", { className: "mt-3" }, "To move") : null,
            res.need.slice(0, 300).map((p) => h("div", { key: p.sceneId, className: "cu-files-planrow" },
              h("a", { href: "/scenes/" + p.sceneId, target: "_blank", rel: "noreferrer" }, p.title || "scene " + p.sceneId),
              p.files.filter((f) => !f.unchanged).map((f) => h("div", { key: f.fileId },
                h("div", { className: "cu-files-from" }, rel(f.from, roots)), h("div", { className: "cu-files-to" }, "→ " + rel(f.to, roots)))))),
            res.need.length > 300 ? h("div", { className: "cu-files-muted" }, `…and ${(res.need.length - 300).toLocaleString()} more.`) : null,
            res.errors.length ? h("h6", { className: "mt-3" }, "Problems (not moved)") : null,
            res.errors.slice(0, 300).map((p) => h("div", { key: p.sceneId, className: "cu-files-planrow" },
              h("a", { href: "/scenes/" + p.sceneId, target: "_blank", rel: "noreferrer" }, p.title || "scene " + p.sceneId),
              h("span", { className: "cu-files-warn" }, " " + p.message)))));
  }

  // ------------------------------------------------------------ page --
  // Left: Files + Check whole library + History at the top, the folder tree, then the same
  // filters as Scenes › Review (quick views with counts, ★ Make default, every filter, sort, per page).
  // Right: the scenes Stash finds for those filters (newest first by default), one row per file;
  // picking a folder in the tree narrows it to that folder (and its sub-folders if ticked).
  const CFG_DEFAULT = "scenesFilesDefault";
  const LIST_FIELDS = "id title organized paths { screenshot } files { id path size duration width height }";
  const reEsc = (s) => String(s).replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");
  function folderFilter(folder, deep) {
    if (!folder) return null;
    const esc = reEsc(trimSep(folder)) + "/";
    return { path: { modifier: "MATCHES_REGEX", value: deep ? "^" + esc : "^" + esc + "[^/]+$" } };
  }
  async function loadScenes(opts) {
    const d = await S.withTagFallback(() => C().gql(
      `query($f: FindFilterType, $sf: SceneFilterType) { findScenes(filter: $f, scene_filter: $sf) { count filesize duration scenes { ${LIST_FIELDS} } } }`,
      { f: S.findFilter(opts), sf: S.sceneFilter(opts.f || {}, opts.extra, opts.review) }));
    return d.findScenes;
  }
  // every folder with scene files (for the tree)
  async function loadFolders() {
    const d = await C().gql("{ findScenes(filter: { per_page: -1 }) { scenes { files { path } } } }");
    const out = [];
    for (const s of d.findScenes.scenes) for (const f of s.files || []) out.push({ folder: splitPath(f.path).folder });
    return out;
  }
  function fileRows(scenes, folder, deep) {
    const out = [];
    for (const s of scenes) for (const f of s.files || []) {
      const sp = splitPath(f.path);
      if (folder && !(deep ? under(sp.folder, folder) : trimSep(sp.folder) === trimSep(folder))) continue;
      out.push({ id: String(f.id), path: f.path, folder: sp.folder, name: sp.name, size: f.size, duration: f.duration,
        width: f.width, height: f.height, scene: { id: String(s.id), title: s.title || "", organized: !!s.organized, shot: s.paths && s.paths.screenshot } });
    }
    return out;
  }

  S.Files = function Files() {
    const { useState, useEffect, useMemo, useRef } = C().React;
    const K = S.reviewKit;
    const snapAll = (view, sort, per, f, deep, show) => Object.assign(K.snap(view, sort, per, f), { deep: !!deep, show: show || "all" });
    const [view, setView] = useState("recent");
    const [sort, setSort] = useState(K.viewOf("recent").sort);
    const [per, setPer] = useState(100);
    const [f, setF] = useState(K.BLANK);
    const [deep, setDeep] = useState(false);
    const [show, setShow] = useState("all");      // all | move | problems (on the rows loaded)
    const [saved, setSaved] = useState(snapAll("recent", null, 100, K.BLANK, false, "all"));
    const [ready, setReady] = useState(false);
    const [search, setSearch] = useState("");
    const [q, setQ] = useState("");
    const [folder, setFolder] = useState(null);
    const rv = C().useReview("scene");
    const rvNames = f.review && rv ? [...rv].sort() : null;
    const rvKey = rvNames ? rvNames.join("\n") : "";
    const waitRv = f.review && !rv;

    const [data, setData] = useState(null);       // { count, filesize, duration, scenes, page }
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [counts, setCounts] = useState({});
    const [folders, setFolders] = useState(null);
    const [roots, setRoots] = useState([]);
    const [open, setOpenSet] = useState(new Set());
    const [plans, setPlans] = useState({});       // fileId -> { to, unchanged } | { problem, skipped }
    const [planning, setPlanning] = useState(false);
    const [sel, setSel] = useState(new Set());
    const [panel, setPanel] = useState(null);     // null | "history" | "check"
    const [dialog, setDialog] = useState(null);
    const [note, setNote] = useState(null);       // { text, run }
    const [busy, setBusy] = useState(false);
    const [renaming, setRenaming] = useState(null);
    const [empties, setEmpties] = useState(null);
    const req = useRef(0), planRun = useRef(0), touched = useRef(false);

    useEffect(() => {
      C().getConfig().then((cfg) => {
        const d = C().readDefault(cfg, CFG_DEFAULT);
        const st = d ? snapAll(d.view, d.sort, d.per, d.f, d.deep, d.show) : snapAll("recent", null, 100, K.BLANK, false, "all");
        setSaved(st);
        if (!touched.current) apply(st);
      }).catch(() => {}).finally(() => setReady(true));
      C().op("files.roots", {}).then((r) => { setRoots(r); setOpenSet(new Set(r.map(trimSep))); }).catch(() => {});
      loadFolders().then(setFolders).catch(() => setFolders([]));
    }, []);
    useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);

    const extraFor = (v) => Object.assign({}, K.viewOf(v).extra || {}, folderFilter(folder, deep) || {});
    const opts = (page) => ({ page, perPage: per, sort: sort[0], dir: sort[1], q, f, extra: extraFor(view), review: rvNames });
    function load() {
      const id = ++req.current;
      setLoading(true); setError(null);
      loadScenes(opts(1)).then((r) => { if (id === req.current) setData(Object.assign(r, { page: 1 })); })
        .catch((e) => { if (id === req.current) setError("Could not load scenes: " + e.message); })
        .finally(() => { if (id === req.current) setLoading(false); });
    }
    useEffect(() => { if (ready && !waitRv) { setSel(new Set()); load(); } }, [ready, view, sort, per, q, f, rvKey, waitRv, folder, deep]);   // eslint-disable-line
    useEffect(() => {
      if (!ready || waitRv) return undefined;
      let alive = true;
      Promise.all(K.VIEWS.map((v) => S.countOnly(f, extraFor(v.id), q, rvNames).catch(() => null))).then((ns) => {
        if (alive) setCounts(Object.fromEntries(K.VIEWS.map((v, i) => [v.id, ns[i]])));
      });
      return () => { alive = false; };
    }, [ready, q, f, rvKey, waitRv, folder, deep]);   // eslint-disable-line
    function more() {
      const id = ++req.current;
      setLoading(true);
      loadScenes(opts(data.page + 1)).then((r) => {
        if (id === req.current) setData(Object.assign({}, r, { scenes: data.scenes.concat(r.scenes), page: data.page + 1 }));
      }).catch((e) => { if (id === req.current) setError("Could not load more: " + e.message); })
        .finally(() => { if (id === req.current) setLoading(false); });
    }
    const refresh = () => { setPlans({}); load(); loadFolders().then(setFolders).catch(() => {}); };

    const rowsAll = useMemo(() => (data ? fileRows(data.scenes, folder, deep) : []), [data, folder, deep]);
    // work out where the loaded files belong
    useEffect(() => {
      const ids = Array.from(new Set(rowsAll.filter((r) => !plans[r.id]).map((r) => r.scene.id)));
      if (!ids.length) return;
      const me = ++planRun.current;
      setPlanning(true);
      (async () => {
        const next = {};
        for (let i = 0; i < ids.length; i += 250) {
          const r = await C().op("files.plan", { ids: ids.slice(i, i + 250) });
          if (me !== planRun.current) return;
          for (const p of r.plans) {
            if (p.status === "ok") for (const x of p.files) next[x.fileId] = { to: x.to, unchanged: x.unchanged };
            else for (const x of rowsAll.filter((y) => y.scene.id === p.sceneId)) next[x.id] = { skipped: p.status === "skipped", problem: p.message };
          }
          setPlans((cur) => Object.assign({}, cur, next));
        }
      })().catch((e) => setNote({ text: "Couldn't work out where files belong: " + e.message }))
        .finally(() => { if (me === planRun.current) setPlanning(false); });
    }, [rowsAll]);   // eslint-disable-line

    const needs = (r) => plans[r.id] && plans[r.id].to && !plans[r.id].unchanged;
    const rows = rowsAll.filter((r) => show === "all" || (show === "move" ? needs(r) : plans[r.id] && plans[r.id].problem && !plans[r.id].skipped));
    const tree = useMemo(() => (folders ? buildTree(folders, roots) : []), [folders, roots]);
    const node = folder ? findNode(tree, folder) : null;
    const subs = node && !deep ? Array.from(node.children.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })) : [];
    const allFolders = useMemo(() => { const out = []; const walk = (n) => { out.push(n.path); n.children.forEach(walk); }; tree.forEach(walk); return out.sort(); }, [tree]);
    const flagged = useMemo(() => new Set(rowsAll.filter(needs).map((r) => r.folder)), [rowsAll, plans]);   // eslint-disable-line
    const selFiles = rows.filter((r) => sel.has(r.id));
    const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const allTicked = rows.length > 0 && rows.every((r) => sel.has(r.id));

    // sidebar state, Make default (the whole sidebar except the search box and the folder)
    function apply(st) { setView(st.view); setSort(st.sort); setPer(st.per); setF(st.f); setDeep(st.deep); setShow(st.show); }
    const current = snapAll(view, sort, per, f, deep, show);
    const isDefault = C().sameState(current, saved);
    async function makeDefault() {
      try { await C().saveDefault(CFG_DEFAULT, current); setSaved(current); setNote({ text: `Default saved: ${K.viewOf(view).label}, ${per} per page, with the current sort and filters.` }); }
      catch (e) { setNote({ text: "Could not save the default: " + e.message }); }
    }
    const pickView = (id) => { touched.current = true; setView(id); setSort(K.viewOf(id).sort); };
    const setFilter = (patch) => { touched.current = true; setF((cur) => Object.assign({}, cur, patch)); };
    const flip = () => { touched.current = true; setSort([sort[0], sort[1] === "asc" ? "desc" : "asc"]); };
    const pickFolder = (p) => {
      setPanel(null); setFolder(p); setRenaming(null); setEmpties(null);
      if (p) setOpenSet((s) => { const n = new Set(s); let x = p; while (x && !n.has(x)) { n.add(x); x = splitPath(x).folder; } return n; });
    };
    const setOpen = (p, on) => setOpenSet((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });

    function after(results, run) {
      const ok = results.filter((x) => x.ok).length, bad = results.filter((x) => !x.ok);
      setNote({ text: `${plural(ok, "file")} moved.` + (bad.length ? ` ${bad.length} not moved: ${bad[0].error}` : ""), run: ok ? run : null });
      setSel(new Set()); refresh();
    }
    // Delete ticked: the scenes of the ticked files, from Stash (and their video files from disk
    // when "Also delete the video files" is ticked). Asked first; written to the Cleanup log.
    const [delAsk, setDelAsk] = useState(null);   // null | { files: bool }
    async function deleteTicked() {
      const scenes = Array.from(new Map(selFiles.map((r) => [r.scene.id, r.scene])).values());
      if (!scenes.length) return;
      const files = !!(delAsk && delAsk.files);
      setBusy(true); setNote(null); setDelAsk(null);
      try {
        await C().gql("mutation($i: ScenesDestroyInput!) { scenesDestroy(input: $i) }",
          { i: { ids: scenes.map((x) => x.id), delete_file: files, delete_generated: true } });
        for (const x of scenes) await S.log(`DELETE  scene "${x.title || "(no title)"}" (id ${x.id})${files ? " and its video files" : ""}`);
        setNote({ text: `${plural(scenes.length, "scene")} deleted${files ? " with their video files" : " (video files left on disk)"}.` });
      } catch (e) { setNote({ text: "Could not delete: " + e.message }); }
      setBusy(false); setSel(new Set()); refresh();
    }
    async function moveBelong(list) {
      const ids = Array.from(new Set(list.filter(needs).map((r) => r.scene.id)));
      if (!ids.length) { setNote({ text: "Those files are already where they belong." }); return; }
      setBusy(true); setNote(null);
      const run = newRun("bulk");
      const results = [];
      try {
        for (let i = 0; i < ids.length; i += BATCH) {
          const r = await C().op("files.move", { ids: ids.slice(i, i + BATCH), files: list.map((x) => x.id), kind: "bulk", run });
          results.push(...r.results);
        }
      } catch (e) { results.push({ ok: false, error: e.message }); }
      setBusy(false); after(results, run);
    }
    async function rename(r, name) {
      const n = name.trim();
      setRenaming(null);
      if (!n || n === r.name) return;
      try {
        const res = await C().op("files.move_file", { file: r.id, folder: r.folder, basename: n, from: r.path, scene: r.scene.id, title: r.scene.title });
        after(res.results, res.run);
      } catch (e) { setNote({ text: "Couldn't rename: " + e.message }); }
    }
    async function undoNote() {
      try {
        const res = await C().op("files.undo", { run: note.run });
        const bad = res.results.filter((x) => !x.ok);
        setNote({ text: "Moved back." + (bad.length ? ` ${bad.length} couldn't be: ${bad[0].error}` : "") });
        refresh();
      } catch (e) { setNote({ text: "Couldn't undo: " + e.message }); }
    }
    async function findEmpty() {
      try { setEmpties({ folder, list: await C().op("files.empty_dirs", { folder }) }); } catch (e) { setNote({ text: e.message }); }
    }
    async function removeEmpty() {
      try {
        const r = await C().op("files.remove_dirs", { folder: empties.folder });
        setEmpties(null);
        setNote({ text: `${plural(r.removed.length, "empty folder")} removed.` + (r.failed.length ? ` ${r.failed.length} couldn't be: ${r.failed[0].error}` : "")
          + " Stash forgets them at its next Clean task." });
        loadFolders().then(setFolders).catch(() => {});
      } catch (e) { setNote({ text: e.message }); }
    }

    // ------------------------------------------------------- sidebar --
    const side = h("div", { className: "cu-files-side" },
      h("h4", null, "Files"),
      h("div", { className: "cu-files-sidebtns" },
        h("button", { type: "button", className: "btn btn-sm " + (panel === "check" ? "btn-primary" : "btn-outline-primary"), onClick: () => setPanel(panel === "check" ? null : "check") }, "Check whole library"),
        h("button", { type: "button", className: "btn btn-sm " + (panel === "history" ? "btn-secondary" : "btn-outline-secondary"), onClick: () => setPanel(panel === "history" ? null : "history") }, "History / Undo")),
      h("label", { className: "cu-scenes-label cu-files-folderlabel" }, "Folders",
        folder ? h("button", { type: "button", className: "cu-files-allbtn", onClick: () => pickFolder(null) }, "All folders") : null),
      h("div", { className: "cu-files-treebox" }, !folders ? h("div", { className: "cu-files-muted" }, "Loading…")
        : h(Tree, { nodes: tree, cur: folder, open, setOpen, onPick: pickFolder, flagged })),
      folder ? h("label", { className: "cu-scenes-check" },
        h("input", { type: "checkbox", checked: deep, onChange: (e) => { touched.current = true; setDeep(e.target.checked); } }), " Include sub-folders") : null,

      h("label", { className: "cu-scenes-label" }, "Search"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search titles & filenames…", onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-scenes-label" }, "Quick views"),
      h("div", { className: "cu-scenes-views" },
        K.VIEWS.map((v) => h("div", { key: v.id, className: "cu-scenes-view" + (view === v.id ? " active" : "") },
          h("button", { type: "button", className: "cu-scenes-view-btn", onClick: () => pickView(v.id) },
            h("span", null, v.label), h("span", { className: "cu-scenes-count" }, counts[v.id] == null ? "" : counts[v.id].toLocaleString())),
          view === v.id ? h("button", { type: "button", className: "cu-scenes-dir", title: "Reverse order", onClick: flip }, sort[1] === "asc" ? "▲" : "▼") : null))),
      h("button", { type: "button", className: "btn btn-sm w-100 mt-2 " + (isDefault ? "btn-secondary" : "btn-outline-primary"),
        disabled: isDefault, onClick: makeDefault }, isDefault ? "★ This is the default view" : "★ Make default"),
      h("label", { className: "cu-scenes-label" }, "Show"),
      h("select", { className: "form-control form-control-sm", value: show, onChange: (e) => { touched.current = true; setShow(e.target.value); } },
        h("option", { value: "all" }, "All files"), h("option", { value: "move" }, "Needs moving"), h("option", { value: "problems" }, "Problems")),
      h(S.FilterFields, { f, setFilter, rv }),
      h("label", { className: "cu-scenes-label" }, "Sort"),
      h("div", { className: "cu-scenes-pair" },
        h("select", { className: "form-control form-control-sm", value: sort[0], onChange: (e) => { touched.current = true; setSort([e.target.value, sort[1]]); } },
          K.SORTS.map(([k, l]) => h("option", { key: k, value: k }, l))),
        h("button", { type: "button", className: "btn btn-sm btn-secondary cu-scenes-dirbtn", title: "Reverse", onClick: flip }, sort[1] === "asc" ? "▲" : "▼")),
      h("label", { className: "cu-scenes-label" }, "Per page"),
      h("select", { className: "form-control form-control-sm", value: per, onChange: (e) => { touched.current = true; setPer(Number(e.target.value)); } },
        K.PER_PAGE.map((n) => h("option", { key: n, value: n }, n))),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-3", title: "Back to your saved default",
        onClick: () => { touched.current = true; apply(saved); setSearch(""); } }, "Reset filters"),
      h("div", { className: "cu-files-muted cu-files-small mt-2" }, "Patterns: ⚙ Settings › Files."));

    // ---------------------------------------------------------- main --
    let main;
    if (panel === "history") main = h(History, { onBack: () => setPanel(null), onChanged: refresh });
    else if (panel === "check") main = h(Check, { roots, onBack: () => setPanel(null), onMoved: refresh });
    else if (error) main = h("div", { className: "alert alert-danger" }, error);
    else if (!data) main = h("div", { className: "cu-files-muted" }, "Loading scenes…");
    else {
      const root = folder ? tree.find((t) => under(folder, t.path)) : null;
      const crumbs = [];
      if (root) {
        crumbs.push({ path: root.path, name: root.path });
        let acc = root.path;
        for (const part of trimSep(folder).slice(root.path.length).replace(/^[\\/]+/, "").split(/[\\/]/).filter(Boolean)) {
          acc = acc + sepOf(root.path) + part; crumbs.push({ path: acc, name: part });
        }
      }
      main = h("div", null,
        h("div", { className: "cu-files-crumbs" },
          h("button", { type: "button", className: "cu-files-crumb" + (folder ? "" : " active"), onClick: () => pickFolder(null) }, "All folders"),
          crumbs.map((c, i) => h("span", { key: c.path }, h("span", { className: "cu-files-crumbsep" }, " › "),
            h("button", { type: "button", className: "cu-files-crumb" + (i === crumbs.length - 1 ? " active" : ""), onClick: () => pickFolder(c.path) }, c.name)))),
        h("div", { className: "cu-files-toolbar" },
          h("span", null, plural(data.count, "scene"), ` · ${S.fmtSize(data.filesize)} · ${S.fmtHours(data.duration)}`,
            data.scenes.length < data.count ? ` · showing ${data.scenes.length.toLocaleString()}` : ""),
          loading ? h("span", { className: "cu-files-muted cu-files-small" }, "loading…") : null,
          planning ? h("span", { className: "cu-files-muted cu-files-small" }, "working out where files belong…") : null,
          folder ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary ml-auto", title: "Find empty folders in here", onClick: findEmpty }, "Empty folders…") : null),
        empties ? h("div", { className: "alert alert-secondary py-1 cu-files-empties" },
          empties.list.length ? h("div", null, `${plural(empties.list.length, "empty folder")} in here: `,
            h("span", { className: "cu-files-small" }, empties.list.slice(0, 8).map((d) => rel(d, roots)).join(", ") + (empties.list.length > 8 ? "…" : "")), " ",
            h("button", { type: "button", className: "btn btn-sm btn-danger ml-1", onClick: removeEmpty }, "Remove them"), " ",
            h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setEmpties(null) }, "Cancel"))
            : h("div", null, "No empty folders in here. ", h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setEmpties(null) }, "OK"))) : null,
        note ? h("div", { className: "alert alert-info py-1 cu-files-note" }, note.text,
          note.run ? h("button", { type: "button", className: "btn btn-sm btn-outline-light ml-2", onClick: undoNote }, "↶ Undo") : null) : null,
        h("div", { className: "cu-files-actions" },
          h("label", { className: "cu-files-check" }, h("input", { type: "checkbox", checked: allTicked, disabled: !rows.length,
            onChange: () => setSel(allTicked ? new Set() : new Set(rows.map((r) => r.id))) }), ` ${sel.size ? plural(selFiles.length, "file") + " ticked" : "Tick all shown"}`),
          h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !selFiles.some(needs), onClick: () => moveBelong(selFiles) },
            busy ? "Moving…" : `Move where they belong${selFiles.some(needs) ? ` (${selFiles.filter(needs).length})` : ""}`),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy || !selFiles.length, onClick: () => setDialog({ files: selFiles }) }, "Move to folder…"),
          h("button", { type: "button", className: "btn btn-sm btn-outline-danger ml-auto", disabled: busy || !selFiles.length,
            onClick: () => setDelAsk(delAsk ? null : { files: false }) }, "Delete scenes…")),
        delAsk && selFiles.length ? (() => {
          const n = new Set(selFiles.map((r) => r.scene.id)).size;
          return h("div", { className: "alert alert-danger py-2 cu-files-delask" },
            h("div", null, h("strong", null, `Delete ${plural(n, "scene")} from Stash?`),
              n !== selFiles.length ? ` (${plural(selFiles.length, "ticked file")})` : "", " This can't be undone."),
            h("label", { className: "cu-files-check mt-1" }, h("input", { type: "checkbox", checked: delAsk.files,
              onChange: (e) => setDelAsk({ files: e.target.checked }) }), " Also delete the video files from disk (every file of those scenes)"),
            h("div", { className: "mt-2" },
              h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: deleteTicked },
                delAsk.files ? `Delete ${plural(n, "scene")} and files` : `Delete ${plural(n, "scene")}`), " ",
              h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setDelAsk(null) }, "Cancel")));
        })() : null,
        h("div", { className: "cu-files-list" + (loading ? " cu-files-dim" : "") },
          subs.map((n) => h("button", { key: n.path, type: "button", className: "cu-files-row cu-files-folder", onClick: () => pickFolder(n.path) },
            h("span", { className: "cu-files-icon" }, "📁"), h("span", { className: "cu-files-name" }, n.name),
            h("span", { className: "cu-files-muted cu-files-small ml-auto" }, plural(n.count, "file")))),
          rows.map((r) => {
            const p = plans[r.id];
            return h("div", { key: r.id, className: "cu-files-row" + (sel.has(r.id) ? " ticked" : "") },
              h("input", { type: "checkbox", checked: sel.has(r.id), onChange: () => toggle(r.id) }),
              r.scene.shot ? h("img", { className: "cu-files-thumb", src: r.scene.shot, loading: "lazy", alt: "" }) : h("span", { className: "cu-files-thumb" }),
              h("div", { className: "cu-files-main" },
                renaming && renaming.id === r.id
                  ? h("form", { className: "cu-files-renameform", onSubmit: (e) => { e.preventDefault(); rename(r, renaming.value); } },
                    h("input", { className: "form-control form-control-sm", value: renaming.value, autoFocus: true,
                      onChange: (e) => setRenaming({ id: r.id, value: e.target.value }), onKeyDown: (e) => { if (e.key === "Escape") setRenaming(null); } }),
                    h("button", { type: "submit", className: "btn btn-sm btn-primary" }, "Rename"),
                    h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setRenaming(null) }, "Cancel"))
                  : h("div", { className: "cu-files-name" }, r.name),
                h("div", { className: "cu-files-muted cu-files-small" },
                  h("button", { type: "button", className: "cu-files-inlink", title: "Open this folder", onClick: () => pickFolder(r.folder) }, "📁 " + rel(r.folder, roots)), " · ",
                  [fmtSize(r.size), fmtDur(r.duration), resLabel(r.width, r.height), r.scene.organized ? "organized" : "not organized"].filter(Boolean).join(" · "), " · ",
                  h("a", { href: "/scenes/" + r.scene.id, target: "_blank", rel: "noreferrer" }, r.scene.title || "scene " + r.scene.id)),
                !p ? null : p.to ? (p.unchanged ? h("div", { className: "cu-files-ok cu-files-small" }, "✓ where it belongs")
                  : h("div", { className: "cu-files-to cu-files-small" }, "→ " + rel(p.to, roots)))
                  : h("div", { className: (p.skipped ? "cu-files-muted" : "cu-files-warn") + " cu-files-small" }, (p.skipped ? "– " : "⚠ ") + p.problem)),
              h("div", { className: "cu-files-rowbtns" },
                needs(r) ? h("button", { type: "button", className: "btn btn-sm btn-outline-primary", disabled: busy, title: "Move this file where it belongs", onClick: () => moveBelong([r]) }, "Move") : null,
                h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", title: "Rename by hand", onClick: () => setRenaming({ id: r.id, value: r.name }) }, "✎")));
          }),
          !subs.length && !rows.length ? h("div", { className: "cu-files-muted p-3" }, "No files match.") : null),
        data.scenes.length < data.count ? h("button", { type: "button", className: "btn btn-secondary w-100 my-3", disabled: loading, onClick: more },
          loading ? "Loading…" : `Show ${Math.min(per, data.count - data.scenes.length).toLocaleString()} more scenes`) : null);
    }

    return h("div", null,
      h("div", { className: "cu-files-layout" }, side, h("div", { className: "cu-files-mainpane" }, main)),
      dialog ? h(MoveTo, { files: dialog.files, folders: allFolders, onCancel: () => setDialog(null),
        onDone: (results) => { setDialog(null); after(results, results.length && results[0].run); } }) : null);
  };

  // ------------------------------------------------------------ settings tab --
  const SORTS = [["name", "Name (A to Z)"], ["favorite,name", "Favorites first"], ["rating,name", "Highest rated first"],
    ["favorite,rating,name", "Favorites, then highest rated"]];
  const KEYS = ["filesRoot", "filesFolderPattern", "filesFilenamePattern", "filesOnlyOrganized", "filesAutoRename", "filesRenameOnOrganized", "filesSort",
    "filesStashBox", "filesSpaceReplacement", "filesMaxLength", "filesPerformerDelimiter", "filesTagDelimiter"];
  const TOKENS_HELP = [
    ["{title} {code} {director} {date} {date_year} {date_month} {date_day} {rating}", "the scene's own data"],
    ["{studio} {studio_root} {studio_hierarchy}", "its studio, the top of the studio chain, or every level as folders"],
    ["{performers} {performers_not_in_title} {tags}", "lists, joined with \", \""],
    ["{group} {group_idx} {group_not_in_title}", "the group (movie) it is in and its place in it"],
    ["{stash_id}", "its StashID (|from=StashDB to pick the source)"],
    ["{resolution} {width} {height} {orientation} {video_codec} {audio_codec} {bitrate} {fps} {phash} {oshash}", "the file itself"],
    ["{@Field}", "a custom field (|from=studio: the studio's)"],
    ["{current}", "alone: keep the current folder / name"],
  ];
  const MODS_HELP = "{x?} optional · <...> dropped when its optional tokens are empty · <a|b> first that has data · "
    + "|limit=2 · |gender=female · |disambiguate · |uppercase |lowercase |titlecase |compact · |regex=/find/replace/";

  function SettingsTab() {
    const { useState, useEffect, useRef } = C().React;
    const [v, setV] = useState(null);
    const [roots, setRoots] = useState([]);
    const [boxes, setBoxes] = useState([]);
    const [state, setState] = useState(null);
    const [preview, setPreview] = useState(null);   // { plans, problems } | { error }
    const timer = useRef(null), ptimer = useRef(null);

    useEffect(() => {
      (async () => {
        setV(await C().op("files.settings", {}));
      })().catch((e) => setState({ ok: false, text: "Couldn't load: " + e.message }));
      C().op("files.roots", {}).then(setRoots).catch(() => {});
      C().gql("{ configuration { general { stashBoxes { name endpoint } } } }").then((d) => setBoxes(d.configuration.general.stashBoxes || [])).catch(() => {});
      return () => { clearTimeout(timer.current); clearTimeout(ptimer.current); };
    }, []);
    const pick = (x) => { const o = {}; KEYS.forEach((k) => { o[k] = x[k]; }); return o; };

    // a preview with the settings as they are on screen: the 6 organized scenes changed last
    function runPreview(x) {
      clearTimeout(ptimer.current);
      ptimer.current = setTimeout(async () => {
        try {
          const d = await C().gql(`{ findScenes(scene_filter: { organized: true }, filter: { per_page: 6, sort: "updated_at", direction: DESC }) { scenes { id } } }`);
          const r = await C().op("files.plan", { ids: d.findScenes.scenes.map((s) => s.id), settings: pick(x) });
          setPreview(r);
        } catch (e) { setPreview({ error: e.message }); }
      }, 500);
    }
    useEffect(() => { if (v) runPreview(v); }, [v && v.filesRoot, v && v.filesFolderPattern, v && v.filesFilenamePattern, v && v.filesSort,   // eslint-disable-line
      v && v.filesStashBox, v && v.filesSpaceReplacement, v && v.filesMaxLength, v && v.filesOnlyOrganized]);

    function save(x) {
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        try {
          const o = pick(x);
          const n = parseInt(o.filesMaxLength, 10);
          o.filesMaxLength = isNaN(n) ? 255 : Math.max(20, Math.min(255, n));
          await C().setConfig(o);
          setState({ ok: true, text: "Saved." });
        } catch (e) { setState({ ok: false, text: "Couldn't save: " + e.message }); }
      }, 600);
    }
    const set = (k) => (e) => { const x = Object.assign({}, v, { [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }); setV(x); setState(null); save(x); };

    const row = (label, field, hint) => h("div", { className: "cu-set-row" },
      h("label", { className: "cu-set-label" }, label),
      h("div", null, field, hint ? h("div", { className: "cu-set-help" }, hint) : null));
    if (!v) return h("div", { className: "cu-set-help" }, state ? state.text : "Loading…");
    const text = (k, ph) => h("input", { className: "form-control form-control-sm cu-files-pattern", value: v[k], placeholder: ph || "", onChange: set(k), spellCheck: false });

    return h("div", null,
      state ? h("div", { className: state.ok ? "cu-set-ok mb-2" : "cu-set-err mb-2" }, state.text) : null,

      h("h6", null, "Where files go"),
      row("Library folder", h("select", { className: "form-control form-control-sm", value: v.filesRoot, onChange: set("filesRoot") },
        h("option", { value: "" }, "– pick –"), roots.concat(v.filesRoot && roots.indexOf(v.filesRoot) === -1 ? [v.filesRoot] : []).map((r) => h("option", { key: r, value: r }, r))),
        "The folder pattern starts here (one of Stash's library folders)."),
      row("Folder pattern", text("filesFolderPattern", "{current}"), "Inside the library folder; / makes sub-folders. {current} keeps each file in its folder, / puts it in the library folder itself."),
      row("File name pattern", text("filesFilenamePattern", "{title}"), "Without the extension (it is kept). {current} keeps the name."),
      h("div", { className: "cu-set-help cu-files-tokens" },
        TOKENS_HELP.map(([t, d]) => h("div", { key: t }, h("code", null, t), " - " + d)),
        h("div", { className: "mt-1" }, MODS_HELP)),

      h("h6", { className: "mt-3" }, "Which scenes"),
      row("Organized only", h("label", { className: "cu-set-inline m-0" }, h("input", { type: "checkbox", checked: !!v.filesOnlyOrganized, onChange: set("filesOnlyOrganized") }), " Only move scenes marked Organized"), "Default: on"),
      row("Auto-rename", h("label", { className: "cu-set-inline m-0" }, h("input", { type: "checkbox", checked: !!v.filesAutoRename, onChange: set("filesAutoRename") }), " Move a scene's files every time it is saved"),
        "Every save in Stash (edit, tagger, Cleanup) moves its files where the patterns say. Default: off"),
      row("When marked Organized", h("label", { className: "cu-set-inline m-0" }, h("input", { type: "checkbox", checked: !!v.filesRenameOnOrganized, onChange: set("filesRenameOnOrganized") }), " Move a scene's files only when it is marked Organized"),
        "Only a save that turns Organized on (its Organized button, a bulk edit, Identify, a Goon Browser download) moves the files; other edits leave them alone. Not needed with Auto-rename on. Default: off"),

      h("h6", { className: "mt-3" }, "Details"),
      row("Performer order", h("select", { className: "form-control form-control-sm", value: v.filesSort, onChange: set("filesSort") },
        SORTS.concat(SORTS.some(([k]) => k === v.filesSort) ? [] : [[v.filesSort, v.filesSort]]).map(([k, l]) => h("option", { key: k, value: k }, l))), "For {performers}; ties are A to Z."),
      row("StashID source", h("select", { className: "form-control form-control-sm", value: v.filesStashBox, onChange: set("filesStashBox") },
        h("option", { value: "" }, "– only one stash-box / always |from= –"), boxes.map((b) => h("option", { key: b.endpoint, value: b.endpoint }, b.name || b.endpoint))), "Used by {stash_id} without |from=."),
      row("Spaces become", h("input", { className: "form-control form-control-sm cu-set-num", value: v.filesSpaceReplacement, placeholder: "(space)", onChange: set("filesSpaceReplacement") }), "Leave empty to keep spaces, or e.g. _ or ."),
      row("Longest name", h("input", { type: "number", min: 20, max: 255, className: "form-control form-control-sm cu-set-num", value: v.filesMaxLength, onChange: set("filesMaxLength") }), "Characters per folder / file name. Default: 255"),

      h("h6", { className: "mt-3" }, "Preview"),
      h("div", { className: "cu-set-help" }, "The 6 organized scenes changed last, with the settings above. Nothing is moved here."),
      !preview ? h("div", { className: "cu-set-help" }, "…")
        : preview.error ? h("div", { className: "cu-set-err" }, preview.error)
          : h("div", { className: "cu-files-preview" },
            preview.problems && preview.problems.length ? preview.problems.map((p, i) => h("div", { key: i, className: "cu-set-err" }, p)) : null,
            preview.plans.map((p) => h("div", { key: p.sceneId, className: "cu-files-planrow" },
              h("strong", null, p.title || "scene " + p.sceneId),
              p.status === "ok" ? p.files.map((f) => h("div", { key: f.fileId },
                h("div", { className: "cu-files-from" }, f.from), h("div", { className: f.unchanged ? "cu-files-ok" : "cu-files-to" }, f.unchanged ? "✓ stays" : "→ " + f.to)))
                : h("div", { className: p.status === "error" ? "cu-files-warn" : "cu-files-muted" }, (p.status === "error" ? "⚠ " : "– ") + p.message)))));
  }

  window.CleanupFiles = { SettingsTab };
})();
