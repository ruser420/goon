/*
 * Cleanup - Studios: "Modify" side panel (same look as the Tags one).
 *   Merge into: recommended studios (more scenes first, then fewer), search, confirm. Stash has no
 *     studio merge, so it moves scenes / galleries / images / groups / sub-studios, deletes the old
 *     studio and adds its name + aliases as aliases (CleanupStudios.mergeStudio). Shows progress.
 *   Edit: name, aliases, details, parent studio, tags, Stash IDs -> Save changes (closes the panel).
 *   Delete studio (bottom right, asks first) - the scenes stay.
 *   h(CleanupStudios.ModifyPanel, { studio, list, onClose, onSaved, onMerged, onDeleted })
 * Classes start with cu-studio-.
 */
(function () {
  "use strict";
  const S = (window.CleanupStudios = window.CleanupStudios || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const label = (t) => h("div", { className: "cu-studio-label" }, t);
  const chips = (items, text, onX) => h("div", { className: "cu-studio-chips" },
    items.length ? items.map((x, i) => h("span", { key: x.id || i, className: "cu-studio-chip" }, text(x),
      h("button", { type: "button", title: "Remove", onClick: () => onX(x) }, "×")))
      : h("span", { className: "cu-studio-muted" }, "none"));

  // ----------------------------------------------------------- merge --
  function Option({ x, why, onPick }) {
    const { useState } = window.Cleanup.React;
    const [open, setOpen] = useState(false);
    return h("div", { className: "cu-studio-opt" },
      h("div", { className: "cu-studio-opt-line" },
        h("button", { type: "button", className: "cu-studio-opt-pick", onClick: () => onPick(x) },
          h("span", null, x.name, why && why !== "similar" ? h("span", { className: "cu-studio-why cu-studio-why-" + why }, why) : null),
          h("span", { className: "cu-studio-opt-count" }, plural(x.scenes, "scene"))),
        h("button", { type: "button", className: "cu-studio-opt-info", title: "Details", onClick: () => setOpen(!open) }, "ⓘ")),
      open ? h("div", { className: "cu-studio-opt-details" },
        h("div", null, x.details || h("em", null, "No details.")),
        h("div", null, h("strong", null, "Aliases: "), x.aliases.join(", ") || "none"),
        h("div", null, h("strong", null, "Parent: "), x.parent ? x.parent.name : "none",
          x.children.length ? ` · ${plural(x.children.length, "sub-studio")}` : "")) : null);
  }

  function MergeBox({ st, list, onMerged, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState(null);
    const [busy, setBusy] = useState(false);
    const [stepText, setStepText] = useState("");
    const [err, setErr] = useState(null);
    const recs = S.suggestMerge(list, st, 6);
    const q = query.trim().toLowerCase();
    const results = q.length < 2 ? [] : list
      .filter((x) => x.id !== st.id && (x.name.toLowerCase().includes(q) || x.aliases.some((a) => a.toLowerCase().includes(q))))
      .sort((a, b) => b.scenes - a.scenes || a.name.localeCompare(b.name)).slice(0, 15);

    async function merge() {
      setBusy(true); setLocked(true); setErr(null);
      try { onMerged(st, picked, await S.mergeStudio(st, picked, setStepText)); }
      catch (e) { setErr(e.message); setBusy(false); setLocked(false); setStepText(""); }
    }

    if (picked) {
      return h("div", { className: "cu-studio-box" },
        h("div", null, h("strong", null, `"${st.name}"`), ` (${plural(st.scenes, "scene")}) → `,
          h("strong", null, `"${picked.name}"`), ` (${plural(picked.scenes, "scene")})`),
        h("ul", { className: "cu-studio-list" },
          h("li", null, `Its scenes, galleries, images and groups move to "${picked.name}".`),
          st.children.length ? h("li", null, `Its ${plural(st.children.length, "sub-studio")} move under "${picked.name}".`) : null,
          h("li", null, `"${st.name}" is deleted and becomes an alias of "${picked.name}"`
            + (st.aliases.length ? ` (with its aliases: ${st.aliases.join(", ")})` : "") + "."),
          h("li", { className: "cu-studio-warn" }, "This can't be undone. If a step fails, it stops and nothing is deleted.")),
        busy ? h("div", { className: "cu-studio-muted mt-1" }, stepText) : null,
        err ? h("div", { className: "cu-studio-err mt-1" }, err) : null,
        h("div", { className: "cu-studio-row mt-2" },
          h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: merge }, busy ? "Merging…" : "Merge"),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
            onClick: () => { setPicked(null); setErr(null); } }, "Back")));
    }
    return h("div", { className: "cu-studio-box" },
      label(`Merge "${st.name}" into:`),
      recs.bigger.length ? [h("div", { key: "l", className: "cu-studio-label" }, "Recommended"),
        recs.bigger.map((r) => h(Option, { key: "b" + r.s.id, x: r.s, why: r.why, onPick: setPicked }))] : null,
      recs.smaller.length ? [h("div", { key: "l", className: "cu-studio-label" }, `Fewer scenes than "${st.name}"`),
        recs.smaller.map((r) => h(Option, { key: "s" + r.s.id, x: r.s, why: r.why, onPick: setPicked }))] : null,
      label("Search your studios"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: query, placeholder: "type a studio name…",
        onChange: (e) => setQuery(e.target.value) }),
      results.map((x) => h(Option, { key: "q" + x.id, x, onPick: setPicked })),
      q.length >= 2 && !results.length ? h("div", { className: "cu-studio-muted mt-1" }, "No matching studios.") : null);
  }

  // ------------------------------------------------------------ edit --
  function EditBox({ st, list, onSaved }) {
    const { useState, useMemo } = window.Cleanup.React;
    const start = () => ({ name: st.name, aliases: st.aliases, details: st.details, parent: st.parent, tags: st.tags, stashIds: st.stashIds });
    const [v, setV] = useState(start);
    const [add, setAdd] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const set = (patch) => setV((cur) => Object.assign({}, cur, patch));
    const blocked = useMemo(() => [st.id].concat([...S.descendants(list, st.id)]), [list, st.id]);
    const name = v.name.trim();
    const ids = (l) => l.map((x) => x.id).sort().join(",");
    const changed = name !== st.name || v.aliases.join("|") !== st.aliases.join("|") || v.details !== st.details
      || (v.parent && v.parent.id) !== (st.parent && st.parent.id) || ids(v.tags) !== ids(st.tags) || v.stashIds.length !== st.stashIds.length;

    const addAlias = () => {
      const a = add.trim();
      setAdd("");
      if (!a || a.toLowerCase() === name.toLowerCase() || v.aliases.some((x) => x.toLowerCase() === a.toLowerCase())) return;
      set({ aliases: v.aliases.concat([a]) });
    };
    async function save() {
      if (!name) { setErr("The name can't be empty."); return; }
      setBusy(true); setErr(null);
      try {
        const r = await S.updateStudio(st, Object.assign({}, v, { name, aliases: v.aliases.filter((a) => a.toLowerCase() !== name.toLowerCase()) }));
        onSaved(r.studio, r.warn);
      } catch (e) { setErr(e.message); setBusy(false); }
    }

    return h("div", { className: "cu-studio-box" },
      label("Name"),
      h("input", { className: "form-control form-control-sm", value: v.name, onChange: (e) => set({ name: e.target.value }) }),
      label("Aliases"),
      chips(v.aliases.map((a) => ({ id: a, name: a })), (x) => x.name, (x) => set({ aliases: v.aliases.filter((a) => a !== x.name) })),
      h("input", { className: "form-control form-control-sm mt-1", value: add, placeholder: "add an alias + Enter",
        onChange: (e) => setAdd(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); addAlias(); } } }),
      label("Details"),
      h("textarea", { className: "form-control form-control-sm", rows: 3, value: v.details, onChange: (e) => set({ details: e.target.value }) }),
      label("Parent studio"),
      v.parent ? chips([v.parent], (x) => x.name, () => set({ parent: null }))
        : h(window.Cleanup.NamePicker, { kind: "studio", placeholder: "find a parent studio…", exclude: blocked, onPick: (x) => set({ parent: x }) }),
      label("Tags"),
      chips(v.tags, (x) => x.name, (x) => set({ tags: v.tags.filter((t) => t.id !== x.id) })),
      h(window.Cleanup.NamePicker, { kind: "tag", allowCreate: true, exclude: v.tags.map((t) => t.id), onPick: (t) => set({ tags: v.tags.concat([t]) }) }),
      label("Stash IDs"),
      chips(v.stashIds.map((x, i) => Object.assign({ id: "s" + i }, x)),
        (x) => `${x.stash_id} (${x.endpoint.replace(/^https?:\/\//, "").replace(/\/graphql$/, "")})`,
        (x) => set({ stashIds: v.stashIds.filter((y) => !(y.endpoint === x.endpoint && y.stash_id === x.stash_id)) })),
      err ? h("div", { className: "cu-studio-err mt-1" }, err) : null,
      h("div", { className: "cu-studio-row mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !changed, onClick: save }, busy ? "Saving…" : "Save changes"),
        changed ? h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
          onClick: () => { setV(start()); setErr(null); } }, "Undo edits") : null));
  }

  // ---------------------------------------------------------- delete --
  function DeleteBox({ st, onDeleted, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function run() {
      setBusy(true); setLocked(true); setErr(null);
      try { onDeleted(st, await S.deleteStudio(st)); }
      catch (e) { setErr(e.message); setBusy(false); setLocked(false); }
    }
    if (!asking) {
      return h("div", { className: "cu-studio-delfoot" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-danger", onClick: () => setAsking(true) }, "Delete studio"));
    }
    return h("div", { className: "cu-studio-box cu-studio-delbox" },
      h("div", { className: "cu-studio-warn" }, `Delete "${st.name}"` + (st.scenes ? ` from ${plural(st.scenes, "scene")}` : "")
        + "? The studio is removed from Stash; its scenes stay (without a studio)"
        + (st.children.length ? ` and its ${plural(st.children.length, "sub-studio")} lose their parent` : "") + ". Can't be undone."),
      err ? h("div", { className: "cu-studio-err mt-1" }, err) : null,
      h("div", { className: "cu-studio-row cu-studio-right mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setAsking(false); setErr(null); } }, "Cancel"),
        h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: run }, busy ? "Deleting…" : "Delete")));
  }

  // ----------------------------------------------------------- panel --
  S.ModifyPanel = function ModifyPanel({ studio, list, onClose, onSaved, onMerged, onDeleted }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [locked, setLocked] = useState(false);
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !locked) onClose(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [locked, onClose]);
    const st = studio;
    return h("div", { className: "cu-studio-backdrop", onClick: () => { if (!locked) onClose(); } },
      h("div", { className: "cu-studio-panel", onClick: (e) => e.stopPropagation() },
        h("div", { className: "cu-studio-panel-head" },
          h("div", null, h("h5", null, "Modify studio"),
            h("small", { className: "cu-studio-muted" }, `${st.name} · ${plural(st.scenes, "scene")}`)),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: locked, onClick: onClose }, "Close")),
        h(window.Cleanup.ReviewTick, { kind: "studio", name: st.name }),
        h(MergeBox, { key: "m" + st.id, st, list, onMerged, setLocked }),
        h(EditBox, { key: "e" + st.id, st, list, onSaved }),
        h(DeleteBox, { key: "d" + st.id, st, onDeleted, setLocked })));
  };
})();
