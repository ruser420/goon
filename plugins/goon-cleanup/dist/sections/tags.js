/*
 * Cleanup - Tags section: registration + tag data shared by all Tags pages.
 *
 * Each page lives in its own file (tags-review.js, later tags-hierarchy.js, ...) and puts
 * its component on window.CleanupTags (e.g. CleanupTags.Review). The page is looked up
 * when it's drawn, so the order Stash loads the files in doesn't matter.
 * Classes in this section start with cu-tags-.
 */
(function () {
  "use strict";
  const T = (window.CleanupTags = window.CleanupTags || {});
  const KEEP_FIELD = "cleanup_keep";   // custom field on a tag: marked "Keep" in Cleanup
  T.KEEP_FIELD = KEEP_FIELD;

  // ------------------------------------------------------------ loading --

  const isTrue = (v) => v === true || v === "true" || v === 1 || v === "1";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  T.plural = plural;

  // every tag, in the shape the pages use
  // query_me.txt "tag | NAME | 42" lines (Query button on Review rows and Coverart cards)
  T.QUERY_LOWEST = "42";
  T.queryList = async () => new Map(Object.entries((await window.Cleanup.op("tags.query_list", {})) || {}));
  T.querySet = async (name, ident, on) => ((await window.Cleanup.op("tags.query_set", { name, ident, on: on ? "true" : "false" })).ids || []);
  T.queryKey = (name) => String(name).split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  // a page's query state: [Map name -> ids, toggle(tag, ident, on)]
  T.useQueries = function useQueries() {
    const { useState, useEffect } = window.Cleanup.React;
    const [q, setQ] = useState(new Map());
    useEffect(() => { let alive = true; T.queryList().then((m) => { if (alive) setQ(m); }).catch(() => {}); return () => { alive = false; }; }, []);
    const toggle = async (t, ident, on) => {
      const ids = await T.querySet(t.name, ident, on);
      setQ((m) => { const n = new Map(m); if (ids.length) n.set(T.queryKey(t.name), ids); else n.delete(T.queryKey(t.name)); return n; });
    };
    return [q, toggle];
  };

  T.loadTags = async function loadTags() {
    const gql = window.Cleanup.gql;
    const d = await gql(`{ findTags(filter: { per_page: -1 }) { tags {
        id name aliases description scene_count favorite image_path custom_fields created_at
        parents { id } children { id } } } }`);
    // which tags have no image of their own (Stash's own filter; fallback: its default-image address)
    let missing = null;
    try {
      const m = await gql(`{ findTags(tag_filter: { is_missing: "image" }, filter: { per_page: -1 }) { tags { id } } }`);
      missing = new Set(m.findTags.tags.map((t) => t.id));
    } catch (e) { /* use the fallback below */ }
    return d.findTags.tags.map((t) => ({
      id: t.id,
      name: t.name,
      aliases: t.aliases || [],
      description: t.description || "",
      scenes: t.scene_count || 0,
      created: t.created_at || "",
      favorite: !!t.favorite,
      kept: !!(t.custom_fields && isTrue(t.custom_fields[KEEP_FIELD])),
      parents: (t.parents || []).map((p) => p.id),
      children: (t.children || []).map((c) => c.id),
      imagePath: t.image_path || "",
      hasImage: missing ? !missing.has(t.id) : !/default=true/.test(t.image_path || ""),
    }));
  };

  // every scene's O count, play count and tags (tags don't store O's or plays themselves)
  T.loadSceneStats = async function loadSceneStats() {
    const d = await window.Cleanup.gql(
      "{ findScenes(filter: { per_page: -1 }) { scenes { o_counter play_count tags { id } } } }");
    return d.findScenes.scenes.map((s) => ({
      o: s.o_counter || 0, plays: s.play_count || 0, tags: (s.tags || []).map((t) => t.id),
    }));
  };

  // id -> { os, plays }. withSubs: a scene also counts for every parent (and grandparent...) of its tags.
  T.tagTotals = function tagTotals(tags, scenes, withSubs) {
    const byId = new Map(tags.map((t) => [t.id, t]));
    const anc = new Map();
    const ancestors = (id) => {
      if (anc.has(id)) return anc.get(id);
      const out = new Set();
      const start = byId.get(id);
      const stack = start ? start.parents.slice() : [];
      while (stack.length) {
        const p = stack.pop();
        if (p === id || out.has(p)) continue;
        out.add(p);
        const pt = byId.get(p);
        if (pt) stack.push(...pt.parents);
      }
      anc.set(id, out);
      return out;
    };
    const totals = new Map(tags.map((t) => [t.id, { os: 0, plays: 0 }]));
    for (const s of scenes) {
      const ids = new Set(s.tags);
      if (withSubs) for (const id of s.tags) ancestors(id).forEach((a) => ids.add(a));
      for (const id of ids) {
        const x = totals.get(id);
        if (x) { x.os += s.o; x.plays += s.plays; }
      }
    }
    return totals;
  };

  // ---------------------------------------------------- name matching --

  const STOP = new Set(["and", "the", "of", "on", "in", "a", "an", "to", "with", "for", "by", "at", "or"]);

  // "Big-Tits" -> ["big", "tit"]: lowercase, split on anything that isn't a letter/number, drop plural s
  function words(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean)
      .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  }
  T.words = words;
  T.flatKey = (s) => words(s).join("");

  // lookup tables built once per load
  T.buildIndex = function buildIndex(tags) {
    const byId = new Map(tags.map((t) => [t.id, t]));
    const byFlat = new Map();   // "bigtit" -> Set of tag ids (by name or alias)
    const labels = new Map();   // id -> [{ words, flat }] for name + aliases
    for (const t of tags) {
      const ls = [t.name].concat(t.aliases).map((l) => {
        const w = words(l);
        return { words: w, flat: w.join("") };
      });
      labels.set(t.id, ls);
      for (const l of ls) {
        if (!l.flat) continue;
        if (!byFlat.has(l.flat)) byFlat.set(l.flat, new Set());
        byFlat.get(l.flat).add(t.id);
      }
    }
    return { tags, byId, byFlat, labels, sugg: new Map() };
  };

  // Every tag whose name looks like this one, scored (cached):
  //   100 "alias"  - its name is already an alias of the other tag
  //    50 "same"   - same name ignoring case, spaces, hyphens, plurals
  //   2+  "similar"- shared words / one name inside the other
  function scoreAll(index, tag) {
    if (index.sugg.has(tag.id)) return index.sugg.get(tag.id);
    const myName = tag.name.toLowerCase();
    const want = words(tag.name);
    const wantSet = new Set(want.filter((w) => !STOP.has(w)));
    const flat = want.join("");
    const scored = [];
    for (const x of index.tags) {
      if (x.id === tag.id) continue;
      let sc = 0;
      if (x.aliases.some((a) => a.toLowerCase() === myName)) sc = 100;
      else {
        for (const l of index.labels.get(x.id)) {
          if (!l.flat) continue;
          let s = 0;
          if (flat && l.flat === flat) s = 50;
          else {
            s = l.words.filter((w) => wantSet.has(w)).length * 2;
            if (flat.length >= 4 && l.flat.length >= 4 && (l.flat.includes(flat) || flat.includes(l.flat))) s += 3;
          }
          if (s > sc) sc = s;
        }
      }
      if (sc > 0) scored.push({ tag: x, score: sc, why: sc >= 100 ? "alias" : sc >= 50 ? "same" : "similar" });
    }
    scored.sort((a, b) => b.score - a.score || b.tag.scenes - a.tag.scenes || a.tag.name.localeCompare(b.tag.name));
    index.sugg.set(tag.id, scored);
    return scored;
  }

  // best matches among tags with at least as many scenes (the table's "Suggested" column)
  T.suggest = function suggest(index, tag, n) {
    return scoreAll(index, tag).filter((s) => s.tag.scenes >= tag.scenes).slice(0, n || 5);
  };

  // the Modify panel's list: best matches of any size
  // -> { bigger: [...], smaller: [...] }, each biggest first
  T.suggestAll = function suggestAll(index, tag, n) {
    const all = scoreAll(index, tag);
    const bySize = (a, b) => b.tag.scenes - a.tag.scenes || a.tag.name.localeCompare(b.tag.name);
    return {
      bigger: all.filter((s) => s.tag.scenes >= tag.scenes).slice(0, n || 6).sort(bySize),
      smaller: all.filter((s) => s.tag.scenes < tag.scenes).slice(0, n || 6).sort(bySize),
    };
  };

  // groups of tags that look like the same thing (same name/alias ignoring case, spaces, hyphens, plurals)
  // -> { groups: [[tag, ...] biggest first], groupOf: Map id -> group number }
  T.dupeGroups = function dupeGroups(index) {
    const parent = new Map();
    const find = (x) => {
      while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
      return x;
    };
    for (const t of index.tags) parent.set(t.id, t.id);
    for (const ids of index.byFlat.values()) {
      if (ids.size < 2) continue;
      const [first, ...rest] = [...ids];
      for (const id of rest) parent.set(find(id), find(first));
    }
    const sets = new Map();
    for (const t of index.tags) {
      const r = find(t.id);
      if (!sets.has(r)) sets.set(r, []);
      sets.get(r).push(t);
    }
    const groups = [...sets.values()].filter((g) => g.length > 1)
      .map((g) => g.sort((a, b) => b.scenes - a.scenes || a.name.localeCompare(b.name)))
      .sort((a, b) => a[0].name.localeCompare(b[0].name));
    const groupOf = new Map();
    groups.forEach((g, i) => g.forEach((t) => groupOf.set(t.id, i)));
    return { groups, groupOf };
  };

  // ---------------------------------------------------------- changes --
  // Every change is written to the Cleanup log (data/goon/goon-cleanup/cleanup_log.txt) (merges can't be undone).

  T.log = async function log(line) {
    try { await window.Cleanup.op("tags.log", { line }); return true; }
    catch (e) { console.warn("[Goon Cleanup] log failed", e); return false; }
  };

  // Stash merge: src's scenes move to dest and src is deleted. Then make sure src's name
  // (and its aliases) are aliases of dest, so Goon Browser downloads keep landing on dest.
  // -> { dest: { aliases, scenes } | null, warnings: [] }
  T.mergeTag = async function mergeTag(src, dest) {
    const gql = window.Cleanup.gql;
    await gql("mutation($s: [ID!]!, $d: ID!) { tagsMerge(input: { source: $s, destination: $d }) { id } }",
      { s: [src.id], d: dest.id });
    const warnings = [];
    let after = null;
    try {
      after = (await gql("query($id: ID!) { findTag(id: $id) { name aliases scene_count } }", { id: dest.id })).findTag;
      const have = new Set([after.name].concat(after.aliases || []).map((a) => a.toLowerCase()));
      const add = [];
      for (const a of [src.name].concat(src.aliases)) {
        if (!have.has(a.toLowerCase())) { have.add(a.toLowerCase()); add.push(a); }
      }
      if (add.length) {
        const all = (after.aliases || []).concat(add);
        await gql("mutation($id: ID!, $a: [String!]) { tagUpdate(input: { id: $id, aliases: $a }) { id } }", { id: dest.id, a: all });
        after.aliases = all;
      }
    } catch (e) {
      warnings.push(`Merged, but couldn't add "${src.name}" as an alias of "${dest.name}": ${e.message}`);
    }
    const logged = await T.log(`MERGE   "${src.name}" (id ${src.id}, ${plural(src.scenes, "scene")}) -> "${dest.name}" (id ${dest.id})`);
    if (!logged) warnings.push("Couldn't write the log file.");
    return { dest: after ? { aliases: after.aliases || [], scenes: after.scene_count || 0 } : null, warnings };
  };

  // Rename and/or set aliases. -> warning text or ""
  T.updateTag = async function updateTag(tag, name, aliases, description) {
    const desc = description == null ? tag.description : description;
    await window.Cleanup.gql("mutation($id: ID!, $n: String, $a: [String!], $d: String) { tagUpdate(input: { id: $id, name: $n, aliases: $a, description: $d }) { id } }",
      { id: tag.id, n: name, a: aliases, d: desc });
    const lines = [];
    if ((desc || "") !== (tag.description || "")) lines.push(`DESCR   "${name}" (id ${tag.id}) description changed`);
    if (name !== tag.name) lines.push(`RENAME  "${tag.name}" -> "${name}" (id ${tag.id})`);
    const before = tag.aliases.join(", "), after = aliases.join(", ");
    if (before !== after) lines.push(`ALIASES "${name}" (id ${tag.id}): [${before}] -> [${after}]`);
    let ok = true;
    for (const l of lines) ok = (await T.log(l)) && ok;
    return ok ? "" : "Couldn't write the log file.";
  };

  // Delete a tag (its scenes just lose it). -> warning text or "" (can't be undone)
  T.deleteTag = async function deleteTag(tag) {
    await window.Cleanup.gql("mutation($id: ID!) { tagDestroy(input: { id: $id }) }", { id: tag.id });
    const logged = await T.log(`DELETE  "${tag.name}" (id ${tag.id}, ${plural(tag.scenes, "scene")})`
      + (tag.aliases.length ? ` aliases: ${tag.aliases.join(", ")}` : ""));
    return logged ? "" : "Couldn't write the log file.";
  };

  // Set a tag's parents (replaces the list). line = what to write to the log. -> warning text or ""
  T.setParents = async function setParents(tag, parentIds, line) {
    await window.Cleanup.gql("mutation($id: ID!, $p: [ID!]) { tagUpdate(input: { id: $id, parent_ids: $p }) { id } }",
      { id: tag.id, p: parentIds });
    return (await T.log(line)) ? "" : "Couldn't write the log file.";
  };

  // is `maybe` the tag itself or one of its ancestors? (a tag can't become a sub-tag of its own sub-tag)
  T.isAncestorOrSelf = function isAncestorOrSelf(byId, maybe, id) {
    const seen = new Set();
    const stack = [id];
    while (stack.length) {
      const x = stack.pop();
      if (x === maybe) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      const t = byId.get(x);
      if (t) stack.push(...t.parents);
    }
    return false;
  };

  // ------------------------------------------- local list updates --
  // keep a page's tag list in step after a change (no reload needed)

  const dropLinks = (t, id) => Object.assign({}, t, {
    parents: t.parents.filter((x) => x !== id), children: t.children.filter((x) => x !== id) });

  T.afterMergeTags = (tags, src, dest, result) => tags.filter((t) => t.id !== src.id).map((t) => {
    const u = dropLinks(t, src.id);
    return t.id === dest.id && result.dest ? Object.assign(u, { aliases: result.dest.aliases, scenes: result.dest.scenes }) : u;
  });
  T.afterDeleteTags = (tags, gone) => tags.filter((t) => t.id !== gone.id).map((t) => dropLinks(t, gone.id));
  T.afterEditTags = (tags, id, name, aliases, description) => tags.map((t) => (t.id === id
    ? Object.assign({}, t, { name, aliases }, description == null ? {} : { description }) : t));
  // child's parents changed: fix both sides
  T.afterParentsTags = (tags, childId, parentIds) => tags.map((t) => {
    if (t.id === childId) return Object.assign({}, t, { parents: parentIds.slice() });
    const has = t.children.includes(childId), should = parentIds.includes(t.id);
    if (has === should) return t;
    return Object.assign({}, t, { children: should ? t.children.concat([childId]) : t.children.filter((x) => x !== childId) });
  });

  // Keep mark = custom field on the tag. Only this one field is changed.
  T.setKept = async function setKept(tag, kept) {
    const gql = window.Cleanup.gql;
    const read = (d) => d.tagUpdate.custom_fields || {};
    let cf;
    try {
      cf = read(await gql("mutation($id: ID!, $m: Map) { tagUpdate(input: { id: $id, custom_fields: { partial: $m } }) { custom_fields } }",
        { id: tag.id, m: { [KEEP_FIELD]: kept } }));
    } catch (e) {
      if (!/partial/i.test(e.message)) throw e;
      // older Stash: send all custom fields with ours changed
      const cur = (await gql("query($id: ID!) { findTag(id: $id) { custom_fields } }", { id: tag.id })).findTag.custom_fields || {};
      cf = read(await gql("mutation($id: ID!, $m: Map) { tagUpdate(input: { id: $id, custom_fields: { full: $m } }) { custom_fields } }",
        { id: tag.id, m: Object.assign({}, cur, { [KEEP_FIELD]: kept }) }));
    }
    if (isTrue(cf[KEEP_FIELD]) !== kept) throw new Error("Stash didn't save the Keep mark.");
    await T.log(`${kept ? "KEEP  " : "UNKEEP"}  "${tag.name}" (id ${tag.id})`);
  };

  // ------------------------------------------------------- register --

  // a page whose component comes from another file
  const page = (name) => function TagsPage(props) {
    const C = window.Cleanup;
    return C.h(T[name] || C.UnderConstruction, props);
  };

  (window.CleanupQueue = window.CleanupQueue || []).push({
    id: "tags",
    label: "Tags",
    order: 40,
    pages: [
      { id: "review", label: "Review", component: page("Review") },
      { id: "hierarchy", label: "Hierarchy", component: page("Hierarchy") },
      { id: "coverart", label: "Coverart", component: page("Coverart") },
    ],
  });
})();
