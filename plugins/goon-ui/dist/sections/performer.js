/*
 * Goon UI - performer page header.
 *
 * Draws its own header above Stash's (which is hidden while ours shows, and comes back in
 * Edit mode). Our buttons press Stash's own hidden ones, so Edit / Auto tag / Merge / Delete
 * work exactly as in Stash.
 *
 *   photo | name ⌄ ♥ links, 5 stars (locked once a category is rated) + Ratings, 💧 O's, Query,
 *         | aliases, watch line (hours watched · #N of your performers · last watched),
 *         | facts, tags, buttons
 *         | Body panel: measurements figure, tattoo / piercing maps (front and back), body facts
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const { Stars, Facts, Link } = G.ui;

  const genderName = { FEMALE: "Female", MALE: "Male", TRANSGENDER_FEMALE: "Trans female", TRANSGENDER_MALE: "Trans male", INTERSEX: "Intersex", NON_BINARY: "Non-binary" };
  const sum = (a, f) => a.reduce((n, x) => n + (f(x) || 0), 0);

  const Q = `query($id: ID!) {
    findPerformer(id: $id) { id name disambiguation urls gender birthdate death_date ethnicity country eye_color hair_color
      height_cm weight measurements fake_tits penis_length circumcised career_start career_end tattoos piercings alias_list
      favorite tags { id name } image_path scene_count o_counter stash_ids { endpoint stash_id } rating100 details custom_fields }
    findScenes(scene_filter: {performers: {value: [$id], modifier: INCLUDES}}, filter: {per_page: -1}) {
      scenes { id play_count play_duration last_played_at organized studio { id name } files { duration size } tags { id name } } } }`;

  // "#N of your performers": ranked by rating, ties by O count, then by play count.
  async function rank(p, myPlays) {
    if (p.rating100 == null) return null;
    const a = await G.gql(`query($r: Int!) {
      above: findPerformers(performer_filter: {rating100: {value: $r, modifier: GREATER_THAN}}, filter: {per_page: 0}) { count }
      rated: findPerformers(performer_filter: {rating100: {value: 0, modifier: GREATER_THAN}}, filter: {per_page: 0}) { count }
      same: findPerformers(performer_filter: {rating100: {value: $r, modifier: EQUALS}}, filter: {per_page: -1}) { performers { id o_counter } } }`,
      { r: p.rating100 }, { raw: true });
    const same = a.same.performers.filter((x) => String(x.id) !== String(p.id));
    let n = a.above.count + same.filter((x) => (x.o_counter || 0) > (p.o_counter || 0)).length;
    const tied = same.filter((x) => (x.o_counter || 0) === (p.o_counter || 0)).map((x) => x.id);
    if (tied.length) {
      const s = await G.gql(`query($ids: [ID!]) { findScenes(scene_filter: {performers: {value: $ids, modifier: INCLUDES}}, filter: {per_page: -1}) { scenes { play_count performers { id } } } }`,
        { ids: tied }, { raw: true });
      const plays = {};
      s.findScenes.scenes.forEach((sc) => sc.performers.forEach((x) => { plays[x.id] = (plays[x.id] || 0) + (sc.play_count || 0); }));
      n += tied.filter((id) => (plays[id] || 0) > myPlays).length;
    }
    return { n: n + 1, of: a.rated.count };
  }

  // ----------------------------------------------------------- body figures --
  // "34C-25-36" (inches, US) or "86-64-91" (cm) -> cm values and cup.
  function parseMeasurements(m) {
    const r = String(m || "").match(/(\d+(?:\.\d+)?)\s*([A-Za-z]*)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
    if (!r) {
      const cup = String(m || "").match(/\d+\s*([A-Za-z]+)/);
      return cup ? { cup: cup[1].toUpperCase() } : null;
    }
    let [bu, wa, hi] = [r[1], r[3], r[4]].map(Number);
    if (Math.max(bu, wa, hi) < 60) { bu *= 2.54; wa *= 2.54; hi *= 2.54; }
    return { bust: Math.round(bu), waist: Math.round(wa), hips: Math.round(hi), cup: r[2] ? r[2].toUpperCase() : null };
  }

  // A plain outline, 200 x 400; widths follow the measurements (cm).
  function outline(m) {
    const bu = (m && m.bust ? m.bust : 88) * 0.42, wa = (m && m.waist ? m.waist : 66) * 0.42, hi = (m && m.hips ? m.hips : 92) * 0.42;
    const sh = Math.max(bu, hi) * 0.98;
    const side = (s) => {
      const x = (d) => 100 + s * d;
      return `M100 72 L${x(9)} 72 Q${x(10)} 80 ${x(sh)} 84 Q${x(bu + 3)} 98 ${x(bu)} 122 Q${x(wa - 2)} 145 ${x(wa)} 165 ` +
        `Q${x(hi + 2)} 182 ${x(hi)} 205 Q${x(hi - 2)} 250 ${x(hi - 12)} 300 Q${x(hi - 18)} 345 ${x(14)} 386 L${x(5)} 386 ` +
        `Q${x(5)} 320 ${x(4)} 250 Q${x(2)} 238 100 236`;
    };
    const arm = (s) => {
      const x = (d) => 100 + s * d;
      return `M${x(sh)} 86 Q${x(sh + 10)} 120 ${x(sh + 11)} 160 Q${x(sh + 14)} 200 ${x(sh + 16)} 232`;
    };
    return { body: side(1) + " " + side(-1), arms: arm(1) + " " + arm(-1), bu, wa, hi, sh };
  }

  // Browser button: only when Goon Browser is installed and on. Opens /browser and puts the
  // name in its Keywords box, ready to search (not searched yet).
  let browserOn = null;
  function hasBrowser() {
    if (!browserOn) browserOn = G.gql("{ plugins { id enabled } }", null, { raw: true })
      .then((d) => (d.plugins || []).some((x) => x.id === "goon-browser" && x.enabled !== false)).catch(() => false);
    return browserOn;
  }
  function fillBrowser(name) {
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    let tries = 0;
    const t = setInterval(() => {
      const root = document.querySelector(".goon-browser");
      const box = root && root.querySelector('input[placeholder="enter keywords"]');
      if (box) {
        clearInterval(t);
        set.call(box, name);
        box.dispatchEvent(new Event("input", { bubbles: true }));
        box.focus();
      } else if (++tries > 50) { clearInterval(t); console.warn("[Goon UI] Goon Browser search box not found"); }
    }, 100);
  }
  function BrowserButton(props) {
    const [on, setOn] = React.useState(false);
    React.useEffect(() => { let ok = true; hasBrowser().then((v) => ok && setOn(v)); return () => { ok = false; }; }, []);
    if (!on) return null;
    return h("button", { type: "button", className: "btn btn-secondary btn-sm", title: "Open Goon Browser with this name in the search box",
      onClick: () => { G.navigate("/browser"); fillBrowser(props.name); } }, G.icon("search", 14), " Browser");
  }

  function Figure(props) {
    const { m, heightCm, children, back } = props;
    const o = outline(m);
    return h("svg", { viewBox: "0 0 200 400", className: "gu-pf-fig" + (back ? " gu-pf-fig--back" : "") },
      h("circle", { cx: 100, cy: 40, r: 22, className: "gu-pf-line" }),
      h("path", { d: o.body, className: "gu-pf-line" }),
      h("path", { d: o.arms, className: "gu-pf-line" }),
      back ? h("path", { d: "M100 80 L100 200", className: "gu-pf-line gu-pf-faint" }) : null,
      props.measure ? h(React.Fragment, null,
        [["bust", 122, o.bu], ["waist", 165, o.wa], ["hips", 205, o.hi]].map(([k, y, w]) => h("g", { key: k },
          h("line", { x1: 100 - w, x2: 100 + w, y1: y, y2: y, className: "gu-pf-mline" }),
          h("text", { x: 100 + w + 6, y: y + 4, className: "gu-pf-mtext" }, m && m[k] ? m[k] + " cm" : "?"))),
        heightCm ? h("g", null,
          h("line", { x1: 14, x2: 14, y1: 18, y2: 386, className: "gu-pf-mline" }),
          h("text", { x: 0, y: 0, transform: "translate(2 202) rotate(-90)", textAnchor: "middle", className: "gu-pf-mtext" }, heightCm + " cm")) : null) : null,
      children);
  }

  // Where a tattoo / piercing goes, from its description. [regex, view, dx, y, paired]
  const SPOTS = [
    [/back of (the )?neck|nape/, "back", 0, 68], [/shoulder ?blade|upper back/, "back", 22, 105, 1],
    [/lower back|tramp/, "back", 0, 188], [/spine/, "back", 0, 140], [/butt|buttock|glute|\bass\b|cheek of/, "back", 20, 222, 1],
    [/\bback\b/, "back", 0, 150], [/back of (the )?(thigh|leg)|hamstring/, "back", 20, 270, 1], [/calf/, "back", 17, 340, 1],
    [/eyebrow|brow/, "front", 8, 32, 1], [/\bear|lobe|helix|tragus|cartilage/, "front", 22, 40, 1],
    [/nose|septum|nostril/, "front", 0, 43], [/tongue|lip|labret|monroe|mouth|smiley/, "front", 0, 52],
    [/face|cheek|forehead|temple/, "front", 10, 38, 1], [/head|scalp/, "front", 0, 22],
    [/neck|throat/, "front", 0, 66], [/collar ?bone|clavicle/, "front", 18, 88, 1], [/sternum/, "front", 0, 112],
    [/nipple/, "front", 22, 124, 1], [/breast|boob|underboob/, "front", 21, 120, 1], [/chest/, "front", 15, 104, 1],
    [/rib|side/, "front", 30, 148, 1], [/navel|belly ?button/, "front", 0, 172], [/stomach|belly|abdomen|tummy/, "front", 0, 158],
    [/pubic|pubis|bikini|vagina|clit|hood|labia|genital|penis|scrotum/, "front", 0, 228], [/hip|pelvi/, "front", 34, 200, 1],
    [/shoulder/, "front", 38, 88, 1], [/forearm/, "front", 52, 178, 1], [/wrist/, "front", 55, 214, 1],
    [/hand|finger|knuckle|palm/, "front", 58, 236, 1], [/upper arm|bicep|arm/, "front", 47, 128, 1],
    [/thigh/, "front", 22, 265, 1], [/knee/, "front", 20, 312, 1], [/shin|leg/, "front", 18, 345, 1],
    [/ankle/, "front", 16, 376, 1], [/foot|feet|toe/, "front", 14, 388, 1],
  ];
  function place(text, kind) {
    const pieces = String(text || "").split(/[;,\n/]|\band\b/i).map((s) => s.trim()).filter(Boolean);
    const dots = [], missed = [];
    pieces.forEach((raw) => {
      const t = raw.toLowerCase();
      if (/^(none|no|n\/a|-)$/.test(t)) return;
      const spot = SPOTS.find((s) => s[0].test(t));
      if (!spot) { missed.push(raw); return; }
      const [, view, dx, y, paired] = spot;
      const left = /\bleft\b|\bl\b/.test(t), right = /\bright\b|\br\b/.test(t);
      const both = /both|\bs\b$|ears|nipples|wrists|ankles|hips|shoulders|thighs|arms|hands|feet|eyebrows|calves|knees/.test(t) || (left && right);
      // Front view: the performer's left is on the viewer's right; back view: on the left.
      const flip = view === "back" ? -1 : 1;
      const sides = !paired || !dx ? [0] : both ? [1, -1] : right ? [-1] : [1];
      sides.forEach((s) => dots.push({ view, x: 100 + flip * s * dx, y, label: raw, kind }));
    });
    return { dots, missed };
  }

  G.body = { Figure, parseMeasurements };

  function MarksMap(props) {
    const t = place(props.tattoos, "tattoo"), p = place(props.piercings, "piercing");
    const dots = t.dots.concat(p.dots);
    const missed = t.missed.map((x) => ["Tattoo", x]).concat(p.missed.map((x) => ["Piercing", x]));
    const dot = (d, i) => h("circle", { key: i, cx: d.x, cy: d.y, r: 6, className: "gu-pf-dot gu-pf-dot--" + d.kind },
      h("title", null, (d.kind === "tattoo" ? "Tattoo: " : "Piercing: ") + d.label));
    return h("div", { className: "gu-pf-marks" },
      h("div", { className: "gu-pf-figs" },
        h("div", null, h(Figure, { m: props.m }, dots.filter((d) => d.view === "front").map(dot)), h("div", { className: "gu-pf-cap" }, "Front")),
        h("div", null, h(Figure, { m: props.m, back: true }, dots.filter((d) => d.view === "back").map(dot)), h("div", { className: "gu-pf-cap" }, "Back"))),
      h("div", { className: "gu-pf-legend" },
        h("span", null, h("i", { className: "gu-pf-key gu-pf-dot--tattoo" }), "Tattoo"),
        h("span", null, h("i", { className: "gu-pf-key gu-pf-dot--piercing" }), "Piercing")),
      missed.length ? h("div", { className: "gu-muted gu-pf-missed" }, "Not placed: ", missed.map((x) => x[1]).join(", ")) : null);
  }

  function BodyPanel(props) {
    const p = props.p;
    const m = parseMeasurements(p.measurements);
    const [view, setView] = React.useState("measure");
    const hasMarks = !!(p.tattoos || p.piercings);
    return h("div", { className: "gu-pf-body" },
      h("div", { className: "gu-pf-body-head" },
        h("strong", null, "Body"),
        h("div", { className: "gu-pf-seg" },
          h("button", { type: "button", className: view === "measure" ? "on" : "", onClick: () => setView("measure") }, "Measurements"),
          h("button", { type: "button", className: view === "marks" ? "on" : "", onClick: () => setView("marks") }, "Tattoos & piercings"))),
      view === "measure"
        ? h("div", { className: "gu-pf-figs gu-pf-figs--one" }, h(Figure, { m, heightCm: p.height_cm, measure: true }))
        : hasMarks ? h(MarksMap, { m, tattoos: p.tattoos, piercings: p.piercings })
          : h("div", { className: "gu-muted gu-pf-empty" }, "No tattoos or piercings recorded."),
      h(Facts, { rows: [
        ["Height", p.height_cm ? `${p.height_cm} cm · ${G.fmt.cmToFtIn(p.height_cm)}` : null],
        ["Weight", p.weight ? `${p.weight} kg · ${Math.round(p.weight * 2.2046)} lb` : null],
        ["Measurements", p.measurements],
        ["Cup", m && m.cup],
        ["Hair", p.hair_color], ["Eyes", p.eye_color],
        ["Breasts", p.fake_tits ? (/^(n|no|natural)$/i.test(p.fake_tits) ? "Natural" : /^(y|yes|fake|augmented|enhanced)$/i.test(p.fake_tits) ? "Enhanced" : p.fake_tits) : null],
        ["Penis", p.penis_length ? `${p.penis_length} cm${p.circumcised ? " · " + p.circumcised.toLowerCase() : ""}` : null],
        ["Tattoos", p.tattoos], ["Piercings", p.piercings],
      ] }));
  }

  // ------------------------------------------------------------------ header --
  function clickStash(selector, text) {
    const root = document.querySelector("#performer-page .detail-header");
    if (!root) return false;
    const btn = [...root.querySelectorAll(selector)].find((b) => !text || text.test(b.textContent));
    if (btn) { btn.click(); return true; }
    return false;
  }

  function Header(props) {
    const id = props.id;
    const [d, setD] = React.useState(null);
    const [rk, setRk] = React.useState(undefined);
    const [ratingsOpen, setRatingsOpen] = React.useState(false);
    const [more, setMore] = React.useState(false);
    const [tick, setTick] = React.useState(0);
    React.useEffect(() => {
      let ok = true;
      G.gql(Q, { id }, { raw: true }).then((r) => { if (ok) setD(r); }).catch((e) => { console.warn("[Goon UI] performer", e); if (ok) setD({ error: e.message }); });
      return () => { ok = false; };
    }, [id, tick]);
    React.useEffect(() => {
      const again = () => setTick((t) => t + 1);
      window.addEventListener("gu-ratings-saved", again);
      window.addEventListener("gu-performer-refresh", again);
      return () => { window.removeEventListener("gu-ratings-saved", again); window.removeEventListener("gu-performer-refresh", again); };
    }, []);
    const p = d && d.findPerformer;
    const scenes = (d && d.findScenes && d.findScenes.scenes) || [];
    const plays = sum(scenes, (s) => s.play_count);
    React.useEffect(() => {
      if (!p) return;
      let ok = true;
      rank(p, plays).then((r) => ok && setRk(r)).catch(() => ok && setRk(null));
      return () => { ok = false; };
    }, [p && p.rating100, p && p.o_counter, plays]);
    if (!d) return h("div", { className: "gu-pf gu-pf--loading" }, h("div", { className: "gu-muted" }, "Loading…"));
    if (!p) return null;

    const scores = G.ratings ? G.ratings.read(p.custom_fields) : {};
    const locked = G.ratings && G.ratings.compute(scores).any;
    const a = G.fmt.age(p.birthdate);
    const watched = sum(scenes, (s) => s.play_duration);
    const last = scenes.map((s) => s.last_played_at).filter(Boolean).sort().pop();
    const studios = {};
    scenes.forEach((s) => { if (s.studio) { const k = s.studio.id; studios[k] = studios[k] || { s: s.studio, n: 0 }; studios[k].n++; } });
    const top = Object.values(studios).sort((x, y) => y.n - x.n)[0];
    // the tags most of their scenes carry
    const tagN = {};
    scenes.forEach((s) => (s.tags || []).forEach((t) => { tagN[t.id] = tagN[t.id] || { t, n: 0 }; tagN[t.id].n++; }));
    const topTags = Object.values(tagN).sort((x, y) => y.n - x.n || x.t.name.localeCompare(y.t.name)).slice(0, 8);
    const org = scenes.length ? Math.round(100 * scenes.filter((s) => s.organized).length / scenes.length) : null;
    const length = sum(scenes, (s) => sum(s.files || [], (f) => f.duration));
    const size = sum(scenes, (s) => sum(s.files || [], (f) => f.size));
    const career = p.career_start || p.career_end ? `${p.career_start || "?"} – ${p.career_end || "now"}` : null;
    const careerYears = p.career_start ? (Number(p.career_end || new Date().getFullYear()) - Number(p.career_start)) : null;

    const setFav = () => G.gql("mutation($id: ID!, $f: Boolean) { performerUpdate(input: {id: $id, favorite: $f}) { id } }", { id: p.id, f: !p.favorite }, { raw: true })
      .then(() => setTick((t) => t + 1)).catch((e) => G.alertLine(e.message));
    const setRating = (r) => G.rate("performer", p.id, r).then(() => setTick((t) => t + 1)).catch((e) => G.alertLine(e.message));
    const stashBox = () => {
      if (clickStash(".dropdown-toggle, .operations-button") && setTimeout(() => {
        const item = [...document.querySelectorAll(".dropdown-menu.show .dropdown-item")].find((x) => /stash-?box/i.test(x.textContent));
        if (item) item.click(); else G.alertLine("Add a Stash-Box in Settings > Metadata Providers first.");
      }, 50)) return;
      G.alertLine("Add a Stash-Box in Settings > Metadata Providers first.");
    };

    return h("div", { className: "gu-pf" },
      h("div", { className: "gu-pf-photo" }, p.image_path ? h("img", { src: p.image_path, alt: p.name }) : null),
      h("div", { className: "gu-pf-main" },
        h("div", { className: "gu-pf-namerow" },
          h("h2", { className: "gu-pf-name" }, p.name, p.disambiguation ? h("span", { className: "gu-muted" }, ` (${p.disambiguation})`) : null),
          h("button", { type: "button", className: "gu-round-btn" + (more ? " on" : ""), title: more ? "Less" : "More", onClick: () => setMore(!more) }, G.icon("chevDown", 16)),
          h("button", { type: "button", className: "gu-round-btn gu-pf-fav" + (p.favorite ? " on" : ""), title: p.favorite ? "Favourite" : "Add to favourites", onClick: setFav }, "♥"),
          (p.urls || []).length ? h(LinksMenu, { urls: p.urls }) : null),
        p.alias_list && p.alias_list.length ? h("div", { className: "gu-pf-alias" }, "Also known as ", p.alias_list.join(", ")) : null,
        h("div", { className: "gu-pf-rate" },
          h(Stars, { value: p.rating100, size: 22, onChange: locked ? null : setRating,
            title: locked ? "Follows the 8 ratings (open Ratings to change)" : "Click a star to rate" }),
          G.ratings ? h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setRatingsOpen(true) }, "Ratings") : null,
          h("span", { className: "gu-pill gu-pf-o", title: "O's" }, G.icon("drop", 14), p.o_counter || 0),
          h(G.ui.QueryButton, { kind: "performer", text: p.name, options: true }),
          h(BrowserButton, { name: p.name })),
        h("div", { className: "gu-pf-watch" },
          h("span", null, h("strong", null, G.fmt.hours(watched)), " watched"),
          h("span", null, rk === undefined ? "…" : rk ? h(React.Fragment, null, h("strong", null, "#" + rk.n), ` of ${rk.of} rated performers`) : "Not ranked (no rating)"),
          h("span", null, last ? h(React.Fragment, null, "Last watched ", h("strong", null, G.fmt.date(last))) : "Never watched")),
        more && p.details ? h("p", { className: "gu-pf-details" }, p.details) : null,
        h(Facts, { rows: [
          ["Gender", genderName[p.gender]],
          ["Age", a != null ? `${a}${p.birthdate ? " · born " + G.fmt.date(p.birthdate) : ""}${p.death_date ? " · died " + G.fmt.date(p.death_date) : ""}` : null],
          ["Country", p.country], ["Ethnicity", p.ethnicity],
          ["Career", career ? `${career}${careerYears != null && careerYears >= 0 ? ` (${careerYears} yr${careerYears === 1 ? "" : "s"})` : ""}` : null],
          ["Tags", p.tags.length ? h("span", { className: "gu-pf-tags" }, p.tags.map((t) => h(Link, { key: t.id, href: "/tags/" + t.id, className: "gu-tagchip" }, t.name))) : null],
          ["Top tags", topTags.length ? h("span", { className: "gu-pf-tags" }, topTags.map((x) => h(Link, { key: x.t.id, href: "/tags/" + x.t.id, className: "gu-tagchip", title: `${x.n} of their scenes` }, x.t.name, h("span", { className: "gu-muted" }, " " + x.n)))) : null],
          ["StashDB", p.stash_ids.length ? "Linked" : "Not linked"],
          ["Top studio", top ? h(Link, { href: "/studios/" + top.s.id }, `${top.s.name} (${top.n})`) : null],
          ["Organized", org != null ? org + "%" : null],
          ["Content", `${p.scene_count} scene${p.scene_count === 1 ? "" : "s"}${length ? " · " + G.fmt.duration(length) : ""}${size ? " · " + G.fmt.size(size) : ""} · ${plays} play${plays === 1 ? "" : "s"}`],
        ] }),
        h("div", { className: "gu-pf-actions" },
          h("button", { type: "button", className: "btn btn-secondary", onClick: () => clickStash("button.edit") }, "Edit"),
          h("button", { type: "button", className: "btn btn-secondary", onClick: () => clickStash("button", /auto ?tag/i) }, "Auto tag"),
          h("button", { type: "button", className: "btn btn-secondary", onClick: () => clickStash("button", /merge/i) }, "Merge"),
          h("button", { type: "button", className: "btn btn-secondary", onClick: stashBox }, "Submit to Stash-Box"),
          h("button", { type: "button", className: "btn btn-danger", onClick: () => clickStash("button.delete") }, "Delete"))),
      h(BodyPanel, { p }),
      ratingsOpen && G.ratings ? h(G.ratings.RatingsCard, { performer: p, onClose: () => setRatingsOpen(false) }) : null);
  }
  // The performer's links, in a small menu instead of a row of names.
  function LinksMenu(props) {
    const pop = G.ui.usePopover();
    return h("div", { className: "gu-pf-links", ref: pop.ref },
      h("button", { type: "button", className: "gu-round-btn gu-pf-links-btn" + (pop.open ? " on" : ""), title: "Links", onClick: () => pop.setOpen(!pop.open) },
        G.icon("link", 15), h("span", null, props.urls.length), G.icon("chevDown", 12)),
      pop.open ? h("div", { className: "gu-pop gu-pf-links-menu" }, props.urls.map((u) =>
        h("a", { key: u, href: u, target: "_blank", rel: "noopener noreferrer", className: "gu-pf-links-item", title: u, onClick: () => pop.setOpen(false) }, hostOf(u)))) : null);
  }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return "link"; } }

  // ------------------------------------------------------------------- place --
  let host = null, shownId = null, wasEditing = false;
  G.keepPlaced(() => {
    const m = location.pathname.match(/^\/performers\/(\d+)/);
    const page = m && document.querySelector("#performer-page");
    const header = page && page.querySelector(":scope > .detail-header");
    document.documentElement.classList.toggle("gu-perf-on", !!header);
    if (!header) { if (host && host.parentNode) host.remove(); shownId = null; return; }
    if (!host) { host = document.createElement("div"); host.id = "gu-perf"; }
    if (host.parentNode !== page || host.nextSibling !== header) page.insertBefore(host, header);
    const editing = header.classList.contains("edit");
    host.style.display = editing ? "none" : "";
    if (wasEditing && !editing) window.dispatchEvent(new Event("gu-performer-refresh"));
    wasEditing = editing;
    if (shownId !== m[1]) { shownId = m[1]; G.mount(host, Header, { id: m[1], key: m[1] }); }
  });
})();
