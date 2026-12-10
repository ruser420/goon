/*
 * Cleanup - Scenes › Files: a file browser for scene files that renames / moves them where your
 * Files patterns say (replaces the Librarian plugin; same pattern language, scripts/naming.py).
 *
 * Left: folder tree of the library (file counts; ● = something in there needs moving once the
 * library has been checked), Check whole library, History (Undo).
 * Right: breadcrumb + toolbar (search, subfolders, show: all / needs moving / problems), sub-folders,
 * then files: thumbnail, name, size, length, resolution, organized, and where the file belongs
 * (worked out for the folder on screen). Tick files -> "Move where they belong" or "Move to folder…";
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

  // every scene file Stash knows, as one flat list
  async function loadFiles() {
    const d = await C().gql(`{ findScenes(filter: { per_page: -1 }) { scenes { id title organized paths { screenshot }
      files { id path size duration width height } } } }`);
    const out = [];
    for (const s of d.findScenes.scenes) for (const f of s.files || []) {
      const sp = splitPath(f.path);
      out.push({ id: String(f.id), path: f.path, folder: sp.folder, name: sp.name, size: f.size, duration: f.duration,
        width: f.width, height: f.height, scene: { id: String(s.id), title: s.title || "", organized: !!s.organized, shot: s.paths && s.paths.screenshot } });
    }
    return out;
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
    const KIND = { auto: "Auto-rename", bulk: "Moved", manual: "By hand", undo: "Undo" };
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
  S.Files = function Files() {
    const { useState, useEffect, useMemo, useRef } = C().React;
    const [files, setFiles] = useState(null);
    const [roots, setRoots] = useState([]);
    const [error, setError] = useState(null);
    const [cur, setCur] = useState(null);
    const [open, setOpenSet] = useState(new Set());
    const [q, setQ] = useState("");
    const [deep, setDeep] = useState(false);
    const [show, setShow] = useState("all");      // all | move | problems
    const [plans, setPlans] = useState({});       // fileId -> { to, unchanged } | { problem }
    const [planning, setPlanning] = useState(false);
    const [sel, setSel] = useState(new Set());
    const [panel, setPanel] = useState(null);     // null | "history" | "check"
    const [dialog, setDialog] = useState(null);   // { files } for Move to
    const [note, setNote] = useState(null);       // { text, run }
    const [busy, setBusy] = useState(false);
    const [renaming, setRenaming] = useState(null); // { id, value }
    const [empties, setEmpties] = useState(null);   // { folder, list }
    const planRun = useRef(0);

    const reload = () => loadFiles().then(setFiles).catch((e) => setError("Could not load your scene files: " + e.message));
    useEffect(() => {
      C().op("files.roots", {}).then((r) => {
        setRoots(r);
        let start = null;
        try { start = window.localStorage.getItem("goon-cleanup-files-folder"); } catch (e) { /* none */ }
        setCur(start || r[0] || null);
        if (r[0]) setOpenSet(new Set(r.map(trimSep)));
      }).catch(() => {});
      reload();
    }, []);
    const pick = (p) => {
      setCur(p); setSel(new Set()); setQ(""); setRenaming(null); setEmpties(null);
      try { window.localStorage.setItem("goon-cleanup-files-folder", p); } catch (e) { /* none */ }
      setOpenSet((s) => { const n = new Set(s); let x = p; while (x && !n.has(x)) { n.add(x); x = splitPath(x).folder; } return n; });
    };
    const setOpen = (p, on) => setOpenSet((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });

    const tree = useMemo(() => (files ? buildTree(files, roots) : []), [files, roots]);
    const node = cur ? findNode(tree, cur) : null;
    const allFolders = useMemo(() => {
      const out = [];
      const walk = (n) => { out.push(n.path); n.children.forEach(walk); };
      tree.forEach(walk);
      return out.sort();
    }, [tree]);

    // files in the folder on screen
    const here = useMemo(() => {
      if (!files || !cur) return [];
      const c = trimSep(cur);
      return files.filter((f) => (deep ? under(f.folder, c) : trimSep(f.folder) === c));
    }, [files, cur, deep]);

    // work out where the files on screen belong
    useEffect(() => {
      if (!here.length) return;
      const ids = Array.from(new Set(here.map((f) => f.scene.id))).filter((id) => !here.some((f) => f.scene.id === id && plans[f.id]));
      if (!ids.length) return;
      const me = ++planRun.current;
      setPlanning(true);
      C().op("files.plan", { ids: ids.slice(0, PLAN_MAX) }).then((r) => {
        if (me !== planRun.current) return;
        const next = {};
        for (const p of r.plans) {
          if (p.status === "ok") for (const f of p.files) next[f.fileId] = { to: f.to, folder: f.folder, unchanged: f.unchanged };
          else for (const f of here.filter((x) => x.scene.id === p.sceneId)) next[f.id] = { skipped: p.status === "skipped", problem: p.message };
        }
        setPlans((cur2) => Object.assign({}, cur2, next));
      }).catch((e) => setNote({ text: "Couldn't work out where files belong: " + e.message })).finally(() => { if (me === planRun.current) setPlanning(false); });
    }, [here]);   // eslint-disable-line

    const needs = (f) => plans[f.id] && plans[f.id].to && !plans[f.id].unchanged;
    const flagged = useMemo(() => new Set(Object.entries(plans).filter(([, p]) => p.to && !p.unchanged).map(([id]) => {
      const f = files && files.find((x) => x.id === id); return f ? f.folder : "";
    }).filter(Boolean)), [plans, files]);
    const ql = q.trim().toLowerCase();
    const rows = here.filter((f) => (!ql || f.name.toLowerCase().includes(ql) || f.scene.title.toLowerCase().includes(ql))
      && (show === "all" || (show === "move" ? needs(f) : plans[f.id] && plans[f.id].problem && !plans[f.id].skipped)))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
    const subs = node && !deep && !ql && show === "all" ? Array.from(node.children.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })) : [];
    const selFiles = rows.filter((f) => sel.has(f.id));
    const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const allTicked = rows.length > 0 && rows.every((f) => sel.has(f.id));

    function after(results, run) {
      const ok = results.filter((x) => x.ok).length, bad = results.filter((x) => !x.ok);
      setNote({ text: `${plural(ok, "file")} moved.` + (bad.length ? ` ${bad.length} not moved: ${bad[0].error}` : ""), run: ok ? run : null });
      setSel(new Set()); setPlans({}); reload();
    }
    async function moveBelong(list) {
      const ids = Array.from(new Set(list.filter(needs).map((f) => f.scene.id)));
      if (!ids.length) { setNote({ text: "Those files are already where they belong." }); return; }
      setBusy(true); setNote(null);
      const run = newRun("bulk");
      const results = [];
      try {
        for (let i = 0; i < ids.length; i += BATCH) {
          const r = await C().op("files.move", { ids: ids.slice(i, i + BATCH), files: list.map((f) => f.id), kind: "bulk", run });
          results.push(...r.results);
        }
      } catch (e) { results.push({ ok: false, error: e.message }); }
      setBusy(false); after(results, run);
    }
    async function rename(f, name) {
      const n = name.trim();
      setRenaming(null);
      if (!n || n === f.name) return;
      try {
        const r = await C().op("files.move_file", { file: f.id, folder: f.folder, basename: n, from: f.path, scene: f.scene.id, title: f.scene.title });
        after(r.results, r.run);
      } catch (e) { setNote({ text: "Couldn't rename: " + e.message }); }
    }
    async function undoNote() {
      const run = note && note.run;
      if (!run) return;
      try {
        const r = await C().op("files.undo", { run });
        const bad = r.results.filter((x) => !x.ok);
        setNote({ text: "Moved back." + (bad.length ? ` ${bad.length} couldn't be: ${bad[0].error}` : "") });
        setPlans({}); reload();
      } catch (e) { setNote({ text: "Couldn't undo: " + e.message }); }
    }
    async function findEmpty() {
      try { setEmpties({ folder: cur, list: await C().op("files.empty_dirs", { folder: cur }) }); }
      catch (e) { setNote({ text: e.message }); }
    }
    async function removeEmpty() {
      try {
        const r = await C().op("files.remove_dirs", { folder: empties.folder });
        setEmpties(null);
        setNote({ text: `${plural(r.removed.length, "empty folder")} removed.` + (r.failed.length ? ` ${r.failed.length} couldn't be: ${r.failed[0].error}` : "")
          + " Stash forgets them at its next Clean task." });
      } catch (e) { setNote({ text: e.message }); }
    }

    if (error) return h("div", { className: "alert alert-danger" }, error);

    const side = h("div", { className: "cu-files-side" },
      h("h4", null, "Files"),
      !files ? h("div", { className: "cu-files-muted" }, "Loading…")
        : h(Tree, { nodes: tree, cur, open, setOpen, onPick: (p) => { setPanel(null); pick(p); }, flagged }),
      h("button", { type: "button", className: "btn btn-sm btn-outline-primary w-100 mt-3", onClick: () => setPanel("check") }, "Check whole library"),
      h("button", { type: "button", className: "btn btn-sm btn-outline-secondary w-100 mt-2", onClick: () => setPanel("history") }, "History / Undo"),
      h("div", { className: "cu-files-muted cu-files-small mt-2" }, "Patterns: ⚙ Settings › Files."));

    let main;
    if (panel === "history") main = h(History, { onBack: () => setPanel(null), onChanged: () => { setPlans({}); reload(); } });
    else if (panel === "check") main = h(Check, { roots, onBack: () => setPanel(null), onMoved: () => { setPlans({}); reload(); } });
    else if (!files) main = h("div", { className: "cu-files-muted" }, "Loading your scene files…");
    else if (!cur) main = h("div", { className: "cu-files-muted" }, "No library folders with videos are set up in Stash.");
    else {
      // breadcrumb: library folder, then each folder below it
      const root = tree.find((t) => under(cur, t.path));
      const crumbs = [];
      if (root) {
        crumbs.push({ path: root.path, name: root.path });
        let acc = root.path;
        for (const part of trimSep(cur).slice(root.path.length).replace(/^[\\/]+/, "").split(/[\\/]/).filter(Boolean)) {
          acc = acc + sepOf(root.path) + part; crumbs.push({ path: acc, name: part });
        }
      }
      const pl = (f) => plans[f.id];
      main = h("div", null,
        h("div", { className: "cu-files-crumbs" }, crumbs.map((c, i) => h("span", { key: c.path },
          i ? h("span", { className: "cu-files-crumbsep" }, " › ") : null,
          h("button", { type: "button", className: "cu-files-crumb" + (i === crumbs.length - 1 ? " active" : ""), onClick: () => pick(c.path) }, c.name)))),
        h("div", { className: "cu-files-toolbar" },
          h("input", { className: "form-control form-control-sm cu-files-search", value: q, placeholder: "Filter names & titles…", onChange: (e) => setQ(e.target.value) }),
          h("label", { className: "cu-files-check" }, h("input", { type: "checkbox", checked: deep, onChange: (e) => { setDeep(e.target.checked); setSel(new Set()); } }), " Include sub-folders"),
          h("select", { className: "form-control form-control-sm cu-files-show", value: show, onChange: (e) => setShow(e.target.value) },
            h("option", { value: "all" }, "Show all"), h("option", { value: "move" }, "Needs moving"), h("option", { value: "problems" }, "Problems")),
          h("span", { className: "cu-files-muted cu-files-small" }, planning ? "working out where files belong…" : ""),
          h("button", { type: "button", className: "btn btn-sm btn-outline-secondary ml-auto", title: "Find empty folders in here", onClick: findEmpty }, "Empty folders…")),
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
            onChange: () => setSel(allTicked ? new Set() : new Set(rows.map((f) => f.id))) }), ` ${sel.size ? plural(selFiles.length, "file") + " ticked" : "Tick all"}`),
          h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !selFiles.some(needs), onClick: () => moveBelong(selFiles) },
            busy ? "Moving…" : `Move where they belong${selFiles.some(needs) ? ` (${selFiles.filter(needs).length})` : ""}`),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy || !selFiles.length, onClick: () => setDialog({ files: selFiles }) }, "Move to folder…")),
        h("div", { className: "cu-files-list" },
          subs.map((n) => h("button", { key: n.path, type: "button", className: "cu-files-row cu-files-folder", onClick: () => pick(n.path) },
            h("span", { className: "cu-files-icon" }, "📁"), h("span", { className: "cu-files-name" }, n.name),
            flagged && Array.from(flagged).some((f) => under(f, n.path)) ? h("span", { className: "cu-files-dot" }) : null,
            h("span", { className: "cu-files-muted cu-files-small ml-auto" }, plural(n.count, "file")))),
          rows.map((f) => {
            const p = pl(f);
            return h("div", { key: f.id, className: "cu-files-row" + (sel.has(f.id) ? " ticked" : "") },
              h("input", { type: "checkbox", checked: sel.has(f.id), onChange: () => toggle(f.id) }),
              f.scene.shot ? h("img", { className: "cu-files-thumb", src: f.scene.shot, loading: "lazy", alt: "" }) : h("span", { className: "cu-files-thumb" }),
              h("div", { className: "cu-files-main" },
                renaming && renaming.id === f.id
                  ? h("form", { className: "cu-files-renameform", onSubmit: (e) => { e.preventDefault(); rename(f, renaming.value); } },
                    h("input", { className: "form-control form-control-sm", value: renaming.value, autoFocus: true,
                      onChange: (e) => setRenaming({ id: f.id, value: e.target.value }), onKeyDown: (e) => { if (e.key === "Escape") setRenaming(null); } }),
                    h("button", { type: "submit", className: "btn btn-sm btn-primary" }, "Rename"),
                    h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setRenaming(null) }, "Cancel"))
                  : h("div", { className: "cu-files-name" }, deep ? rel(f.path, [cur]) : f.name),
                h("div", { className: "cu-files-muted cu-files-small" },
                  [fmtSize(f.size), fmtDur(f.duration), resLabel(f.width, f.height), f.scene.organized ? "organized" : "not organized"].filter(Boolean).join(" · "), " · ",
                  h("a", { href: "/scenes/" + f.scene.id, target: "_blank", rel: "noreferrer" }, f.scene.title || "scene " + f.scene.id)),
                !p ? null : p.to ? (p.unchanged ? h("div", { className: "cu-files-ok cu-files-small" }, "✓ where it belongs")
                  : h("div", { className: "cu-files-to cu-files-small" }, "→ " + rel(p.to, roots)))
                  : h("div", { className: (p.skipped ? "cu-files-muted" : "cu-files-warn") + " cu-files-small" }, (p.skipped ? "– " : "⚠ ") + p.problem)),
              h("div", { className: "cu-files-rowbtns" },
                needs(f) ? h("button", { type: "button", className: "btn btn-sm btn-outline-primary", disabled: busy, title: "Move this file where it belongs", onClick: () => moveBelong([f]) }, "Move") : null,
                h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", title: "Rename by hand", onClick: () => setRenaming({ id: f.id, value: f.name }) }, "✎")));
          }),
          !subs.length && !rows.length ? h("div", { className: "cu-files-muted p-3" }, ql || show !== "all" ? "Nothing matches." : "This folder has no scene files.") : null));
    }

    return h("div", null,
      h("div", { className: "cu-files-layout" }, side, h("div", { className: "cu-files-mainpane" }, main)),
      dialog ? h(MoveTo, { files: dialog.files, folders: allFolders, onCancel: () => setDialog(null),
        onDone: (results) => { setDialog(null); after(results, results.length && results[0].run); } }) : null);
  };

  // ------------------------------------------------------------ settings tab --
  const SORTS = [["name", "Name (A to Z)"], ["favorite,name", "Favorites first"], ["rating,name", "Highest rated first"],
    ["favorite,rating,name", "Favorites, then highest rated"]];
  const KEYS = ["filesRoot", "filesFolderPattern", "filesFilenamePattern", "filesOnlyOrganized", "filesAutoRename", "filesSort",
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
    const [lib, setLib] = useState(undefined);
    const [roots, setRoots] = useState([]);
    const [boxes, setBoxes] = useState([]);
    const [state, setState] = useState(null);
    const [preview, setPreview] = useState(null);   // { plans, problems } | { error }
    const timer = useRef(null), ptimer = useRef(null);

    useEffect(() => {
      (async () => {
        const cfg = await C().getConfig();
        const s = await C().op("files.settings", {});
        let l = null;
        try { l = await C().op("files.librarian", {}); } catch (e) { /* not installed */ }
        setLib(l);
        // first time: start from Librarian's settings (Auto-rename stays off until you turn it on)
        if (l && !KEYS.some((k) => k in cfg)) {
          const start = Object.assign({}, s);
          KEYS.forEach((k) => { if (k in l) start[k] = l[k]; });
          start.filesAutoRename = false;
          await C().setConfig(pick(start));
          setState({ ok: true, text: "Copied from Librarian." });
          setV(start);
        } else setV(s);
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
    function copyLib() {
      const x = Object.assign({}, v);
      KEYS.forEach((k) => { if (k in lib) x[k] = lib[k]; });
      x.filesAutoRename = v.filesAutoRename;
      setV(x); save(x); setState({ ok: true, text: "Copied from Librarian." });
    }

    const row = (label, field, hint) => h("div", { className: "cu-set-row" },
      h("label", { className: "cu-set-label" }, label),
      h("div", null, field, hint ? h("div", { className: "cu-set-help" }, hint) : null));
    if (!v) return h("div", { className: "cu-set-help" }, state ? state.text : "Loading…");
    const text = (k, ph) => h("input", { className: "form-control form-control-sm cu-files-pattern", value: v[k], placeholder: ph || "", onChange: set(k), spellCheck: false });

    return h("div", null,
      state ? h("div", { className: state.ok ? "cu-set-ok mb-2" : "cu-set-err mb-2" }, state.text) : null,
      lib ? h("div", { className: "cu-set-help cu-set-intro cu-files-libnote" },
        "Librarian is installed" + (lib.autoRename ? " and its auto-rename is ON" : "") + ". ",
        lib.autoRename ? "Turn its auto-rename off (or uninstall Librarian) before turning Auto-rename on here. " : "",
        lib.rules || lib.exclusions ? `Its ${lib.rules} rules / ${lib.exclusions} exclusions are not copied (Files has none yet). ` : "",
        h("button", { type: "button", className: "btn btn-sm btn-outline-secondary ml-1", onClick: copyLib }, "Copy settings from Librarian")) : null,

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
      row("Auto-rename", h("label", { className: "cu-set-inline m-0" }, h("input", { type: "checkbox", checked: !!v.filesAutoRename, onChange: set("filesAutoRename") }), " Move a scene's files when it is saved"),
        "Every time a scene is saved in Stash (edit, tagger, Cleanup), its files move where the patterns say. Default: off"),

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
