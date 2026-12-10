/*
 * Cleanup - Performers section: registration + performer data shared by all Performers pages.
 *
 * Each page lives in its own file (performers-review.js, ...) and puts its component on
 * window.CleanupPerformers (e.g. CleanupPerformers.Review), looked up when the page is drawn.
 * Classes in this section start with cu-perf-.
 */
(function () {
  "use strict";
  const P = (window.CleanupPerformers = window.CleanupPerformers || {});

  // ---------------------------------------------------------- loading --

  const FIELDS = `id name disambiguation urls gender birthdate country ethnicity alias_list favorite
    tags { id name } image_path scene_count o_counter rating100 details created_at
    death_date hair_color eye_color height_cm weight measurements fake_tits tattoos piercings career_start career_end
    penis_length circumcised stash_ids { stash_id }`;
  // filled in on an "Unorganized" performer = none of these (a rating and favorite are fine)
  const OTHER = ["death_date", "hair_color", "eye_color", "height_cm", "weight", "measurements", "fake_tits", "tattoos",
    "piercings", "career_start", "career_end", "penis_length", "circumcised"];

  // every performer, in the shape the pages use
  P.loadPerformers = async function loadPerformers() {
    const gql = window.Cleanup.gql;
    const d = await gql(`{ findPerformers(filter: { per_page: -1 }) { performers { ${FIELDS} } } }`);
    // which performers have no image of their own (Stash's filter; fallback: its default-image address)
    let missing = null;
    try {
      const m = await gql(`{ findPerformers(performer_filter: { is_missing: "image" }, filter: { per_page: -1 }) { performers { id } } }`);
      missing = new Set(m.findPerformers.performers.map((p) => p.id));
    } catch (e) { /* fallback below */ }
    return d.findPerformers.performers.map((p) => P.shape(p, missing));
  };

  P.shape = function shape(p, missing) {
    const hasImage = missing ? !missing.has(p.id) : !/default=true/.test(p.image_path || "");
    const filled = (v) => v != null && String(v).trim() !== "";
    const unorganized = !hasImage && !(p.alias_list || []).length && !p.gender && !p.birthdate && !p.country && !p.ethnicity
      && !(p.tags || []).length && !(p.urls || []).length && !p.details && !p.disambiguation && !(p.stash_ids || []).length
      && !OTHER.some((k) => filled(p[k]));
    return {
      unorganized,
      id: p.id,
      name: p.name,
      disambiguation: p.disambiguation || "",
      aliases: p.alias_list || [],
      urls: p.urls || [],
      gender: p.gender || null,
      g: P.genderLetter(p.gender),
      birthdate: p.birthdate || "",
      age: P.age(p.birthdate),
      country: p.country || "",
      ethnicity: p.ethnicity || "",
      favorite: !!p.favorite,
      tags: p.tags || [],
      imagePath: p.image_path || "",
      hasImage,
      scenes: p.scene_count || 0,
      os: p.o_counter || 0,
      rating: p.rating100 == null ? null : p.rating100,
      details: p.details || "",
      created: p.created_at || "",
    };
  };

  // plays aren't stored on performers: add them up from every scene (loaded in the background)
  P.loadPlays = async function loadPlays() {
    const d = await window.Cleanup.gql("{ findScenes(filter: { per_page: -1 }) { scenes { play_count performers { id } } } }");
    const plays = new Map();
    for (const s of d.findScenes.scenes) {
      if (!s.play_count) continue;
      for (const p of s.performers || []) plays.set(p.id, (plays.get(p.id) || 0) + s.play_count);
    }
    return plays;
  };

  // one performer, fresh from Stash (its image address changes when the image does, so the row
  // shows the new one; "no image" = Stash's default-image address)
  P.getPerformer = async function getPerformer(id) {
    const d = await window.Cleanup.gql(`query($id: ID!) { findPerformer(id: $id) { ${FIELDS} } }`, { id });
    return d.findPerformer ? P.shape(d.findPerformer, null) : null;
  };

  // ---------------------------------------------------------- changes --
  // Every change is written to the Cleanup log (data/goon/goon-cleanup/cleanup_log.txt).

  P.log = async function log(line) {
    try { await window.Cleanup.op("performers.log", { line }); return true; }
    catch (e) { console.warn("[Goon Cleanup] log failed", e); return false; }
  };
  const logWarn = async (line) => ((await P.log(line)) ? "" : "Couldn't write the log file.");

  // v: { name, aliases [], gender (enum or ""), birthdate, country, ethnicity, favorite, rating (0-100 or null), tags [{id,name}] }
  // -> { performer (fresh), warn }
  P.updatePerformer = async function updatePerformer(p, v) {
    await window.Cleanup.gql("mutation($i: PerformerUpdateInput!) { performerUpdate(input: $i) { id } }", { i: {
      id: p.id, name: v.name, alias_list: v.aliases, gender: v.gender || null, birthdate: v.birthdate || null,
      country: v.country || null, ethnicity: v.ethnicity || null, favorite: !!v.favorite, rating100: v.rating == null ? null : v.rating,
      tag_ids: (v.tags || p.tags).map((t) => t.id),
    } });
    const changed = [];
    if (v.name !== p.name) changed.push(`name "${p.name}" -> "${v.name}"`);
    if (v.aliases.join("|") !== p.aliases.join("|")) changed.push("aliases");
    if ((v.gender || null) !== p.gender) changed.push("gender");
    if ((v.birthdate || "") !== p.birthdate) changed.push("birthday");
    if ((v.country || "") !== p.country) changed.push("country");
    if ((v.ethnicity || "") !== p.ethnicity) changed.push("ethnicity");
    if (!!v.favorite !== p.favorite) changed.push("favorite");
    if (v.rating !== p.rating) changed.push("rating");
    const ids = (l) => l.map((t) => t.id).sort().join(",");
    if (v.tags && ids(v.tags) !== ids(p.tags)) changed.push("tags");
    const warn = await logWarn(`EDIT    "${v.name}" (id ${p.id}): ${changed.join(", ") || "no changes"}`);
    return { performer: await P.getPerformer(p.id), warn };
  };

  // Stash merge: src's scenes go to dest and src is deleted. Then src's name + aliases become
  // aliases of dest. -> { dest (fresh) | null, warnings: [] }
  P.mergePerformer = async function mergePerformer(src, dest) {
    const gql = window.Cleanup.gql;
    await gql("mutation($s: [ID!]!, $d: ID!) { performerMerge(input: { source: $s, destination: $d }) { id } }",
      { s: [src.id], d: dest.id });
    const warnings = [];
    try {
      const cur = (await gql("query($id: ID!) { findPerformer(id: $id) { name alias_list } }", { id: dest.id })).findPerformer;
      const have = new Set([cur.name].concat(cur.alias_list || []).map((a) => a.toLowerCase()));
      const add = [];
      for (const a of [src.name].concat(src.aliases)) {
        if (!have.has(a.toLowerCase())) { have.add(a.toLowerCase()); add.push(a); }
      }
      if (add.length) {
        await gql("mutation($id: ID!, $a: [String!]) { performerUpdate(input: { id: $id, alias_list: $a }) { id } }",
          { id: dest.id, a: (cur.alias_list || []).concat(add) });
      }
    } catch (e) { warnings.push(`Merged, but couldn't add "${src.name}" as an alias of "${dest.name}": ${e.message}`); }
    const w = await logWarn(`MERGE   "${src.name}" (id ${src.id}, ${src.scenes} scene${src.scenes === 1 ? "" : "s"}) -> "${dest.name}" (id ${dest.id})`);
    if (w) warnings.push(w);
    let fresh = null;
    try { fresh = await P.getPerformer(dest.id); } catch (e) { /* the page keeps the old row */ }
    return { dest: fresh, warnings };
  };

  // delete a performer (its scenes stay, they just lose this performer). -> warning text or ""
  P.deletePerformer = async function deletePerformer(p) {
    await window.Cleanup.gql("mutation($id: ID!) { performerDestroy(input: { id: $id }) }", { id: p.id });
    return logWarn(`DELETE  "${p.name}" (id ${p.id}, ${p.scenes} scene${p.scenes === 1 ? "" : "s"})`
      + (p.aliases.length ? ` aliases: ${p.aliases.join(", ")}` : ""));
  };

  // ---------------------------------------------------- query_me.txt --
  // "performer | Name | 60 - 62" lines. Ticked in the Query pop-up (each tick saves right away).
  P.QUERY_IDS = [
    { id: "60", title: "Find scenes", label: "performer find scenes" },
    { id: "61", title: "Find new scenes", label: "performer find new scenes" },
    { id: "62", title: "Update performer card", label: "performer update performer card" },
  ];
  // -> Map lowercase name -> [identifiers]
  P.queryList = async function queryList() {
    const r = await window.Cleanup.op("performers.query_list", {});
    return new Map(Object.entries(r || {}));
  };
  // -> identifiers now on that performer's line
  P.querySet = async function querySet(name, q, on) {
    const r = await window.Cleanup.op("performers.query_set", { name, ident: q.id, label: q.label, on: on ? "true" : "false" });
    return r.ids || [];
  };
  P.queryKey = (name) => String(name).split(/\s+/).filter(Boolean).join(" ").toLowerCase();

  // ------------------------------------------------- merge suggestions --
  // "Jane-Doe" -> ["jane", "doe"]
  const words = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);

  // tags-style matching on names + aliases: 100 alias, 50 same name, 2+ shared words / one inside other
  // -> { bigger: [...], smaller: [...] } of { p, why }, each most scenes first
  P.suggestMerge = function suggestMerge(list, me, n) {
    const myName = me.name.toLowerCase();
    const mine = [me.name].concat(me.aliases).map((l) => { const w = words(l); return { w: new Set(w), flat: w.join("") }; });
    const scored = [];
    for (const x of list) {
      if (x.id === me.id) continue;
      let sc = 0;
      if (x.aliases.some((a) => a.toLowerCase() === myName) || me.aliases.some((a) => a.toLowerCase() === x.name.toLowerCase())) sc = 100;
      else {
        for (const l of [x.name].concat(x.aliases)) {
          const w = words(l), flat = w.join("");
          if (!flat) continue;
          for (const m of mine) {
            if (!m.flat) continue;
            let s = m.flat === flat ? 50 : w.filter((t) => t.length > 1 && m.w.has(t)).length * 2;
            if (s < 50 && flat.length >= 5 && m.flat.length >= 5 && (flat.includes(m.flat) || m.flat.includes(flat))) s += 3;
            if (s > sc) sc = s;
          }
        }
      }
      if (sc > 0) scored.push({ p: x, score: sc, why: sc >= 100 ? "alias" : sc >= 50 ? "same" : "similar" });
    }
    scored.sort((a, b) => b.score - a.score || b.p.scenes - a.p.scenes);
    const bySize = (a, b) => b.p.scenes - a.p.scenes || a.p.name.localeCompare(b.p.name);
    return {
      bigger: scored.filter((s) => s.p.scenes >= me.scenes).slice(0, n || 6).sort(bySize),
      smaller: scored.filter((s) => s.p.scenes < me.scenes).slice(0, n || 6).sort(bySize),
    };
  };

  // ---------------------------------------------------------- helpers --

  // M / F / T (trans male + trans female) / N (intersex, non-binary, not set)
  P.genderLetter = (g) => ({ MALE: "M", FEMALE: "F", TRANSGENDER_MALE: "T", TRANSGENDER_FEMALE: "T" }[g] || "N");
  P.GENDER_NAMES = { MALE: "Male", FEMALE: "Female", TRANSGENDER_MALE: "Transgender male",
    TRANSGENDER_FEMALE: "Transgender female", INTERSEX: "Intersex", NON_BINARY: "Non-binary" };

  P.age = function age(birthdate) {
    if (!birthdate) return null;
    const b = new Date(birthdate + "T00:00:00");
    if (isNaN(b)) return null;
    const now = new Date();
    let a = now.getFullYear() - b.getFullYear();
    if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--;
    return a >= 0 && a < 130 ? a : null;
  };

  // countries: Stash stores codes ("US"); show full names ("United States")
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) { /* show codes */ }
  P.countryName = function countryName(code) {
    if (!code) return "";
    if (regionNames && /^[A-Za-z]{2}$/.test(code)) {
      try { const n = regionNames.of(code.toUpperCase()); if (n && n !== code.toUpperCase()) return n; } catch (e) { /* not a code */ }
    }
    return code;
  };
  // what was typed in "Add new…" -> a code when it's a country name or code we know, else as typed
  let byName = null;
  P.countryCode = function countryCode(text) {
    const t = String(text || "").trim();
    if (!t) return "";
    if (/^[A-Za-z]{2}$/.test(t) && P.countryName(t) !== t) return t.toUpperCase();
    if (!byName && regionNames) {
      byName = new Map();
      const A = 65;
      for (let i = 0; i < 26; i++) for (let j = 0; j < 26; j++) {
        const c = String.fromCharCode(A + i, A + j);
        try { const n = regionNames.of(c); if (n && n !== c) byName.set(n.toLowerCase(), c); } catch (e) { /* skip */ }
      }
    }
    return (byName && byName.get(t.toLowerCase())) || t;
  };
  // [{ value: "US", label: "United States" }] for the countries in use, by name
  P.countryOptions = (list) => [...new Set(list.map((p) => p.country).filter(Boolean))]
    .map((c) => ({ value: c, label: P.countryName(c) })).sort((a, b) => a.label.localeCompare(b.label));
  P.ethnicityOptions = (list) => [...new Set(list.map((p) => p.ethnicity).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)).map((e) => ({ value: e, label: e }));

  P.fmtStars = (r) => (r == null ? "–" : "★".repeat(Math.floor(r / 20)) + (r % 20 >= 10 ? "½" : ""));
  P.fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : "–");

  // ------------------------------------------------------- register --

  const page = (name) => function PerformersPage(props) {
    const C = window.Cleanup;
    return C.h(P[name] || C.UnderConstruction, props);
  };

  (window.CleanupQueue = window.CleanupQueue || []).push({
    id: "performers",
    label: "Performers",
    order: 20,
    pages: [
      { id: "review", label: "Review", component: page("Review") },
      { id: "coverart", label: "Coverart", component: page("Coverart") },
    ],
  });
})();
