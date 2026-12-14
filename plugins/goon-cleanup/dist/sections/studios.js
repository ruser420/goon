/*
 * Cleanup - Studios section: registration + studio data and actions shared by the Studios pages.
 *
 * Pages: studios-review.js (CleanupStudios.Review), studios-modify.js (CleanupStudios.ModifyPanel).
 * Stash has no studio merge, so Merge here is done step by step (see mergeStudio).
 * Classes in this section start with cu-studio-.
 */
(function () {
  "use strict";
  const S = (window.CleanupStudios = window.CleanupStudios || {});
  const gql = (q, v) => window.Cleanup.gql(q, v);
  const plural = (n, w) => `${Number(n).toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  S.plural = plural;

  // ---------------------------------------------------------- loading --

  const FIELDS = `id name aliases urls details parent_studio { id name } child_studios { id name }
    tags { id name } stash_ids { endpoint stash_id } image_path scene_count o_counter rating100 created_at`;

  S.shape = function shape(s, missing) {
    return {
      id: s.id,
      name: s.name,
      aliases: s.aliases || [],
      urls: s.urls || [],
      details: s.details || "",
      parent: s.parent_studio || null,
      children: s.child_studios || [],
      tags: s.tags || [],
      stashIds: (s.stash_ids || []).map((x) => ({ endpoint: x.endpoint, stash_id: x.stash_id })),
      imagePath: s.image_path || "",
      hasImage: missing ? !missing.has(s.id) : !/default=true/.test(s.image_path || ""),
      scenes: s.scene_count || 0,
      os: s.o_counter || 0,
      rating: s.rating100 == null ? null : s.rating100,
      created: s.created_at || "",
    };
  };

  S.loadStudios = async function loadStudios() {
    const d = await gql(`{ findStudios(filter: { per_page: -1 }) { studios { ${FIELDS} } } }`);
    let missing = null;
    try {
      const m = await gql(`{ findStudios(studio_filter: { is_missing: "image" }, filter: { per_page: -1 }) { studios { id } } }`);
      missing = new Set(m.findStudios.studios.map((s) => s.id));
    } catch (e) { /* fallback in shape */ }
    return d.findStudios.studios.map((s) => S.shape(s, missing));
  };

  S.getStudio = async function getStudio(id) {
    const d = await gql(`query($id: ID!) { findStudio(id: $id) { ${FIELDS} } }`, { id });
    return d.findStudio ? S.shape(d.findStudio, null) : null;
  };

  // plays aren't stored on studios: add them up from every scene
  S.loadPlays = async function loadPlays() {
    const d = await gql("{ findScenes(filter: { per_page: -1 }) { scenes { play_count studio { id } } } }");
    const plays = new Map();
    for (const s of d.findScenes.scenes) if (s.play_count && s.studio) plays.set(s.studio.id, (plays.get(s.studio.id) || 0) + s.play_count);
    return plays;
  };

  // ---------------------------------------------------------- changes --

  S.log = async function log(line) {
    try { await window.Cleanup.op("studios.log", { line }); return true; }
    catch (e) { console.warn("[Goon Cleanup] log failed", e); return false; }
  };
  const logWarn = async (line) => ((await S.log(line)) ? "" : "Couldn't write the log file.");

  // v: { name, aliases [], details, parent ({id,name}|null), tags [{id,name}], stashIds [{endpoint, stash_id}] }
  S.updateStudio = async function updateStudio(st, v) {
    await gql("mutation($i: StudioUpdateInput!) { studioUpdate(input: $i) { id } }", { i: {
      id: st.id, name: v.name, aliases: v.aliases, details: v.details,
      parent_id: v.parent ? v.parent.id : null, tag_ids: v.tags.map((t) => t.id), stash_ids: v.stashIds,
    } });
    const changed = [];
    if (v.name !== st.name) changed.push(`name "${st.name}" -> "${v.name}"`);
    if (v.aliases.join("|") !== st.aliases.join("|")) changed.push("aliases");
    if (v.details !== st.details) changed.push("details");
    if ((v.parent && v.parent.id) !== (st.parent && st.parent.id)) changed.push(`parent -> ${v.parent ? `"${v.parent.name}"` : "none"}`);
    const ids = (l) => l.map((x) => x.id).sort().join(",");
    if (ids(v.tags) !== ids(st.tags)) changed.push("tags");
    if (v.stashIds.length !== st.stashIds.length) changed.push("stash IDs");
    const warn = await logWarn(`EDIT    "${v.name}" (id ${st.id}): ${changed.join(", ") || "no changes"}`);
    return { studio: await S.getStudio(st.id), warn };
  };

  S.deleteStudio = async function deleteStudio(st) {
    await gql("mutation($id: ID!) { studioDestroy(input: { id: $id }) }", { id: st.id });
    return logWarn(`DELETE  "${st.name}" (id ${st.id}, ${plural(st.scenes, "scene")})`
      + (st.aliases.length ? ` aliases: ${st.aliases.join(", ")}` : ""));
  };

  // Merge src into dest, step by step (Stash has no studio merge):
  //   1-4 move src's scenes, galleries, images and groups to dest
  //   5   move src's sub-studios under dest
  //   6   delete src            (only if 1-5 all worked)
  //   7   add src's name + aliases as aliases of dest
  // onStep(text) reports progress. -> { dest (fresh) | null, warnings, moved: {scenes, ...} }
  const BY_STUDIO = (id) => ({ value: [id], modifier: "INCLUDES", depth: 0 });
  const KINDS = [
    { key: "scenes", find: "findScenes", filter: "scene_filter", list: "scenes", bulk: "bulkSceneUpdate", input: "BulkSceneUpdateInput" },
    { key: "galleries", find: "findGalleries", filter: "gallery_filter", list: "galleries", bulk: "bulkGalleryUpdate", input: "BulkGalleryUpdateInput" },
    { key: "images", find: "findImages", filter: "image_filter", list: "images", bulk: "bulkImageUpdate", input: "BulkImageUpdateInput" },
    { key: "groups", find: "findGroups", filter: "group_filter", list: "groups", bulk: "bulkGroupUpdate", input: "BulkGroupUpdateInput" },
  ];

  S.mergeStudio = async function mergeStudio(src, dest, onStep) {
    const step = onStep || (() => {});
    const moved = {};
    for (const k of KINDS) {
      step(`Finding ${k.key}…`);
      let ids;
      try {
        const d = await gql(`query($f: ${k.filter === "scene_filter" ? "SceneFilterType" : k.filter === "gallery_filter" ? "GalleryFilterType"
          : k.filter === "image_filter" ? "ImageFilterType" : "GroupFilterType"}) {
          ${k.find}(${k.filter}: $f, filter: { per_page: -1 }) { ${k.list} { id } } }`, { f: { studios: BY_STUDIO(src.id) } });
        ids = d[k.find][k.list].map((x) => x.id);
      } catch (e) {
        if (k.key === "groups") { moved.groups = 0; continue; }   // older Stash without groups
        throw new Error(`Stopped before deleting anything - couldn't list ${k.key}: ${e.message}`);
      }
      for (let i = 0; i < ids.length; i += 500) {
        step(`Moving ${k.key} ${Math.min(i + 500, ids.length)} of ${ids.length}…`);
        try {
          await gql(`mutation($i: ${k.input}!) { ${k.bulk}(input: $i) { id } }`, { i: { ids: ids.slice(i, i + 500), studio_id: dest.id } });
        } catch (e) {
          throw new Error(`Stopped - ${i} of ${ids.length} ${k.key} were moved to "${dest.name}", "${src.name}" was NOT deleted: ${e.message}`);
        }
      }
      moved[k.key] = ids.length;
    }
    step("Moving sub-studios…");
    let subs = 0;
    for (const c of src.children) {
      if (c.id === dest.id) continue;
      try { await gql("mutation($id: ID!, $p: ID) { studioUpdate(input: { id: $id, parent_id: $p }) { id } }", { id: c.id, p: dest.id }); subs++; }
      catch (e) { throw new Error(`Stopped - couldn't move sub-studio "${c.name}", "${src.name}" was NOT deleted: ${e.message}`); }
    }
    moved.substudios = subs;
    step(`Deleting "${src.name}"…`);
    await gql("mutation($id: ID!) { studioDestroy(input: { id: $id }) }", { id: src.id });
    const warnings = [];
    step("Adding aliases…");
    try {
      const cur = (await gql("query($id: ID!) { findStudio(id: $id) { name aliases } }", { id: dest.id })).findStudio;
      const have = new Set([cur.name].concat(cur.aliases || []).map((a) => a.toLowerCase()));
      const add = [];
      for (const a of [src.name].concat(src.aliases)) if (!have.has(a.toLowerCase())) { have.add(a.toLowerCase()); add.push(a); }
      if (add.length) await gql("mutation($id: ID!, $a: [String!]) { studioUpdate(input: { id: $id, aliases: $a }) { id } }", { id: dest.id, a: (cur.aliases || []).concat(add) });
    } catch (e) { warnings.push(`Merged, but couldn't add "${src.name}" as an alias of "${dest.name}": ${e.message}`); }
    const counts = Object.entries(moved).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ");
    const w = await logWarn(`MERGE   "${src.name}" (id ${src.id}) -> "${dest.name}" (id ${dest.id}): ${counts ? "moved " + counts : "nothing to move"}`);
    if (w) warnings.push(w);
    let fresh = null;
    try { fresh = await S.getStudio(dest.id); } catch (e) { /* keep the old row */ }
    return { dest: fresh, warnings, moved };
  };

  // ------------------------------------------------- merge suggestions --
  const words = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
  S.suggestMerge = function suggestMerge(list, me, n) {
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
            if (s < 50 && flat.length >= 4 && m.flat.length >= 4 && (flat.includes(m.flat) || m.flat.includes(flat))) s += 3;
            if (s > sc) sc = s;
          }
        }
      }
      if (sc > 0) scored.push({ s: x, score: sc, why: sc >= 100 ? "alias" : sc >= 50 ? "same" : "similar" });
    }
    scored.sort((a, b) => b.score - a.score || b.s.scenes - a.s.scenes);
    const bySize = (a, b) => b.s.scenes - a.s.scenes || a.s.name.localeCompare(b.s.name);
    return {
      bigger: scored.filter((x) => x.s.scenes >= me.scenes).slice(0, n || 6).sort(bySize),
      smaller: scored.filter((x) => x.s.scenes < me.scenes).slice(0, n || 6).sort(bySize),
    };
  };

  // ids of a studio's sub-studios, all the way down (a studio can't go under one of these)
  S.descendants = function descendants(list, id) {
    const kids = new Map();
    for (const s of list) if (s.parent) { if (!kids.has(s.parent.id)) kids.set(s.parent.id, []); kids.get(s.parent.id).push(s.id); }
    const out = new Set(), stack = [id];
    while (stack.length) for (const k of kids.get(stack.pop()) || []) if (!out.has(k)) { out.add(k); stack.push(k); }
    return out;
  };

  // ---------------------------------------------------- query_me.txt --
  // "studio | Name | 70 - ..." lines. Lists: quick Query (70); cards / details: Query… (all of them).
  S.QUERY_IDS = [
    { id: "70", title: "Find scenes" },
    { id: "71", title: "Find new scenes" },
    { id: "72", title: "Update studio card" },
  ];
  S.QUERY_LOWEST = "70";
  // -> Map lowercase name -> [identifiers]
  S.queryList = async function queryList() {
    return new Map(Object.entries((await window.Cleanup.op("studios.query_list", {})) || {}));
  };
  // -> identifiers now on that line
  S.querySet = async (name, ident, on) => ((await window.Cleanup.op("studios.query_set", { name, ident, on: on ? "true" : "false" })).ids || []);
  S.queryKey = (name) => String(name).split(/\s+/).filter(Boolean).join(" ").toLowerCase();

  // --------------------------------------------------------- formats --
  S.fmtStars = (r) => (r == null ? "–" : "★".repeat(Math.floor(r / 20)) + (r % 20 >= 10 ? "½" : ""));

  // ------------------------------------------------------- register --
  const page = (name) => function StudiosPage(props) {
    const C = window.Cleanup;
    return C.h(S[name] || C.UnderConstruction, props);
  };

  (window.CleanupQueue = window.CleanupQueue || []).push({
    id: "studios",
    label: "Studios",
    order: 30,
    pages: [
      { id: "review", label: "Review", component: page("Review") },
      { id: "coverart", label: "Coverart", component: page("Coverart") },
    ],
  });
})();
