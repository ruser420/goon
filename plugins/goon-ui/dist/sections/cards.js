/*
 * Goon UI - card changes on top of the base cards:
 *   Scene      title + ⓘ, performers and duration; ⋮ menu (desktop, on hover): 5 stars + Queue
 *   Performer  name + ⓘ, then scene count · age; pop-out: plays, O's, ethnicity, country, height,
 *              measurements, birthday, ratings (read-only), Query
 *   Tag        name + ⓘ, scene count; pop-out: description, parents / sub-tags, plays, O's
 *   Studio     name + ⓘ, scene count · performer count; pop-out: rating, performers,
 *              parent / sub-studios, Query
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api || !api.patch) return;
  const React = api.React, h = React.createElement;
  const { InfoButton, Facts, Stars, Link } = G.ui;
  const C = G.cards || (G.cards = {});

  function safe(fn, label) {
    return function () {
      const args = Array.prototype.slice.call(arguments);
      const original = args[args.length - 1];
      try { return fn.apply(null, args); } catch (e) {
        console.warn("[Goon UI] " + label + " failed, using Stash's default", e);
        return original.apply(null, args.slice(0, -1));
      }
    };
  }
  function useLazy(load, deps) {
    const [d, set] = React.useState(null);
    React.useEffect(() => { let ok = true; load().then((r) => ok && set(r)).catch(() => ok && set({})); return () => { ok = false; }; }, deps || []);
    return d;
  }
  const links = (items, base, max) => {
    if (!items || !items.length) return null;
    const shown = items.slice(0, max || 12);
    return h("span", { className: "gu-linklist" }, shown.map((x, i) => h(React.Fragment, { key: x.id },
      i ? ", " : null, h(Link, { href: base + x.id }, x.name))), items.length > shown.length ? ` +${items.length - shown.length}` : null);
  };
  // Stars in an info pop-up: click to rate (click the same star again to clear).
  function RateStars(props) {
    const [v, setV] = React.useState(props.value || null);
    React.useEffect(() => { setV(props.value || null); }, [props.id, props.value]);
    const change = props.locked ? null : (r) => {
      const old = v; setV(r);
      G.rate(props.kind, props.id, r).catch((e) => { setV(old); G.alertLine(e.message); });
    };
    return h("span", { className: "gu-rate-inline" }, h(Stars, { value: v, size: 15, onChange: change, title: props.locked ? props.lockedTitle : "Click a star to rate" }),
      v ? null : h("span", { className: "gu-muted" }, " Not rated"));
  }
  const genderName = { FEMALE: "Female", MALE: "Male", TRANSGENDER_FEMALE: "Trans female", TRANSGENDER_MALE: "Trans male", INTERSEX: "Intersex", NON_BINARY: "Non-binary" };

  // ------------------------------------------------------------------- scene --
  function SceneInfo(props) {
    const s = props.scene || {};
    const file = (s.files || [])[0] || {};
    return h(InfoButton, { title: s.title || file.basename || "Scene", render: () => h(React.Fragment, null, h(Facts, { rows: [
      ["Performers", links(s.performers, "/performers/")],
      ["Date", G.fmt.date(s.date)],
      ["Studio", s.studio ? h(Link, { href: "/studios/" + s.studio.id }, s.studio.name) : null],
      ["Rating", h(RateStars, { kind: "scene", id: s.id, value: s.rating100 })],
      ["Tags", links(s.tags, "/tags/", 20)],
      ["Organized", s.organized ? "Yes" : "No"],
      ["Length", file.duration ? G.fmt.duration(file.duration) : null],
      ["Plays / O's", `${s.play_count || 0} / ${s.o_counter || 0}`],
    ] }), h("div", { className: "gu-info-actions" },
      h(G.ui.QueueButton, { id: s.id, title: s.title || file.basename }),
      h(G.ui.QueryButton, { kind: "scene", text: G.sceneQueryText(s), options: true }))) });
  }

  function SceneMenu(props) {
    const s = props.scene || {};
    const pop = G.ui.usePopover();
    const watch = G.watch.use();
    const [rating, setRating] = React.useState(s.rating100);
    React.useEffect(() => setRating(s.rating100), [s.rating100]);
    if (G.isPhone()) return null;
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    const on = watch.has(String(s.id));
    return h("div", { className: "gu-sc-menu" + (pop.open ? " gu-sc-menu--open" : ""), ref: pop.ref, onClick: stop },
      h("button", { type: "button", className: "gu-sc-dots", title: "More", onClick: (e) => { stop(e); pop.setOpen(!pop.open); } }, G.icon("dots", 18)),
      pop.open ? h("div", { className: "gu-pop gu-sc-pop" },
        h("div", { className: "gu-sc-pop-row" }, h(Stars, { value: rating, size: 20, onChange: (r) => {
          setRating(r);
          G.rate("scene", s.id, r).catch((e) => G.alertLine(e.message));
        } })),
        h("button", { type: "button", className: "gu-sc-pop-item", onClick: (e) => {
          stop(e);
          G.watch.toggle(s.id, s.title || ((s.files || [])[0] || {}).basename).catch((er) => G.alertLine(er.message));
          pop.setOpen(false);
        } }, G.icon("eye", 18), h("span", null, on ? "Remove from Queue" : "Add to Queue"))) : null);
  }
  C.SceneInfo = SceneInfo;
  C.SceneMenu = SceneMenu;

  // --------------------------------------------------------------- performer --
  const PERF_Q = `query($id: ID!) { findPerformer(id: $id) { id name gender birthdate ethnicity country height_cm measurements o_counter scene_count rating100 custom_fields }
    findScenes(scene_filter: {performers: {value: [$id], modifier: INCLUDES}}, filter: {per_page: -1}) { scenes { play_count } } }`;
  function PerformerPop(props) {
    const d = useLazy(() => G.gql(PERF_Q, { id: props.id }, { raw: true }), [props.id]);
    if (!d) return h("div", { className: "gu-muted" }, "Loading…");
    const p = d.findPerformer || {};
    const plays = ((d.findScenes && d.findScenes.scenes) || []).reduce((a, x) => a + (x.play_count || 0), 0);
    return h(React.Fragment, null,
      h(Facts, { rows: [
        ["Plays", plays], ["O's", p.o_counter || 0],
        ["Gender", genderName[p.gender]], ["Ethnicity", p.ethnicity], ["Country", p.country],
        ["Height", p.height_cm ? `${p.height_cm} cm · ${G.fmt.cmToFtIn(p.height_cm)}` : null],
        ["Measurements", p.measurements],
        ["Birthday", p.birthdate ? `${G.fmt.date(p.birthdate)} (${G.fmt.age(p.birthdate)})` : null],
        ["Rating", h(RateStars, { kind: "performer", id: p.id, value: p.rating100,
          locked: !!(G.ratings && G.ratings.compute(G.ratings.read(p.custom_fields)).any), lockedTitle: "Follows the 8 ratings (open the performer's Ratings to change)" })],
      ] }),
      G.ratings ? h(G.ratings.Summary, { custom: p.custom_fields }) : null,
      h("div", { className: "gu-info-actions" }, h(G.ui.QueryButton, { kind: "performer", text: p.name, options: true })));
  }

  api.patch.instead("PerformerCard.Title", safe(function (props, original) {
    const p = props.performer || {};
    return h("div", { className: "gu-card-title" }, h("span", { className: "gu-card-name" }, p.name),
      h(InfoButton, { title: p.name, render: () => h(PerformerPop, { id: p.id }) }));
  }, "performer card title"));
  api.patch.instead("PerformerCard.Details", safe(function (props) {
    const p = props.performer || {};
    const a = G.fmt.age(p.birthdate);
    return h("div", { className: "gu-card-sub" },
      h("span", null, `${p.scene_count || 0} scene${p.scene_count === 1 ? "" : "s"}`),
      a != null ? h("span", null, ` · ${a}`) : null);
  }, "performer card details"));
  api.patch.instead("PerformerCard.Popovers", function () { return null; });

  // --------------------------------------------------------------------- tag --
  const TAG_Q = `query($id: ID!) { findTag(id: $id) { id name description scene_count parents { id name } children { id name } }
    findScenes(scene_filter: {tags: {value: [$id], modifier: INCLUDES, depth: 0}}, filter: {per_page: -1}) { scenes { play_count o_counter } } }`;
  function TagPop(props) {
    const d = useLazy(() => G.gql(TAG_Q, { id: props.id }, { raw: true }), [props.id]);
    if (!d) return h("div", { className: "gu-muted" }, "Loading…");
    const t = d.findTag || {};
    const sc = (d.findScenes && d.findScenes.scenes) || [];
    return h(React.Fragment, null,
      t.description ? h("p", { className: "gu-info-desc" }, t.description) : null,
      h(Facts, { rows: [
        ["Parents", links(t.parents, "/tags/")], ["Sub-tags", links(t.children, "/tags/", 20)],
        ["Plays", sc.reduce((a, x) => a + (x.play_count || 0), 0)], ["O's", sc.reduce((a, x) => a + (x.o_counter || 0), 0)],
      ] }),
      t.name ? h("div", { className: "gu-info-actions" }, h(G.ui.QueryButton, { kind: "tag", text: t.name })) : null);
  }
  api.patch.instead("TagCard.Title", safe(function (props) {
    const t = props.tag || {};
    return h("div", { className: "gu-card-title" }, h("span", { className: "gu-card-name" }, t.name),
      h(InfoButton, { title: t.name, render: () => h(TagPop, { id: t.id }) }));
  }, "tag card title"));
  api.patch.instead("TagCard.Details", safe(function (props) {
    const t = props.tag || {};
    return h("div", { className: "gu-card-sub" }, `${t.scene_count || 0} scene${t.scene_count === 1 ? "" : "s"}`);
  }, "tag card details"));
  api.patch.instead("TagCard.Popovers", function () { return null; });

  // ------------------------------------------------------------------ studio --
  const STUDIO_Q = `query($id: ID!) { findStudio(id: $id) { id name rating100 scene_count performer_count parent_studio { id name } child_studios { id name } }
    findPerformers(performer_filter: {studios: {value: [$id], modifier: INCLUDES}}, filter: {per_page: 15, sort: "scenes_count", direction: DESC}) { count performers { id name } } }`;
  function StudioPop(props) {
    const d = useLazy(() => G.gql(STUDIO_Q, { id: props.id }, { raw: true }), [props.id]);
    if (!d) return h("div", { className: "gu-muted" }, "Loading…");
    const s = d.findStudio || {};
    const ps = d.findPerformers || { performers: [], count: 0 };
    return h(React.Fragment, null,
      h(Facts, { rows: [
        ["Rating", h(RateStars, { kind: "studio", id: s.id, value: s.rating100 })],
        ["Performers", ps.count ? h("span", null, links(ps.performers, "/performers/", 15), ps.count > ps.performers.length ? ` (${ps.count} in all)` : null) : null],
        ["Parent", s.parent_studio ? h(Link, { href: "/studios/" + s.parent_studio.id }, s.parent_studio.name) : null],
        ["Sub-studios", links(s.child_studios, "/studios/")],
      ] }),
      h("div", { className: "gu-info-actions" }, h(G.ui.QueryButton, { kind: "studio", text: s.name, options: true })));
  }
  function StudioTitle(props) {
    const s = props.studio || {};
    return h("div", { className: "gu-card-title" }, h("span", { className: "gu-card-name" }, s.name),
      h(InfoButton, { title: s.name, render: () => h(StudioPop, { id: s.id }) }));
  }
  function StudioSub(props) {
    const s = props.studio || {};
    return h("div", { className: "gu-card-sub" }, `${s.scene_count || 0} scene${s.scene_count === 1 ? "" : "s"}`,
      s.performer_count != null ? ` · ${s.performer_count} performer${s.performer_count === 1 ? "" : "s"}` : "");
  }
  // StudioCard has no Title/Details slots: remember each studio as its card renders, then
  // change the GridCard it draws (found by the card's link, /studios/<id>).
  const studios = new Map();
  api.patch.instead("StudioCard", function () {
    const args = Array.prototype.slice.call(arguments);
    const original = args.pop();
    const p = args[0] || {};
    if (p.studio && p.studio.id) studios.set(String(p.studio.id), p.studio);
    return original.apply(null, args);
  });
  api.patch.instead("GridCard", function () {
    const args = Array.prototype.slice.call(arguments);
    const original = args.pop();
    const props = args[0] || {};
    if (!/\bstudio-card\b/.test(props.className || "")) return original.apply(null, args);
    try {
      const m = String(props.url || props.link || "").match(/\/studios\/(\d+)/);
      const studio = (m && studios.get(m[1])) || findStudio(props);
      if (!studio) return original.apply(null, args);
      const next = Object.assign({}, props, { title: h(StudioTitle, { studio }), details: h(StudioSub, { studio }), popovers: null });
      return original.apply(null, [next].concat(args.slice(1)));
    } catch (e) {
      console.warn("[Goon UI] studio card failed, using Stash's default", e);
      return original.apply(null, args);
    }
  });
  function findStudio(props) {
    const pick = (el) => el && el.props && (el.props.studio || pick(el.props.children && !Array.isArray(el.props.children) ? el.props.children : null));
    return pick(props.details) || pick(props.overlays) || pick(props.thumbnail);
  }

  // ------------------------------------------------------ studio page Query --
  // A Query button (70-72) beside Edit on a studio's page.
  // Query on the studio and tag pages, first in their action bar.
  function pageQuery(kind, re, barSel, nameSel, options) {
    let host = null, last = null;
    G.keepPlaced(() => {
      const bar = re.test(location.pathname) && barSel.split(",").map((q) => document.querySelector(q.trim())).find(Boolean);   // first that exists, in this order
      const name = bar && (document.querySelector(nameSel) || {}).textContent;
      if (!bar || !name) { if (host && host.parentNode) host.remove(); return; }
      if (!host) { host = document.createElement("span"); host.id = "gu-" + kind + "-query"; }
      if (host.parentNode !== bar) bar.insertBefore(host, bar.firstChild);
      if (last !== name.trim()) { last = name.trim(); G.mount(host, G.ui.QueryButton, { kind, text: last, key: last, options }); }
    });
  }
  pageQuery("studio", /^\/studios\/\d+/, "#studio-page .studio-head .gu-act-bar, #studio-page .studio-head .details-edit", "#studio-page .studio-head h2", true);
  pageQuery("tag", /^\/tags\/\d+/, "#tag-page .gu-act-bar, #tag-page .details-edit", "#tag-page .tag-head h2", false);
})();
