/*
 * Cleanup - Tags: "Modify" side panel (same look as Goon Browser's merge panel).
 *   Merge into: recommended tags (more scenes first, then fewer), search, confirm.
 *   Rename / aliases: edit and save.
 *   Delete (bottom right, asks first).
 * Used by Review now, later by Hierarchy.
 *   h(CleanupTags.MergePanel, { tag, index, onClose, onDone(src, dest, result), onSaved(tag, name, aliases, warning, description), onDeleted(tag, warning) })
 * Classes start with cu-tags-.
 */
(function () {
  "use strict";
  const T = (window.CleanupTags = window.CleanupTags || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // one target: name + scene count; ⓘ = details
  function Option({ x, why, index, onPick }) {
    const { useState } = window.Cleanup.React;
    const [open, setOpen] = useState(false);
    const parents = x.parents.map((id) => (index.byId.get(id) || { name: "?" }).name);
    return h("div", { className: "cu-tags-opt" },
      h("div", { className: "cu-tags-opt-line" },
        h("button", { type: "button", className: "cu-tags-opt-pick", onClick: () => onPick(x) },
          h("span", null, x.name, why && why !== "similar" ? h("span", { className: "cu-tags-why cu-tags-why-" + why }, why) : null),
          h("span", { className: "cu-tags-opt-count" }, plural(x.scenes, "scene"))),
        h("button", { type: "button", className: "cu-tags-opt-info", title: "Details", onClick: () => setOpen(!open) }, "ⓘ")),
      open ? h("div", { className: "cu-tags-opt-details" },
        h("div", null, x.description || h("em", null, "No description.")),
        x.aliases.length ? h("div", null, h("strong", null, "Aliases: "), x.aliases.join(", ")) : null,
        parents.length ? h("div", null, h("strong", null, "Parents: "), parents.join(", ")) : null,
        h("div", null, h("strong", null, "Scenes: "), String(x.scenes))) : null);
  }

  // rename + aliases editor
  function EditBox({ tag, onSaved }) {
    const { useState } = window.Cleanup.React;
    const [name, setName] = useState(tag.name);
    const [aliases, setAliases] = useState(tag.aliases);
    const [desc, setDesc] = useState(tag.description || "");
    const [add, setAdd] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const n = name.trim();
    const changed = n !== tag.name || aliases.join("\n") !== tag.aliases.join("\n") || desc !== (tag.description || "");

    const addAlias = () => {
      const a = add.trim();
      setAdd("");
      if (!a || a.toLowerCase() === n.toLowerCase() || aliases.some((x) => x.toLowerCase() === a.toLowerCase())) return;
      setAliases(aliases.concat([a]));
    };

    async function save() {
      if (!n) { setErr("The name can't be empty."); return; }
      const list = aliases.filter((a) => a.toLowerCase() !== n.toLowerCase());
      setBusy(true); setErr(null);
      try {
        const warn = await T.updateTag(tag, n, list, desc);
        onSaved(tag, n, list, warn, desc);
      } catch (e) { setErr(e.message); }
      setBusy(false);
    }

    return h("div", { className: "cu-tags-merge cu-tags-edit" },
      h("div", { className: "cu-tags-label" }, "Name"),
      h("input", { className: "form-control form-control-sm", value: name, onChange: (e) => setName(e.target.value) }),
      h("div", { className: "cu-tags-label mt-2" }, "Aliases"),
      h("div", { className: "cu-tags-chips" },
        aliases.length ? aliases.map((a) => h("span", { key: a, className: "cu-tags-chip" }, a,
          h("button", { type: "button", title: "Remove", onClick: () => setAliases(aliases.filter((x) => x !== a)) }, "×")))
          : h("span", { className: "cu-tags-muted" }, "none")),
      h("input", { className: "form-control form-control-sm mt-1", value: add, placeholder: "add an alias + Enter",
        onChange: (e) => setAdd(e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); addAlias(); } } }),
      h("div", { className: "cu-tags-label mt-2" }, "Description"),
      h("textarea", { className: "form-control form-control-sm", rows: 3, value: desc, onChange: (e) => setDesc(e.target.value) }),
      err ? h("div", { className: "cu-tags-err mt-1" }, err) : null,
      h("div", { className: "cu-tags-row mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !changed, onClick: save },
          busy ? "Saving…" : "Save changes"),
        changed ? h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
          onClick: () => { setName(tag.name); setAliases(tag.aliases); setDesc(tag.description || ""); setErr(null); } }, "Undo edits") : null));
  }

  // Delete, bottom right of the panel
  function DeleteBox({ tag, onDeleted, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function run() {
      setBusy(true); setLocked(true); setErr(null);
      try {
        const warn = await T.deleteTag(tag);
        onDeleted(tag, warn);
      } catch (e) { setErr(e.message); setBusy(false); setLocked(false); }
    }
    if (!asking) {
      return h("div", { className: "cu-tags-delfoot" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-danger", onClick: () => setAsking(true) }, "Delete tag"));
    }
    return h("div", { className: "cu-tags-merge cu-tags-delbox" },
      h("div", { className: "cu-tags-warn" }, `Delete "${tag.name}"` + (tag.scenes ? ` from ${plural(tag.scenes, "scene")}` : "")
        + "? It's removed from its scenes and deleted. Can't be undone."),
      err ? h("div", { className: "cu-tags-err mt-1" }, err) : null,
      h("div", { className: "cu-tags-row mt-2 cu-tags-right" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setAsking(false); setErr(null); } }, "Cancel"),
        h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: run }, busy ? "Deleting…" : "Delete")));
  }

  T.MergePanel = function MergePanel({ tag, index, onClose, onDone, onSaved, onDeleted }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [locked, setLocked] = useState(false);   // a delete is running

    useEffect(() => {
      const esc = (e) => {
        if (e.key !== "Escape" || busy || locked) return;
        if (picked) { setPicked(null); setErr(null); } else onClose();
      };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [picked, busy, locked, onClose]);

    const recs = T.suggestAll(index, tag, 6);
    const q = query.trim().toLowerCase();
    const results = q.length < 2 ? [] : index.tags
      .filter((x) => x.id !== tag.id && (x.name.toLowerCase().includes(q) || x.aliases.some((a) => a.toLowerCase().includes(q))))
      .sort((a, b) => b.scenes - a.scenes || a.name.localeCompare(b.name)).slice(0, 15);

    async function merge() {
      setBusy(true); setErr(null);
      try {
        const result = await T.mergeTag(tag, picked);
        onDone(tag, picked, result);
      } catch (e) {
        setErr(e.message);
        setBusy(false);
      }
    }

    let body;
    if (picked) {
      body = h("div", { className: "cu-tags-merge" },
        h("div", { className: "cu-tags-merge-confirm" },
          h("strong", null, `"${tag.name}"`), ` (${plural(tag.scenes, "scene")}) → `,
          h("strong", null, `"${picked.name}"`), ` (${plural(picked.scenes, "scene")})`),
        h("ul", { className: "cu-tags-merge-list" },
          h("li", null, `Its scenes get "${picked.name}".`),
          h("li", null, `"${tag.name}" is deleted and becomes an alias of "${picked.name}"` +
            (tag.aliases.length ? ` (with its aliases: ${tag.aliases.join(", ")})` : "") + "."),
          h("li", { className: "cu-tags-warn" }, "This can't be undone.")),
        err ? h("div", { className: "cu-tags-err mt-1" }, err) : null,
        h("div", { className: "cu-tags-row mt-2" },
          h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: merge },
            busy ? "Merging…" : "Merge"),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
            onClick: () => { setPicked(null); setErr(null); } }, "Back")));
    } else {
      body = h("div", { className: "cu-tags-merge" },
        h("div", { className: "cu-tags-label" }, `Merge "${tag.name}" into:`),
        recs.bigger.length ? h("div", null,
          h("div", { className: "cu-tags-label" }, "Recommended"),
          recs.bigger.map((r) => h(Option, { key: "r" + r.tag.id, x: r.tag, why: r.why, index, onPick: setPicked }))) : null,
        recs.smaller.length ? h("div", null,
          h("div", { className: "cu-tags-label mt-2" }, `Fewer scenes than "${tag.name}"`),
          recs.smaller.map((r) => h(Option, { key: "m" + r.tag.id, x: r.tag, why: r.why, index, onPick: setPicked }))) : null,
        h("div", { className: "cu-tags-label mt-2" }, "Search your tags"),
        h(window.Cleanup.Search, { className: "form-control form-control-sm", value: query,
          placeholder: "type a tag name…", onChange: (e) => setQuery(e.target.value) }),
        results.map((x) => h(Option, { key: "s" + x.id, x, index, onPick: setPicked })),
        q.length >= 2 && !results.length ? h("div", { className: "cu-tags-muted mt-1" }, "No matching tags.") : null,
        h("button", { type: "button", className: "btn btn-sm btn-secondary w-100 mt-3", onClick: onClose }, "Cancel"));
    }
    const edit = picked ? null : h(EditBox, { key: tag.id + "|" + tag.name + "|" + tag.aliases.join(","), tag, onSaved });
    const del = picked || !onDeleted ? null : h(DeleteBox, { key: "del" + tag.id, tag, onDeleted, setLocked });

    return h("div", { className: "cu-tags-backdrop", onClick: () => { if (!busy && !locked) onClose(); } },
      h("div", { className: "cu-tags-panel", onClick: (e) => e.stopPropagation() },
        h("div", { className: "cu-tags-panel-head" },
          h("div", null,
            h("h5", null, "Modify tag"),
            h("small", { className: "cu-tags-muted" }, `${tag.name} · ${plural(tag.scenes, "scene")}`)),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy || locked, onClick: onClose }, "Close")),
        h(window.Cleanup.ReviewTick, { kind: "tag", name: tag.name }),
        body, edit, del));
  };
})();
