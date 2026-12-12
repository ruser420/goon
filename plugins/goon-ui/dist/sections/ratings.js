/*
 * Goon UI - performer ratings: 8 fixed categories in 2 groups, 1-5 stars each.
 *
 * Stored on the performer in Stash's custom fields, one per category (keys below), so Goon
 * Cleanup can read and write them without Goon UI running:
 *   goon_rating_face, goon_rating_breasts, goon_rating_ass, goon_rating_body, goon_rating_genitals,
 *   goon_rating_technique, goon_rating_energy, goon_rating_sluttiness   (whole numbers 1-5)
 *
 * Group score = average of its rated categories; final = average of the groups that have
 * ratings, rounded to the nearest whole star, becomes the performer's Stash rating. Once any
 * category is rated the overall stars are locked (they follow the categories).
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.op || !api) return;
  const React = api.React, h = React.createElement;

  const GROUPS = [
    { key: "physical", label: "Physical", cats: [
      ["face", "Face", "Facial features and overall attractiveness of the face."],
      ["breasts", "Breasts", "Size, shape and look."],
      ["ass", "Ass", "Size, shape and look."],
      ["body", "Body Overall", "Figure, proportions and fitness as a whole."],
      ["genitals", "Genitals", "Look and grooming."],
    ] },
    { key: "performance", label: "Performance", cats: [
      ["technique", "Technique", "Skill and variety in the scenes."],
      ["energy", "Energy & Presence", "Enthusiasm, chemistry and screen presence."],
      ["sluttiness", "Sluttiness", "How uninhibited and up for anything they are."],
    ] },
  ];
  const PREFIX = "goon_rating_";
  const KEYS = GROUPS.flatMap((g) => g.cats.map((c) => PREFIX + c[0]));

  function read(custom) {
    const out = {};
    GROUPS.forEach((g) => g.cats.forEach(([k]) => {
      const v = custom && custom[PREFIX + k];
      const n = Math.round(Number(v));
      if (n >= 1 && n <= 5) out[k] = n;
    }));
    return out;
  }
  function compute(scores) {
    const groups = GROUPS.map((g) => {
      const vals = g.cats.map((c) => scores[c[0]]).filter((v) => v);
      return { key: g.key, label: g.label, vals: g.cats.map((c) => scores[c[0]] || null), n: vals.length,
        avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
    });
    const rated = groups.filter((g) => g.avg != null);
    const final = rated.length ? rated.reduce((a, g) => a + g.avg, 0) / rated.length : null;
    return { groups, final, stars: final == null ? null : Math.max(1, Math.min(5, Math.round(final))), any: rated.length > 0 };
  }

  async function save(performerId, scores) {
    const partial = {}, remove = [];
    GROUPS.forEach((g) => g.cats.forEach(([k]) => { if (scores[k]) partial[PREFIX + k] = scores[k]; else remove.push(PREFIX + k); }));
    const c = compute(scores);
    const vars = { id: performerId, cf: { partial, remove }, r: c.stars == null ? null : c.stars * 20 };
    const q = c.any
      ? "mutation($id: ID!, $cf: CustomFieldsInput, $r: Int) { performerUpdate(input: {id: $id, custom_fields: $cf, rating100: $r}) { id rating100 custom_fields } }"
      : "mutation($id: ID!, $cf: CustomFieldsInput) { performerUpdate(input: {id: $id, custom_fields: $cf}) { id rating100 custom_fields } }";
    if (!c.any) delete vars.r;
    const d = await G.gql(q, vars, { raw: true });
    window.dispatchEvent(new CustomEvent("gu-ratings-saved", { detail: d.performerUpdate }));
    return d.performerUpdate;
  }

  function fmt(n) { return (Math.round(n * 100) / 100).toFixed(2); }

  function Breakdown(props) {
    const c = compute(props.scores);
    const [open, setOpen] = React.useState(true);
    return h("div", { className: "gu-rb" },
      h("button", { type: "button", className: "gu-rb-toggle", onClick: () => setOpen(!open) }, open ? "▾" : "▸", " Score breakdown"),
      open ? h("div", { className: "gu-rb-body" },
        c.groups.map((g) => h("div", { key: g.key, className: "gu-rb-group" },
          h("div", { className: "gu-rb-head" }, h("strong", null, g.label), h("span", { className: "gu-muted" }, "group weight: 1")),
          h("div", { className: "gu-rb-line" }, g.n
            ? h(React.Fragment, null, "(", g.vals.filter((v) => v).map((v) => v + "×1").join(" + "), ") ÷ ", g.n, " = ", h("strong", null, fmt(g.avg)))
            : h("span", { className: "gu-muted" }, "Not rated")))),
        h("div", { className: "gu-rb-final" }, h("strong", null, "Final: "), c.final == null ? "not rated yet"
          : h(React.Fragment, null, "(", c.groups.filter((g) => g.avg != null).map((g) => fmt(g.avg) + "×1").join(" + "), ") ÷ ",
            c.groups.filter((g) => g.avg != null).length, " = ", h("strong", null, fmt(c.final)), "/5 → ", h("strong", null, c.stars + " ★")))) : null);
  }

  // The ratings card. editable=false shows it read-only.
  function RatingsCard(props) {
    const [scores, setScores] = React.useState(read(props.performer.custom_fields));
    const [busy, setBusy] = React.useState(false);
    const editable = props.editable !== false;
    const set = (k, n) => {
      const next = Object.assign({}, scores);
      if (n) next[k] = n; else delete next[k];
      setScores(next);
      setBusy(true);
      save(props.performer.id, next).then((p) => props.onSaved && props.onSaved(p))
        .catch((e) => G.alertLine("Couldn't save rating: " + e.message)).finally(() => setBusy(false));
    };
    const ratedCount = Object.keys(scores).length;
    return h(G.ui.Modal, { title: "Performer ratings", sub: `8 criteria · ${ratedCount} rated${busy ? " · saving…" : ""}`, onClose: props.onClose, className: "gu-ratings-modal" },
      GROUPS.map((g) => h("div", { key: g.key, className: "gu-rc-group" },
        h("div", { className: "gu-rc-group-title" }, g.label),
        g.cats.map(([k, label, tip]) => h("div", { key: k, className: "gu-rc-row" },
          h("span", { className: "gu-rc-label" }, label, h("span", { className: "gu-rc-tip", title: tip }, G.icon("info", 14))),
          h("span", { className: "gu-rc-stars" },
            h(G.ui.Stars, { value: scores[k] ? scores[k] * 20 : null, size: 22, onChange: editable ? (r) => set(k, r ? r / 20 : null) : null }),
            editable && scores[k] ? h("button", { type: "button", className: "gu-rc-clear", title: "Clear", onClick: () => set(k, null) }, "×") : h("span", { className: "gu-rc-clear" })))))),
      h(Breakdown, { scores }));
  }

  // A small read-only summary (overall + the 8 categories) for pop-outs.
  function Summary(props) {
    const s = read(props.custom);
    const c = compute(s);
    return h("div", { className: "gu-rsum" },
      GROUPS.map((g) => h("div", { key: g.key, className: "gu-rsum-group" },
        h("div", { className: "gu-rsum-title" }, g.label),
        g.cats.map(([k, label]) => h("div", { key: k, className: "gu-rsum-row" }, h("span", null, label),
          s[k] ? h(G.ui.Stars, { value: s[k] * 20, size: 12 }) : h("span", { className: "gu-muted" }, "–"))))),
      c.final != null ? h("div", { className: "gu-rsum-final" }, "Score ", fmt(c.final), " / 5") : null);
  }

  G.ratings = { GROUPS, KEYS, PREFIX, read, compute, save, RatingsCard, Summary, Breakdown };
})();
