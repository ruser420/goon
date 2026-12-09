/*
 * Cleanup - Performers: "Fill from…" (top of the Modify panel).
 *
 * Pick a source (your Stash's stash-boxes: StashDB, PornDB, ... and performer scrapers:
 * AdultEmpire, Freeones, IAFD, ...), search by name, pick a result, then one screen lists every
 * field with a tickbox:
 *   - new, different value -> ticked (replace)        - source has nothing -> unticked (tick = clear)
 *   - same value -> no tickbox                         - check all at the top
 *   - aliases / URLs / tags: tick = add theirs, extra "Replace" box = replace yours
 *   - tags the source has that you don't: Merge… (adds the name as an alias of a tag you pick)
 *     or Create
 *   - image (their first one), Stash ID (stash-box sources only)
 * "Update performer" saves the ticked fields in one go. Name replaced -> old name kept as alias.
 *   h(CleanupPerformers.FillBox, { p, onSaved(performer, warn) })
 * Classes start with cu-perf-.
 */
(function () {
  "use strict";
  const P = (window.CleanupPerformers = window.CleanupPerformers || {});
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }
  const gql = (q, v) => window.Cleanup.gql(q, v);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  // ----------------------------------------------------------- data --

  const SCRAPED = `name disambiguation gender urls birthdate death_date ethnicity country eye_color hair_color
    height weight measurements fake_tits penis_length circumcised career_start career_end tattoos piercings
    aliases details images remote_site_id tags { stored_id name }`;
  const FULL = `id name disambiguation alias_list gender birthdate death_date country ethnicity hair_color eye_color
    height_cm weight penis_length circumcised measurements fake_tits tattoos piercings career_start career_end
    urls details tags { id name } stash_ids { endpoint stash_id } image_path`;

  // sources in your Stash: stash-boxes first, then performer scrapers that search by name
  P.fillSources = async function fillSources() {
    const out = [];
    try {
      const d = await gql("{ configuration { general { stashBoxes { endpoint name } } } }");
      for (const b of d.configuration.general.stashBoxes || []) out.push({ kind: "box", endpoint: b.endpoint, name: b.name || b.endpoint });
    } catch (e) { /* no stash-boxes */ }
    try {
      const d = await gql("{ listScrapers(types: [PERFORMER]) { id name performer { supported_scrapes } } }");
      for (const s of d.listScrapers || []) {
        if (((s.performer && s.performer.supported_scrapes) || []).includes("NAME")) out.push({ kind: "scraper", id: s.id, name: s.name });
      }
    } catch (e) { /* no scrapers */ }
    return out;
  };
  const sourceInput = (src) => (src.kind === "box" ? { stash_box_endpoint: src.endpoint } : { scraper_id: src.id });

  P.fillSearch = async function fillSearch(src, query) {
    const d = await gql(`query($s: ScraperSourceInput!, $i: ScrapeSinglePerformerInput!) {
      scrapeSinglePerformer(source: $s, input: $i) { ${SCRAPED} } }`, { s: sourceInput(src), i: { query } });
    return d.scrapeSinglePerformer || [];
  };

  // scrapers' search results can be partial: load the full card (by its URL, else by the result itself)
  P.fillFull = async function fillFull(src, r) {
    if (src.kind === "box") return r;
    const url = (r.urls || [])[0];
    const tries = [];
    if (url) tries.push(() => gql(`query($u: String!) { scrapePerformerURL(url: $u) { ${SCRAPED} } }`, { u: url }).then((d) => d.scrapePerformerURL));
    for (const pi of [{ name: r.name, urls: r.urls || [] }, { name: r.name, url: url || "" }]) {
      tries.push(() => gql(`query($s: ScraperSourceInput!, $i: ScrapeSinglePerformerInput!) {
        scrapeSinglePerformer(source: $s, input: $i) { ${SCRAPED} } }`, { s: sourceInput(src), i: { performer_input: pi } })
        .then((d) => (d.scrapeSinglePerformer || [])[0]));
    }
    for (const t of tries) {
      try { const full = await t(); if (full && full.name) return Object.assign({}, r, full, { images: full.images && full.images.length ? full.images : r.images }); }
      catch (e) { /* try the next way */ }
    }
    return r;
  };

  P.fillCurrent = async function fillCurrent(id) {
    return (await gql(`query($id: ID!) { findPerformer(id: $id) { ${FULL} } }`, { id })).findPerformer;
  };

  // the type of every PerformerUpdateInput field (Int / Float / String / enum), so values are sent right
  let inputTypes = null;
  async function getInputTypes() {
    if (inputTypes) return inputTypes;
    const d = await gql('{ __type(name: "PerformerUpdateInput") { inputFields { name type { kind name ofType { kind name ofType { kind name } } } } } }');
    inputTypes = {};
    for (const f of d.__type.inputFields) {
      let t = f.type;
      while (t && !t.name && t.ofType) t = t.ofType;
      inputTypes[f.name] = { kind: t ? t.kind : "SCALAR", name: t ? t.name : "String" };
    }
    return inputTypes;
  }

  // ------------------------------------------------- value clean-up --

  const blank = (v) => v == null || String(v).trim() === "";
  const str = (v) => (blank(v) ? "" : String(v).trim());
  const GENDER = { male: "MALE", m: "MALE", female: "FEMALE", f: "FEMALE", "transgender male": "TRANSGENDER_MALE",
    "trans male": "TRANSGENDER_MALE", "transgender_male": "TRANSGENDER_MALE", "trans man": "TRANSGENDER_MALE",
    "transgender female": "TRANSGENDER_FEMALE", "trans female": "TRANSGENDER_FEMALE", "transgender_female": "TRANSGENDER_FEMALE",
    "trans woman": "TRANSGENDER_FEMALE", "shemale": "TRANSGENDER_FEMALE", intersex: "INTERSEX",
    "non-binary": "NON_BINARY", "non binary": "NON_BINARY", "non_binary": "NON_BINARY", nonbinary: "NON_BINARY" };
  const normGender = (v) => (blank(v) ? "" : GENDER[String(v).trim().toLowerCase()] || "");
  const normCirc = (v) => { const s = str(v).toUpperCase(); return s.startsWith("UN") ? "UNCUT" : s.startsWith("CUT") ? "CUT" : ""; };
  const numText = (v) => { const m = str(v).match(/-?\d+(\.\d+)?/); return m ? m[0] : ""; };
  const splitList = (v) => (Array.isArray(v) ? v : str(v).split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean);
  const uniq = (l) => { const seen = new Set(); return l.filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };

  // field: [label, current field, scraped field, clean(scraped) -> comparable/sendable text, show(text)]
  const SCALARS = [
    ["name", "Name", "name", "name", str],
    ["disambiguation", "Disambiguation", "disambiguation", "disambiguation", str],
    ["gender", "Gender", "gender", "gender", normGender, (v) => (v ? P.GENDER_NAMES[v] || v : "")],
    ["birthdate", "Birthdate", "birthdate", "birthdate", str],
    ["death_date", "Death Date", "death_date", "death_date", str],
    ["country", "Country", "country", "country", (v) => (blank(v) ? "" : P.countryCode(str(v))), (v) => P.countryName(v)],
    ["ethnicity", "Ethnicity", "ethnicity", "ethnicity", str],
    ["hair_color", "Hair Color", "hair_color", "hair_color", str],
    ["eye_color", "Eye Color", "eye_color", "eye_color", str],
    ["height_cm", "Height (cm)", "height_cm", "height", numText],
    ["weight", "Weight (kg)", "weight", "weight", numText],
    ["penis_length", "Penis Length (cm)", "penis_length", "penis_length", numText],
    ["circumcised", "Circumcised", "circumcised", "circumcised", normCirc],
    ["measurements", "Measurements", "measurements", "measurements", str],
    ["fake_tits", "Fake Tits", "fake_tits", "fake_tits", str],
    ["tattoos", "Tattoos", "tattoos", "tattoos", str],
    ["piercings", "Piercings", "piercings", "piercings", str],
    ["career_start", "Career Start", "career_start", "career_start", (v) => numText(v) || str(v)],
    ["career_end", "Career End", "career_end", "career_end", (v) => numText(v) || str(v)],
    ["details", "Details", "details", "details", str],
  ];
  const same = (a, b) => str(a).toLowerCase() === str(b).toLowerCase()
    || (numText(a) !== "" && numText(a) === numText(b) && !isNaN(Number(a)) && !isNaN(Number(b)));

  // build the rows of the confirm screen
  P.fillPlan = function fillPlan(cur, r, src) {
    const rows = [];
    for (const [key, label, curF, scrF, clean, show] of SCALARS) {
      const c = key === "gender" ? (cur.gender || "") : key === "circumcised" ? (cur.circumcised || "") : str(cur[curF]);
      const n = clean(r[scrF]);
      const fmt = show || ((x) => x);
      if (blank(n)) rows.push({ key, label, kind: "scalar", cur: fmt(c), next: "", newVal: "", state: blank(c) ? "same" : "empty" });
      else if (same(c, n)) rows.push({ key, label, kind: "scalar", cur: fmt(c), next: fmt(n), newVal: n, state: "same" });
      else rows.push({ key, label, kind: "scalar", cur: fmt(c), next: fmt(n), newVal: n, state: "change" });
    }
    const list = (key, label, curL, newL) => {
      const have = new Set(curL.map((x) => x.toLowerCase()));
      const added = newL.filter((x) => !have.has(x.toLowerCase()));
      const state = !newL.length ? (curL.length ? "empty" : "same") : added.length ? "change" : "same";
      rows.push({ key, label, kind: "list", curList: curL, newList: newL, added, state });
    };
    list("alias_list", "Aliases", cur.alias_list || [], uniq(splitList(r.aliases)).filter((a) => a.toLowerCase() !== str(r.name).toLowerCase()));
    list("urls", "URLs", cur.urls || [], uniq(splitList(r.urls || [])));
    const curTags = (cur.tags || []).map((t) => ({ id: t.id, name: t.name }));
    const matched = [], unmatched = [];
    for (const t of r.tags || []) (t.stored_id ? matched : unmatched).push({ id: t.stored_id || null, name: t.name });
    const curIds = new Set(curTags.map((t) => t.id));
    rows.push({ key: "tag_ids", label: "Tags", kind: "tags", curTags, matched, unmatched,
      state: !(r.tags || []).length ? (curTags.length ? "empty" : "same") : matched.some((t) => !curIds.has(t.id)) || unmatched.length ? "change" : "same" });
    const img = (r.images || [])[0] || "";
    rows.push({ key: "image", label: "Image", kind: "image", cur: cur.image_path || "", next: img, state: img ? "change" : "same" });
    if (src.kind === "box" && r.remote_site_id) {
      const linked = (cur.stash_ids || []).some((s) => s.endpoint === src.endpoint && s.stash_id === r.remote_site_id);
      rows.push({ key: "stash_ids", label: `Stash ID (${src.name})`, kind: "stashid", cur: (cur.stash_ids || []).filter((s) => s.endpoint === src.endpoint).map((s) => s.stash_id).join(", "),
        next: r.remote_site_id, endpoint: src.endpoint, state: linked ? "same" : "change" });
    }
    return rows;
  };

  // can this row be ticked? (same value = nothing to do; image only when they have one)
  P.fillTickable = (r) => (r.kind === "image" ? !!r.next : r.state !== "same");

  // turn the ticked rows into one performerUpdate
  P.fillApply = async function fillApply(cur, rows, ticks, replace, extraTags, src) {
    const types = await getInputTypes();
    const conv = (key, v) => {
      if (blank(v)) return null;
      const t = types[key] || { kind: "SCALAR", name: "String" };
      if (t.name === "Int") { const n = parseInt(numText(v), 10); return isNaN(n) ? null : n; }
      if (t.name === "Float") { const n = parseFloat(numText(v)); return isNaN(n) ? null : n; }
      if (t.kind === "ENUM") return String(v).trim().toUpperCase().replace(/[\s-]+/g, "_");
      return String(v);
    };
    const input = { id: cur.id };
    const done = [];
    let aliases = (cur.alias_list || []).slice();
    for (const r of rows) {
      if (!ticks[r.key] || !P.fillTickable(r)) continue;
      if (r.kind === "scalar") {
        if (!(r.key in types)) continue;
        input[r.key] = conv(r.key, r.newVal);
        done.push(r.label + (blank(r.newVal) ? " (cleared)" : ""));
      } else if (r.kind === "list") {
        const out = !r.newList.length ? [] : replace[r.key] ? r.newList : uniq(r.curList.concat(r.newList));
        if (r.key === "alias_list") aliases = out; else input[r.key] = out;
        done.push(r.label + (!r.newList.length ? " (cleared)" : replace[r.key] ? " (replaced)" : " (added)"));
      } else if (r.kind === "tags") {
        const theirs = r.matched.concat(extraTags).map((t) => t.id);
        // clear only when the source has no tags at all - not when its tags just aren't yours yet
        if (!theirs.length && r.state !== "empty") continue;
        const ids = !theirs.length ? [] : replace[r.key] ? theirs : r.curTags.map((t) => t.id).concat(theirs);
        input.tag_ids = [...new Set(ids)];
        done.push("Tags" + (!theirs.length ? " (cleared)" : replace[r.key] ? " (replaced)" : " (added)"));
      } else if (r.kind === "image" && r.next) {
        input.image = r.next;
        done.push("Image");
      } else if (r.kind === "stashid") {
        input.stash_ids = (cur.stash_ids || []).filter((s) => s.endpoint !== r.endpoint)
          .map((s) => ({ endpoint: s.endpoint, stash_id: s.stash_id })).concat([{ endpoint: r.endpoint, stash_id: r.next }]);
        done.push("Stash ID");
      }
    }
    // a replaced name stays as an alias
    if (input.name && input.name.toLowerCase() !== cur.name.toLowerCase()
      && !aliases.some((a) => a.toLowerCase() === cur.name.toLowerCase())) aliases.push(cur.name);
    const finalName = (input.name || cur.name).toLowerCase();
    aliases = uniq(aliases.filter((a) => a.toLowerCase() !== finalName));
    if (aliases.join("\n") !== (cur.alias_list || []).join("\n")) input.alias_list = aliases;
    if (Object.keys(input).length === 1) return { warn: "", fields: [] };
    await gql("mutation($i: PerformerUpdateInput!) { performerUpdate(input: $i) { id } }", { i: input });
    const ok = await P.log(`FILL    "${input.name || cur.name}" (id ${cur.id}) from ${src.name}: ${done.join(", ")}`);
    return { warn: ok ? "" : "Couldn't write the log file.", fields: done };
  };

  // ------------------------------------------------ tags (merge / create) --

  let allTags = null;
  async function loadTags() {
    if (allTags) return allTags;
    const d = await gql("{ findTags(filter: { per_page: -1 }) { tags { id name aliases description scene_count } } }");
    allTags = d.findTags.tags;
    return allTags;
  }
  const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  function suggestTags(tags, name) {
    const want = words(name), flat = want.join(""), set = new Set(want);
    const scored = [];
    for (const t of tags) {
      let sc = 0;
      for (const l of [t.name].concat(t.aliases || [])) {
        const w = words(l), f = w.join("");
        if (!f) continue;
        let s = f === flat ? 50 : w.filter((x) => set.has(x)).length * 2;
        if (s < 50 && f.length >= 4 && flat.length >= 4 && (f.includes(flat) || flat.includes(f))) s += 3;
        sc = Math.max(sc, s);
      }
      if (sc > 0) scored.push([sc, t]);
    }
    return scored.sort((a, b) => b[0] - a[0] || b[1].scene_count - a[1].scene_count).slice(0, 5).map((x) => x[1]);
  }

  // one tag the source has that you don't: Merge… (add its name as an alias of a tag) or Create
  function TagFix({ name, onDone }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [open, setOpen] = useState(false);
    const [tags, setTags] = useState(null);
    const [q, setQ] = useState("");
    const [info, setInfo] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    useEffect(() => { if (open && !tags) loadTags().then(setTags).catch((e) => setErr(e.message)); }, [open]);

    async function merge(t) {
      setBusy(true); setErr(null);
      try {
        const cur = (await gql("query($id: ID!) { findTag(id: $id) { aliases } }", { id: t.id })).findTag.aliases || [];
        if (!cur.some((a) => a.toLowerCase() === name.toLowerCase())) {
          await gql("mutation($id: ID!, $a: [String!]) { tagUpdate(input: { id: $id, aliases: $a }) { id } }", { id: t.id, a: cur.concat([name]) });
          t.aliases = cur.concat([name]);
        }
        await P.log(`TAG-ALIAS "${name}" -> alias of tag "${t.name}" (id ${t.id})`);
        onDone({ id: t.id, name: t.name }, `merged into "${t.name}"`);
      } catch (e) { setErr(e.message); setBusy(false); }
    }
    async function create() {
      setBusy(true); setErr(null);
      try {
        const d = await gql("mutation($n: String!) { tagCreate(input: { name: $n }) { id name } }", { n: name });
        if (allTags) allTags.push({ id: d.tagCreate.id, name, aliases: [], description: "", scene_count: 0 });
        await P.log(`TAG-NEW "${name}" (id ${d.tagCreate.id})`);
        onDone({ id: d.tagCreate.id, name }, "created");
      } catch (e) { setErr(e.message); setBusy(false); }
    }

    const s = q.trim().toLowerCase();
    const list = !tags ? [] : s.length >= 2
      ? tags.filter((t) => t.name.toLowerCase().includes(s) || (t.aliases || []).some((a) => a.toLowerCase().includes(s)))
        .sort((a, b) => b.scene_count - a.scene_count).slice(0, 10)
      : suggestTags(tags, name);
    return h("div", { className: "cu-perf-tagfix" },
      h("div", { className: "cu-perf-row" },
        h("span", { className: "cu-perf-tagname" }, name),
        h("button", { type: "button", className: "btn btn-sm btn-outline-info", disabled: busy, onClick: () => setOpen(!open) }, "Merge…"),
        h("button", { type: "button", className: "btn btn-sm btn-outline-secondary", disabled: busy, onClick: create }, "Create")),
      open ? h("div", { className: "cu-perf-box" },
        h("div", { className: "cu-perf-label" }, s.length >= 2 ? "Matching tags" : `Suggested for "${name}"`),
        !tags ? h("div", { className: "cu-perf-muted" }, "Loading tags…") : null,
        list.map((t) => h("div", { key: t.id, className: "cu-perf-opt" },
          h("div", { className: "cu-perf-opt-line" },
            h("button", { type: "button", className: "cu-perf-opt-pick", disabled: busy, onClick: () => merge(t) },
              h("span", null, t.name), h("span", { className: "cu-perf-opt-count" }, plural(t.scene_count || 0, "scene"))),
            h("button", { type: "button", className: "cu-perf-opt-info", onClick: () => setInfo(info === t.id ? null : t.id) }, "ⓘ")),
          info === t.id ? h("div", { className: "cu-perf-opt-details" },
            h("div", null, t.description || h("em", null, "No description.")),
            h("div", null, h("strong", null, "Aliases: "), (t.aliases || []).join(", ") || "none")) : null)),
        tags && !list.length ? h("div", { className: "cu-perf-muted" }, "No suggestions - search below.") : null,
        h("input", { className: "form-control form-control-sm mt-1", value: q, placeholder: "search your tags…", onChange: (e) => setQ(e.target.value) }),
        h("div", { className: "cu-perf-muted cu-perf-small mt-1" }, `Picking a tag adds "${name}" as its alias.`)) : null,
      err ? h("div", { className: "cu-perf-err" }, err) : null);
  }

  // ------------------------------------------------------------ UI --

  const GSYM = { FEMALE: "♀", MALE: "♂", TRANSGENDER_FEMALE: "⚧", TRANSGENDER_MALE: "⚧", INTERSEX: "⚥", NON_BINARY: "⚥" };

  function ResultCard({ r, onPick }) {
    const g = normGender(r.gender);
    const age = P.age(str(r.birthdate));
    const img = (r.images || [])[0];
    return h("button", { type: "button", className: "cu-perf-result", onClick: () => onPick(r) },
      img ? h("img", { src: img, alt: "", referrerPolicy: "no-referrer" }) : h("div", { className: "cu-perf-noimg" }, "no image"),
      h("div", { className: "cu-perf-result-text" },
        h("div", { className: "cu-perf-result-name" }, r.name,
          r.disambiguation ? h("span", { className: "cu-perf-muted" }, ` (${r.disambiguation})`) : null),
        h("div", null, g ? h("span", { className: "cu-perf-gsym" }, GSYM[g] || "") : null,
          age != null ? ` ${age} years old` : "", r.country ? ` · ${P.countryName(P.countryCode(str(r.country)))}` : ""),
        r.aliases ? h("div", { className: "cu-perf-muted cu-perf-small" }, "aka " + splitList(r.aliases).slice(0, 4).join(", ")) : null));
  }

  function short(t) { const s = str(t); return s.length > 80 ? s.slice(0, 77) + "…" : s; }

  function PlanRow({ r, tick, onTick, rep, onRep, extra, onExtra }) {
    const can = P.fillTickable(r);
    const box = can ? h("input", { type: "checkbox", checked: !!tick, onChange: (e) => onTick(e.target.checked) }) : null;
    let curCell, newCell;
    if (r.kind === "scalar" || r.kind === "stashid") {
      curCell = h("span", { title: str(r.cur) }, short(r.cur) || h("span", { className: "cu-perf-muted" }, "–"));
      newCell = r.state === "same" ? h("span", { className: "cu-perf-muted" }, "same")
        : r.state === "empty" ? h("span", { className: "cu-perf-muted" }, "nothing (tick to clear)")
          : h("span", { title: str(r.next), className: "cu-perf-new" }, short(r.next));
    } else if (r.kind === "list") {
      curCell = r.curList.length ? short(r.curList.join(", ")) : h("span", { className: "cu-perf-muted" }, "–");
      newCell = !r.newList.length ? h("span", { className: "cu-perf-muted" }, r.curList.length ? "nothing (tick to clear)" : "–")
        : [h("span", { key: "n", className: r.added.length ? "cu-perf-new" : "cu-perf-muted", title: r.newList.join(", ") },
          r.added.length ? "+ " + short(r.added.join(", ")) : "nothing new"),
        h("label", { key: "r", className: "cu-perf-replace" }, h("input", { type: "checkbox", checked: !!rep, onChange: (e) => onRep(e.target.checked) }), " Replace")];
    } else if (r.kind === "tags") {
      const have = new Set(r.curTags.map((t) => t.id));
      const add = r.matched.concat(extra).filter((t) => !have.has(t.id));
      curCell = r.curTags.length ? short(r.curTags.map((t) => t.name).join(", ")) : h("span", { className: "cu-perf-muted" }, "–");
      newCell = [
        !(r.matched.length + extra.length) ? h("span", { key: "n", className: "cu-perf-muted" }, r.unmatched.length ? "none of yours yet" : r.curTags.length ? "nothing (tick to clear)" : "–")
          : h("span", { key: "n", className: add.length ? "cu-perf-new" : "cu-perf-muted" }, add.length ? "+ " + short(add.map((t) => t.name).join(", ")) : "nothing new"),
        h("label", { key: "r", className: "cu-perf-replace" }, h("input", { type: "checkbox", checked: !!rep, onChange: (e) => onRep(e.target.checked) }), " Replace"),
      ];
    } else if (r.kind === "image") {
      curCell = r.cur ? h("img", { className: "cu-perf-fillimg", src: r.cur, alt: "" }) : "–";
      newCell = r.next ? h("img", { className: "cu-perf-fillimg", src: r.next, alt: "", referrerPolicy: "no-referrer" }) : h("span", { className: "cu-perf-muted" }, "none");
    }
    return h(window.Cleanup.React.Fragment, null,
      h("tr", { className: !can ? "cu-perf-same" : null },
        h("td", { className: "cu-perf-center" }, box), h("th", null, r.label), h("td", null, curCell), h("td", null, newCell)),
      r.kind === "tags" && r.unmatched.length ? h("tr", null, h("td", null), h("td", { colSpan: 3 },
        h("div", { className: "cu-perf-muted cu-perf-small" }, `Their tags you don't have (${r.unmatched.length}):`),
        r.unmatched.map((t) => (extra.some((x) => x.from === t.name)
          ? h("div", { key: t.name, className: "cu-perf-small" }, `${t.name} → ${extra.find((x) => x.from === t.name).name} (${extra.find((x) => x.from === t.name).how})`)
          : h(TagFix, { key: t.name, name: t.name, onDone: (tag, how) => onExtra(Object.assign({ from: t.name, how }, tag)) }))))) : null);
  }

  P.FillBox = function FillBox({ p, onSaved, setLocked }) {
    const { useState, useEffect } = window.Cleanup.React;
    const [sources, setSources] = useState(null);
    const [src, setSrc] = useState(null);
    const [query, setQuery] = useState(p.name);
    const [results, setResults] = useState(null);
    const [plan, setPlan] = useState(null);     // { r, cur, rows }
    const [ticks, setTicks] = useState({});
    const [rep, setRep] = useState({});
    const [extra, setExtra] = useState([]);     // tags merged / created on the way
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    useEffect(() => { P.fillSources().then(setSources).catch(() => setSources([])); }, []);

    const reset = () => { setSrc(null); setResults(null); setPlan(null); setErr(null); setExtra([]); setLocked(false); };
    async function search(s, q) {
      setBusy(true); setErr(null); setResults(null);
      try { setResults(await P.fillSearch(s, q)); } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    async function pick(r) {
      setBusy(true); setErr(null);
      try {
        const [full, cur] = await Promise.all([P.fillFull(src, r), P.fillCurrent(p.id)]);
        const rows = P.fillPlan(cur, full, src);
        setTicks(Object.fromEntries(rows.map((x) => [x.key, x.state === "change"])));
        setRep({}); setExtra([]);
        setPlan({ r: full, cur, rows });
        setLocked(true);
      } catch (e) { setErr(e.message); }
      setBusy(false);
    }
    async function apply() {
      setBusy(true); setErr(null);
      try {
        const res = await P.fillApply(plan.cur, plan.rows, ticks, rep, extra, src);
        const fresh = await P.getPerformer(p.id);
        setLocked(false);
        onSaved(fresh, (res.fields.length ? `Filled from ${src.name}: ${res.fields.join(", ")}.` : "Nothing ticked - no changes.") + (res.warn ? " " + res.warn : ""));
        reset();
      } catch (e) { setErr(e.message); }
      setBusy(false);
    }

    // 1) source dropdown
    if (!src) {
      return h("div", { className: "cu-perf-fill" },
        h("select", { className: "form-control form-control-sm", value: "", disabled: !sources || !sources.length,
          onChange: (e) => { const s = sources[Number(e.target.value)]; if (s) { setSrc(s); setQuery(p.name); search(s, p.name); } } },
          h("option", { value: "" }, !sources ? "Fill from… (loading)" : sources.length ? "Fill from…" : "Fill from… (no sources set up)"),
          (sources || []).map((s, i) => h("option", { key: i, value: i }, s.name + (s.kind === "box" ? "" : " (scraper)")))));
    }

    // 3) confirm screen
    if (plan) {
      const tickable = plan.rows.filter(P.fillTickable);
      const all = tickable.length > 0 && tickable.every((r) => ticks[r.key]);
      const n = tickable.filter((r) => ticks[r.key]).length;
      return h("div", { className: "cu-perf-box cu-perf-fill" },
        h("div", { className: "cu-perf-row" },
          h("strong", null, `Fill from ${src.name}: `), plan.r.name,
          plan.r.disambiguation ? h("span", { className: "cu-perf-muted" }, ` (${plan.r.disambiguation})`) : null),
        h("table", { className: "table table-sm cu-perf-plan" },
          h("thead", null, h("tr", null,
            h("th", { className: "cu-perf-center" }, h("input", { type: "checkbox", checked: all, title: "Check all",
              onChange: (e) => setTicks(Object.assign({}, ticks, Object.fromEntries(tickable.map((r) => [r.key, e.target.checked])))) })),
            h("th", null, "Field"), h("th", null, "Now"), h("th", null, "Theirs"))),
          h("tbody", null, plan.rows.map((r) => h(PlanRow, { key: r.key, r, tick: ticks[r.key],
            onTick: (v) => setTicks(Object.assign({}, ticks, { [r.key]: v })),
            rep: rep[r.key], onRep: (v) => setRep(Object.assign({}, rep, { [r.key]: v })),
            extra, onExtra: (t) => { setExtra(extra.concat([t])); setTicks(Object.assign({}, ticks, { tag_ids: true })); } })))),
        err ? h("div", { className: "cu-perf-err" }, err) : null,
        h("div", { className: "cu-perf-row cu-perf-right" },
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setPlan(null); setLocked(false); } }, "Back"),
          h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !n, onClick: apply },
            busy ? "Updating…" : `Update performer (${plural(n, "field")})`)));
    }

    // 2) search + results
    return h("div", { className: "cu-perf-box cu-perf-fill" },
      h("div", { className: "cu-perf-row" }, h("strong", null, `Fill from ${src.name}`),
        h("button", { type: "button", className: "btn btn-sm btn-secondary ml-auto", onClick: reset }, "Cancel")),
      h("div", { className: "cu-perf-pair mt-1" },
        h("input", { className: "form-control form-control-sm", value: query, onChange: (e) => setQuery(e.target.value),
          onKeyDown: (e) => { if (e.key === "Enter") search(src, query.trim()); } }),
        h("button", { type: "button", className: "btn btn-sm btn-primary", disabled: busy || !query.trim(), onClick: () => search(src, query.trim()) }, "Search")),
      busy ? h("div", { className: "cu-perf-muted mt-1" }, "Searching…") : null,
      err ? h("div", { className: "cu-perf-err mt-1" }, err) : null,
      results ? h("div", { className: "cu-perf-muted mt-1" }, plural(results.length, "performer") + " found") : null,
      (results || []).map((r, i) => h(ResultCard, { key: i, r, onPick: pick })));
  };
})();
