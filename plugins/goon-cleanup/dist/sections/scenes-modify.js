/*
 * Cleanup - Scenes: "Modify" side panel (same look as the Tags one).
 *   Title, date, description, studio, performers, tags, organized -> Save changes.
 *   Play history: +1 / -1 / Reset (saved straight away).
 *   Delete (bottom right): removes the scene from Stash AND deletes its file. Asks first.
 *   h(CleanupScenes.ModifyPanel, { scene, onClose, onSaved(scene, warn), onPlays(id, count), onDeleted(scene, warn) })
 * Classes start with cu-scenes-.
 */
(function () {
  "use strict";
  const S = (window.CleanupScenes = window.CleanupScenes || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  const chips = (items, onX) => h("div", { className: "cu-scenes-chips" },
    items.length ? items.map((x) => h("span", { key: x.id, className: "cu-scenes-chip" }, x.name,
      h("button", { type: "button", title: "Remove", onClick: () => onX(x) }, "×")))
      : h("span", { className: "cu-scenes-muted" }, "none"));

  // ------------------------------------------------------------ edit --
  function EditBox({ scene, onSaved }) {
    const { useState } = window.Cleanup.React;
    const start = () => ({ title: scene.title, date: scene.date, details: scene.details, studio: scene.studio,
      performers: scene.performers, tags: scene.tags, organized: scene.organized });
    const [v, setV] = useState(start);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const set = (patch) => setV((cur) => Object.assign({}, cur, patch));
    const ids = (l) => l.map((x) => x.id).sort().join(",");
    const changed = v.title !== scene.title || (v.date || "") !== scene.date || v.details !== scene.details
      || (v.studio && v.studio.id) !== (scene.studio && scene.studio.id)
      || ids(v.performers) !== ids(scene.performers) || ids(v.tags) !== ids(scene.tags) || v.organized !== scene.organized;

    async function save() {
      setBusy(true); setErr(null);
      try {
        const r = await S.updateScene(scene, v);
        onSaved(r.scene, r.warn);
      } catch (e) { setErr(e.message); }
      setBusy(false);
    }

    return h("div", { className: "cu-scenes-box" },
      h("div", { className: "cu-scenes-label" }, "Title"),
      h("input", { className: "form-control form-control-sm", value: v.title, placeholder: scene.filename,
        onChange: (e) => set({ title: e.target.value }) }),
      h("div", { className: "cu-scenes-label" }, "Date"),
      h("input", { type: "date", className: "form-control form-control-sm", value: v.date || "",
        onChange: (e) => set({ date: e.target.value }) }),
      h("div", { className: "cu-scenes-label" }, "Description"),
      h("textarea", { className: "form-control form-control-sm", rows: 3, value: v.details,
        onChange: (e) => set({ details: e.target.value }) }),

      h("div", { className: "cu-scenes-label" }, "Studio"),
      chips(v.studio ? [v.studio] : [], () => set({ studio: null })),
      v.studio ? null : h(S.Picker, { kind: "studio", exclude: [], onPick: (x) => set({ studio: x }) }),

      h("div", { className: "cu-scenes-label" }, "Performers"),
      chips(v.performers, (x) => set({ performers: v.performers.filter((p) => p.id !== x.id) })),
      h(S.Picker, { kind: "performer", exclude: v.performers.map((p) => p.id),
        onPick: (x) => set({ performers: v.performers.concat([x]) }) }),

      h("div", { className: "cu-scenes-label" }, "Tags"),
      chips(v.tags, (x) => set({ tags: v.tags.filter((t) => t.id !== x.id) })),
      h(S.Picker, { kind: "tag", allowCreate: true, exclude: v.tags.map((t) => t.id), onPick: (x) => set({ tags: v.tags.concat([x]) }) }),

      h("label", { className: "cu-scenes-check mt-2" },
        h("input", { type: "checkbox", checked: v.organized, onChange: (e) => set({ organized: e.target.checked }) }), " Organized"),

      err ? h("div", { className: "cu-scenes-err mt-1" }, err) : null,
      h("div", { className: "cu-scenes-row mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !changed, onClick: save },
          busy ? "Saving…" : "Save changes"),
        changed ? h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
          onClick: () => { setV(start()); setErr(null); } }, "Undo edits") : null));
  }

  // ----------------------------------------------------------- plays --
  function PlaysBox({ scene, onPlays }) {
    const { useState } = window.Cleanup.React;
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [confirmReset, setConfirmReset] = useState(false);
    async function change(how) {
      setBusy(true); setErr(null); setConfirmReset(false);
      try { onPlays(scene.id, await S.changePlays(scene, how)); } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    return h("div", { className: "cu-scenes-box" },
      h("div", { className: "cu-scenes-label" }, "Play history"),
      h("div", { className: "cu-scenes-row cu-scenes-plays" },
        h("span", { className: "cu-scenes-playcount" }, plural(scene.plays, "play")),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => change("add") }, "+1"),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy || !scene.plays, onClick: () => change("remove") }, "−1"),
        confirmReset
          ? [h("button", { key: "y", type: "button", className: "btn btn-sm btn-warning", disabled: busy, onClick: () => change("reset") }, "Reset to 0"),
            h("button", { key: "n", type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => setConfirmReset(false) }, "Cancel")]
          : h("button", { type: "button", className: "btn btn-sm btn-outline-warning", disabled: busy || !scene.plays,
            onClick: () => setConfirmReset(true) }, "Reset")),
      err ? h("div", { className: "cu-scenes-err mt-1" }, err) : null);
  }

  // ---------------------------------------------------------- delete --
  function DeleteBox({ scene, onDeleted, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function run() {
      setBusy(true); setLocked(true); setErr(null);
      try { onDeleted(scene, await S.deleteScene(scene)); }
      catch (e) { setErr(e.message); setBusy(false); setLocked(false); }
    }
    if (!asking) {
      return h("div", { className: "cu-scenes-delfoot" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-danger", onClick: () => setAsking(true) }, "Delete scene"));
    }
    return h("div", { className: "cu-scenes-box cu-scenes-delbox" },
      h("div", { className: "cu-scenes-warn" }, S.deleteText(scene)),
      err ? h("div", { className: "cu-scenes-err mt-1" }, err) : null,
      h("div", { className: "cu-scenes-row cu-scenes-right mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setAsking(false); setErr(null); } }, "Cancel"),
        h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: run }, busy ? "Deleting…" : "Delete")));
  }

  // ----------------------------------------------------------- panel --
  S.ModifyPanel = function ModifyPanel({ scene, onClose, onSaved, onPlays, onDeleted }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [locked, setLocked] = useState(false);
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !locked) onClose(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [locked, onClose]);

    return h("div", { className: "cu-scenes-backdrop", onClick: () => { if (!locked) onClose(); } },
      h("div", { className: "cu-scenes-panel", onClick: (e) => e.stopPropagation() },
        h("div", { className: "cu-scenes-panel-head" },
          h("div", null,
            h("h5", null, "Modify scene"),
            h("small", { className: "cu-scenes-muted" }, scene.name)),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: locked, onClick: onClose }, "Close")),
        h(window.Cleanup.ReviewTick, { kind: "scene", name: scene.name }),
        h(EditBox, { key: "e" + scene.id, scene, onSaved }),
        h(PlaysBox, { key: "p" + scene.id, scene, onPlays }),
        h(DeleteBox, { key: "d" + scene.id, scene, onDeleted, setLocked })));
  };
})();
