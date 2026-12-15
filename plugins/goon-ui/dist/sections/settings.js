/*
 * Goon UI - the "Goon UI" tab in Stash's Settings (between Interface and Security).
 *
 * Stash has no hook for adding a settings tab, so the tab link is added to Stash's list and,
 * while /settings?tab=goon-ui is open, our panel is drawn in the settings area (Stash shows
 * no pane of its own for a tab it doesn't know). Inside: General, Home, Similar scenes, with
 * the last-used one remembered (goon-ui-options-tab). Every change saves at once.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.op || !api) return;
  const React = api.React, h = React.createElement;
  const { useState, useEffect } = React;

  const TAB_KEY = "goon-ui";
  const LS_TAB = "goon-ui-options-tab";

  // ----------------------------------------------------------- small fields --
  function Row(props) {
    return h("div", { className: "gu-set-row" },
      h("div", { className: "gu-set-label" }, props.label, props.hint ? h("div", { className: "gu-set-hint" }, props.hint) : null),
      h("div", { className: "gu-set-field" }, props.children));
  }
  function Select(props) {
    return h("select", { className: "form-control gu-input", value: props.value, onChange: (e) => props.onChange(e.target.value) },
      props.options.map(([v, l]) => h("option", { key: v, value: v }, l)));
  }
  function Num(props) {
    return h("input", { type: "number", className: "form-control gu-input gu-input--num", value: props.value, min: props.min, max: props.max,
      placeholder: props.placeholder || "", onChange: (e) => props.onChange(e.target.value === "" ? "" : Number(e.target.value)) });
  }
  function Toggle(props) {
    return h("label", { className: "gu-check" },
      h("input", { type: "checkbox", checked: !!props.value, onChange: (e) => props.onChange(e.target.checked) }),
      h("span", null, props.label));
  }

  // Tag pick list: one search box (name and alias) over a scrolling list with scene counts.
  let allTags = null;
  function useTags() {
    const [tags, set] = useState(allTags || []);
    useEffect(() => {
      if (allTags) return;
      G.gql("{ findTags(filter: {per_page: -1, sort: \"name\"}) { tags { id name aliases scene_count } } }", null, { raw: true })
        .then((d) => { allTags = d.findTags.tags; set(allTags); }).catch(() => {});
    }, []);
    return tags;
  }
  function TagPicker(props) {
    const tags = useTags();
    const [q, setQ] = useState("");
    const chosen = new Set(props.value || []);
    const ql = q.trim().toLowerCase();
    const list = tags.filter((t) => !ql || t.name.toLowerCase().includes(ql) || (t.aliases || []).some((a) => a.toLowerCase().includes(ql)));
    const flip = (id) => { const n = new Set(chosen); n.has(id) ? n.delete(id) : n.add(id); props.onChange([...n]); };
    return h("div", { className: "gu-picker" },
      chosen.size ? h("div", { className: "gu-picker-chosen" }, tags.filter((t) => chosen.has(t.id)).map((t) =>
        h("button", { key: t.id, type: "button", className: "gu-chip gu-chip--on", onClick: () => flip(t.id), title: "Remove" }, t.name, " ×"))) : null,
      h("input", { className: "form-control gu-input", placeholder: props.compact ? "Type to find a tag (name or alias)" : "Search tags (name or alias)", value: q, onChange: (e) => setQ(e.target.value) }),
      props.compact && !ql ? null : h("div", { className: "gu-picker-list" }, list.slice(0, 300).map((t) => h("button", {
        key: t.id, type: "button", className: "gu-picker-item" + (chosen.has(t.id) ? " gu-picker-item--on" : ""), onClick: () => flip(t.id),
      }, h("span", null, t.name), h("span", { className: "gu-muted" }, t.scene_count)))));
  }

  // Gender field: type, and it suggests the genders Stash knows.
  const GENDERS = [["FEMALE", "Female"], ["MALE", "Male"], ["TRANSGENDER_FEMALE", "Transgender Female"], ["TRANSGENDER_MALE", "Transgender Male"], ["INTERSEX", "Intersex"], ["NON_BINARY", "Non-Binary"]];
  function GenderField(props) {
    const [q, setQ] = useState("");
    const chosen = props.value || [];
    const ql = q.trim().toLowerCase();
    const sugg = ql ? GENDERS.filter(([v, l]) => l.toLowerCase().includes(ql) && chosen.indexOf(v) < 0) : [];
    const add = (v) => { props.onChange(chosen.concat([v])); setQ(""); };
    return h("div", { className: "gu-gender-field" },
      h("div", { className: "gu-picker-chosen" },
        chosen.length ? chosen.map((v) => h("button", { key: v, type: "button", className: "gu-chip gu-chip--on",
          onClick: () => props.onChange(chosen.filter((x) => x !== v)) }, (GENDERS.find((g) => g[0] === v) || [v, v])[1], " ×"))
          : h("span", { className: "gu-muted" }, "Every gender counts")),
      h("input", { className: "form-control gu-input", placeholder: "Type a gender…", value: q, onChange: (e) => setQ(e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter" && sugg[0]) { e.preventDefault(); add(sugg[0][0]); } } }),
      sugg.length ? h("div", { className: "gu-suggest" }, sugg.map(([v, l]) => h("button", { key: v, type: "button", className: "gu-picker-item", onClick: () => add(v) }, l))) : null);
  }

  const FACTORS = [
    ["performers", "Shared performers", "Performers in both scenes (only the genders below count)"],
    ["tags", "Shared tags", "Tags in both scenes"],
    ["studio", "Same studio", ""],
    ["filename", "File name", "Keywords both file names share"],
    ["o", "O's", "Your O count on the scene"],
    ["plays", "Plays", "Your play count on the scene"],
    ["rating", "Rating", "The scene's rating"],
    ["date", "Release date", "Close to the scene's date"],
    ["length", "Length", "Similar duration"],
  ];
  function Weights(props) {
    const w = props.value || {};
    return h("div", { className: "gu-weights" }, FACTORS.map(([k, label, hint]) => h("div", { key: k, className: "gu-weight" },
      h("div", null, h("div", null, label), hint ? h("div", { className: "gu-set-hint" }, hint) : null),
      h("div", { className: "gu-seg" }, [0, 1, 2, 3, 4, 5].map((n) => h("button", {
        key: n, type: "button", className: "gu-seg-btn" + ((w[k] || 0) === n ? " gu-seg-btn--on" : ""),
        onClick: () => props.onChange(Object.assign({}, w, { [k]: n })),
      }, n))))));
  }
  function Watched(props) {
    return h("div", { className: "gu-seg" }, [0, 10, 20, 30, 40, 50, 75, 100].map((n) => h("button", {
      key: n, type: "button", className: "gu-seg-btn" + (props.value === n ? " gu-seg-btn--on" : ""), onClick: () => props.onChange(n),
    }, n + "%")));
  }

  // --------------------------------------------------------------- the tabs --
  function General(props) {
    const o = props.o;
    const ot = Object.assign({ straight: [], gay: [], trans: [] }, o.orientationTags || {});
    const saveOT = (patch) => G.saveOptions({ orientationTags: Object.assign({}, ot, patch) });
    const ox = Object.assign({ straight: false, gay: false, trans: false }, o.orientationExclude || {});
    const saveOX = (patch) => G.saveOptions({ orientationExclude: Object.assign({}, ox, patch) });
    return h(React.Fragment, null,
      h("h6", null, "Orientation"),
      h(Row, { label: "Default", hint: "Each new visit starts here. The top bar changes it for the visit." },
        h(Select, { value: o.orientationDefault, onChange: (v) => G.saveOptions({ orientationDefault: v }),
          options: [["straight", "Straight"], ["gay", "Gay"], ["trans", "Trans"], ["all", "All"]] })),
      h(Row, { label: "Name in the browser tab", hint: "Shown instead of \"Stash\" in the tab title. Blank = Stash." },
        h("input", { className: "form-control gu-input", placeholder: "Stash", maxLength: 40, value: o.tabName || "",
          onChange: (e) => G.saveOptions({ tabName: e.target.value }) })),
      h(Row, { label: "You are", hint: "Performers list: Straight shows the other gender, Gay your own. Trans shows trans performers." },
        h(Select, { value: o.orientationViewer || "man", onChange: (v) => G.saveOptions({ orientationViewer: v }),
          options: [["man", "A man (Straight: women, Gay: men)"], ["woman", "A woman (Straight: men, Gay: women)"]] })),
      [["straight", "Straight"], ["gay", "Gay"], ["trans", "Trans"]].map(([k, label]) => h(Row, { key: k, label: label,
        hint: "Its tags (any of them). None: no tag needed." },
        h("div", null,
          h(TagPicker, { compact: true, value: ot[k], onChange: (v) => saveOT({ [k]: v }) }),
          h(Toggle, { value: ox[k], onChange: (v) => saveOX({ [k]: v }), label: "Without the other orientations' tags" })))),
      h("div", { className: "gu-set-note" }, "Each orientation shows scenes with its tags, and with the box ticked none of the other orientations' tags. With no tags and no tick it shows everything. Scenes and the Performers, Studios and Tags lists are filtered; a change applies on the next page load."),
      h("h6", null, "SFW"),
      h(Row, { label: "SFW mode", hint: "Hides every picture and pauses video. Esc flips it. Shared by every device." }, h(G.sfw.Switch)));
  }

  function Home(props) {
    const hm = props.o.home;
    const save = (patch) => G.saveOptions({ home: patch });
    return h(React.Fragment, null,
      h("h6", null, "Layout"),
      h(Row, { label: "Recommended scenes", hint: "First in the grid, before the divider. Any number; 0 = none." },
        h(Num, { value: hm.recommended, min: 0, max: 200, onChange: (v) => save({ recommended: v === "" ? 0 : Math.max(0, Math.round(v)) }) })),
      h(Row, { label: "Scenes per page", hint: "Recommended scenes count toward this." },
        h(Num, { value: hm.perPage, min: 8, max: 200, onChange: (v) => save({ perPage: v || 40 }) })),
      h("h6", null, "The grid"),
      h(Row, { label: "Sort" },
        h("div", { className: "gu-inline" },
          h(Select, { value: hm.sort, onChange: (v) => save({ sort: v }), options: [["random", "Random"], ["play_count", "Most played"], ["o_counter", "Most O'd"], ["rating", "Rating"], ["created_at", "Newest added"], ["date", "Release date"], ["last_played_at", "Last played"], ["duration", "Length"], ["title", "Title"]] }),
          h(Select, { value: hm.direction, onChange: (v) => save({ direction: v }), options: [["desc", "↓ Descending"], ["asc", "↑ Ascending"]] }))),
      h(Row, { label: "Only" },
        h("div", null,
          h(Toggle, { label: "Favourite performers' scenes", value: hm.favoritesOnly, onChange: (v) => save({ favoritesOnly: v }) }),
          h(Toggle, { label: "Queue (scenes in your Queue)", value: hm.watchLaterOnly, onChange: (v) => save({ watchLaterOnly: v }) }))),
      h(Row, { label: "Play count", hint: "From / to. 0 to 0 = never played. Empty = any." },
        h("div", { className: "gu-inline" },
          h(Num, { value: hm.playMin, min: 0, placeholder: "from", onChange: (v) => save({ playMin: v }) }),
          h("span", null, "to"),
          h(Num, { value: hm.playMax, min: 0, placeholder: "to", onChange: (v) => save({ playMax: v }) }))),
      h(Row, { label: "Tags to include", hint: "Scenes with any of these." }, h(TagPicker, { value: hm.includeTags, onChange: (v) => save({ includeTags: v }) })),
      h(Row, { label: "Tags to leave out" }, h(TagPicker, { value: hm.excludeTags, onChange: (v) => save({ excludeTags: v }) })),
      h("h6", null, "Recommended"),
      h("div", { className: "gu-set-note" }, "Picks one of your 10 most played tags at random, then a random scene with it, and finds scenes like that one."),
      h(Weights, { value: hm.weights, onChange: (v) => save({ weights: v }) }),
      h(Row, { label: "Genders that count", hint: "For shared performers." }, h(GenderField, { value: hm.genders, onChange: (v) => save({ genders: v }) })),
      h(Row, { label: "Match to watched", hint: "At most this share may be scenes you've played." }, h(Watched, { value: hm.watched, onChange: (v) => save({ watched: v }) })),
      h(Row, { label: "Recently played", hint: "0 to 5: how often the start scene is one of your 20 last played instead of a top tag." },
        h("div", { className: "gu-seg" }, [0, 1, 2, 3, 4, 5].map((n) => h("button", {
          key: n, type: "button", className: "gu-seg-btn" + ((hm.recent || 0) === n ? " gu-seg-btn--on" : ""), onClick: () => save({ recent: n }),
        }, n)))),
      h(Row, { label: "Recently played shown", hint: "This share of the recommended are recently played scenes, mixed in." },
        h(Watched, { value: hm.recentShare, onChange: (v) => save({ recentShare: v }) })));
  }

  function Similar(props) {
    const s = props.o.similar;
    const save = (patch) => G.saveOptions({ similar: patch });
    return h(React.Fragment, null,
      h("h6", null, "Importance"),
      h("div", { className: "gu-set-note" }, "Similar scenes under the player. Each scene scores points for each of these, times its importance."),
      h(Weights, { value: s.weights, onChange: (v) => save({ weights: v }) }),
      h("h6", null, "Performers"),
      h(Row, { label: "Genders that count", hint: "Only these genders count as shared performers." }, h(GenderField, { value: s.genders, onChange: (v) => save({ genders: v }) })),
      h("h6", null, "Watched"),
      h(Row, { label: "Match to watched", hint: "At most this share may be scenes you've played." }, h(Watched, { value: s.watched, onChange: (v) => save({ watched: v }) })));
  }

  function Queue(props) {
    const q = Object.assign({}, G.DEFAULTS.queue, props.o.queue || {});
    const save = (patch) => G.saveOptions({ queue: patch });
    const sk = Object.assign({}, G.DEFAULTS.queue.skim, q.skim || {});
    const saveSkim = (k, v) => save({ skim: Object.assign({}, sk, { [k]: v }) });
    return h(React.Fragment, null,
      h("h6", null, "Layout"),
      h(Row, { label: "Recommended scenes", hint: "After the last queue scene, past the divider. Any number; 0 = none." },
        h(Num, { value: q.recommended, min: 0, max: 200, onChange: (v) => save({ recommended: v === "" ? 0 : Math.max(0, Math.round(v)) }) })),
      h(Row, { label: "Hide recommended", hint: "Also a switch on the Queue page." },
        h(Toggle, { label: "Only the queue", value: q.hideRecommended, onChange: (v) => save({ hideRecommended: v }) })),
      h("h6", null, "Skim"),
      h("div", { className: "gu-set-note" }, "The Skim button on the Queue page: starts each scene this far in, plays a bit, jumps ahead, until this far from the end, then the next scene. A click or any key goes back to normal playback."),
      ...[["intro", "Skip intro (seconds)", 0], ["play", "Play for (seconds)", 1], ["gap", "Then jump (seconds)", 1], ["end", "Skip the end (seconds)", 0]].map(([k, label, min]) =>
        h(Row, { key: k, label, hint: min ? "At least 1." : "0 = none." },
          h(Num, { value: sk[k], min, max: 3600, onChange: (v) => saveSkim(k, v === "" ? (min ? sk[k] : 0) : Math.max(min, Math.round(v))) }))),
      h("h6", null, "Recommended"),
      h("div", { className: "gu-set-note" }, "Starts from a random scene in your Queue and finds scenes like it (never ones already queued). Play now and Shuffle carry on into them."),
      h(Weights, { value: q.weights, onChange: (v) => save({ weights: v }) }),
      h(Row, { label: "Genders that count", hint: "For shared performers." }, h(GenderField, { value: q.genders, onChange: (v) => save({ genders: v }) })),
      h(Row, { label: "Match to watched", hint: "At most this share may be scenes you've played." }, h(Watched, { value: q.watched, onChange: (v) => save({ watched: v }) })));
  }

  const TABS = [["general", "General", General], ["home", "Home", Home], ["queue", "Queue", Queue], ["similar", "Similar scenes", Similar]];
  function Panel() {
    const o = G.useOptions();
    const [tab, setTab] = useState(() => G.readLS(LS_TAB, "general"));
    const pick = (k) => { setTab(k); G.writeLS(LS_TAB, k); };
    const cur = TABS.find((t) => t[0] === tab) || TABS[0];
    return h("div", { className: "gu-settings" },
      h("h1", null, "Goon UI"),
      h("div", { className: "gu-tabs" }, TABS.map(([k, label]) => h("button", { key: k, type: "button",
        className: "gu-tab" + (k === cur[0] ? " gu-tab-on" : ""), onClick: () => pick(k) }, label))),
      h("div", { className: "gu-settings-body" }, h(cur[2], { o })));
  }

  // ------------------------------------------------------------ placement --
  const host = document.createElement("div");
  host.id = "gu-settings-host";
  G.mount(host, Panel);

  // Stash rewrites an unknown ?tab= to Tasks, so our tab is "on" by a flag kept in this tab
  // (set by our link or a #goon-ui address, cleared by any other settings tab or leaving Settings).
  const SS_ON = "goon-ui.settings-on";
  function onSettings() { return window.location.pathname.replace(/\/+$/, "") === "/settings"; }
  function setOn(v) { try { v ? sessionStorage.setItem(SS_ON, "1") : sessionStorage.removeItem(SS_ON); } catch (e) { /* ignore */ } }
  function onOurTab() {
    if (!onSettings()) { setOn(false); return false; }
    if (window.location.hash === "#" + TAB_KEY || new URLSearchParams(window.location.search).get("tab") === TAB_KEY) setOn(true);
    try { return sessionStorage.getItem(SS_ON) === "1"; } catch (e) { return false; }
  }
  // Any other settings tab turns ours off.
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a.nav-link[id^='configuration-tabs-tab-']");
    if (a && a.id !== "configuration-tabs-tab-goon-ui") { setOn(false); setTimeout(place, 0); setTimeout(place, 250); }
  }, true);

  function place() {
    const iface = document.getElementById("configuration-tabs-tab-interface");
    if (!iface) { if (host.parentElement) host.remove(); return; }
    const item = iface.closest(".nav-item");
    let ours = document.getElementById("configuration-tabs-tab-goon-ui");
    if (!ours) {
      const wrap = document.createElement("div");
      wrap.className = "nav-item";
      ours = document.createElement("a");
      ours.id = "configuration-tabs-tab-goon-ui";
      ours.href = "/settings#" + TAB_KEY;
      ours.className = "nav-link";
      ours.setAttribute("role", "tab");
      ours.textContent = "Goon UI";
      ours.addEventListener("click", (e) => { e.preventDefault(); setOn(true); G.navigate("/settings?tab=interface#" + TAB_KEY); setTimeout(place, 0); setTimeout(place, 250); });
      wrap.appendChild(ours);
      item.parentElement.insertBefore(wrap, item.nextSibling);
    } else if (ours.parentElement.previousElementSibling !== item) {
      item.parentElement.insertBefore(ours.parentElement, item.nextSibling);
    }
    const on = onOurTab();
    ours.classList.toggle("active", on);
    if (on) {
      document.querySelectorAll('#configuration-tabs-tabs a.nav-link.active, .nav-pills a.nav-link.active').forEach((a) => { if (a !== ours) a.classList.remove("active"); });
      const area = document.getElementById("settings-container");
      if (area && host.parentElement !== area) area.appendChild(host);
    } else if (host.parentElement) {
      host.remove();
    }
    document.documentElement.classList.toggle("gu-settings-on", on);
  }
  G.keepPlaced(place);
  window.addEventListener("hashchange", place);
  window.addEventListener("popstate", () => setTimeout(place, 0));
})();
