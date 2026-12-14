/*
 * Cleanup - Tags › Hierarchy.
 *
 * Left: search + views (Full tree, No parent & no sub-tags, Several parents).
 * Middle: collapsible tree of parent tags and sub-tags (a tag with two parents shows under both).
 * Right: the selected tag - parents (✕ remove), sub-tags (✕ remove), + Add parent…, + Add sub-tag…,
 * Modify… (merge / rename / aliases, tags-merge.js). Every change asks first and is logged.
 * Open with ?tag=<id> to start on a tag (Review's "Edit in Hierarchy →").
 * Classes start with cu-tags-.
 */
(function () {
  "use strict";
  const T = (window.CleanupTags = window.CleanupTags || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const byName = (a, b) => a.name.localeCompare(b.name);

  const VIEWS = [
    { id: "tree", label: "Full tree" },
    { id: "loose", label: "No parent & no sub-tags" },
    { id: "multi", label: "Several parents" },
  ];

  // ---------------------------------------------------------- picker --
  // search box listing tags to pick from (biggest first); `bad(t)` returns a reason it can't be picked
  function TagPicker({ index, placeholder, bad, onPick, onCancel }) {
    const { useState } = window.Cleanup.React;
    const [q, setQ] = useState("");
    const s = q.trim().toLowerCase();
    const list = s.length < 2 ? [] : index.tags
      .filter((x) => x.name.toLowerCase().includes(s) || x.aliases.some((a) => a.toLowerCase().includes(s)))
      .sort((a, b) => b.scenes - a.scenes || byName(a, b)).slice(0, 12);
    return h("div", { className: "cu-tags-picker" },
      h(window.Cleanup.Search, { className: "form-control form-control-sm", autoFocus: true, value: q, placeholder,
        onChange: (e) => setQ(e.target.value),
        onKeyDown: (e) => { if (e.key === "Escape") onCancel(); } }),
      list.map((x) => {
        const why = bad(x);
        return h("button", { key: x.id, type: "button", className: "cu-tags-pick" + (why ? " disabled" : ""),
          disabled: !!why, title: why || "", onClick: () => onPick(x) },
          h("span", null, x.name), h("span", { className: "cu-tags-opt-count" }, why || plural(x.scenes, "scene")));
      }),
      s.length >= 2 && !list.length ? h("div", { className: "cu-tags-muted cu-tags-small" }, "No matching tags.") : null,
      h("button", { type: "button", className: "btn btn-sm btn-secondary mt-1", onClick: onCancel }, "Cancel"));
  }

  // ------------------------------------------------------------ tree --
  function Node({ id, depth, ctx, trail }) {
    const t = ctx.byId.get(id);
    if (!t) return null;
    const kids = trail.has(id) ? [] : t.children.map((c) => ctx.byId.get(c)).filter(Boolean).sort(byName);
    const open = ctx.open.has(id);
    return h("div", { className: "cu-tags-node" },
      h("div", { className: "cu-tags-node-line" + (ctx.selected === id ? " active" : ""), style: { paddingLeft: depth * 1.1 + "rem" } },
        kids.length
          ? h("button", { type: "button", className: "cu-tags-twisty", onClick: () => ctx.toggle(id) }, open ? "▾" : "▸")
          : h("span", { className: "cu-tags-twisty" }, "·"),
        h("button", { type: "button", className: "cu-tags-node-name", onClick: () => ctx.select(id) },
          t.name,
          h("span", { className: "cu-tags-opt-count" }, ` ${t.scenes}`),
          kids.length ? h("span", { className: "cu-tags-muted cu-tags-small" }, ` · ${plural(kids.length, "sub-tag")}`) : null)),
      open && kids.length ? kids.map((k) => h(Node, {
        key: k.id, id: k.id, depth: depth + 1, ctx, trail: new Set(trail).add(id) })) : null);
  }

  // flat list (search results, loose tags, several parents)
  function FlatList({ list, ctx }) {
    if (!list.length) return h("div", { className: "cu-tags-muted mt-2" }, "No tags here.");
    return h("div", null, list.map((t) => h("div", {
      key: t.id, className: "cu-tags-node-line" + (ctx.selected === t.id ? " active" : "") },
      h("button", { type: "button", className: "cu-tags-node-name", onClick: () => ctx.select(t.id) },
        t.name, h("span", { className: "cu-tags-opt-count" }, ` ${t.scenes}`),
        t.parents.length ? h("span", { className: "cu-tags-muted cu-tags-small" },
          " · in: " + t.parents.map((p) => (ctx.byId.get(p) || { name: "?" }).name).join(", ")) : null))));
  }

  // --------------------------------------------------------- details --
  function Details({ t, index, onChange, onModify, select }) {
    const { useState } = window.Cleanup.React;
    const [adding, setAdding] = useState(null);     // "parent" | "child"
    const [confirm, setConfirm] = useState(null);   // { text, run }
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const name = (id) => (index.byId.get(id) || { name: "?" }).name;

    // ask, then change one child's parent list
    function ask(text, child, parentIds, line) {
      setAdding(null); setErr(null);
      setConfirm({ text, run: async () => {
        setBusy(true);
        try {
          const warn = await T.setParents(child, parentIds, line);
          onChange(child.id, parentIds, warn);
          setConfirm(null);
        } catch (e) { setErr(e.message); }
        setBusy(false);
      } });
    }

    const removeParent = (pid) => ask(`Remove "${t.name}" from under "${name(pid)}"?`,
      t, t.parents.filter((x) => x !== pid), `PARENT- "${t.name}" (id ${t.id}) no longer under "${name(pid)}" (id ${pid})`);
    const removeChild = (cid) => {
      const c = index.byId.get(cid);
      ask(`Remove "${c.name}" from under "${t.name}"?`,
        c, c.parents.filter((x) => x !== t.id), `PARENT- "${c.name}" (id ${c.id}) no longer under "${t.name}" (id ${t.id})`);
    };
    const addParent = (p) => ask(`Put "${t.name}" under "${p.name}"?`,
      t, t.parents.concat([p.id]), `PARENT+ "${t.name}" (id ${t.id}) now under "${p.name}" (id ${p.id})`);
    const addChild = (c) => ask(`Put "${c.name}" under "${t.name}"?`,
      c, c.parents.concat([t.id]), `PARENT+ "${c.name}" (id ${c.id}) now under "${t.name}" (id ${t.id})`);

    // a tag can't go under itself or under its own sub-tags
    const badParent = (p) => p.id === t.id ? "this tag" : t.parents.includes(p.id) ? "already a parent"
      : T.isAncestorOrSelf(index.byId, t.id, p.id) ? "is under this tag" : null;
    const badChild = (c) => c.id === t.id ? "this tag" : t.children.includes(c.id) ? "already a sub-tag"
      : T.isAncestorOrSelf(index.byId, c.id, t.id) ? "is above this tag" : null;

    const chip = (id, onX) => h("span", { key: id, className: "cu-tags-chip" },
      h("a", { href: "#", onClick: (e) => { e.preventDefault(); select(id); } }, name(id)),
      h("button", { type: "button", title: "Remove", disabled: busy, onClick: onX }, "×"));

    return h("div", { className: "cu-tags-hdetails" },
      h("h5", null, h("a", { href: "/tags/" + t.id, target: "_blank", rel: "noreferrer" }, t.name)),
      h("div", { className: "cu-tags-muted cu-tags-small" }, plural(t.scenes, "scene")
        + (t.aliases.length ? " · aliases: " + t.aliases.join(", ") : "")),

      h("div", { className: "cu-tags-label" }, "Parents"),
      h("div", { className: "cu-tags-chips" },
        t.parents.length ? t.parents.map((p) => chip(p, () => removeParent(p))) : h("span", { className: "cu-tags-muted" }, "none")),
      adding === "parent"
        ? h(TagPicker, { index, placeholder: "find a parent tag…", bad: badParent, onPick: addParent, onCancel: () => setAdding(null) })
        : h("button", { type: "button", className: "btn btn-sm btn-outline-secondary mt-1", disabled: busy,
          onClick: () => { setAdding("parent"); setConfirm(null); } }, "+ Add parent…"),

      h("div", { className: "cu-tags-label" }, "Sub-tags"),
      h("div", { className: "cu-tags-chips" },
        t.children.length ? t.children.slice().sort((a, b) => name(a).localeCompare(name(b))).map((c) => chip(c, () => removeChild(c)))
          : h("span", { className: "cu-tags-muted" }, "none")),
      adding === "child"
        ? h(TagPicker, { index, placeholder: "find a tag to put under this one…", bad: badChild, onPick: addChild, onCancel: () => setAdding(null) })
        : h("button", { type: "button", className: "btn btn-sm btn-outline-secondary mt-1", disabled: busy,
          onClick: () => { setAdding("child"); setConfirm(null); } }, "+ Add sub-tag…"),

      confirm ? h("div", { className: "cu-tags-merge mt-3" },
        h("div", null, confirm.text),
        err ? h("div", { className: "cu-tags-err mt-1" }, err) : null,
        h("div", { className: "cu-tags-row mt-2" },
          h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy, onClick: confirm.run }, busy ? "Saving…" : "Confirm"),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
            onClick: () => { setConfirm(null); setErr(null); } }, "Cancel"))) : null,

      h("hr", null),
      h("button", { type: "button", className: "btn btn-sm btn-outline-info w-100", disabled: busy, onClick: () => onModify(t) },
        "Modify… (merge / rename / aliases)"));
  }

  // ------------------------------------------------------------- page --
  T.Hierarchy = function Hierarchy(props) {
    const C = window.Cleanup;
    const { useState, useEffect, useMemo } = C.React;
    const startId = (() => { try { return new URLSearchParams(window.location.search).get("tag"); } catch (e) { return null; } })();

    const [tags, setTags] = useState(props.initialTags || null);
    const [error, setError] = useState(null);
    const [view, setView] = useState("tree");
    const [search, setSearch] = useState("");
    const [open, setOpen] = useState(new Set());
    const [selected, setSelected] = useState(startId);
    const [modify, setModify] = useState(null);
    const [note, setNote] = useState(null);

    useEffect(() => {
      if (props.initialTags) return undefined;
      let alive = true;
      T.loadTags().then((ts) => { if (alive) setTags(ts); })
        .catch((e) => { if (alive) setError("Could not load your tags: " + e.message); });
      return () => { alive = false; };
    }, []);

    const index = useMemo(() => (tags ? T.buildIndex(tags) : null), [tags]);

    // opening on a tag: unfold the path down to it
    useEffect(() => {
      if (!index || !startId || !index.byId.has(startId)) return;
      const add = new Set(open);
      const stack = [...index.byId.get(startId).parents];
      while (stack.length) {
        const p = stack.pop();
        if (add.has(p)) continue;
        add.add(p);
        const pt = index.byId.get(p);
        if (pt) stack.push(...pt.parents);
      }
      setOpen(add);
    }, [index]);

    const ctx = index && {
      byId: index.byId, open, selected,
      toggle: (id) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
      select: (id) => setSelected(id),
    };

    const q = search.trim().toLowerCase();
    const lists = useMemo(() => {
      if (!tags) return null;
      const roots = tags.filter((t) => !t.parents.length && t.children.length).sort(byName);
      return {
        roots,
        loose: tags.filter((t) => !t.parents.length && !t.children.length).sort(byName),
        multi: tags.filter((t) => t.parents.length > 1).sort(byName),
        found: q.length < 2 ? [] : tags.filter((t) => t.name.toLowerCase().includes(q)
          || t.aliases.some((a) => a.toLowerCase().includes(q))).sort((a, b) => b.scenes - a.scenes || byName(a, b)),
        inTree: tags.filter((t) => t.parents.length || t.children.length).length,
      };
    }, [tags, q]);

    const counts = lists ? { tree: lists.inTree, loose: lists.loose.length, multi: lists.multi.length } : {};

    // ------------------------------------------------------ changes --
    function afterParents(childId, parentIds, warn) {
      setTags((ts) => T.afterParentsTags(ts, childId, parentIds));
      setOpen((o) => new Set(o).add(selected));
      setNote("Saved." + (warn ? " " + warn : ""));
    }
    function afterMerge(src, dest, result) {
      setModify(null);
      setTags((ts) => T.afterMergeTags(ts, src, dest, result));
      if (selected === src.id) setSelected(dest.id);
      setNote([`"${src.name}" merged into "${dest.name}".`].concat(result.warnings).join(" "));
    }
    function afterDelete(t, warn) {
      setModify(null);
      setTags((ts) => T.afterDeleteTags(ts, t));
      if (selected === t.id) setSelected(null);
      setNote(`"${t.name}" deleted.` + (warn ? " " + warn : ""));
    }
    function afterEdit(t, name, aliases, warn, description) {
      setTags((ts) => T.afterEditTags(ts, t.id, name, aliases, description));
      setModify(null);   // Save changes closes the panel
      setNote((name !== t.name ? `"${t.name}" renamed to "${name}".` : `"${name}" saved.`) + (warn ? " " + warn : ""));
    }

    if (error) return h("div", { className: "alert alert-danger" }, error);
    if (!tags) return h("div", { className: "cu-tags-muted" }, "Loading your tags…");

    const side = h("div", { className: "cu-tags-side" },
      h("h4", null, "Hierarchy"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: search, placeholder: "Search names & aliases…",
        onChange: (e) => setSearch(e.target.value) }),
      h("label", { className: "cu-tags-label" }, "Show"),
      h("div", { className: "cu-tags-views" },
        VIEWS.map((v) => h("div", { key: v.id, className: "cu-tags-view" + (view === v.id && q.length < 2 ? " active" : "") },
          h("button", { type: "button", className: "cu-tags-view-btn", onClick: () => { setView(v.id); setSearch(""); } },
            h("span", null, v.label), h("span", { className: "cu-tags-count" }, counts[v.id]))))),
      view === "tree" && q.length < 2 ? h("div", { className: "cu-tags-pair mt-3" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary",
          onClick: () => setOpen(new Set(tags.filter((t) => t.children.length).map((t) => t.id))) }, "Expand all"),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: () => setOpen(new Set()) }, "Collapse all")) : null);

    let middle;
    if (q.length >= 2) middle = [h("div", { key: "s", className: "cu-tags-summary" }, plural(lists.found.length, "match")),
      h(FlatList, { key: "l", list: lists.found.slice(0, 200), ctx })];
    else if (view === "loose") middle = [h("div", { key: "s", className: "cu-tags-summary" }, plural(lists.loose.length, "tag") + " with no parent and no sub-tags"),
      h(FlatList, { key: "l", list: lists.loose, ctx })];
    else if (view === "multi") middle = [h("div", { key: "s", className: "cu-tags-summary" }, plural(lists.multi.length, "tag") + " under more than one parent"),
      h(FlatList, { key: "l", list: lists.multi, ctx })];
    else {
      middle = [h("div", { key: "s", className: "cu-tags-summary" }, plural(lists.roots.length, "top-level tag")),
        lists.roots.length ? lists.roots.map((r) => h(Node, { key: r.id, id: r.id, depth: 0, ctx, trail: new Set() }))
          : h("div", { key: "n", className: "cu-tags-muted" }, "No parent tags yet.")];
    }

    const sel = selected && index.byId.get(selected);
    const right = sel
      ? h(Details, { key: sel.id, t: sel, index, onChange: afterParents, onModify: setModify, select: setSelected })
      : h("div", { className: "cu-tags-muted" }, "Pick a tag to see and change its parents and sub-tags.");

    return h("div", { className: "cu-tags-layout" }, side,
      h("div", { className: "cu-tags-main cu-tags-tree" },
        note ? h("div", { className: "alert alert-info py-1" }, note) : null, middle),
      h("div", { className: "cu-tags-hside" }, right),
      modify && T.MergePanel
        ? h(T.MergePanel, { tag: modify, index, onClose: () => setModify(null), onDone: afterMerge, onSaved: afterEdit, onDeleted: afterDelete }) : null);
  };
})();
