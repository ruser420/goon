/*
 * Cleanup - Performers: "Modify" side panel (same look as the Tags and Scenes ones).
 *   Fill from…: stash-box search -> tick the fields to take (performers-fill.js).
 *   Edit: name, aliases, gender, birthday, country, ethnicity, rating, tags, favorite -> Save changes
 *   (closes the panel).
 *   Merge into: recommended performers (more scenes first, then fewer), search, confirm.
 *   Delete (bottom right, asks first) - the scenes stay.
 *   h(CleanupPerformers.ModifyPanel, { performer, list, onClose, onSaved(p, warn),
 *     onMerged(src, dest, result), onDeleted(p, warn) })
 * Classes start with cu-perf-.
 */
(function () {
  "use strict";
  const P = (window.CleanupPerformers = window.CleanupPerformers || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const GENDERS = ["", "MALE", "FEMALE", "TRANSGENDER_MALE", "TRANSGENDER_FEMALE", "INTERSEX", "NON_BINARY"];
  // 5 clickable stars: filled = current rating; click a star to set it, click the lit top star to clear
  function StarPicker({ value, onChange }) {
    const { useState } = window.Cleanup.React;
    const [hover, setHover] = useState(0);
    const lit = hover || (value == null ? 0 : Math.round(value / 20));
    return h("div", { className: "cu-perf-starpick", onMouseLeave: () => setHover(0) },
      [1, 2, 3, 4, 5].map((n) => h("button", { key: n, type: "button", className: "cu-perf-star" + (n <= lit ? " on" : ""),
        title: value != null && Math.round(value / 20) === n ? "Click again to clear the rating" : `${n} star${n > 1 ? "s" : ""}`,
        onMouseEnter: () => setHover(n),
        onClick: () => onChange(value != null && Math.round(value / 20) === n ? null : n * 20) }, n <= lit ? "★" : "☆")),
      h("span", { className: "cu-perf-muted cu-perf-small" }, value == null ? " unrated" : ""));
  }
  P.StarPicker = StarPicker;   // also on Performers › Coverart cards
  const ADD = "__add__";

  // dropdown of the values in use + "Add new…" (shows a text box)
  function ChoiceWithAdd({ value, options, onChange, placeholder }) {
    const { useState } = window.Cleanup.React;
    const known = !value || options.some((o) => o.value === value);
    const [adding, setAdding] = useState(!known);
    if (adding) {
      return h("div", { className: "cu-perf-pair" },
        h("input", { className: "form-control form-control-sm", autoFocus: known, value, placeholder,
          onChange: (e) => onChange(e.target.value) }),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", title: "Back to the list",
          onClick: () => { setAdding(false); if (!options.some((o) => o.value === value)) onChange(""); } }, "List"));
    }
    return h("select", { className: "form-control form-control-sm", value: value || "",
      onChange: (e) => { if (e.target.value === ADD) { setAdding(true); onChange(""); } else onChange(e.target.value); } },
      h("option", { value: "" }, "None"),
      options.map((o) => h("option", { key: o.value, value: o.value }, o.label)),
      h("option", { value: ADD }, "Add new…"));
  }

  // ------------------------------------------------------------ edit --
  function EditBox({ p, list, onSaved }) {
    const { useState, useMemo } = window.Cleanup.React;
    // a half-star rating shows as the star below; saving keeps it unless you pick another
    const start = () => ({ name: p.name, aliases: p.aliases, gender: p.gender || "", birthdate: p.birthdate,
      country: p.country, ethnicity: p.ethnicity, favorite: p.favorite, rating: p.rating, tags: p.tags });
    const countries = useMemo(() => P.countryOptions(list), [list]);
    const ethnicities = useMemo(() => P.ethnicityOptions(list), [list]);
    const [v, setV] = useState(start);
    const [add, setAdd] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const set = (patch) => setV((cur) => Object.assign({}, cur, patch));
    const name = v.name.trim();
    const changed = name !== p.name || v.aliases.join("|") !== p.aliases.join("|") || (v.gender || null) !== p.gender
      || (v.birthdate || "") !== p.birthdate || (v.country || "") !== p.country || (v.ethnicity || "") !== p.ethnicity
      || v.favorite !== p.favorite || v.rating !== p.rating
      || v.tags.map((t) => t.id).sort().join(",") !== p.tags.map((t) => t.id).sort().join(",");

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
        const r = await P.updatePerformer(p, Object.assign({}, v, { name, country: P.countryCode(v.country), ethnicity: (v.ethnicity || "").trim(),
          aliases: v.aliases.filter((a) => a.toLowerCase() !== name.toLowerCase()) }));
        onSaved(r.performer, r.warn);
      } catch (e) { setErr(e.message); }
      setBusy(false);
    }

    const label = (t) => h("div", { className: "cu-perf-label" }, t);
    return h("div", { className: "cu-perf-box" },
      label("Name"),
      h("input", { className: "form-control form-control-sm", value: v.name, onChange: (e) => set({ name: e.target.value }) }),
      label("Aliases"),
      h("div", { className: "cu-perf-chips" },
        v.aliases.length ? v.aliases.map((a) => h("span", { key: a, className: "cu-perf-chip" }, a,
          h("button", { type: "button", title: "Remove", onClick: () => set({ aliases: v.aliases.filter((x) => x !== a) }) }, "×")))
          : h("span", { className: "cu-perf-muted" }, "none")),
      h("input", { className: "form-control form-control-sm mt-1", value: add, placeholder: "add an alias + Enter",
        onChange: (e) => setAdd(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); addAlias(); } } }),
      h("div", { className: "cu-perf-pair mt-1" },
        h("div", { className: "cu-perf-col" }, label("Gender"),
          h("select", { className: "form-control form-control-sm", value: v.gender, onChange: (e) => set({ gender: e.target.value }) },
            GENDERS.map((g) => h("option", { key: g, value: g }, g ? `${P.GENDER_NAMES[g]} (${P.genderLetter(g)})` : "Not set (N)")))),
        h("div", { className: "cu-perf-col" }, label("Birthday"),
          h("input", { type: "date", className: "form-control form-control-sm", value: v.birthdate || "",
            onChange: (e) => set({ birthdate: e.target.value }) }))),
      h("div", { className: "cu-perf-pair" },
        h("div", { className: "cu-perf-col" }, label("Country"),
          h(ChoiceWithAdd, { value: v.country, options: countries, placeholder: "a name (Germany) or code (DE)",
            onChange: (x) => set({ country: x }) })),
        h("div", { className: "cu-perf-col" }, label("Ethnicity"),
          h(ChoiceWithAdd, { value: v.ethnicity, options: ethnicities, placeholder: "new ethnicity",
            onChange: (x) => set({ ethnicity: x }) }))),
      label("Rating"),
      h(StarPicker, { value: v.rating, onChange: (r) => set({ rating: r }) }),
      label("Tags"),
      h("div", { className: "cu-perf-chips" },
        v.tags.length ? v.tags.map((t) => h("span", { key: t.id, className: "cu-perf-chip" }, t.name,
          h("button", { type: "button", title: "Remove", onClick: () => set({ tags: v.tags.filter((x) => x.id !== t.id) }) }, "×")))
          : h("span", { className: "cu-perf-muted" }, "none")),
      h(window.Cleanup.NamePicker, { kind: "tag", allowCreate: true, exclude: v.tags.map((t) => t.id),
        onPick: (t) => set({ tags: v.tags.concat([t]) }) }),
      h("label", { className: "cu-perf-check mt-2" },
        h("input", { type: "checkbox", checked: v.favorite, onChange: (e) => set({ favorite: e.target.checked }) }), " Favorite"),
      err ? h("div", { className: "cu-perf-err mt-1" }, err) : null,
      h("div", { className: "cu-perf-row mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !changed, onClick: save },
          busy ? "Saving…" : "Save changes"),
        changed ? h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
          onClick: () => { setV(start()); setErr(null); } }, "Undo edits") : null));
  }

  // ----------------------------------------------------------- merge --
  function Option({ x, why, onPick }) {
    const { useState } = window.Cleanup.React;
    const [open, setOpen] = useState(false);
    return h("div", { className: "cu-perf-opt" },
      h("div", { className: "cu-perf-opt-line" },
        h("button", { type: "button", className: "cu-perf-opt-pick", onClick: () => onPick(x) },
          h("span", null, x.name, x.disambiguation ? h("span", { className: "cu-perf-muted" }, ` (${x.disambiguation})`) : null,
            why && why !== "similar" ? h("span", { className: "cu-perf-why cu-perf-why-" + why }, why) : null),
          h("span", { className: "cu-perf-opt-count" }, plural(x.scenes, "scene"))),
        h("button", { type: "button", className: "cu-perf-opt-info", title: "Details", onClick: () => setOpen(!open) }, "ⓘ")),
      open ? h("div", { className: "cu-perf-opt-details" },
        h("div", null, h("strong", null, "Aliases: "), x.aliases.join(", ") || "none"),
        h("div", null, h("strong", null, "Gender: "), x.gender ? P.GENDER_NAMES[x.gender] : "not set",
          " · ", h("strong", null, "Birthday: "), x.birthdate || "none", " · ", h("strong", null, "Country: "), x.country || "none")) : null);
  }

  function MergeBox({ p, list, onMerged, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const recs = P.suggestMerge(list, p, 6);
    const q = query.trim().toLowerCase();
    const results = q.length < 2 ? [] : list
      .filter((x) => x.id !== p.id && (x.name.toLowerCase().includes(q) || x.aliases.some((a) => a.toLowerCase().includes(q))))
      .sort((a, b) => b.scenes - a.scenes || a.name.localeCompare(b.name)).slice(0, 15);

    async function merge() {
      setBusy(true); setLocked(true); setErr(null);
      try { onMerged(p, picked, await P.mergePerformer(p, picked)); }
      catch (e) { setErr(e.message); setBusy(false); setLocked(false); }
    }

    if (picked) {
      return h("div", { className: "cu-perf-box" },
        h("div", null, h("strong", null, `"${p.name}"`), ` (${plural(p.scenes, "scene")}) → `,
          h("strong", null, `"${picked.name}"`), ` (${plural(picked.scenes, "scene")})`),
        h("ul", { className: "cu-perf-list" },
          h("li", null, `Its scenes get "${picked.name}".`),
          h("li", null, `"${p.name}" is deleted and becomes an alias of "${picked.name}"`
            + (p.aliases.length ? ` (with its aliases: ${p.aliases.join(", ")})` : "") + "."),
          h("li", { className: "cu-perf-warn" }, "This can't be undone.")),
        err ? h("div", { className: "cu-perf-err mt-1" }, err) : null,
        h("div", { className: "cu-perf-row mt-2" },
          h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: merge }, busy ? "Merging…" : "Merge"),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy,
            onClick: () => { setPicked(null); setErr(null); } }, "Back")));
    }
    return h("div", { className: "cu-perf-box" },
      h("div", { className: "cu-perf-label" }, `Merge "${p.name}" into:`),
      recs.bigger.length ? [h("div", { key: "l", className: "cu-perf-label" }, "Recommended"),
        recs.bigger.map((r) => h(Option, { key: "b" + r.p.id, x: r.p, why: r.why, onPick: setPicked }))] : null,
      recs.smaller.length ? [h("div", { key: "l", className: "cu-perf-label" }, `Fewer scenes than "${p.name}"`),
        recs.smaller.map((r) => h(Option, { key: "s" + r.p.id, x: r.p, why: r.why, onPick: setPicked }))] : null,
      h("div", { className: "cu-perf-label" }, "Search your performers"),
      h(window.Cleanup.Search, { className: "form-control form-control-sm", value: query, placeholder: "type a name…",
        onChange: (e) => setQuery(e.target.value) }),
      results.map((x) => h(Option, { key: "q" + x.id, x, onPick: setPicked })),
      q.length >= 2 && !results.length ? h("div", { className: "cu-perf-muted mt-1" }, "No matching performers.") : null);
  }

  // ---------------------------------------------------------- delete --
  function DeleteBox({ p, onDeleted, setLocked }) {
    const { useState } = window.Cleanup.React;
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function run() {
      setBusy(true); setLocked(true); setErr(null);
      try { onDeleted(p, await P.deletePerformer(p)); }
      catch (e) { setErr(e.message); setBusy(false); setLocked(false); }
    }
    if (!asking) {
      return h("div", { className: "cu-perf-delfoot" },
        h("button", { type: "button", className: "btn btn-sm btn-outline-danger", onClick: () => setAsking(true) }, "Delete performer"));
    }
    return h("div", { className: "cu-perf-box cu-perf-delbox" },
      h("div", { className: "cu-perf-warn" }, `Delete "${p.name}"` + (p.scenes ? ` from ${plural(p.scenes, "scene")}` : "")
        + "? The performer is removed from Stash; the scenes stay. Can't be undone."),
      err ? h("div", { className: "cu-perf-err mt-1" }, err) : null,
      h("div", { className: "cu-perf-row cu-perf-right mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setAsking(false); setErr(null); } }, "Cancel"),
        h("button", { type: "button", className: "btn btn-sm btn-danger", disabled: busy, onClick: run }, busy ? "Deleting…" : "Delete")));
  }

  // ----------------------------------------------------------- panel --
  P.ModifyPanel = function ModifyPanel({ performer, list, onClose, onSaved, onMerged, onDeleted }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [locked, setLocked] = useState(false);
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !locked) onClose(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [locked, onClose]);
    const p = performer;
    return h("div", { className: "cu-perf-backdrop", onClick: () => { if (!locked) onClose(); } },
      h("div", { className: "cu-perf-panel", onClick: (e) => e.stopPropagation() },
        h("div", { className: "cu-perf-panel-head" },
          h("div", null, h("h5", null, "Modify performer"),
            h("small", { className: "cu-perf-muted" }, `${p.name} · ${plural(p.scenes, "scene")}`)),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: locked, onClick: onClose }, "Close")),
        h(window.Cleanup.ReviewTick, { kind: "performer", name: p.name }),
        P.FillBox ? h(P.FillBox, { key: "f" + p.id, p, onSaved, setLocked }) : null,
        h(EditBox, { key: "e" + JSON.stringify([p.id, p.name, p.aliases, p.gender, p.birthdate, p.country, p.ethnicity, p.rating, p.favorite, p.tags.map((t) => t.id)]),
          p, list, onSaved }),
        h(MergeBox, { key: "m" + p.id, p, list, onMerged, setLocked }),
        h(DeleteBox, { key: "d" + p.id, p, onDeleted, setLocked })));
  };
})();
