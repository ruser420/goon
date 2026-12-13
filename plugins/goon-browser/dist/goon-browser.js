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
    : { id: x.id, name: x.name, aliases: x.aliases || [], desc: x.description || "", scenes: x.scene_count || 0 };

  async function loadIndex(kind) {
    const list = kind === "performer"
      ? (await gql("{ findPerformers(filter: { per_page: -1 }) { performers { id name alias_list details scene_count } } }"))
        .findPerformers.performers.map((x) => toInfo(kind, x))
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
      title: r.title || "", description: "", date: null, quick: {},
      // site names (all site tags incl. keywords) + your changes on this card
      srcTags: [], srcPerformers: [],
      tagRemoved: [], tagAdded: [], perfRemoved: [], perfAdded: [],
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

  // ------------------------------------------------ stash name search --
  // kind "tag" or "performer": search your existing Stash tags/performers (names + aliases)
  function searchStash(kind, q) {
    if (kind === "performer") {
      return gql("query($q: String!) { findPerformers(filter: { q: $q, per_page: 15 }) { performers { name alias_list } } }", { q })
        .then((d) => (d.findPerformers.performers || []).map((p) => ({ name: p.name, aliases: p.alias_list || [] })));
    }
    return gql("query($q: String!) { findTags(filter: { q: $q, per_page: 15 }) { tags { name aliases } } }", { q })
      .then((d) => (d.findTags.tags || []).map((t) => ({ name: t.name, aliases: t.aliases || [] })));
  }

  // live suggestions for a text box; returns [matches, exact match or undefined]
  function useStashMatches(kind, value) {
    const [matches, setMatches] = useState([]);
    useEffect(() => {
      const q = value.trim();
      if (q.length < 2) { setMatches([]); return undefined; }
      let alive = true;
      const t = setTimeout(() => {
        searchStash(kind, q).then((m) => { if (alive) setMatches(m); }).catch(() => {});
      }, 250);
      return () => { alive = false; clearTimeout(t); };
    }, [kind, value]);
    const v = value.trim().toLowerCase();
    const exact = matches.find((m) => m.name.toLowerCase() === v || m.aliases.some((a) => a.toLowerCase() === v));
    return [matches, exact];
  }

  let boxCount = 0;

  // "add a tag / performer + Enter" box with suggestions from Stash
  function AddBox({ kind, onAdd }) {
    const [value, setValue] = useState("");
    const [matches, exact] = useStashMatches(kind, value);
    const listId = useRef("sb-add-" + (++boxCount)).current;
    const add = () => {
      const name = exact ? exact.name : value.trim();
      if (name) onAdd(name);
      setValue("");
    };
    return h("div", null,
      h("input", {
        className: "form-control form-control-sm sb-addtag", list: listId, value,
        placeholder: kind === "performer" ? "add a performer + Enter" : "add a tag + Enter",
        onChange: (e) => setValue(e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } },
      }),
      h("datalist", { id: listId }, matches.map((m) => h("option", { key: m.name, value: m.name }))),
      value.trim().length >= 2
        ? h("div", { className: "sb-rename-status " + (exact ? "sb-ok" : "") },
          exact ? `✓ existing ${kind} "${exact.name}"` : `new ${kind} (no exact match in Stash)`)
        : null);
  }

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

  function Card({ card, quickTags, queriedPerformers, onQuery, onChange, onDownload, rules, tagIndex, perfIndex, onOpenPanel }) {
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
        h("input", { className: "form-control form-control-sm sb-title", value: card.title, placeholder: "Title",
          onChange: (e) => set({ title: e.target.value }) }),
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
        h(AddBox, { kind: "performer", onAdd: (v) => addHand(true, v) }),

        h("label", { className: "sb-label" }, "Tags"),
        h("div", { className: "sb-chips" },
          T.used.length ? T.used.map((u) => h(Chip, { key: u.name, name: u.name, isNew: u.isNew, what: "tag",
            onRemove: () => remove(false, u.name) })) : h("span", { className: "sb-none" }, "none")),
        T.fresh.length ? h("button", { type: "button", className: "btn btn-sm btn-outline-secondary sb-newbtn",
          onClick: () => onOpenPanel(card.url, "tag") }, `New tags (${T.fresh.length}) ▸`) : null,
        h(AddBox, { kind: "tag", onAdd: (v) => addHand(false, v) }),

        quickTags.length
          ? h("div", { className: "sb-quick" },
            quickTags.map((t) => h("label", { key: t, className: "sb-quicktag" },
              h("input", { type: "checkbox", checked: !!card.quick[t],
                onChange: (e) => set({ quick: { ...card.quick, [t]: e.target.checked } }) }),
              " " + t)))
          : null,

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
  // query_me.txt (shared with Goon Cleanup; the backend knows where it is):
  //   # notes                                <- the user's, ignored here
  //   performer | Jane Doe                   <- TYPE | SEARCH TEXT
  //   performer | Jane Doe | 60 - 62         <- older lines: identifiers at the end, ignored
  function parseQuery(text) {
    const cats = new Map();
    String(text || "").split("\n").forEach((raw, line) => {
      const l = raw.trim();
      if (!l || l.startsWith("#")) return;
      const a = l.indexOf("|");
      if (a < 0) return;
      const b = l.lastIndexOf("|");
      const type = l.slice(0, a).trim().toLowerCase() || "(no type)";
      const q = (b > a ? l.slice(a + 1, b) : l.slice(a + 1)).trim();
      if (!cats.has(type)) cats.set(type, []);
      cats.get(type).push({ line, type, text: q });
    });
    const byName = (x, y) => x.localeCompare(y, undefined, { sensitivity: "base" });
    const list = [...cats.entries()].sort((x, y) => byName(x[0], y[0]))
      .map(([type, items]) => ({ type, items: items.sort((x, y) => byName(x.text, y.text)) }));
    return { cats: list, count: list.reduce((n, c) => n + c.items.length, 0) };
  }

  // A dropdown: categories first (click to open), then the lines inside them.
  //   pick mode: click a line -> onPick(item)
  //   edit mode: tickbox per line + click the text -> onPick(item) (jump to it); footer = onDelete
  function QueryDropdown({ parsed, label, edit, checked, setChecked, onPick, onDelete, onOpen, disabled }) {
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
            const items = c.items.filter(match);
            if (!items.length) return null;
            const isOpen = !!f || !!openCats[c.type];
            const allTicked = edit && items.every((it) => checked[it.line]);
            return h("div", { key: c.type, className: "sb-qdd-cat" },
              h("div", { className: "sb-qdd-cat-line" },
                edit ? h("input", { type: "checkbox", checked: allTicked, title: "Tick all in " + c.type,
                  onChange: (e) => {
                    const next = { ...checked };
                    items.forEach((it) => { next[it.line] = e.target.checked; });
                    setChecked(next);
                  } }) : null,
                h("button", { type: "button", className: "sb-qdd-cat-btn",
                  onClick: () => setOpenCats({ ...openCats, [c.type]: !openCats[c.type] }) },
                  h("span", null, (isOpen ? "▾ " : "▸ ") + c.type),
                  h("span", { className: "sb-opt-count" }, items.length))),
              isOpen ? items.map((it) => h("div", { key: it.line, className: "sb-qdd-item" },
                edit ? h("input", { type: "checkbox", checked: !!checked[it.line],
                  onChange: (e) => setChecked({ ...checked, [it.line]: e.target.checked }) }) : null,
                h("button", { type: "button", className: "sb-qdd-pick", title: edit ? `line ${it.line + 1}` : "Put in the search box",
                  onClick: () => { onPick(it); if (!edit) setOpen(false); } },
                  h("div", null, it.text || "(empty)")))) : null);
          }).concat(parsed.cats.some((c) => c.items.some(match)) ? [] : [h("div", { key: "none", className: "sb-hint p-2" }, "No matches.")])
            : h("div", { className: "sb-hint p-2" }, "query_me.txt has no search lines yet.")),
        edit ? h("div", { className: "sb-qdd-foot" },
          h("button", { type: "button", className: "btn btn-danger btn-sm", disabled: !nChecked,
            onClick: () => { onDelete(); } }, `Delete ticked (${nChecked})`),
          nChecked ? h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: () => setChecked({}) }, "Untick all") : null)
          : null)
        : null);
  }

  // The query_me.txt editor (shown in the main area, like the rules editor)
  function QueryEditor({ initial, onSaved, onClose, onError }) {
    const [text, setText] = useState(initial.text);
    const [stamp, setStamp] = useState(initial.stamp);
    const [checked, setChecked] = useState({});
    const [busy, setBusy] = useState(false);
    const [conflict, setConflict] = useState(false);
    const taRef = useRef(null);
    const parsed = React.useMemo(() => parseQuery(text), [text]);

    function jump(it) {
      const ta = taRef.current;
      if (!ta) return;
      const lines = text.split("\n");
      let start = 0;
      for (let i = 0; i < it.line; i++) start += lines[i].length + 1;
      const end = start + lines[it.line].length;
      ta.focus();
      ta.setSelectionRange(end, end);   // cursor at the end of that line
      const lh = parseFloat(window.getComputedStyle(ta).lineHeight) || 20;
      ta.scrollTop = Math.max(0, it.line * lh - ta.clientHeight / 2);
      ta.scrollLeft = 0;
    }

    function deleteTicked() {
      const drop = new Set(Object.keys(checked).filter((k) => checked[k]).map(Number));
      setText(text.split("\n").filter((_, i) => !drop.has(i)).join("\n"));
      setChecked({});
    }

    async function save() {
      setBusy(true);
      try {
        const r = await op({ mode: "query_me_save", text, stamp });
        onSaved(r);
      } catch (e) {
        if (/changed since you opened it/.test(e.message)) setConflict(true);
        onError("Could not save query_me.txt: " + e.message);
      }
      setBusy(false);
    }

    async function reload() {
      try {
        const r = await op({ mode: "query_me" });
        setText(r.text); setStamp(r.stamp); setChecked({}); setConflict(false);
        onError(null);
      } catch (e) { onError("Could not read query_me.txt: " + e.message); }
    }

    const nLines = parsed.count;
    return h("div", { className: "sb-editor" },
      h("h5", null, `Query list - ${nLines} search${nLines === 1 ? "" : "es"}`),
      h("small", { className: "sb-hint" },
        `${initial.path}. One search per line: TYPE | SEARCH TEXT (anything after a second | on older lines is ignored). ` +
        "# lines (notes) are kept as they are. Deleting ticked lines only changes the text below - " +
        "nothing is written until you press Save (the previous version is kept as query_me.txt.bak)."),
      h("div", { className: "sb-row mt-2 sb-qe-top" },
        h(QueryDropdown, { parsed, label: "Go to a line", edit: true, checked, setChecked, onPick: jump, onDelete: deleteTicked })),
      h("textarea", { ref: taRef, className: "form-control sb-editor-text sb-qe-text", rows: 18, value: text, spellCheck: false,
        wrap: "off", onChange: (e) => { setText(e.target.value); setChecked({}); } }),
      h("div", { className: "sb-row mt-2" },
        h("button", { type: "button", className: "btn btn-primary btn-sm", disabled: busy || conflict, onClick: save }, busy ? "Saving..." : "Save"),
        conflict ? h("button", { type: "button", className: "btn btn-warning btn-sm", onClick: reload }, "Reload (drops your changes)") : null,
        h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: onClose }, "Cancel")));
  }

  // ------------------------------------------------------------ options --

  // One site row: Login button red (not set) / blue (set); the form pops out under it.
  function SiteLoginRow({ site, onSave, onDelete }) {
    const [open, setOpen] = useState(false);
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

  // Default-tag picker: a scrolling list of ALL your Stash tags, filtered by name or alias.
  // Click a tag to add it (click again to remove). A tag that doesn't exist can be created in Stash.
  function TagPicker({ have, index, onToggle, onCreated }) {
    const [value, setValue] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const v = value.trim().toLowerCase();
    const owned = (n) => have.some((x) => x.toLowerCase() === n.toLowerCase());
    const rows = React.useMemo(() => {
      const list = (index && index.list) || [];
      const out = [];
      for (const t of list) {
        const n = t.name.toLowerCase();
        let rank = -1, alias = null;
        if (!v) rank = 2;
        else if (n === v) rank = 0;
        else if (n.startsWith(v)) rank = 1;
        else if (n.includes(v)) rank = 2;
        else {
          alias = t.aliases.find((a) => a.toLowerCase().includes(v)) || null;
          if (alias) rank = alias.toLowerCase() === v ? 0 : 3;
        }
        if (rank >= 0) out.push({ t, rank, alias });
      }
      out.sort((a, b) => a.rank - b.rank || b.t.scenes - a.t.scenes || a.t.name.localeCompare(b.t.name));
      return out;
    }, [index, v]);
    const exact = rows.find((r) => r.rank === 0);
    const SHOW = 300;

    async function create() {
      const name = value.trim();
      setBusy(true); setErr(null);
      try {
        const d = await gql("mutation($n: String!) { tagCreate(input: { name: $n }) { name } }", { n: name });
        setValue("");
        onToggle(d.tagCreate.name);
        onCreated();
      } catch (e) { setErr("Could not create the tag: " + e.message); }
      setBusy(false);
    }

    return h("div", { className: "sb-opt-picker" },
      h("div", { className: "sb-row" },
        h("input", { className: "form-control form-control-sm", placeholder: "Search your tags (name or alias)", value,
          onChange: (e) => setValue(e.target.value),
          onKeyDown: (e) => { if (e.key === "Enter" && exact && !owned(exact.t.name)) { e.preventDefault(); onToggle(exact.t.name); setValue(""); } } }),
        v && !exact ? h("button", { type: "button", className: "btn btn-outline-success btn-sm sb-opt-fit", disabled: busy, onClick: create },
          busy ? "Creating..." : `Add "${value.trim()}" to Stash`) : null),
      h("div", { className: "sb-opt-list" },
        index === null ? h("div", { className: "sb-hint m-1" }, "Loading your Stash tags...")
          : rows.length === 0 ? h("div", { className: "sb-hint m-1" }, "No tag matches - add it to Stash with the button above.")
          : rows.slice(0, SHOW).map(({ t, alias }) => {
            const on = owned(t.name);
            return h("button", { key: t.id, type: "button", className: "sb-opt-row" + (on ? " sb-opt-row-on" : ""),
              title: [t.aliases.length ? "Aliases: " + t.aliases.join(", ") : "", t.desc].filter(Boolean).join("\n"),
              onClick: () => onToggle(t.name) },
              h("span", { className: "sb-opt-rowcheck" }, on ? "✓" : "+"),
              h("span", { className: "sb-opt-rowname" }, t.name, alias ? h("small", null, ` (alias: ${alias})`) : null),
              h("span", { className: "sb-opt-rowcount" }, String(t.scenes)));
          })),
      rows.length > SHOW ? h("small", { className: "sb-hint" }, `Showing ${SHOW} of ${rows.length} tags - type to narrow it down.`)
        : rows.length ? h("small", { className: "sb-hint" }, `${rows.length} tag${rows.length === 1 ? "" : "s"}. Number = scenes. Click to add or remove.`) : null,
      err ? h("div", { className: "sb-err small" }, err) : null);
  }

  // The Options panel (cog at the bottom of the sidebar): every setting of the plugin.
  const OPTION_TABS = [["general", "General"], ["sites", "Sites"]];

  function OptionsPanel({ options, tagIndex, onTagCreated, onChange, onClose, onError, onMessage }) {
    const tags = options.quickTags || [];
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
    const saveTags = (list) => saveValues({ quickTags: list });
    function move(i, d) {
      const j = i + d;
      if (j < 0 || j >= tags.length) return;
      const l = tags.slice();
      [l[i], l[j]] = [l[j], l[i]];
      saveTags(l);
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
        h("button", { type: "button", className: "btn btn-secondary btn-sm", onClick: onClose }, "Close")),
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

      h("h6", { key: "th", className: "mt-4" }, "Default tags"),
      h("small", { key: "tx", className: "sb-hint" }, "Tick boxes shown on every result card; ticked ones are added to that video's tags. " +
        "Pick from your Stash tags below, or add a new one to Stash. Saved as you change them."),
      h("div", { key: "tl", className: "sb-opt-tags" },
        tags.length ? tags.map((t, i) => h("span", { key: t, className: "sb-opt-tag" },
          h("button", { type: "button", className: "sb-opt-mini", title: "Move left", disabled: i === 0, onClick: () => move(i, -1) }, "‹"),
          t,
          h("button", { type: "button", className: "sb-opt-mini", title: "Move right", disabled: i === tags.length - 1, onClick: () => move(i, 1) }, "›"),
          h("button", { type: "button", className: "sb-opt-mini", title: "Remove", onClick: () => saveTags(tags.filter((x) => x !== t)) }, "×")))
          : h("small", { className: "sb-hint m-0" }, "No default tags yet.")),
      h(TagPicker, { key: "tp", have: tags, index: tagIndex, onCreated: onTagCreated,
        onToggle: (name) => saveTags(tags.some((x) => x.toLowerCase() === name.toLowerCase())
          ? tags.filter((x) => x.toLowerCase() !== name.toLowerCase()) : tags.concat([name])) }),
      ] : null,

      tab === "sites" ? [
      h("small", { key: "sx", className: "sb-hint mt-3" }, "Red = this site needs a login and none is saved. Blue = login saved. " +
        "Logins are kept in a hidden file on the server; the password is never shown or sent back to this page."),
      (options.sites || []).map((s) => h(SiteLoginRow, { key: s.id + (s.login.set ? "1" : "0") + s.login.username, site: s,
        onSave: saveLogin, onDelete: deleteLogin })),
      ] : null);
  }

  // ------------------------------------------------------------- page --

  function SiteBrowserPage() {
    // Always start fresh: no remembered search
    const saved = {};
    const [sites, setSites] = useState([]);
    const [options, setOptions] = useState({ quickTags: [], detailsConcurrency: 4, sites: [] });   // all settings (the cog)
    const [showOptions, setShowOptions] = useState(false);
    const [site, setSite] = useState(saved.site || "");
    const [keywords, setKeywords] = useState(saved.keywords || "");
    const [performers, setPerformers] = useState(saved.performers || "");
    const [tags, setTags] = useState(saved.tags || "");
    const [sort, setSort] = useState(saved.sort || "");
    const [minLen, setMinLen] = useState(saved.minLen || "");
    const [maxLen, setMaxLen] = useState(saved.maxLen || "");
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
    const [qEditor, setQEditor] = useState(null);
    const [picked, setPicked] = useState(null);       // the query-list line being searched     // null = closed, else what the editor opened with
    const queryParsed = React.useMemo(() => parseQuery(query.text), [query.text]);
    const queriedPerformers = React.useMemo(() => {
      const c = queryParsed.cats.find((x) => x.type === "performer");
      return new Set(c ? c.items.map((it) => it.text.toLowerCase()) : []);
    }, [queryParsed]);
    // Query toggle on a performer chip: add / remove "performer | Name" in query_me.txt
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
    }, []);

    const generation = useRef(0);
    const queue = useRef([]);
    const running = useRef(0);
    const cardsRef = useRef(cards);
    cardsRef.current = cards;

    const siteInfo = sites.find((s) => s.id === site);

    // remember the form
    // length filter (minutes; blank = no limit). Cards with unknown length are always shown.
    const fits = useCallback((c) => {
      if (!c.duration) return true;
      const min = parseFloat(minLen), max = parseFloat(maxLen);
      if (!isNaN(min) && c.duration < min * 60) return false;
      if (!isNaN(max) && c.duration > max * 60) return false;
      return true;
    }, [minLen, maxLen]);
    const fitsRef = useRef(fits);
    fitsRef.current = fits;

    // first load: sites + settings
    useEffect(() => {
      op({ mode: "sites" }).then((r) => {
        const list = (r && r.sites) || [];
        setSites(list);
        if (list.length && !list.some((s) => s.id === site)) setSite(list[0].id);
      }).catch((e) => setError("Could not list sites: " + e.message));
      op({ mode: "options" }).then((o) => o && setOptions(o)).catch(() => {});
      op({ mode: "tag_rules" }).then((r) => setRules(parseRules(r))).catch(() => {});
      loadQuery().catch(() => {});
      refreshIndex();
    }, []);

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

    async function openQueryEditor() {
      try {
        const r = await loadQuery();
        setEditor(null); setShowOptions(false);
        setQEditor(r);
      } catch (e) { setError("Could not read query_me.txt: " + e.message); }
    }

    // a line picked under the Search button -> its search text goes into the search box
    function pickQuery(it) {
      setPicked(it);
      if (fields.includes("keywords")) setKeywords(it.text);
      else if (fields.includes("performers")) setPerformers(it.text);
      else if (fields.includes("tags")) setTags(it.text);
    }

    async function openEditor() {
      setQEditor(null); setShowOptions(false);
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
      while (running.current < limit) {
        const i = queue.current.findIndex((c) => fitsRef.current(c));  // hidden cards wait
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
            inLibrary: sceneId,
          }));
        }).catch((e) => {
          if (gen !== generation.current) return;
          updateCard(card.url, { details: "error", detailsError: e.message });
        }).finally(() => {
          if (gen !== generation.current) return; // an older search; its counter was reset
          running.current--;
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
    async function doSearch(nextPage) {
      if (!site) return;
      const p = nextPage || 1;
      setBusy(true); setError(null); setMessage(null);
      if (p === 1) {
        generation.current++;
        queue.current = [];
        running.current = 0;
        setCards([]);
      }
      try {
        const r = await op({ mode: "search", site, keywords, performers, tags, sort, page: p });
        const existing = new Set(cardsRef.current.map((c) => c.url));
        const fresh = (r.results || []).filter((x) => p === 1 || !existing.has(x.url)).map((x) => newCard(x, site));
        setCards((cs) => (p === 1 ? fresh : cs.concat(fresh)));
        setNotes(r.notes || []);
        setHasMore(!!r.has_more);
        setPage(p);
        if (!fresh.length && p === 1) setMessage("No results.");
        enqueue(fresh);
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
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

    // --- downloading ---
    async function download(card) {
      const { rules: rs, tagIndex: ti, perfIndex: pi } = indexRef.current;
      const tagList = splitNames(card, "tag", rs, ti).used.map((u) => u.name);
      const perfList = splitNames(card, "performer", rs, pi).used.map((u) => u.name);
      for (const [t, on] of Object.entries(card.quick || {})) {
        if (on && !tagList.some((x) => x.toLowerCase() === t.toLowerCase())) tagList.push(t);
      }
      const meta = {
        title: card.title.trim() || null,
        performers: perfList,
        tags: tagList,
        description: card.description.trim() || null,
        date: card.date || null,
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
    const fields = (siteInfo && siteInfo.search_fields) || ["keywords"];
    const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); doSearch(1); } };

    // ---------------------------------------------------------- layout --
    return h("div", { className: "goon-browser container-fluid" },
      h("div", { className: "sb-layout" },

        h("div", { className: "sb-side" },
          h("h4", null, "Goon Browser"),

          h("label", { className: "sb-label" }, "Site"),
          h("select", { className: "form-control form-control-sm", value: site, onChange: (e) => setSite(e.target.value) },
            sites.length ? sites.map((s) => h("option", { key: s.id, value: s.id }, s.name)) : h("option", { value: "" }, "No sites found")),

          fields.includes("keywords") ? [
            h("label", { key: "kl", className: "sb-label" }, "Keywords"),
            h("input", { key: "k", className: "form-control form-control-sm", value: keywords, placeholder: "enter keywords",
              onChange: (e) => setKeywords(e.target.value), onKeyDown: onEnter }),
          ] : null,
          fields.includes("performers") ? [
            h("label", { key: "pl", className: "sb-label" }, "Performers"),
            h("input", { key: "p", className: "form-control form-control-sm", value: performers, placeholder: "performer1, performer2",
              onChange: (e) => setPerformers(e.target.value), onKeyDown: onEnter }),
          ] : null,
          fields.includes("tags") ? [
            h("label", { key: "tl", className: "sb-label" }, "Tags"),
            h("input", { key: "t", className: "form-control form-control-sm", value: tags, placeholder: "tag1, tag2, tag3",
              onChange: (e) => setTags(e.target.value), onKeyDown: onEnter }),
          ] : null,

          siteInfo && siteInfo.sorts.length ? [
            h("label", { key: "sl", className: "sb-label" }, "Sort by"),
            h("div", { key: "s", className: "sb-sorts" }, siteInfo.sorts.map((s) =>
              h("button", { key: s.value, type: "button",
                className: "btn btn-sm " + (sort === s.value ? "btn-primary" : "btn-secondary"),
                onClick: () => setSort(s.value) }, s.label))),
          ] : null,

          h("label", { className: "sb-label" }, "Length (minutes)"),
          h("div", { className: "sb-row" },
            h("input", { className: "form-control form-control-sm", type: "number", min: 0, value: minLen, placeholder: "Min",
              onChange: (e) => setMinLen(e.target.value) }),
            h("input", { className: "form-control form-control-sm", type: "number", min: 0, value: maxLen, placeholder: "Max",
              onChange: (e) => setMaxLen(e.target.value) })),

          h("button", { type: "button", className: "btn btn-primary w-100 mt-3", disabled: busy || !site, onClick: () => doSearch(1) },
            busy ? "Working..." : "Search"),
          h("div", { className: "mt-2" },
            h(QueryDropdown, { parsed: queryParsed, label: `Search from query list (${queryParsed.count})`,
              onOpen: () => loadQuery().catch((e) => setError("Could not read query_me.txt: " + e.message)),
              onPick: pickQuery }),
            picked ? h("div", { className: "sb-picked" },
              h("div", { className: "sb-picked-text", title: `${picked.type} | ${picked.text}` },
                h("small", null, picked.type), " ", picked.text),
              h("div", { className: "sb-row" },
                h("button", { type: "button", className: "btn btn-outline-danger btn-sm",
                  title: "Done with this search: delete its line from query_me.txt (a .bak is kept)",
                  onClick: async () => {
                    try {
                      const r = await op({ mode: "query_me_remove", type: picked.type, text: picked.text });
                      setQuery(r); setMessage(`Removed "${picked.text}" from the query list.`); setPicked(null);
                    } catch (e) { setError("Could not remove it: " + e.message); }
                  } }, "Done - remove"),
                h("button", { type: "button", className: "btn btn-secondary btn-sm sb-opt-fit", title: "Keep it in the list",
                  onClick: () => setPicked(null) }, "\u00d7 Keep"))) : null),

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
          h("button", { type: "button", className: "btn btn-secondary btn-sm w-100 mt-2", onClick: openQueryEditor },
            `Edit query list (${queryParsed.count})`),
          h("button", { type: "button", className: "btn btn-secondary btn-sm w-100 mt-2", onClick: openEditor },
            `Tag & performer rules (${rules.skip.size + rules.pskip.size} skipped)`),
          h("button", { type: "button", className: "btn btn-outline-warning btn-sm w-100 mt-2", onClick: cleanup }, "Clean up downloads"),
          h("small", { className: "sb-hint" }, "Removes leftover partial downloads, and finished videos in the download folder that aren't in Stash (older than 1 hour)."),
          h("div", { className: "sb-cog-row" },
            h("button", { type: "button", className: "btn btn-sm sb-cog" + (showOptions ? " sb-cog-on" : ""), title: "Options",
              onClick: () => {
                if (showOptions) { setShowOptions(false); return; }
                setEditor(null); setQEditor(null); setShowOptions(true);
                op({ mode: "options" }).then((o) => o && setOptions(o)).catch((e) => setError("Could not read the options: " + e.message));
              } },
              h("svg", { xmlns: "http://www.w3.org/2000/svg", width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
                strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
                h("circle", { cx: 12, cy: 12, r: 3 }),
                h("path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" })),
              (options.sites || []).some((x) => x.needs_login && !x.login.set) ? h("span", { className: "sb-cog-dot", title: "A site needs a login" }) : null))
        ),

        h("div", { className: "sb-main" },
          showOptions ? h(OptionsPanel, { options, tagIndex, onTagCreated: refreshIndex, onChange: setOptions, onClose: () => setShowOptions(false),
            onError: setError, onMessage: setMessage }) : null,
          qEditor ? h(QueryEditor, { key: qEditor.stamp, initial: qEditor,
            onSaved: (r) => { setQuery(r); setQEditor(null); setError(null); setMessage("query_me.txt saved."); },
            onClose: () => setQEditor(null), onError: setError }) : null,
          editor !== null ? h("div", { className: "sb-editor" },
            h("h5", null, "Tag & performer rules - every site"),
            h("small", { className: "sb-hint" },
              "[skip] / [skip performers]: one name per line, never used. Any capitalization; # lines are notes. " +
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
            (visible.length === cards.length ? `${cards.length} results` : `${visible.length} of ${cards.length} results fit the length filter`)
            + (loadingCount ? ` · loading details...` : "")) : null,
          h("div", { className: "sb-grid" },
            visible.map((c) => h(Card, { key: c.url, card: c, quickTags: options.quickTags || [], queriedPerformers, onQuery: setQueried, onChange: updateCard, onDownload: download,
              rules, tagIndex, perfIndex, onOpenPanel: (url, kind) => setPanel({ url, kind }) }))),
          hasMore ? h("button", { type: "button", className: "btn btn-secondary w-100 my-3", disabled: busy, onClick: () => doSearch(page + 1) },
            busy ? "Loading..." : "Load more") : null
        )
      ));
  }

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
