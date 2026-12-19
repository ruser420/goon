/*
 * Goon Browser - Stash UI page.
 *
 * Plain JavaScript using Stash's built-in React (window.PluginApi), no build step.
 * Talks to scripts/backend.py through Stash:
 *   runPluginOperation  -> quick calls (sites, options, logins, search, details, resolve, cleanup)
 *   runPluginTask       -> downloads (show up in Stash's job queue with progress)
 */
(function () {
  "use strict";

  const PLUGIN_ID = "goon-browser";
  const ALL = "all";   // the "All sites" choice in the Site dropdown
  const ROUTE = "/browser";   // not under /plugin/... - Stash serves plugin files there (refresh = 404)

  const api = window.PluginApi;
  if (!api) {
    console.error("[Goon Browser] PluginApi not found");
    return;
  }
  const React = api.React;
  const { useState, useEffect, useRef, useCallback } = React;
  const h = React.createElement;

  // ------------------------------------------------------------ helpers --

  async function gql(query, variables) {
    const r = await fetch("/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: variables || {} }),
    });
    const j = await r.json();
    if (j.errors && j.errors.length) throw new Error(j.errors.map((e) => e.message).join("; "));
    return j.data;
  }

  async function op(args) {
    const d = await gql(
      "mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
      { p: PLUGIN_ID, a: args }
    );
    return d.runPluginOperation;
  }

  async function runTask(taskName, args, description) {
    const attempts = [
      ["mutation($p:ID!,$t:String!,$d:String,$a:Map){ runPluginTask(plugin_id:$p, task_name:$t, description:$d, args_map:$a) }",
        { p: PLUGIN_ID, t: taskName, d: description, a: args }],
      ["mutation($p:ID!,$t:String!,$a:Map){ runPluginTask(plugin_id:$p, task_name:$t, args_map:$a) }",
        { p: PLUGIN_ID, t: taskName, a: args }],
      ["mutation($p:ID!,$t:String!,$a:[PluginArgInput!]){ runPluginTask(plugin_id:$p, task_name:$t, args:$a) }",
        { p: PLUGIN_ID, t: taskName,
          a: Object.entries(args).map(([key, v]) => ({ key, value: { str: typeof v === "string" ? v : JSON.stringify(v) } })) }],
    ];
    let last;
    for (const [q, v] of attempts) {
      try { return (await gql(q, v)).runPluginTask; } catch (e) { last = e; }
    }
    throw last;
  }

  async function findJob(id) {
    const d = await gql("query($id: ID!) { findJob(input: { id: $id }) { status progress error } }", { id });
    return d.findJob;
  }

  // look a video up in Stash by its "key" (a short piece of the URL the site file provides,
  // e.g. "/video-AbC123"); without a key, the whole URL is used
  async function sceneForUrl(url, key) {
    const d = await gql(
      "query($u: String!) { findScenes(scene_filter: { url: { value: $u, modifier: INCLUDES } }, filter: { per_page: 1 }) { scenes { id } } }",
      { u: key || url.replace(/\/+$/, "") }
    );
    const s = d.findScenes.scenes;
    return s.length ? s[0].id : null;
  }

  function splitList(text) {
    return (text || "").split(",").map((s) => s.trim()).filter(Boolean);
  }

  function addToList(text, item) {
    const items = splitList(text);
    if (!items.some((t) => t.toLowerCase() === item.toLowerCase())) items.push(item);
    return items.join(", ");
  }

  // same logic as sitekit.apply_tag_rules: skips, then de-dupe
  function applyRules(list, rules, performers) {
    const skip = performers ? rules.pskip : rules.skip;
    const out = [], seen = new Set();
    for (let t of list || []) {
      t = String(t).trim();
      if (!t) continue;
      const low = t.toLowerCase();
      if (skip.has(low) || seen.has(low)) continue;
      seen.add(low);
      out.push(t);
    }
    return out;
  }

  function parseRules(r) {
    return {
      skip: new Set((r && r.skip) || []),
      pskip: new Set((r && r.pskip) || []),
      text: (r && r.text) || "",
    };
  }

  // ------------------------------------------------ your Stash names --
  // lowercase name or alias -> the real Stash name, for tags and performers.
  // Loaded once when the Browser opens, refreshed after downloads (new tags/performers).
  // The returned Map also carries .info (lowercase name/alias -> {id, name, aliases, desc, scenes})
  // and .list (all entries), used by the Merge box.
  const toInfo = (kind, x) => kind === "performer"
    ? { id: x.id, name: x.name, aliases: x.alias_list || [], desc: x.details || "", scenes: x.scene_count || 0 }
    : { id: x.id, name: x.name, aliases: x.aliases || [], desc: x.description || x.details || "", scenes: x.scene_count || 0 };

  async function loadIndex(kind) {
    const list = kind === "performer"
      ? (await gql("{ findPerformers(filter: { per_page: -1 }) { performers { id name alias_list details scene_count } } }"))
        .findPerformers.performers.map((x) => toInfo(kind, x))
      : kind === "studio"
      ? (await gql("{ findStudios(filter: { per_page: -1 }) { studios { id name aliases details scene_count } } }"))
        .findStudios.studios.map((x) => toInfo(kind, x))
      : (await gql("{ findTags(filter: { per_page: -1 }) { tags { id name aliases description scene_count } } }"))
        .findTags.tags.map((x) => toInfo(kind, x));
    const m = new Map();
    const info = new Map();
    for (const x of list) { m.set(x.name.toLowerCase(), x.name); info.set(x.name.toLowerCase(), x); }
    for (const x of list) for (const a of x.aliases) {
      if (!m.has(a.toLowerCase())) { m.set(a.toLowerCase(), x.name); info.set(a.toLowerCase(), x); }
    }
    m.info = info;
    m.list = list;
    return m;
  }

  // ------------------------------------------------- merge into Stash --
  // "Merge" = make the unwanted name point at an existing tag/performer:
  //   - name isn't its own tag/performer in Stash -> add it as an ALIAS of the target
  //   - name IS its own tag/performer -> Stash MERGE (scenes move over, old one deleted,
  //     its name kept as an alias of the target)
  //   - target doesn't exist yet -> create it, with the unwanted name as its alias
  const Q = {
    tag: {
      get: "query($id: ID!) { findTag(id: $id) { aliases } }",
      aliases: (d) => d.findTag.aliases || [],
      setAliases: "mutation($id: ID!, $a: [String!]) { tagUpdate(input: { id: $id, aliases: $a }) { id } }",
      create: "mutation($n: String!, $a: [String!]) { tagCreate(input: { name: $n, aliases: $a }) { id } }",
      created: (d) => d.tagCreate.id,
      merge: "mutation($s: [ID!]!, $d: ID!) { tagsMerge(input: { source: $s, destination: $d }) { id } }",
    },
    performer: {
      get: "query($id: ID!) { findPerformer(id: $id) { alias_list } }",
      aliases: (d) => d.findPerformer.alias_list || [],
      setAliases: "mutation($id: ID!, $a: [String!]) { performerUpdate(input: { id: $id, alias_list: $a }) { id } }",
      create: "mutation($n: String!, $a: [String!]) { performerCreate(input: { name: $n, alias_list: $a }) { id } }",
      created: (d) => d.performerCreate.id,
      merge: "mutation($s: [ID!]!, $d: ID!) { performerMerge(input: { source: $s, destination: $d }) { id } }",
    },
  };

  async function ensureAlias(kind, id, name) {
    const q = Q[kind];
    const cur = q.aliases(await gql(q.get, { id }));
    if (cur.some((a) => a.toLowerCase() === name.toLowerCase())) return;
    await gql(q.setAliases, { id, a: cur.concat([name]) });
  }

  // what Merge would do - used for the confirmation text
  function planMerge(kind, srcName, target, index) {
    const src = index && index.info.get(srcName.toLowerCase());
    const srcIsOwn = !!(src && src.name.toLowerCase() === srcName.toLowerCase());
    return { srcIsOwn, src, create: !target.id };
  }

  async function doMerge(kind, srcName, target, index) {
    const q = Q[kind];
    const plan = planMerge(kind, srcName, target, index);
    let destId = target.id;
    if (!destId) {
      const d = await gql(q.create, { n: target.name, a: plan.srcIsOwn ? [] : [srcName] });
      destId = q.created(d);
    }
    if (plan.srcIsOwn) {
      if (plan.src.id === destId) return;
      try {
        await gql(q.merge, { s: [plan.src.id], d: destId });
      } catch (e) {
        if (kind === "performer" && /performerMerge|Cannot query field|Unknown/i.test(e.message)) {
          throw new Error(`This Stash version can't merge performers from here. Merge "${srcName}" into "${target.name}" on the Performers page, then reload.`);
        }
        throw e;
      }
      await ensureAlias(kind, destId, srcName);
    } else if (target.id) {
      await ensureAlias(kind, destId, srcName);
    }
  }

  // a few existing names that look like the unwanted one (shared words / contained), most used first
  function recommend(name, index, n) {
    if (!index || !index.list) return [];
    const norm = (t) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean)
      .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
    const want = norm(name);
    const flat = want.join("");
    if (!want.length) return [];
    const scored = [];
    for (const x of index.list) {
      if (x.name.toLowerCase() === name.toLowerCase()) continue;
      let best = 0;
      for (const label of [x.name].concat(x.aliases)) {
        const words = norm(label);
        const shared = words.filter((w) => want.includes(w)).length;
        const lflat = words.join("");
        let sc = shared * 2;
        if (lflat && flat && (lflat.includes(flat) || flat.includes(lflat))) sc += 3;
        if (lflat === flat) sc += 5;
        best = Math.max(best, sc);
      }
      if (best > 0) scored.push([best, x]);
    }
    scored.sort((a, b) => b[0] - a[0] || b[1].scenes - a[1].scenes);
    return scored.slice(0, n || 5).map((s) => s[1]);
  }

  async function searchFull(kind, q) {
    if (kind === "performer") {
      const d = await gql("query($q: String!) { findPerformers(filter: { q: $q, per_page: 10 }) { performers { id name alias_list details scene_count } } }", { q });
      return d.findPerformers.performers.map((x) => toInfo(kind, x));
    }
    const d = await gql("query($q: String!) { findTags(filter: { q: $q, per_page: 10 }) { tags { id name aliases description scene_count } } }", { q });
    return d.findTags.tags.map((x) => toInfo(kind, x));
  }

  // Sort a card's site names into
  //   used:  existing in Stash (by name or alias) -> shown as the real Stash name; plus anything added by hand ("Add to this scene", the add box)
  //   fresh: not in Stash (and things removed from "used") -> the "New" panel
  function splitNames(card, kind, rules, index) {
    const perf = kind === "performer";
    const src = perf ? card.srcPerformers : card.srcTags;
    const removed = perf ? card.perfRemoved : card.tagRemoved;
    const added = perf ? card.perfAdded : card.tagAdded;
    const known = (low) => (index && index.get(low)) || null;
    const used = [], fresh = [], seen = new Set();

    for (const raw of applyRules(src, rules, perf)) {
      const low = raw.toLowerCase();
      const canon = known(low);
      const name = canon || raw;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (canon && !removed.includes(key)) used.push({ name, isNew: false });
      else fresh.push({ name, wasRemoved: !!canon });
    }
    for (const a of applyRules(added, rules, perf)) {
      const low = a.toLowerCase();
      const name = known(low) || a;
      const key = name.toLowerCase();
      if (used.some((u) => u.name.toLowerCase() === key)) continue;
      const i = fresh.findIndex((f) => f.name.toLowerCase() === key);
      if (i >= 0) fresh.splice(i, 1);
      used.push({ name, isNew: !known(key) });
    }
    return { used, fresh };
  }

  function hasTag(list, t) {
    return (list || []).some((x) => x.toLowerCase() === t.toLowerCase());
  }

  function load(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  function navigate(path) {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function fmtViews(n) {
    return n == null ? null : Number(n).toLocaleString() + " views";
  }

  // a result card's starting state
  function newCard(r, site) {
    return {
      url: r.url, site, key: r.key || null,
      thumbnail: r.thumbnail, duration_text: r.duration_text, rating: r.rating, views: r.views,
      quality: r.quality, uploader: r.uploader, extra: r.extra || {},
      duration: r.duration || null,
      preview_frames: r.preview_frames || [], preview_video: r.preview_video || null,
      title: r.title || "", description: "", date: null,
      // site names (all site tags incl. keywords) + your changes on this card
      srcTags: [], srcPerformers: [],
      tagRemoved: [], tagAdded: [], perfRemoved: [], perfAdded: [], studio: "",
      details: "pending",   // pending | loading | done | error
      detailsError: null,
      inLibrary: null,      // scene id if already in Stash
      selected: false,
      job: null, jobStatus: null, jobProgress: 0, jobError: null, sceneId: null,
    };
  }

  // --------------------------------------------------- hover preview --
  // Stash's security rules (Content-Security-Policy "media-src blob: 'self'") block video
  // from other websites, so preview clips are fetched through the plugin backend and
  // played from memory (blob: URLs). One fetch per clip per page visit.
  const previewCache = new Map();   // clip url -> Promise<blob url>

  function previewBlob(url, pageUrl) {
    if (!previewCache.has(url)) {
      previewCache.set(url, op({ mode: "preview", url, page: pageUrl }).then((r) => {
        const bin = atob(r.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: r.type || "video/mp4" }));
      }).catch((e) => { previewCache.delete(url); throw e; }));
    }
    return previewCache.get(url);
  }

  function Thumb({ card }) {
    const [hover, setHover] = useState(false);
    const [frame, setFrame] = useState(0);
    const [videoFailed, setVideoFailed] = useState(false);
    const [blobUrl, setBlobUrl] = useState(null);
    const frames = card.preview_frames || [];
    const useVideo = card.preview_video && !videoFailed;

    // fetch the clip through the backend the first time the card is hovered
    useEffect(() => {
      if (!hover || !useVideo || blobUrl) return undefined;
      let alive = true;
      previewBlob(card.preview_video, card.url)
        .then((b) => { if (alive) setBlobUrl(b); })
        .catch(() => { if (alive) setVideoFailed(true); });
      return () => { alive = false; };
    }, [hover, useVideo, blobUrl, card.preview_video, card.url]);

    useEffect(() => {
      if (!hover || useVideo || frames.length < 2) return undefined;
      const t = setInterval(() => setFrame((f) => (f + 1) % frames.length), 600);
      return () => clearInterval(t);
    }, [hover, frames.length, useVideo]);

    let media;
    if (hover && useVideo && blobUrl) {
      // React doesn't pass "muted" through to the browser, and browsers block autoplay of
      // videos with sound - so mute and start it by hand. If the clip fails, fall back.
      media = h("video", {
        src: blobUrl, loop: true, playsInline: true, preload: "auto",
        poster: card.thumbnail || undefined,
        ref: (el) => {
          if (el && !el.dataset.started) {
            el.dataset.started = "1";
            el.muted = true;
            el.defaultMuted = true;
            const p = el.play();
            if (p && p.catch) p.catch(() => {});
          }
        },
        onError: () => setVideoFailed(true),
      });
    } else if (hover && !useVideo && frames.length > 1) {
      media = h("img", { src: frames[frame], referrerPolicy: "no-referrer" });
    } else if (card.thumbnail) {
      media = h("img", { src: card.thumbnail, referrerPolicy: "no-referrer", loading: "lazy" });
    } else {
      media = h("div", { className: "sb-nothumb" }, "no image");
    }

    return h("a", {
      href: card.url, target: "_blank", rel: "noreferrer",
      onMouseEnter: () => { setFrame(0); setHover(true); },
      onMouseLeave: () => setHover(false),
    }, media);
  }

  // -------------------------------------------------------------- chip --
  // A name that will be used. x = remove from this video (moves it to the "New" panel).
  function Chip({ name, isNew, onRemove, what, queried, onQuery }) {
    return h("span", { className: "sb-tag" + (isNew ? " sb-tag-new" : "") },
      h("span", { className: "sb-tag-name", title: isNew ? `New ${what} - will be created in Stash` : `Existing ${what} in Stash` },
        name, isNew ? h("small", { className: "sb-newmark" }, " new") : null),
      onQuery ? h("button", { type: "button", className: "sb-tag-btn sb-qbtn" + (queried ? " sb-qbtn-on" : ""),
        title: queried ? `In the query list - click to take "${name}" off` : `Add "${name}" to the query list`,
        onClick: () => onQuery(name, !queried) }, queried ? "Q\u2713" : "Q") : null,
      h("button", { type: "button", className: "sb-tag-btn", title: "Remove from this video", onClick: onRemove }, "×"));
  }

  // A text box over your Stash tags / performers (name or alias): suggestions show as you type,
  // and clicking one picks it straight away (no Enter needed). Enter picks the exact match.
  // onNew (optional): offered when nothing matches exactly - e.g. "Add new tag".
  function NamePicker({ index, placeholder, onPick, onNew, newLabel, have }) {
    const [value, setValue] = useState("");
    const [open, setOpen] = useState(false);
    const v = value.trim().toLowerCase();
    const owned = new Set((have || []).map((x) => x.toLowerCase()));
    const rows = React.useMemo(() => {
      if (!v || !index || !index.list) return [];
      const out = [];
      for (const t of index.list) {
        const n = t.name.toLowerCase();
        let rank = -1, alias = null;
        if (n === v) rank = 0;
        else if (n.startsWith(v)) rank = 1;
        else if (n.includes(v)) rank = 2;
        else {
          alias = t.aliases.find((x) => x.toLowerCase().includes(v)) || null;
          if (alias) rank = alias.toLowerCase() === v ? 0 : 3;
        }
        if (rank >= 0) out.push({ t, rank, alias });
      }
      out.sort((x, y) => x.rank - y.rank || y.t.scenes - x.t.scenes || x.t.name.localeCompare(y.t.name));
      return out.slice(0, 40);
    }, [index, v]);
    const exact = rows.find((r) => r.rank === 0);
    const pick = (name) => { setValue(""); setOpen(false); onPick(name); };
    const makeNew = () => { const n = value.trim(); if (!n) return; setValue(""); setOpen(false); onNew(n); };
    return h("div", { className: "sb-np" },
      h("input", { className: "form-control form-control-sm", value, placeholder,
        onChange: (e) => { setValue(e.target.value); setOpen(true); },
        onFocus: () => setOpen(true), onBlur: () => setTimeout(() => setOpen(false), 150),
        onKeyDown: (e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (exact) pick(exact.t.name);
          else if (onNew) makeNew();
          else if (rows.length) pick(rows[0].t.name);
        } }),
      open && v ? h("div", { className: "sb-np-pop" },
        index === null ? h("div", { className: "sb-hint p-1" }, "Loading your Stash names...") : null,
        rows.map(({ t, alias }) => h("button", { key: t.id, type: "button",
          className: "sb-np-row" + (owned.has(t.name.toLowerCase()) ? " sb-np-have" : ""),
          onMouseDown: (e) => e.preventDefault(), onClick: () => pick(t.name) },
          h("span", { className: "sb-opt-rowname" }, t.name, alias ? h("small", null, ` (alias: ${alias})`) : null),
          h("span", { className: "sb-opt-rowcount" }, String(t.scenes)))),
        !exact && onNew ? h("button", { type: "button", className: "sb-np-row sb-np-new",
          onMouseDown: (e) => e.preventDefault(), onClick: makeNew }, `${newLabel || "Add new"} "${value.trim()}"`) : null,
        !rows.length && !onNew && index ? h("div", { className: "sb-hint p-1" }, "Nothing in your Stash matches.") : null)
        : null);
  }

  // Create a tag / performer in Stash -> its name
  async function createInStash(kind, name) {
    if (kind === "studio") {
      return (await gql("mutation($n: String!) { studioCreate(input: { name: $n }) { name } }", { n: name })).studioCreate.name;
    }
    if (kind === "performer") {
      return (await gql("mutation($n: String!) { performerCreate(input: { name: $n }) { name } }", { n: name })).performerCreate.name;
    }
    return (await gql("mutation($n: String!) { tagCreate(input: { name: $n }) { name } }", { n: name })).tagCreate.name;
  }

  // Picked names as chips: mode "+" green (with), "-" red (without), "" plain; x removes.
  function PickChips({ items, onRemove }) {
    if (!items.length) return null;
    return h("div", { className: "sb-pchips" }, items.map((it) => h("span", { key: it.mode + it.name,
      className: "sb-pchip" + (it.mode === "+" ? " sb-pchip-inc" : it.mode === "-" ? " sb-pchip-exc" : "") },
      it.mode ? h("b", null, it.mode === "+" ? "+" : "−") : null,
      h("span", null, it.name),
      h("button", { type: "button", title: "Remove", onClick: () => onRemove(it) }, "×"))));
  }

  const hasName = (list, n) => list.some((x) => x.toLowerCase() === n.toLowerCase());
  const withoutName = (list, n) => list.filter((x) => x.toLowerCase() !== n.toLowerCase());

  // Search filter for tags or performers: +/- toggle picks whether the next name is "with" or
  // "without"; chips above the box (green + / red -), each with an x.
  function IncExcField({ label, index, mode, setMode, inc, exc, setInc, setExc }) {
    const add = (n) => {
      if (mode === "+") { if (!hasName(inc, n)) setInc(inc.concat([n])); setExc(withoutName(exc, n)); }
      else { if (!hasName(exc, n)) setExc(exc.concat([n])); setInc(withoutName(inc, n)); }
    };
    const items = inc.map((n) => ({ name: n, mode: "+" })).concat(exc.map((n) => ({ name: n, mode: "-" })));
    return h("div", null,
      h("label", { className: "sb-label" }, label),
      h(PickChips, { items, onRemove: (it) => (it.mode === "+" ? setInc(withoutName(inc, it.name)) : setExc(withoutName(exc, it.name))) }),
      h("div", { className: "sb-ie" },
        h("button", { type: "button", className: "btn btn-sm sb-ie-mode " + (mode === "+" ? "sb-ie-inc" : "sb-ie-exc"),
          title: mode === "+" ? "Adding WITH (+). Click to add WITHOUT (-) instead" : "Adding WITHOUT (-). Click to add WITH (+) instead",
          onClick: () => setMode(mode === "+" ? "-" : "+") }, mode === "+" ? "+" : "−"),
        h(NamePicker, { index, placeholder: mode === "+" ? `with ${label.toLowerCase()}...` : `without ${label.toLowerCase()}...`,
          onPick: add, onNew: add, newLabel: "Use", have: inc.concat(exc) })));
  }

  // Goon UI's orientation presets (tag ids per orientation) -> tag names, or null without Goon UI.
  async function goonUiOrientation(tagIndex) {
    const d = await gql("mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
      { p: "goon-ui", a: { mode: "options.get" } });
    const o = d.runPluginOperation || {};
    const ids = o.orientationTags || {};
    const byId = new Map(((tagIndex && tagIndex.list) || []).map((t) => [String(t.id), t.name]));
    const out = {};
    ORIENTS.forEach(([k]) => { out[k] = (ids[k] || []).map((id) => byId.get(String(id))).filter(Boolean); });
    return out;
  }
  const ORIENTS = [["straight", "Straight"], ["gay", "Gay"], ["trans", "Trans"]];

  // -------------------------------------------------------- merge box --
  // One option: name + scene count; hover = quick tooltip, (i) = description/aliases pop-out.
  function OptionRow({ x, onPick, kind }) {
    const [open, setOpen] = useState(false);
    const tip = [x.desc || "(no description)", x.aliases.length ? "Aliases: " + x.aliases.join(", ") : "",
      `${x.scenes} scene(s)`].filter(Boolean).join("\n");
    return h("div", { className: "sb-opt" },
      h("div", { className: "sb-opt-line" },
        h("button", { type: "button", className: "sb-opt-pick", title: tip, onClick: () => onPick(x) },
          h("span", { className: "sb-opt-name" }, x.name),
          h("span", { className: "sb-opt-count" }, `${x.scenes} scene${x.scenes === 1 ? "" : "s"}`)),
        h("button", { type: "button", className: "sb-opt-info", title: "Show details",
          onClick: () => setOpen(!open) }, "ⓘ")),
      open ? h("div", { className: "sb-opt-details" },
        h("div", null, x.desc || h("em", null, `No description for this ${kind}.`)),
        x.aliases.length ? h("div", null, h("strong", null, "Aliases: "), x.aliases.join(", ")) : null,
        h("div", null, h("strong", null, "Scenes: "), String(x.scenes))) : null);
  }

  function MergeBox({ kind, name, index, onDone, onCancel }) {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState([]);
    const [picked, setPicked] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const recs = recommend(name, index, 5);

    useEffect(() => {
      const q = query.trim();
      if (q.length < 2) { setResults([]); return undefined; }
      let alive = true;
      const t = setTimeout(() => {
        searchFull(kind, q).then((r) => { if (alive) setResults(r); }).catch(() => {});
      }, 250);
      return () => { alive = false; clearTimeout(t); };
    }, [kind, query]);

    const q = query.trim();
    const exact = results.some((x) => x.name.toLowerCase() === q.toLowerCase() || x.aliases.some((a) => a.toLowerCase() === q.toLowerCase()));

    if (picked) {
      const plan = planMerge(kind, name, picked, index);
      const text = plan.srcIsOwn
        ? `Merge ${kind} "${name}" (${plan.src.scenes} scene${plan.src.scenes === 1 ? "" : "s"}) into "${picked.name}"${plan.create ? " (new)" : ""}. ` +
          `Its scenes move to "${picked.name}", "${name}" is deleted and kept as an alias. This can't be undone.`
        : plan.create
          ? `Create new ${kind} "${picked.name}" with "${name}" as its alias.`
          : `Add "${name}" as an alias of ${kind} "${picked.name}" (${picked.scenes} scene${picked.scenes === 1 ? "" : "s"}). ` +
            `From now on "${name}" always becomes "${picked.name}".`;
      return h("div", { className: "sb-merge" },
        h("div", { className: "sb-merge-confirm" + (plan.srcIsOwn ? " sb-merge-warn" : "") }, text),
        err ? h("div", { className: "sb-err mt-1" }, err) : null,
        h("div", { className: "sb-row mt-2" },
          h("button", { type: "button", className: "btn btn-sm " + (plan.srcIsOwn ? "btn-danger" : "btn-primary"), disabled: busy,
            onClick: async () => {
              setBusy(true); setErr(null);
              try { await doMerge(kind, name, picked, index); onDone(`"${name}" now ${plan.srcIsOwn ? "merged into" : "points to"} "${picked.name}".`); }
              catch (e) { setErr(e.message); setBusy(false); }
            } }, busy ? "Working..." : plan.srcIsOwn ? "Merge" : "Confirm"),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: busy, onClick: () => { setPicked(null); setErr(null); } }, "Back")));
    }

    return h("div", { className: "sb-merge" },
      h("div", { className: "sb-label" }, `Merge "${name}" into:`),
      recs.length ? h("div", null,
        h("div", { className: "sb-label" }, "Recommended"),
        recs.map((x) => h(OptionRow, { key: "r" + x.id, x, kind, onPick: setPicked }))) : null,
      h("div", { className: "sb-label mt-2" }, `Search your ${kind}s`),
      h("input", { className: "form-control form-control-sm", value: query, autoFocus: !recs.length,
        placeholder: `type a ${kind} name...`, onChange: (e) => setQuery(e.target.value),
        onKeyDown: (e) => { if (e.key === "Escape") { e.preventDefault(); onCancel(); } } }),
      results.map((x) => h(OptionRow, { key: "s" + x.id, x, kind, onPick: setPicked })),
      q.length >= 2 && !exact
        ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary mt-1",
          onClick: () => setPicked({ id: null, name: q, aliases: [], desc: "", scenes: 0 }) }, `+ Create new ${kind} "${q}"`)
        : null,
      h("div", { className: "sb-row mt-2" },
        h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onCancel }, "Cancel")));
  }

  // ------------------------------------------------------ "New" panel --
  // Floating panel listing a card's names that aren't in Stash (or were removed):
  // Add to this scene / Exclude always / Remap...
  function NewPanel({ card, kind, fresh, index, onAdd, onRule, onMerged, onClose }) {
    const [remapping, setRemapping] = useState(null);   // the name being merged
    const what = kind === "performer" ? "performer" : "tag";
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && !remapping) onClose(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [remapping, onClose]);

    return h("div", { className: "sb-panel-backdrop", onClick: onClose },
      h("div", { className: "sb-panel", onClick: (e) => e.stopPropagation() },
        h("div", { className: "sb-panel-head" },
          h("div", null,
            h("h5", null, `New ${what}s (${fresh.length})`),
            h("small", { className: "sb-hint" }, card.title)),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", onClick: onClose }, "Close")),
        h("small", { className: "sb-hint" },
          `Not in your Stash yet (or removed from this video). Add to this scene creates the ${what} on download; ` +
          "Exclude always saves a skip rule; Merge points the name at an existing one in Stash (alias or merge) - both apply to every site."),
        fresh.length ? null : h("div", { className: "sb-none mt-2" }, "Nothing left here."),
        fresh.map((f) => h("div", { key: f.name, className: "sb-panel-row" },
          h("div", { className: "sb-panel-name" }, f.name, f.wasRemoved ? h("small", { className: "sb-newmark" }, " removed") : null),
          h("div", { className: "sb-panel-btns" },
            h("button", { type: "button", className: "btn btn-sm btn-success", onClick: () => onAdd(f.name) },
              f.wasRemoved ? "Add back" : "Add to this scene"),
            h("button", { type: "button", className: "btn btn-sm btn-outline-danger",
              onClick: () => onRule(kind === "performer" ? "pskip" : "skip", f.name) }, "Exclude always"),
            h("button", { type: "button", className: "btn btn-sm btn-outline-info",
              onClick: () => setRemapping(remapping === f.name ? null : f.name) }, "Merge…")),
          remapping === f.name ? h(MergeBox, {
            kind: what, name: f.name, index,
            onDone: (msg) => { setRemapping(null); onMerged(msg); },
            onCancel: () => setRemapping(null),
          }) : null))));
  }

  // ------------------------------------------------------------- card --

  function Card({ card, queriedPerformers, onQuery, onChange, onDownload, rules, tagIndex, perfIndex, studioIndex, everyStudio, onNewStudio, onOpenPanel, onSimilar }) {
    const set = (patch) => onChange(card.url, patch);
    const P = splitNames(card, "performer", rules, perfIndex);
    const T = splitNames(card, "tag", rules, tagIndex);
    const lowerList = (l) => l.map((x) => x.toLowerCase());
    const remove = (perf, name) => {
      const key = name.toLowerCase();
      if (perf) set({ perfRemoved: card.perfRemoved.concat([key]), perfAdded: card.perfAdded.filter((x) => x.toLowerCase() !== key) });
      else set({ tagRemoved: card.tagRemoved.concat([key]), tagAdded: card.tagAdded.filter((x) => x.toLowerCase() !== key) });
    };
    const addHand = (perf, name) => {
      const key = name.toLowerCase();
      if (perf) set({ perfAdded: lowerList(card.perfAdded).includes(key) ? card.perfAdded : card.perfAdded.concat([name]),
        perfRemoved: card.perfRemoved.filter((x) => x !== key) });
      else set({ tagAdded: lowerList(card.tagAdded).includes(key) ? card.tagAdded : card.tagAdded.concat([name]),
        tagRemoved: card.tagRemoved.filter((x) => x !== key) });
    };
    const busy = card.jobStatus && !["FINISHED", "FAILED", "CANCELLED"].includes(card.jobStatus);
    const canDownload = card.details === "done" || card.details === "error";

    let status = null;
    if (card.jobStatus === "FINISHED") {
      status = h("div", { className: "sb-status sb-ok" }, "Downloaded ",
        card.sceneId ? h("a", { href: "/scenes/" + card.sceneId, onClick: (e) => { e.preventDefault(); navigate("/scenes/" + card.sceneId); } }, "open scene") : null);
    } else if (card.jobStatus === "FAILED" || card.jobStatus === "CANCELLED") {
      status = h("div", { className: "sb-status sb-err" }, card.jobStatus === "FAILED" ? "Failed: " : "Cancelled", card.jobError || "");
    } else if (card.jobStatus === "IMPORTING") {
      status = h("div", { className: "sb-status" }, "Downloaded - adding to Stash (scan + details)...");
    } else if (busy) {
      status = h("div", { className: "sb-status" },
        card.jobStatus === "READY" ? "Queued..." : `Downloading... ${Math.round((card.jobProgress || 0) * 100)}%`,
        h("div", { className: "sb-bar" }, h("div", { style: { width: `${Math.round((card.jobProgress || 0) * 100)}%` } })));
    }

    const stats = [card.duration_text, card.rating != null ? card.rating + "%" : null, fmtViews(card.views),
      card.quality, card.uploader, card.date].filter(Boolean);

    return h("div", { className: "sb-card" + (card.selected ? " sb-selected" : "") },
      h("div", { className: "sb-thumb" },
        h(Thumb, { card }),
        h("label", { className: "sb-check" },
          h("input", { type: "checkbox", checked: card.selected, onChange: (e) => set({ selected: e.target.checked }) })),
        card.inLibrary ? h("span", { className: "sb-badge" }, "In library") : null),

      h("div", { className: "sb-body" },
        h("div", { className: "sb-title-row" },
          h("input", { className: "form-control form-control-sm sb-title", value: card.title, placeholder: "Title",
            onChange: (e) => set({ title: e.target.value }) }),
          onSimilar ? h("button", { type: "button", className: "btn btn-secondary btn-sm sb-similar",
            title: "Show the videos the site lists as similar to this one", onClick: () => onSimilar(card) }, "Similar") : null),
        h("div", { className: "sb-stats" }, stats.join(" · ")),

        card.details === "loading" || card.details === "pending"
          ? h("div", { className: "sb-loading" }, card.details === "loading" ? "Loading performers & tags..." : "Waiting to load details...")
          : null,
        card.details === "error" ? h("div", { className: "sb-status sb-err" }, "Couldn't load details: " + card.detailsError) : null,

        h("label", { className: "sb-label" }, "Performers"),
        h("div", { className: "sb-chips" },
          P.used.length ? P.used.map((u) => h(Chip, { key: u.name, name: u.name, isNew: u.isNew, what: "performer",
            queried: queriedPerformers.has(u.name.toLowerCase()), onQuery: (n, on) => onQuery("performer", n, on),
            onRemove: () => remove(true, u.name) })) : h("span", { className: "sb-none" }, "none")),
        P.fresh.length ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary sb-newbtn",
          onClick: () => onOpenPanel(card.url, "performer") }, `New performers (${P.fresh.length}) ▸`) : null,
        h(NamePicker, { index: perfIndex, placeholder: "add a performer", onPick: (v) => addHand(true, v),
          onNew: (v) => addHand(true, v), newLabel: "Add new performer" }),

        h("label", { className: "sb-label" }, "Tags"),
        h("div", { className: "sb-chips" },
          T.used.length ? T.used.map((u) => h(Chip, { key: u.name, name: u.name, isNew: u.isNew, what: "tag",
            onRemove: () => remove(false, u.name) })) : h("span", { className: "sb-none" }, "none")),
        T.fresh.length ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary sb-newbtn",
          onClick: () => onOpenPanel(card.url, "tag") }, `New tags (${T.fresh.length}) ▸`) : null,
        h(NamePicker, { index: tagIndex, placeholder: "add a tag", onPick: (v) => addHand(false, v),
          onNew: (v) => addHand(false, v), newLabel: "Add new tag" }),

        h("label", { className: "sb-label" }, "Studio"),
        h("div", { className: "sb-chips" },
          card.studio ? h(PickChips, { items: [{ name: card.studio, mode: "" }], onRemove: () => set({ studio: "" }) })
            : h("span", { className: "sb-none" }, everyStudio ? everyStudio + " (every download)" : "none")),
        h(NamePicker, { index: studioIndex, placeholder: card.studio ? "change the studio" : "set a studio",
          have: card.studio ? [card.studio] : [], onPick: (v) => set({ studio: v }),
          onNew: async (v) => { const m = await onNewStudio(v); if (m) set({ studio: m }); }, newLabel: "Add new studio to Stash" }),

        h("label", { className: "sb-label" }, "Description"),
        h("textarea", { className: "form-control form-control-sm", rows: 2, value: card.description, placeholder: "none",
          onChange: (e) => set({ description: e.target.value }) }),

        Object.keys(card.extra || {}).length
          ? h("div", { className: "sb-extra" }, Object.entries(card.extra).map(([k, v]) =>
            h("div", { key: k }, h("strong", null, k + ": "), String(v))))
          : null,

        status,
        h("button", {
          type: "button", className: "btn btn-sm btn-success w-100 mt-2",
          disabled: !canDownload || busy,
          onClick: () => onDownload(card),
        }, busy ? "Working..." : card.inLibrary ? "Download again" : "Download")
      ));
  }

  // ------------------------------------------------------- query list --
  // query_me.txt (shared with Goon Cleanup and Goon UI; the backend knows where it is):
  //   # 60 - performer find scenes           <- the user's KEY lines name the identifiers
  //   performer | Jane Doe | 60 - 62         <- TYPE | SEARCH TEXT | IDENTIFIERS
  //   performer | Mary Major                 <- no identifier = the lowest of its type
  const LOWEST_ID = { performer: 60, studio: 70, scene: 80 };
  const ID_NAMES = { 60: "find scenes", 61: "find new scenes", 62: "update performer card",
    70: "find scenes", 71: "find new scenes", 72: "update studio card", 80: "scene lookup" };
  function parseQuery(text) {
    const cats = new Map();
    const keys = {};
    String(text || "").split("\n").forEach((raw, line) => {
      const l = raw.trim();
      if (!l) return;
      if (l.startsWith("#")) {
        const m = /^#+\s*(\d+)\s*[-:=]\s*(.+)$/.exec(l);
        if (m && !keys[m[1]]) keys[m[1]] = m[2].trim();
        return;
      }
      const parts = l.split("|").map((x) => x.trim());
      if (parts.length < 2) return;
      const type = parts[0].toLowerCase() || "(no type)";
      let ids = parts.length > 2 ? [...new Set((parts[2].match(/\d+/g) || []).map(Number))].sort((x, y) => x - y) : [];
      if (!ids.length) ids = LOWEST_ID[type] != null ? [LOWEST_ID[type]] : [0];
      if (!cats.has(type)) cats.set(type, []);
      cats.get(type).push({ line, type, text: parts[1], ids });
    });
    const byName = (x, y) => x.localeCompare(y, undefined, { sensitivity: "base" });
    const idName = (type, id) => !id ? "no identifier"
      : (keys[id] || ID_NAMES[id]) ? `${id} - ${keys[id] || ID_NAMES[id]}` : String(id);   // a number nobody names: just the number
    const list = [...cats.entries()].sort((x, y) => byName(x[0], y[0])).map(([type, items]) => {
      items.sort((x, y) => byName(x.text, y.text));
      const ids = [...new Set(items.flatMap((it) => it.ids))].sort((x, y) => x - y);
      return { type, count: items.length,
        subs: ids.map((id) => ({ id, name: idName(type, id), items: items.filter((it) => it.ids.includes(id)).map((it) => ({ ...it, id })) })) };
    });
    return { cats: list, count: list.reduce((n, c) => n + c.count, 0) };
  }

  // A dropdown: categories first (click to open), then the lines inside them.
  //   pick mode: click a line -> onPick(item)
  //   edit mode: tickbox per line + click the text -> onPick(item) (jump to it); footer = onDelete
  function QueryDropdown({ parsed, label, edit, checked, setChecked, onPick, onDelete, onRemoveItem, onOpen, disabled }) {
    const [open, setOpen] = useState(false);
    const [openCats, setOpenCats] = useState({});
    const [filter, setFilter] = useState("");
    const ref = useRef(null);
    useEffect(() => {
      if (!open) return undefined;
      const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
      document.addEventListener("mousedown", close);
      return () => document.removeEventListener("mousedown", close);
    }, [open]);

    const f = filter.trim().toLowerCase();
    const match = (it) => !f || it.text.toLowerCase().includes(f);
    const nChecked = checked ? Object.values(checked).filter(Boolean).length : 0;

    return h("div", { className: "sb-qdd", ref },
      h("button", { type: "button", className: "btn btn-secondary btn-sm w-100 sb-qdd-btn", disabled,
        onClick: () => { if (!open && onOpen) onOpen(); setOpen(!open); } },
        h("span", null, label), h("span", null, open ? "▴" : "▾")),
      open ? h("div", { className: "sb-qdd-pop" },
        h("input", { className: "form-control form-control-sm", value: filter, autoFocus: true,
          placeholder: "filter...", onChange: (e) => setFilter(e.target.value) }),
        h("div", { className: "sb-qdd-list" },
          parsed.cats.length ? parsed.cats.map((c) => {
            const subs = c.subs.map((sb) => ({ ...sb, items: sb.items.filter(match) })).filter((sb) => sb.items.length);
            if (!subs.length) return null;
            const isOpen = !!f || !!openCats[c.type];
            const all = subs.flatMap((sb) => sb.items);
            const nLines = new Set(all.map((it) => it.line)).size;
            const tickAll = (items, on) => {
              const next = { ...checked };
              items.forEach((it) => { next[it.line] = on; });
              setChecked(next);
            };
            return h("div", { key: c.type, className: "sb-qdd-cat" },
              h("div", { className: "sb-qdd-cat-line" },
                edit ? h("input", { type: "checkbox", checked: all.every((it) => checked[it.line]), title: "Tick all in " + c.type,
                  onChange: (e) => tickAll(all, e.target.checked) }) : null,
                h("button", { type: "button", className: "sb-qdd-cat-btn",
                  onClick: () => setOpenCats({ ...openCats, [c.type]: !openCats[c.type] }) },
                  h("span", null, (isOpen ? "\u25be " : "\u25b8 ") + c.type),
                  h("span", { className: "sb-opt-count" }, nLines))),
              isOpen ? subs.map((sb) => {
                const sk = c.type + "#" + sb.id;
                const subOpen = !!f || !!openCats[sk];
                return h("div", { key: sk, className: "sb-qdd-sub" },
                  h("div", { className: "sb-qdd-cat-line" },
                    edit ? h("input", { type: "checkbox", checked: sb.items.every((it) => checked[it.line]), title: "Tick all in " + sb.name,
                      onChange: (e) => tickAll(sb.items, e.target.checked) }) : null,
                    h("button", { type: "button", className: "sb-qdd-cat-btn sb-qdd-sub-btn",
                      onClick: () => setOpenCats({ ...openCats, [sk]: !openCats[sk] }) },
                      h("span", null, (subOpen ? "\u25be " : "\u25b8 ") + sb.name),
                      h("span", { className: "sb-opt-count" }, sb.items.length))),
                  subOpen ? sb.items.map((it) => h("div", { key: it.line, className: "sb-qdd-item" },
                    edit ? h("input", { type: "checkbox", checked: !!checked[it.line],
                      onChange: (e) => setChecked({ ...checked, [it.line]: e.target.checked }) }) : null,
                    h("button", { type: "button", className: "sb-qdd-pick", title: edit ? `line ${it.line + 1}` : "Put in the search box",
                      onClick: () => { onPick(it); if (!edit) setOpen(false); } },
                      h("div", null, it.text || "(empty)")),
                    !edit && onRemoveItem ? h("button", { type: "button", className: "sb-qdd-x",
                      title: it.id ? `Take ${it.id} off this line (the line goes when nothing is left)` : "Delete this line",
                      onClick: () => onRemoveItem(it) }, "\u00d7") : null)) : null);
              }) : null);
          }).concat(parsed.cats.some((c) => c.subs.some((sb) => sb.items.some(match))) ? [] : [h("div", { key: "none", className: "sb-hint p-2" }, "No matches.")])
            : h("div", { className: "sb-hint p-2" }, "query_me.txt has no search lines yet.")),
        edit ? h("div", { className: "sb-qdd-foot" },
          h("button", { type: "button", className: "btn btn-danger btn-sm", disabled: !nChecked,
            onClick: () => { onDelete(); } }, `Delete ticked (${nChecked})`),
          nChecked ? h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setChecked({}) }, "Untick all") : null)
          : null)
        : null);
  }


  // ------------------------------------------------------------ options --

  // One site row: Login button red (not set) / blue (set); the form pops out under it.
  function SiteLoginRow({ site, proxy, onProxy, onSave, onDelete }) {
    const [open, setOpen] = useState(false);
    const [px, setPx] = useState(proxy || "");
    useEffect(() => { setPx(proxy || ""); }, [proxy]);
    const [user, setUser] = useState(site.login.username || "");
    const [pw, setPw] = useState("");
    const [busy, setBusy] = useState(false);
    const isSet = site.login.set;
    async function run(fn) {
      setBusy(true);
      try { await fn(); setOpen(false); setPw(""); } catch (e) { /* shown by the panel */ }
      setBusy(false);
    }
    return h("div", { className: "sb-opt-site" },
      h("div", { className: "sb-opt-siterow" },
        h("span", { className: "sb-opt-sitename" }, site.name),
        site.needs_login || isSet
          ? h("button", { type: "button", className: "btn btn-sm " + (isSet ? "btn-primary" : "btn-danger"),
              title: isSet ? "Login saved - click to change or delete" : "No login yet - click to enter it",
              onClick: () => { setUser(site.login.username || ""); setPw(""); setOpen(!open); } },
              isSet ? `Login: ${site.login.username}` : "Login not set")
          : h("small", { className: "sb-hint m-0" }, "No login needed")),
      h("div", { className: "sb-opt-proxy" },
        h("input", { className: "form-control form-control-sm", value: px, autoComplete: "off",
          placeholder: "Proxy (optional), e.g. http://gluetun:8888",
          title: "This site's pages, previews and downloads go through this proxy - e.g. a VPN container next to Stash. Blank = direct.",
          onChange: (e) => setPx(e.target.value),
          onBlur: () => { if (px.trim() !== (proxy || "")) onProxy(site.id, px.trim()); },
          onKeyDown: (e) => { if (e.key === "Enter") e.target.blur(); } })),
      open ? h("div", { className: "sb-opt-login" },
        h("input", { className: "form-control form-control-sm", placeholder: "Username", value: user, autoComplete: "off",
          onChange: (e) => setUser(e.target.value) }),
        h("input", { className: "form-control form-control-sm", type: "password", autoComplete: "new-password",
          placeholder: isSet ? "Password (saved - type to change)" : "Password", value: pw,
          onChange: (e) => setPw(e.target.value),
          onKeyDown: (e) => { if (e.key === "Enter") run(() => onSave(site.id, user, pw)); } }),
        h("div", { className: "sb-row" },
          h("button", { type: "button", className: "btn btn-primary btn-sm", disabled: busy || !user.trim() || (!isSet && !pw),
            onClick: () => run(() => onSave(site.id, user, pw)) }, busy ? "Saving..." : "Save"),
          isSet ? h("button", { type: "button", className: "btn btn-outline-danger btn-sm", disabled: busy,
            onClick: () => run(() => onDelete(site.id)) }, "Delete") : null,
          h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setOpen(false) }, "Cancel")))
        : null);
  }

  function VpnSettings({ options, saveValues, onChange, onError, onMessage }) {
    const [url, setUrl] = useState(options.vpnUrl || "");
    const [px, setPx] = useState(options.vpnProxy || "");
    const [key, setKey] = useState("");
    useEffect(() => { setUrl(options.vpnUrl || ""); setPx(options.vpnProxy || ""); }, [options.vpnUrl, options.vpnProxy]);
    async function saveKey(k) {
      try {
        onChange(await op({ mode: "vpn_key_save", key: k }));
        setKey(""); onError(null); onMessage(k ? "VPN API key saved." : "VPN API key deleted.");
      } catch (e) { onError("Could not save the key: " + e.message); }
    }
    const field = (val, set, saved, name, ph, re) => h("input", { className: "form-control form-control-sm", value: val, autoComplete: "off",
      placeholder: ph, onChange: (e) => set(e.target.value),
      onBlur: () => {
        const v = val.trim();
        if (v === (saved || "")) return;
        if (v && !re.test(v)) { onError("That doesn't look like an address, e.g. http://host:port"); return; }
        saveValues({ [name]: v }, name === "vpnUrl" ? "VPN control address" : "VPN proxy");
      },
      onKeyDown: (e) => { if (e.key === "Enter") e.target.blur(); } });
    return [
      h("h6", { key: "vh", className: "mt-4" }, "VPN"),
      h("small", { key: "vx", className: "sb-hint" }, "For a gluetun container next to Stash. Fill these in and a VPN button shows at the " +
        "bottom of the Browser sidebar: on = every site goes through the VPN proxy (a site's own Proxy above still wins), " +
        "off = sites go direct and the VPN is stopped. New server = reconnect to another random server."),
      h("div", { key: "vf", className: "sb-opt-form" },
        h("label", null, "Control address"),
        field(url, setUrl, options.vpnUrl, "vpnUrl", "e.g. http://gluetun:8000", /^https?:\/\/\S+$/),
        h("label", null, "API key"),
        h("div", { className: "sb-row" },
          h("input", { className: "form-control form-control-sm", type: "password", autoComplete: "new-password", value: key,
            placeholder: options.vpnKeySet ? "Saved - type to change" : "X-API-Key of the control server (blank = none)",
            onChange: (e) => setKey(e.target.value), onKeyDown: (e) => { if (e.key === "Enter" && key.trim()) saveKey(key.trim()); } }),
          key.trim() ? h("button", { type: "button", className: "btn btn-primary btn-sm sb-opt-fit", onClick: () => saveKey(key.trim()) }, "Save") : null,
          options.vpnKeySet && !key ? h("button", { type: "button", className: "btn btn-outline-danger btn-sm sb-opt-fit", onClick: () => saveKey("") }, "Delete") : null),
        h("label", null, "Proxy"),
        field(px, setPx, options.vpnProxy, "vpnProxy", "e.g. http://gluetun:8888", /^(https?|socks5h?):\/\/\S+$/),
        h("span"), h("small", { className: "sb-hint m-0" }, "The key is kept in the hidden logins file and never sent back to this page.")),
    ];
  }

  const OPTION_TABS = [["general", "General"], ["sites", "Sites"]];

  function OptionsPanel({ options, tagIndex, onTagCreated, onChange, onClose, onError, onMessage }) {
    const otags = options.orientationTags || {};
    const [tab, setTabState] = useState(() => {
      const t = load("goon-browser-options-tab", "general");
      return OPTION_TABS.some(([id]) => id === t) ? t : "general";
    });
    const setTab = (t) => { setTabState(t); save("goon-browser-options-tab", t); };
    const [folder, setFolder] = useState(options.downloadFolder || "");
    const [conc, setConc] = useState(String(options.detailsConcurrency || 4));
    useEffect(() => { setFolder(options.downloadFolder || ""); setConc(String(options.detailsConcurrency || 4)); },
      [options.downloadFolder, options.detailsConcurrency]);

    async function saveValues(values, what) {
      try {
        onChange(await op({ mode: "options_save", values: JSON.stringify(values) }));
        onError(null);
        if (what) onMessage(what + " saved.");
      } catch (e) { onError("Could not save: " + e.message); }
    }
    const saveOrient = (k, list) => saveValues({ orientationTags: { ...otags, [k]: list } });
    async function newOrientTag(k, name) {
      try {
        const n = await createInStash("tag", name);
        onTagCreated && onTagCreated();
        saveOrient(k, (otags[k] || []).concat([n]));
      } catch (e) { onError("Could not create the tag: " + e.message); }
    }
    async function saveLogin(site, username, password) {
      try {
        onChange(await op({ mode: "login_save", site, username, password }));
        onError(null); onMessage("Login saved.");
      } catch (e) { onError("Could not save the login: " + e.message); throw e; }
    }
    async function deleteLogin(site) {
      try {
        onChange(await op({ mode: "login_delete", site }));
        onError(null); onMessage("Login deleted.");
      } catch (e) { onError("Could not delete the login: " + e.message); throw e; }
    }

    const needLogin = (options.sites || []).some((x) => x.needs_login && !x.login.set);
    return h("div", { className: "sb-editor sb-options" },
      h("div", { className: "sb-opt-head" },
        h("h5", { className: "m-0" }, "Options"),
        onClose ? h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: onClose }, "Close") : null),
      h("div", { className: "sb-tabs" }, OPTION_TABS.map(([id, label]) =>
        h("button", { key: id, type: "button", className: "sb-tab" + (tab === id ? " sb-tab-on" : ""), onClick: () => setTab(id) },
          label, id === "sites" && needLogin ? h("span", { className: "sb-tab-dot", title: "A site needs a login" }) : null))),

      tab === "general" ? [
      h("h6", { key: "dh", className: "mt-3" }, "Downloads"),
      h("div", { key: "df", className: "sb-opt-form" },
        h("label", null, "Quality"),
        h("select", { className: "form-control form-control-sm", value: options.downloadQuality,
          onChange: (e) => saveValues({ downloadQuality: e.target.value }, "Quality") },
          (options.qualities || ["best"]).map((q) => h("option", { key: q, value: q }, q === "best" ? "Best available" : "Up to " + q))),
        h("label", null, "Download folder"),
        h("div", { className: "sb-row" },
          h("input", { className: "form-control form-control-sm", value: folder, onChange: (e) => setFolder(e.target.value),
            onKeyDown: (e) => { if (e.key === "Enter") saveValues({ downloadFolder: folder }, "Download folder"); } }),
          folder !== options.downloadFolder ? h("button", { type: "button", className: "btn btn-primary btn-sm sb-opt-fit",
            onClick: () => saveValues({ downloadFolder: folder }, "Download folder") }, "Save") : null),
        h("span"), h("small", { className: "sb-hint m-0" }, "Must be inside a Stash library path."),
        h("label", null, "Details loaded at once"),
        h("input", { className: "form-control form-control-sm sb-opt-num", type: "number", min: 1, max: 10, value: conc,
          onChange: (e) => setConc(e.target.value),
          onBlur: () => { if (conc !== String(options.detailsConcurrency)) saveValues({ detailsConcurrency: conc }, "Details loaded at once"); } }),
        h("label", null, "Mark as organized"),
        h("label", { className: "sb-opt-check" },
          h("input", { type: "checkbox", checked: !!options.markOrganized,
            onChange: (e) => saveValues({ markOrganized: e.target.checked }, "Mark as organized") }),
          " Downloaded scenes are marked organized"),
        h("label", null, "Rename on download"),
        h("label", { className: "sb-opt-check" },
          h("input", { type: "checkbox", checked: !!options.renameOnDownload,
            onChange: (e) => saveValues({ renameOnDownload: e.target.checked }, "Rename on download") }),
          " Move and rename with Goon Cleanup's Files settings"),
        h("span"), h("small", { className: "sb-hint m-0" },
          "Folder and file name come from Cleanup's \u2699 > Files patterns. Needs Goon Cleanup; a rename can be undone in Cleanup's Files.")),

      h("h6", { key: "oh", className: "mt-4" }, "Orientation boxes"),
      h("small", { key: "ox", className: "sb-hint" }, "Tick boxes in the Browser's \"Every download\" section: a ticked box adds " +
        "its tags to every video you download. A box with no tags isn't shown."),
      h("div", { key: "of", className: "sb-opt-form" },
        h("label", null, "Tags from"),
        h("select", { className: "form-control form-control-sm", value: options.orientationSource || "tags",
          onChange: (e) => saveValues({ orientationSource: e.target.value }, "Orientation boxes") },
          h("option", { value: "tags" }, "My own choice (below)"),
          h("option", { value: "goon-ui" }, "Goon UI's orientation presets")),
        (options.orientationSource === "goon-ui")
          ? [h("span", { key: "gs" }), h("small", { key: "gh", className: "sb-hint m-0" },
            "Uses the Straight / Gay / Trans tags set in Stash Settings > Goon UI. Needs Goon UI installed.")]
          : ORIENTS.map(([k, label]) => [
            h("label", { key: k + "l" }, label),
            h("div", { key: k + "f" },
              h(PickChips, { items: (otags[k] || []).map((n) => ({ name: n, mode: "" })),
                onRemove: (it) => saveOrient(k, withoutName(otags[k] || [], it.name)) }),
              h(NamePicker, { index: tagIndex, placeholder: (otags[k] || []).length ? "add another tag" : "blank = no " + label + " box",
                have: otags[k] || [], onPick: (n) => { if (!hasName(otags[k] || [], n)) saveOrient(k, (otags[k] || []).concat([n])); },
                onNew: (n) => newOrientTag(k, n), newLabel: "Add new tag to Stash" }))])),
      ] : null,

      tab === "sites" ? [
      h("small", { key: "sx", className: "sb-hint mt-3" }, "Red = this site needs a login and none is saved. Blue = login saved. " +
        "Logins are kept in a hidden file on the server; the password is never shown or sent back to this page."),
      (options.sites || []).map((s) => h(SiteLoginRow, { key: s.id + (s.login.set ? "1" : "0") + s.login.username, site: s,
        proxy: (options.proxies || {})[s.id] || "",
        onProxy: (id, v) => {
          if (v && !/^(https?|socks5h?):\/\/\S+$/.test(v)) { onError("A proxy must look like http://host:port or socks5://host:port"); return; }
          const next = { ...(options.proxies || {}) };
          if (v) next[id] = v; else delete next[id];
          saveValues({ proxies: next }, s.name + " proxy");
        },
        onSave: saveLogin, onDelete: deleteLogin })),
      h(VpnSettings, { key: "vpn", options, saveValues, onChange, onError, onMessage }),
      ] : null);
  }

  // The sidebar's VPN switch: gluetun's control server (Settings > Sites > VPN). While on, every
  // site without its own proxy goes through the VPN proxy.
  function VpnButton({ options }) {
    const [st, setSt] = useState(null);
    const [busy, setBusy] = useState("");
    const [err, setErr] = useState("");
    const url = options.vpnUrl || "";
    useEffect(() => {
      if (!url) return;
      op({ mode: "vpn_status" }).then((r) => { setSt(r); setErr(""); }).catch((e) => setErr(e.message));
    }, [url, options.vpnOn]);
    if (!url) return null;
    async function run(action, label) {
      setBusy(label); setErr("");
      try { setSt(await op({ mode: "vpn_set", action })); } catch (e) { setErr(e.message); }
      setBusy("");
    }
    const running = st && st.status === "running";
    const on = st && st.on;
    let text = "VPN ...", cls = "btn-secondary", tip = "";
    if (busy) text = busy;
    else if (st && on && running) {
      text = "VPN on" + (st.city ? " \u00b7 " + st.city : "");
      cls = "btn-success";
      tip = (st.ip ? st.ip + " " : "") + (st.country || "") + " - click to turn the VPN off (sites go direct)";
    } else if (st && on) { text = "VPN down (" + (st.status || "?") + ")"; cls = "btn-danger"; tip = "Sites are blocked until it reconnects - click to turn it off, or New server"; }
    else if (st) { text = "VPN off"; cls = "btn-outline-secondary"; tip = "Sites go direct - click to turn the VPN on for every site"; }
    if (st && !st.proxy) tip = "No VPN proxy set in Settings > Goon Browser > Sites > VPN, so sites still go direct. " + tip;
    return h("div", { className: "sb-vpn" },
      h("div", { className: "sb-row" },
        h("button", { type: "button", className: "btn btn-sm " + cls, disabled: !!busy || (!st && !err), title: tip,
          onClick: () => run(on ? "off" : "on", on ? "Turning off..." : "Connecting...") }, text),
        on ? h("button", { type: "button", className: "btn btn-sm btn-secondary sb-opt-fit", disabled: !!busy,
          title: "Disconnect and connect again to a new random server",
          onClick: () => run("swap", "New server...") }, "New server") : null),
      err ? h("small", { className: "sb-hint text-danger" }, err) : null);
  }

  // ------------------------------------------------------------- page --

  function SiteBrowserPage() {
    // browser tab title "Stash - Browser" while this page is open (Stash may set its own: put ours back)
    useEffect(() => {
      const want = "Stash - Browser";
      const before = document.title;
      const fix = () => { if (document.title !== want) document.title = want; };
      fix();
      const el = document.querySelector("title");
      const mo = el ? new MutationObserver(fix) : null;
      if (mo) mo.observe(el, { childList: true, characterData: true, subtree: true });
      return () => { if (mo) mo.disconnect(); if (document.title === want) document.title = before; };
    }, []);
    // The sidebar starts from "Set as default" (options.searchDefaults), else empty.
    const [sites, setSites] = useState([]);
    const [options, setOptions] = useState({ detailsConcurrency: 4, sites: [], orientationTags: {} });   // all settings
    const [optionsLoaded, setOptionsLoaded] = useState(false);
    const [site, setSite] = useState("");
    const [keywords, setKeywords] = useState(() => { try { return new URLSearchParams(window.location.search).get("q") || ""; } catch (e) { return ""; } });
    const keywordsRef = useRef(keywords);
    keywordsRef.current = keywords;
    const [incTags, setIncTags] = useState([]);       // search: with these tags (+)
    const [excTags, setExcTags] = useState([]);       // search: without these tags (-)
    const [incPerf, setIncPerf] = useState([]);
    const [excPerf, setExcPerf] = useState([]);
    const [tagMode, setTagMode] = useState("+");
    const [perfMode, setPerfMode] = useState("+");
    const [sort, setSort] = useState("");
    const [minLen, setMinLen] = useState("");
    const [maxLen, setMaxLen] = useState("");
    // "Every download": orientation boxes, tags and performers added to every download
    const [everyOrient, setEveryOrient] = useState({});
    const [everyTags, setEveryTags] = useState([]);
    const [everyPerf, setEveryPerf] = useState([]);
    const [everyStudio, setEveryStudio] = useState("");   // one studio for every download
    const [studioIndex, setStudioIndex] = useState(null);
    const [guOrient, setGuOrient] = useState(null);   // Goon UI's orientation presets (names)
    const [pasteUrl, setPasteUrl] = useState("");
    const [cards, setCards] = useState([]);
    const [page, setPage] = useState(1);
    const [hasMore, setHasMore] = useState(false);
    const [busy, setBusy] = useState(false);
    const [notes, setNotes] = useState([]);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState(null);
    const [rules, setRules] = useState(parseRules(null));
    const [editor, setEditor] = useState(null);   // null = closed, else the text being edited
    const [query, setQuery] = useState({ text: "", stamp: "", path: "", exists: false });   // query_me.txt
    const [picked, setPicked] = useState(null);       // the query-list line being searched     // null = closed, else what the editor opened with
    const queryParsed = React.useMemo(() => parseQuery(query.text), [query.text]);
    const queriedPerformers = React.useMemo(() => {
      const c = queryParsed.cats.find((x) => x.type === "performer");
      const sb = c && c.subs.find((x) => x.id === LOWEST_ID.performer);
      return new Set(sb ? sb.items.map((it) => it.text.toLowerCase()) : []);
    }, [queryParsed]);
    // Query toggle on a performer chip: add / take off the lowest identifier (60) of "performer | Name"
    async function setQueried(type, text, on) {
      try {
        setQuery(await op({ mode: "query_me_set", type, text, on: on ? "true" : "false" }));
        setMessage(on ? `"${text}" added to the query list.` : `"${text}" taken off the query list.`);
      } catch (e) { setError("Could not change the query list: " + e.message); }
    }
    const [tagIndex, setTagIndex] = useState(null);   // your Stash tag names/aliases
    const [perfIndex, setPerfIndex] = useState(null); // your Stash performer names/aliases
    const [panel, setPanel] = useState(null);         // {url, kind} of the open "New" panel
    const indexRef = useRef({});
    indexRef.current = { rules, tagIndex, perfIndex };

    const refreshIndex = useCallback(() => {
      loadIndex("tag").then(setTagIndex).catch((e) => setError("Could not load your Stash tags: " + e.message));
      loadIndex("performer").then(setPerfIndex).catch((e) => setError("Could not load your Stash performers: " + e.message));
      loadIndex("studio").then(setStudioIndex).catch((e) => setError("Could not load your Stash studios: " + e.message));
    }, []);

    const generation = useRef(0);
    const queue = useRef([]);
    const running = useRef(0);
    const cardsRef = useRef(cards);
    cardsRef.current = cards;

    // "All sites": every site at once; sorts = the ones every site has (by label)
    const allInfo = React.useMemo(() => {
      if (!sites.length) return null;
      const labels = (sites[0].sorts || []).map((x) => x.label).filter((l) => sites.every((st) => (st.sorts || []).some((x) => x.label === l)));
      return { id: ALL, name: "All sites", search_fields: [...new Set(sites.flatMap((st) => st.search_fields || []))],
        sorts: labels.map((l) => ({ value: l, label: l })) };
    }, [sites]);
    const siteInfo = site === ALL ? allInfo : sites.find((s) => s.id === site);

    // tags / performers the search should leave out, by their Stash name (aliases count)
    const canon = (idx, n) => ((idx && idx.get(String(n).toLowerCase())) || String(n)).toLowerCase();
    const excSets = React.useMemo(() => ({
      tag: new Set(excTags.map((n) => canon(tagIndex, n))),
      perf: new Set(excPerf.map((n) => canon(perfIndex, n))),
    }), [excTags, excPerf, tagIndex, perfIndex]);

    // length filter (minutes; blank = no limit; unknown length always shown) + "without" tags/performers
    const fits = useCallback((c) => {
      if (c.details === "done" && (excSets.tag.size || excSets.perf.size)) {
        if ((c.srcTags || []).concat(c.tagAdded || []).some((n) => excSets.tag.has(canon(tagIndex, n)))) return false;
        if ((c.srcPerformers || []).concat(c.perfAdded || []).some((n) => excSets.perf.has(canon(perfIndex, n)))) return false;
      }
      if (!c.duration) return true;
      const min = parseFloat(minLen), max = parseFloat(maxLen);
      if (!isNaN(min) && c.duration < min * 60) return false;
      if (!isNaN(max) && c.duration > max * 60) return false;
      return true;
    }, [minLen, maxLen, excSets, tagIndex, perfIndex]);
    const fitsRef = useRef(fits);
    const sitesRef = useRef(sites);
    sitesRef.current = sites;
    fitsRef.current = fits;

    // first load: sites + settings
    useEffect(() => {
      op({ mode: "sites" }).then((r) => {
        const list = (r && r.sites) || [];
        setSites(list);
        if (list.length && !list.some((s) => s.id === site)) setSite(list[0].id);
      }).catch((e) => setError("Could not list sites: " + e.message));
      op({ mode: "options" }).then((o) => { if (o) setOptions(o); }).catch(() => {}).finally(() => setOptionsLoaded(true));
      op({ mode: "tag_rules" }).then((r) => setRules(parseRules(r))).catch(() => {});
      loadQuery().catch(() => {});
      refreshIndex();
    }, []);

    // the saved default (Set as default), once sites and options are known
    const defaultsDone = useRef(false);
    useEffect(() => {
      if (defaultsDone.current || !optionsLoaded || !sites.length) return;
      defaultsDone.current = true;
      const d = options.searchDefaults || {};
      const okSite = d.site === ALL || sites.some((s) => s.id === d.site);
      setSite(okSite ? d.site : (sites.some((s) => s.id === site) ? site : sites[0].id));
      const list = (x) => (Array.isArray(x) ? x.map(String) : []);
      setKeywords(keywordsRef.current.trim() ? keywordsRef.current : (d.keywords || "")); setSort(d.sort || "");
      setMinLen(d.minLen || ""); setMaxLen(d.maxLen || "");
      setIncTags(list(d.incTags)); setExcTags(list(d.excTags)); setIncPerf(list(d.incPerf)); setExcPerf(list(d.excPerf));
      setTagMode(d.tagMode === "-" ? "-" : "+"); setPerfMode(d.perfMode === "-" ? "-" : "+");
      const ev = d.every || {};
      setEveryOrient(ev.orient && typeof ev.orient === "object" ? ev.orient : {});
      setEveryTags(list(ev.tags)); setEveryPerf(list(ev.performers)); setEveryStudio(String(ev.studio || ""));
      autoSearch.current = true;
    }, [optionsLoaded, sites]);

    // on opening: run the default search once - with no keywords that is the site's own
    // homepage list (videos that change daily), for sites that have one
    const autoSearch = useRef(false);
    useEffect(() => {
      if (!autoSearch.current || !siteInfo) return;
      autoSearch.current = false;
      doSearch(1);
    }, [site, siteInfo]);

    async function saveDefaults() {
      const d = { site, keywords, sort, minLen, maxLen, incTags, excTags, incPerf, excPerf, tagMode, perfMode,
        every: { orient: everyOrient, tags: everyTags, performers: everyPerf, studio: everyStudio } };
      try {
        setOptions(await op({ mode: "options_save", values: JSON.stringify({ searchDefaults: d }) }));
        setMessage("Saved as the default: the Browser now opens with these search and download settings.");
      } catch (e) { setError("Could not save the default: " + e.message); }
    }

    // Goon UI's orientation presets, when Settings say to use them
    useEffect(() => {
      if (options.orientationSource !== "goon-ui" || !tagIndex) { setGuOrient(null); return; }
      goonUiOrientation(tagIndex).then(setGuOrient)
        .catch((e) => { setGuOrient({}); setError("Could not read Goon UI's orientation presets (is Goon UI installed?): " + e.message); });
    }, [options.orientationSource, tagIndex]);
    const orientTags = options.orientationSource === "goon-ui" ? (guOrient || {}) : (options.orientationTags || {});
    const orientBoxes = ORIENTS.filter(([k]) => (orientTags[k] || []).length);

    // a skip added from the "New" panel (Exclude always)
    async function addRule(kind, tag) {
      setError(null);
      try {
        const rs = parseRules(await op({ mode: "tag_rule_add", kind, tag }));
        setRules(rs);
        const what = kind === "pskip" ? "performer" : "tag";
        setMessage(`${what} "${tag}" will never be used (added to the skip list).`);
      } catch (e) {
        setError("Could not save the tag rule: " + e.message);
      }
    }

    const loadQuery = useCallback(() => op({ mode: "query_me" }).then((r) => { setQuery(r); return r; }), []);

    // × on a line in the pull-down: take off the identifier it's listed under (whole line if none)
    async function removeQueryItem(it) {
      try {
        setQuery(await op({ mode: "query_me_remove", type: it.type, text: it.text, id: String(it.id || 0) }));
        setMessage(it.id ? `Took ${it.id} off "${it.text}" in the query list.` : `Removed "${it.text}" from the query list.`);
        if (picked && picked.line === it.line) setPicked(null);
      } catch (e) { setError("Could not remove it: " + e.message); }
    }

    // "Add search to query list": the Keywords box as "browser | keywords"
    async function addSearchToQuery() {
      const text = keywords.trim();
      if (!text) return;
      try {
        setQuery(await op({ mode: "query_me_set", type: "browser", text, on: "true" }));
        setMessage(`Added "browser | ${text}" to the query list.`);
      } catch (e) { setError("Could not add it to the query list: " + e.message); }
    }

    // a line picked under the Search button -> its search text goes into the search box
    function pickQuery(it) {
      setPicked(it);
      setKeywords(it.text);
    }

    async function openEditor() {
      try {
        const r = await op({ mode: "tag_rules" });
        setRules(parseRules(r));
        setEditor(r.text);
      } catch (e) { setError("Could not read tag rules: " + e.message); }
    }

    async function saveEditor() {
      try {
        const rs = parseRules(await op({ mode: "tag_rules_save", text: editor }));
        setRules(rs);
        setEditor(null);
        setMessage("Tag rules saved.");
      } catch (e) { setError("Could not save tag rules: " + e.message); }
    }

    // default sort when the site changes
    useEffect(() => {
      if (siteInfo && siteInfo.sorts.length && !siteInfo.sorts.some((s) => s.value === sort)) setSort(siteInfo.sorts[0].value);
    }, [siteInfo]);

    const updateCard = useCallback((url, patch) => {
      setCards((cs) => cs.map((c) => (c.url === url ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) } : c)));
    }, []);

    // --- background details loading ---
    const pump = useCallback(() => {
      const gen = generation.current;
      const limit = Math.max(1, Math.min(10, Number(options.detailsConcurrency) || 4));
      // a site may ask for fewer at once (INFO details_limit - pornzog blocks bursts)
      const siteLimit = (id) => ((sitesRef.current || []).find((x) => x.id === id) || {}).details_limit || 10;
      while (running.current < limit) {
        const i = queue.current.findIndex((c) => fitsRef.current(c) && running.current < siteLimit(c.site));  // hidden cards wait
        if (i < 0) break;
        const card = queue.current.splice(i, 1)[0];
        running.current++;
        updateCard(card.url, { details: "loading" });
        Promise.all([
          op({ mode: "details", url: card.url, site: card.site || "" }),
          sceneForUrl(card.url, card.key).catch(() => null),
        ]).then(([d, sceneId]) => {
          if (gen !== generation.current) return;
          updateCard(card.url, (c) => ({
            details: "done",
            title: c.title || d.title || "",
            srcPerformers: d.performers || [],
            srcTags: (d.tags || []).concat(d.suggested_tags || []),   // all site tags, keywords too
            description: d.description || "",
            date: d.date || null,
            extra: { ...(c.extra || {}), ...(d.extra || {}) },
            // hover preview / thumbnail only known from the video page on some sites (pornzog)
            preview_video: c.preview_video || d.preview_video || null,
            preview_frames: (c.preview_frames && c.preview_frames.length) ? c.preview_frames : (d.preview_frames || []),
            thumbnail: c.thumbnail || d.thumbnail || null,
            inLibrary: sceneId,
          }));
        }).catch((e) => {
          if (gen !== generation.current) return;
          updateCard(card.url, { details: "error", detailsError: e.message });
        }).finally(() => {
          running.current--;          // counted for old searches too (they still use a connection)
          pump();
        });
      }
    }, [options.detailsConcurrency, updateCard]);

    // widening the length range lets waiting cards load
    useEffect(() => { pump(); }, [minLen, maxLen]);

    function enqueue(newCards) {
      queue.current.push(...newCards);
      pump();
    }

    // --- search ---
    const siteMore = useRef({});   // site id -> has more pages
    // exactly one Every-download orientation box ticked -> sites with sections (xvideos) search that section
    function searchOrientation() {
      const on = orientBoxes.filter(([k]) => everyOrient[k]).map(([k]) => k);
      return on.length === 1 ? on[0] : "";
    }

    // the card's Similar button: the videos its site lists as related, in place of the results
    async function doSimilar(card) {
      setBusy(true); setError(null); setMessage(null);
      generation.current++;
      queue.current = [];
      siteMore.current = {};
      try {
        const r = await op({ mode: "similar", url: card.url, site: card.site || "" });
        const fresh = (r.results || []).map((x) => newCard(x, card.site || ""));
        setCards(fresh);
        setNotes(r.notes || []);
        setHasMore(false);
        setPage(1);
        setMessage(fresh.length ? `Similar to "${card.title}" (${fresh.length})` : `No similar videos found for "${card.title}".`);
        enqueue(fresh);
        window.scrollTo(0, 0);
      } catch (e) {
        setError("Similar: " + e.message);
      } finally {
        setBusy(false);
      }
    }

    async function doSearch(nextPage) {
      if (!site || !siteInfo) return;
      const p = nextPage || 1;
      setBusy(true); setError(null); setMessage(null);
      if (p === 1) {
        generation.current++;
        queue.current = [];          // details still loading for the old search keep counting
        siteMore.current = {};       // in running.current, so a new search never piles on top
        setCards([]);
      }
      const targets = (site === ALL ? sites : [siteInfo]).filter((st) => p === 1 || siteMore.current[st.id]);
      const argsFor = (st) => {
        const f = st.search_fields || ["keywords"];
        const extra = (f.includes("performers") ? [] : incPerf).concat(f.includes("tags") ? [] : incTags);
        const sortValue = site === ALL ? ((st.sorts || []).find((x) => x.label === sort) || (st.sorts || [])[0] || {}).value : sort;
        return { mode: "search", site: st.id, keywords: [keywords.trim()].concat(extra).filter(Boolean).join(" "),
          performers: f.includes("performers") ? incPerf.join(", ") : "", tags: f.includes("tags") ? incTags.join(", ") : "",
          sort: sortValue || "", page: p, orientation: searchOrientation() };
      };
      try {
        const settled = await Promise.allSettled(targets.map((st) => op(argsFor(st))));
        const lists = [], allNotes = [], errs = [];
        settled.forEach((res, i) => {
          const st = targets[i];
          const tag = site === ALL ? st.name + ": " : "";
          if (res.status === "fulfilled") {
            const r = res.value || {};
            siteMore.current[st.id] = !!r.has_more;
            lists.push((r.results || []).map((x) => newCard(x, st.id)));
            (r.notes || []).forEach((n) => allNotes.push(tag + n));
          } else {
            siteMore.current[st.id] = false;
            errs.push(tag + ((res.reason && res.reason.message) || res.reason));
          }
        });
        const merged = [];   // one from each site in turn
        for (let i = 0; lists.some((l) => i < l.length); i++) lists.forEach((l) => { if (i < l.length) merged.push(l[i]); });
        const existing = new Set(p === 1 ? [] : cardsRef.current.map((c) => c.url));
        const seen = new Set();
        const fresh = merged.filter((x) => !existing.has(x.url) && !seen.has(x.url) && seen.add(x.url));
        setCards((cs) => (p === 1 ? fresh : cs.concat(fresh)));
        setNotes(allNotes);
        setHasMore(Object.values(siteMore.current).some(Boolean));
        setPage(p);
        if (errs.length) setError(errs.join(" \u00b7 "));
        else if (!fresh.length && p === 1) setMessage("No results.");
        enqueue(fresh);
        return { added: fresh.length, shown: fresh.filter(fitsRef.current).length,
          more: Object.values(siteMore.current).some(Boolean) };
      } catch (e) {
        setError(e.message);
        return null;
      } finally {
        setBusy(false);
      }
    }

    // Load more: if a whole page is hidden by the length / without filters, keep going
    // (up to 5 pages) so the button never looks like it did nothing
    async function loadMore() {
      let p = page, hidden = 0;
      for (let i = 0; i < 5; i++) {
        p += 1;
        const r = await doSearch(p);
        if (!r) return;
        hidden += r.added - r.shown;
        if (r.shown || !r.more) {
          if (!r.shown) setMessage(`No more results that fit your filters (${hidden} hidden by them).`);
          return;
        }
        await new Promise((res) => setTimeout(res, 0));   // let the new cards render first
      }
      setMessage(`5 more pages were all hidden by your filters (${hidden} results) - widen them or press Load more again.`);
    }

    // --- pasted URL ---
    async function doPaste() {
      const url = pasteUrl.trim();
      if (!url) return;
      setBusy(true); setError(null); setMessage(null);
      try {
        const d = await op({ mode: "resolve", url });
        const sceneId = await sceneForUrl(url, d.key).catch(() => null);
        const card = {
          ...newCard({ url, key: d.key, title: d.title, thumbnail: d.thumbnail, duration: d.duration, duration_text: d.duration_text,
            preview_frames: d.preview_frames, preview_video: d.preview_video, extra: d.extra }, d.site || ""),
          details: "done",
          srcPerformers: d.performers || [],
          srcTags: (d.tags || []).concat(d.suggested_tags || []),
          description: d.description || "",
          date: d.date || null,
          inLibrary: sceneId,
        };
        setCards((cs) => [card].concat(cs.filter((c) => c.url !== url)));
        setPasteUrl("");
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    }

    async function newStudio(n) {
      try { const m = await createInStash("studio", n); refreshIndex(); return m; }
      catch (e) { setError("Could not create the studio: " + e.message); return null; }
    }

    // --- downloading ---
    async function download(card) {
      const { rules: rs, tagIndex: ti, perfIndex: pi } = indexRef.current;
      const tagList = splitNames(card, "tag", rs, ti).used.map((u) => u.name);
      const perfList = splitNames(card, "performer", rs, pi).used.map((u) => u.name);
      // "Every download": ticked orientation boxes, tags and performers
      const extraTags = everyTags.concat(...orientBoxes.filter(([k]) => everyOrient[k]).map(([k]) => orientTags[k] || []));
      for (const t of extraTags) if (!hasName(tagList, t)) tagList.push(t);
      for (const n of everyPerf) if (!hasName(perfList, n)) perfList.push(n);
      const meta = {
        title: card.title.trim() || null,
        performers: perfList,
        tags: tagList,
        description: card.description.trim() || null,
        date: card.date || null,
        studio: card.studio || everyStudio || null,
      };
      updateCard(card.url, { jobStatus: "READY", jobProgress: 0, jobError: null, selected: false });
      try {
        const job = await runTask("Download", { mode: "download", url: card.url, meta: JSON.stringify(meta) },
          "Goon Browser: " + (meta.title || card.url));
        updateCard(card.url, { job });
      } catch (e) {
        updateCard(card.url, { jobStatus: "FAILED", jobError: e.message });
      }
    }

    function downloadSelected() {
      cardsRef.current.filter((c) => c.selected && fitsRef.current(c)).forEach((c) => download(c));
    }

    // --- follow running jobs ---
    // Download job -> (Stash queues) scan -> Finish Import job sets the scene's URL + details.
    // So after the download job finishes, keep checking until a scene with this URL exists.
    useEffect(() => {
      const t = setInterval(async () => {
        const active = cardsRef.current.filter((c) => c.job && !["FINISHED", "FAILED", "CANCELLED"].includes(c.jobStatus));
        for (const c of active) {
          try {
            if (c.jobStatus === "IMPORTING") {
              const id = await sceneForUrl(c.url, c.key).catch(() => null);
              if (id) { updateCard(c.url, { jobStatus: "FINISHED", sceneId: id, inLibrary: id }); refreshIndex(); }
              else if (Date.now() - c.importStarted > 20 * 60 * 1000)
                updateCard(c.url, { jobStatus: "FAILED", jobError: "Downloaded, but the scene wasn't finished after 20 minutes - see Stash logs" });
              continue;
            }
            const j = await findJob(c.job);
            if (!j || j.status === "FINISHED") {
              updateCard(c.url, { jobStatus: "IMPORTING", jobProgress: 1, importStarted: Date.now() });
              continue;
            }
            const patch = { jobStatus: j.status, jobProgress: j.progress || 0 };
            if (j.status === "FAILED") patch.jobError = j.error || "see Stash logs";
            updateCard(c.url, patch);
          } catch (e) { /* try again next round */ }
        }
      }, 2000);
      return () => clearInterval(t);
    }, [updateCard, refreshIndex]);

    // --- cleanup ---
    async function cleanup() {
      setError(null); setMessage(null);
      try {
        const r = await op({ mode: "cleanup" });
        const n = (r.removed || []).length;
        setMessage(n ? `Removed ${n} leftover file(s).` : "Nothing to clean up.");
      } catch (e) {
        setError(e.message);
      }
    }

    const visible = cards.filter(fits);
    const selectedCount = visible.filter((c) => c.selected).length;
    const loadingCount = cards.filter((c) => fits(c) && (c.details === "pending" || c.details === "loading")).length;
    const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); doSearch(1); } };

    // ---------------------------------------------------------- layout --
    return h("div", { className: "goon-browser container-fluid" },
      h("div", { className: "sb-layout" },

        h("div", { className: "sb-side" },
          h("h4", null, "Goon Browser"),

          h("label", { className: "sb-label" }, "Site"),
          h("select", { className: "form-control form-control-sm", value: site, onChange: (e) => { autoSearch.current = true; setSite(e.target.value); } },
            sites.length ? [h("option", { key: ALL, value: ALL }, "All sites")].concat(sites.map((st) => h("option", { key: st.id, value: st.id }, st.name)))
              : h("option", { value: "" }, "No sites found")),

          h("label", { className: "sb-label" }, "Keywords"),
          h("div", { className: "sb-kw" },
            h("input", { className: "form-control form-control-sm", value: keywords, placeholder: "enter keywords",
              onChange: (e) => setKeywords(e.target.value), onKeyDown: onEnter }),
            keywords ? h("button", { type: "button", className: "sb-kw-x", title: "Clear", onClick: () => setKeywords("") }, "\u00d7") : null),

          siteInfo && siteInfo.sorts.length ? [
            h("label", { key: "sl", className: "sb-label" }, "Sort by"),
            h("div", { key: "s", className: "sb-sorts" }, siteInfo.sorts.map((x) =>
              h("button", { key: x.value, type: "button",
                className: "btn btn-sm " + (sort === x.value ? "btn-primary" : "btn-secondary"),
                onClick: () => setSort(x.value) }, x.label))),
          ] : null,

          h(IncExcField, { label: "Tags", index: tagIndex, mode: tagMode, setMode: setTagMode,
            inc: incTags, exc: excTags, setInc: setIncTags, setExc: setExcTags }),
          h(IncExcField, { label: "Performers", index: perfIndex, mode: perfMode, setMode: setPerfMode,
            inc: incPerf, exc: excPerf, setInc: setIncPerf, setExc: setExcPerf }),
          (excTags.length || excPerf.length) ? h("small", { className: "sb-hint" },
            "\u2212 names: results are hidden once their details show one of them.") : null,

          h("label", { className: "sb-label" }, "Length (minutes)"),
          h("div", { className: "sb-row" },
            h("input", { className: "form-control form-control-sm", type: "number", min: 0, value: minLen, placeholder: "Min",
              onChange: (e) => setMinLen(e.target.value) }),
            h("input", { className: "form-control form-control-sm", type: "number", min: 0, value: maxLen, placeholder: "Max",
              onChange: (e) => setMaxLen(e.target.value) })),

          h("button", { type: "button", className: "btn btn-primary w-100 mt-3", disabled: busy || !site, onClick: () => doSearch(1) },
            busy ? "Working..." : "Search"),
          h("button", { type: "button", className: "btn btn-outline-secondary btn-sm w-100 mt-2", onClick: saveDefaults,
            title: "Open the Browser with everything in this sidebar as it is now: site, keywords, sort, tags, performers, length and Every download" },
            "Set as default"),
          h("div", { className: "mt-2" },
            h(QueryDropdown, { parsed: queryParsed, label: `Search from query list (${queryParsed.count})`,
              onOpen: () => loadQuery().catch((e) => setError("Could not read query_me.txt: " + e.message)),
              onPick: pickQuery, onRemoveItem: removeQueryItem }),
            h("button", { type: "button", className: "btn btn-outline-secondary btn-sm w-100 mt-2", disabled: !keywords.trim(),
              title: "Add the Keywords box to query_me.txt as \"browser | keywords\"",
              onClick: addSearchToQuery }, "Add search to query list"),
            picked ? h("div", { className: "sb-picked" },
              h("div", { className: "sb-picked-text", title: `${picked.type} | ${picked.text}` },
                h("small", null, picked.type + " " + picked.id), " ", picked.text),
              h("div", { className: "sb-row" },
                h("button", { type: "button", className: "btn btn-outline-danger btn-sm",
                  title: "Done with this search: take its identifier off the line in query_me.txt (the line goes when none is left; a .bak is kept)",
                  onClick: async () => {
                    try {
                      const r = await op({ mode: "query_me_remove", type: picked.type, text: picked.text, id: String(picked.id) });
                      setQuery(r); setMessage(`Took ${picked.id} off "${picked.text}" in the query list.`); setPicked(null);
                    } catch (e) { setError("Could not remove it: " + e.message); }
                  } }, "Done - remove"),
                h("button", { type: "button", className: "btn btn-secondary btn-sm sb-opt-fit", title: "Keep it in the list",
                  onClick: () => setPicked(null) }, "\u00d7 Keep"))) : null),

          h("hr", null),
          h("h6", { className: "sb-every-h" }, "Every download"),
          h("small", { className: "sb-hint" }, "Added to every video you download while set here (on top of each card's own)."),
          orientBoxes.length ? h("div", { className: "sb-quick" }, orientBoxes.map(([k, label]) => h("label", { key: k, className: "sb-quicktag",
            title: "Adds: " + (orientTags[k] || []).join(", ") },
            h("input", { type: "checkbox", checked: !!everyOrient[k], onChange: (e) => setEveryOrient({ ...everyOrient, [k]: e.target.checked }) }),
            " " + label))) : h("small", { className: "sb-hint" }, "Orientation boxes: set them up in Settings > Goon Browser."),
          h("label", { className: "sb-label" }, "Tags"),
          h(PickChips, { items: everyTags.map((n) => ({ name: n, mode: "" })), onRemove: (it) => setEveryTags(withoutName(everyTags, it.name)) }),
          h(NamePicker, { index: tagIndex, placeholder: "add a tag to every download", have: everyTags,
            onPick: (n) => { if (!hasName(everyTags, n)) setEveryTags(everyTags.concat([n])); },
            onNew: async (n) => {
              try { const m = await createInStash("tag", n); refreshIndex(); if (!hasName(everyTags, m)) setEveryTags(everyTags.concat([m])); }
              catch (e) { setError("Could not create the tag: " + e.message); }
            }, newLabel: "Add new tag to Stash" }),
          h("label", { className: "sb-label" }, "Performers"),
          h(PickChips, { items: everyPerf.map((n) => ({ name: n, mode: "" })), onRemove: (it) => setEveryPerf(withoutName(everyPerf, it.name)) }),
          h(NamePicker, { index: perfIndex, placeholder: "add a performer to every download", have: everyPerf,
            onPick: (n) => { if (!hasName(everyPerf, n)) setEveryPerf(everyPerf.concat([n])); },
            onNew: async (n) => {
              try { const m = await createInStash("performer", n); refreshIndex(); if (!hasName(everyPerf, m)) setEveryPerf(everyPerf.concat([m])); }
              catch (e) { setError("Could not create the performer: " + e.message); }
            }, newLabel: "Add new performer to Stash" }),
          h("label", { className: "sb-label" }, "Studio"),
          h(PickChips, { items: everyStudio ? [{ name: everyStudio, mode: "" }] : [], onRemove: () => setEveryStudio("") }),
          h(NamePicker, { index: studioIndex, placeholder: everyStudio ? "change the studio" : "set a studio for every download",
            have: everyStudio ? [everyStudio] : [],
            onPick: (n) => setEveryStudio(n),
            onNew: async (n) => {
              try { const m = await createInStash("studio", n); refreshIndex(); setEveryStudio(m); }
              catch (e) { setError("Could not create the studio: " + e.message); }
            }, newLabel: "Add new studio to Stash" }),

          h("hr", null),
          h("label", { className: "sb-label" }, "Paste a video URL"),
          h("input", { className: "form-control form-control-sm", value: pasteUrl, placeholder: "https://...",
            onChange: (e) => setPasteUrl(e.target.value), onKeyDown: (e) => { if (e.key === "Enter") doPaste(); } }),
          h("button", { type: "button", className: "btn btn-secondary btn-sm w-100 mt-2", disabled: busy || !pasteUrl.trim(), onClick: doPaste }, "Load URL"),

          h("hr", null),
          selectedCount ? h("button", { type: "button", className: "btn btn-success btn-sm w-100 mb-2", onClick: downloadSelected },
            `Download selected (${selectedCount})`) : null,
          cards.length ? h("div", { className: "sb-row" },
            h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setCards((cs) => cs.map((c) => ({ ...c, selected: fits(c) }))) }, "Select all"),
            h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setCards((cs) => cs.map((c) => ({ ...c, selected: false }))) }, "Select none"))
            : null,
          h("button", { type: "button", className: "btn btn-secondary btn-sm w-100 mt-2", onClick: openEditor },
            `Edit Skipped (${rules.skip.size + rules.pskip.size})`),
          h("button", { type: "button", className: "btn btn-outline-warning btn-sm w-100 mt-2", onClick: cleanup }, "Clean up downloads"),
          h("small", { className: "sb-hint" }, "Removes leftover partial downloads, and finished videos in the download folder that aren't in Stash (older than 1 hour)."),
          h("div", { className: "sb-cog-row" },
            h(VpnButton, { options }),
            h("button", { type: "button", className: "btn btn-sm sb-cog", title: "Settings (Stash Settings > Goon Browser)",
              onClick: openSettings },
              h("svg", { xmlns: "http://www.w3.org/2000/svg", width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
                strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
                h("circle", { cx: 12, cy: 12, r: 3 }),
                h("path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" })),
              (options.sites || []).some((x) => x.needs_login && !x.login.set) ? h("span", { className: "sb-cog-dot", title: "A site needs a login" }) : null))
        ),

        h("div", { className: "sb-main" },
          editor !== null ? h("div", { className: "sb-editor" },
            h("h5", null, "Skipped tags and performers - every site"),
            h("small", { className: "sb-hint" },
              "[skip tags] / [skip performers]: one name per line, never used. Any capitalization; # lines are notes. " +
              "Saving keeps the previous version as tag_rules.txt.bak."),
            h("textarea", { className: "form-control sb-editor-text", rows: 18, value: editor, spellCheck: false,
              onChange: (e) => setEditor(e.target.value) }),
            h("div", { className: "sb-row mt-2" },
              h("button", { type: "button", className: "btn btn-primary btn-sm", onClick: saveEditor }, "Save"),
              h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setEditor(null) }, "Cancel")))
            : null,
          error ? h("div", { className: "alert alert-danger" }, error) : null,
          message ? h("div", { className: "alert alert-info" }, message) : null,
          notes.map((n, i) => h("div", { key: i, className: "alert alert-secondary py-1" }, n)),
          (tagIndex === null || perfIndex === null) ? h("div", { className: "sb-summary" }, "Loading your Stash tags & performers...") : null,
          (() => {
            if (!panel) return null;
            const pc = cards.find((c) => c.url === panel.url);
            if (!pc) return null;
            const perf = panel.kind === "performer";
            const fresh = splitNames(pc, panel.kind, rules, perf ? perfIndex : tagIndex).fresh;
            return h(NewPanel, {
              card: pc, kind: panel.kind, fresh, onRule: addRule, onClose: () => setPanel(null),
              index: perf ? perfIndex : tagIndex,
              onMerged: (msg) => { setMessage(msg); refreshIndex(); },
              onAdd: (name) => {
                const key = name.toLowerCase();
                updateCard(pc.url, (c) => perf
                  ? { perfAdded: c.perfAdded.concat([name]), perfRemoved: c.perfRemoved.filter((x) => x !== key) }
                  : { tagAdded: c.tagAdded.concat([name]), tagRemoved: c.tagRemoved.filter((x) => x !== key) });
              },
            });
          })(),
          cards.length ? h("div", { className: "sb-summary" },
            (visible.length === cards.length ? `${cards.length} results` : `${visible.length} of ${cards.length} results fit the filters`)
            + (loadingCount ? ` · loading details...` : "")) : null,
          h("div", { className: "sb-grid" },
            visible.map((c) => h(Card, { key: c.url, card: c, queriedPerformers, onQuery: setQueried, onChange: updateCard, onDownload: download, onSimilar: doSimilar,
              rules, tagIndex, perfIndex, studioIndex, everyStudio, onNewStudio: newStudio, onOpenPanel: (url, kind) => setPanel({ url, kind }) }))),
          hasMore ? h("button", { type: "button", className: "btn btn-secondary w-100 my-3", disabled: busy, onClick: loadMore },
            busy ? "Loading..." : "Load more") : null
        )
      ));
  }

  // ------------------------------------------------ Stash Settings tab --
  // The plugin's settings are a "Goon Browser" tab in Stash's Settings, after Goon UI's / Cleanup's
  // (same way Goon UI does it: Stash has no hook for this, so the link is added to Stash's tab
  // list and, while it's on, our panel is drawn in the settings area). /settings#goon-browser
  const SET_TAB_ID = "configuration-tabs-tab-goon-browser";
  const SET_HASH = "#goon-browser";
  const SS_ON = "goon-browser.settings-on";
  function setOn(v) { try { v ? sessionStorage.setItem(SS_ON, "1") : sessionStorage.removeItem(SS_ON); } catch (e) { /* ignore */ } }
  function onSettingsPage() { return window.location.pathname.replace(/\/+$/, "") === "/settings"; }
  function settingsOn() {
    if (!onSettingsPage()) { setOn(false); return false; }
    if (window.location.hash === SET_HASH) setOn(true);
    try { return sessionStorage.getItem(SS_ON) === "1"; } catch (e) { return false; }
  }
  function openSettings() {
    setOn(true);
    navigate("/settings?tab=interface" + SET_HASH);
    setTimeout(placeSettings, 0); setTimeout(placeSettings, 250);
  }

  function SettingsHost() {
    const [options, setOptions] = useState(null);
    const [tagIndex, setTagIndex] = useState(null);
    const [error, setError] = useState(null);
    const [message, setMessage] = useState(null);
    const refresh = useCallback(() => { loadIndex("tag").then(setTagIndex).catch(() => {}); }, []);
    useEffect(() => {
      op({ mode: "options" }).then(setOptions).catch((e) => setError("Could not read the settings: " + e.message));
      refresh();
    }, []);
    return h("div", { className: "goon-browser sb-settings" },
      h("h4", null, "Goon Browser"),
      error ? h("div", { className: "alert alert-danger" }, error) : null,
      message ? h("div", { className: "alert alert-info py-1" }, message) : null,
      options ? h(OptionsPanel, { options, tagIndex, onTagCreated: refresh, onChange: setOptions, onError: setError,
        onMessage: (m) => { setMessage(m); setTimeout(() => setMessage(null), 2500); } })
        : h("div", { className: "sb-hint" }, "Loading..."));
  }

  const settingsHost = document.createElement("div");
  settingsHost.id = "sb-settings-host";
  let settingsMounted = false;
  function mountSettings() {
    const RD = api.ReactDOM;
    if (!RD) { settingsHost.textContent = "[Goon Browser] Stash's ReactDOM isn't available."; return; }
    if (RD.createRoot) RD.createRoot(settingsHost).render(h(SettingsHost));
    else RD.render(h(SettingsHost), settingsHost);
  }
  // any other settings tab turns ours off
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a.nav-link[id^='configuration-tabs-tab-']");
    if (a && a.id !== SET_TAB_ID) { setOn(false); setTimeout(placeSettings, 0); setTimeout(placeSettings, 250); }
  }, true);

  function placeSettings() {
    const iface = document.getElementById("configuration-tabs-tab-interface");
    if (!iface) {
      if (settingsHost.parentElement) settingsHost.remove();
      document.documentElement.classList.remove("sb-settings-on");
      return;
    }
    // order: Interface, Goon UI, Goon Cleanup, Goon Browser, Security (CLAUDE.md section 10)
    const after = (document.getElementById("configuration-tabs-tab-goon-cleanup")
      || document.getElementById("configuration-tabs-tab-goon-ui") || iface).closest(".nav-item");
    let ours = document.getElementById(SET_TAB_ID);
    if (!ours) {
      const wrap = document.createElement("div");
      wrap.className = "nav-item";
      ours = document.createElement("a");
      ours.id = SET_TAB_ID;
      ours.href = "/settings" + SET_HASH;
      ours.className = "nav-link";
      ours.setAttribute("role", "tab");
      ours.textContent = "Goon Browser";
      ours.addEventListener("click", (e) => { e.preventDefault(); openSettings(); });
      wrap.appendChild(ours);
    }
    if (after && ours.parentElement.previousElementSibling !== after) after.parentElement.insertBefore(ours.parentElement, after.nextSibling);
    const on = settingsOn();
    ours.classList.toggle("active", on);
    if (on) {
      document.querySelectorAll("#configuration-tabs-tabs a.nav-link.active, .nav-pills a.nav-link.active")
        .forEach((a) => { if (a !== ours) a.classList.remove("active"); });
      const area = document.getElementById("settings-container");
      if (area && settingsHost.parentElement !== area) area.appendChild(settingsHost);
      if (!settingsMounted) { settingsMounted = true; mountSettings(); }
    } else if (settingsHost.parentElement) {
      settingsHost.remove();
    }
    document.documentElement.classList.toggle("sb-settings-on", on);
  }
  (function keepPlaced() {
    let queued = false;
    const run = () => { queued = false; try { placeSettings(); } catch (e) { console.warn("[Goon Browser] settings tab", e); } };
    run();
    new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); } })
      .observe(document.body, { childList: true, subtree: true });
    window.addEventListener("hashchange", run);
    window.addEventListener("popstate", () => setTimeout(run, 0));
  })();

  // ----------------------------------------------------------- register --

  api.register.route(ROUTE, SiteBrowserPage);

  // "Browser" button (globe icon) in the top bar (re-added if Stash redraws the bar)
  function addNavButton() {
    if (document.getElementById("goon-browser-nav")) return;
    const bar = document.querySelector(".navbar-buttons");
    if (!bar) return;
    const b = document.createElement("button");
    b.id = "goon-browser-nav";
    b.type = "button";
    b.className = "btn nav-link d-flex align-items-center";
    b.title = "Goon Browser";
    b.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px">' +
      '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/>' +
      '<path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' +
      "<span>Browser</span>";
    b.addEventListener("click", () => navigate(ROUTE));
    bar.insertBefore(b, bar.firstChild);
  }
  addNavButton();
  new MutationObserver(addNavButton).observe(document.body, { childList: true, subtree: true });
})();
