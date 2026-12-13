/*
 * Cleanup - its settings, shown as a "Goon Cleanup" tab in Stash's Settings (under Goon UI's tab,
 * above Goon Browser's; right after Interface when Goon UI isn't installed). The ⚙ at the right end
 * of Cleanup's page bar opens it; the old address /cleanup/settings goes there too.
 * The only place to change them (stored in Stash's plugin settings store, not shown on Settings > Plugins):
 *   General tab
 *     searxngUrl         SearXNG server as Stash reaches it (web image search; empty = off)
 *     webResults         web images per search (every Coverart page)
 *   Coverart tab, one sub-tab per section
 *     Performers  webSearchWords, webMinHeight
 *     Studios     studioSearchWords, studioMinWidth, studioPngOnly (PNG only box starts ticked)
 *     Tags        tagSearchWords, tagMinWidth, tagGifOnly (GIF only box starts ticked)
 *   Files tab      Scenes › Files patterns and auto-rename (scenes-files.js SettingsTab, files* keys)
 * Tabs across the top (CLAUDE.md section 10); the last tab and sub-tab used are remembered.
 * Every change saves on its own. "Test" asks the server from inside Stash (scripts/sections/web.py),
 * the same way searches do. Classes start with cu-set- (tabs: cu-tab, shared look).
 */
(function () {
  "use strict";
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  // tabs across the top (CLAUDE.md section 10); the last ones used are remembered in this browser
  const TABS = [{ id: "general", label: "General" }, { id: "coverart", label: "Coverart" }, { id: "files", label: "Files" }];
  const SUBTABS = { coverart: [{ id: "performers", label: "Performers" }, { id: "studios", label: "Studios" }, { id: "tags", label: "Tags" }] };
  const TAB_KEY = "goon-cleanup-options-tab";
  const SUB_KEY = "goon-cleanup-options-subtab";
  function remembered(key, list) {
    try { const t = window.localStorage.getItem(key); if (list.some((x) => x.id === t)) return t; } catch (e) { /* no storage */ }
    return list[0].id;
  }
  function remember(key, id) { try { window.localStorage.setItem(key, id); } catch (e) { /* no storage */ } }

  const NUMS = { webResults: [1, 100], webMinHeight: [0, 5000], studioMinWidth: [0, 5000], tagMinWidth: [0, 5000] };
  const TEXTS = ["searxngUrl", "webSearchWords", "studioSearchWords", "tagSearchWords"];
  const BOOLS = ["studioPngOnly", "tagGifOnly"];

  function Page({ onExit }) {
    const C = window.Cleanup;
    const { useState, useEffect, useRef } = C.React;
    const D = C.SETTINGS_DEFAULTS;
    const [tab, setTab] = useState(() => remembered(TAB_KEY, TABS));
    const [sub, setSub] = useState(() => remembered(SUB_KEY, SUBTABS.coverart));
    const [v, setV] = useState(null);
    const [state, setState] = useState(null);   // { ok, text } - "Saved." / error
    const [test, setTest] = useState(null);     // { ok, text }
    const timer = useRef(null);

    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && onExit) onExit(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [onExit]);
    useEffect(() => {
      C.getSettings().then((s) => {
        const x = {};
        TEXTS.forEach((k) => { x[k] = s[k]; });
        Object.keys(NUMS).forEach((k) => { x[k] = String(s[k]); });
        BOOLS.forEach((k) => { x[k] = !!s[k]; });
        setV(x);
      }).catch((e) => setState({ ok: false, text: "Couldn't load the settings: " + e.message }));
      return () => clearTimeout(timer.current);
    }, []);
    const pickTab = (id) => { setTab(id); remember(TAB_KEY, id); };
    const pickSub = (id) => { setSub(id); remember(SUB_KEY, id); };

    // every change saves on its own, a moment after typing stops
    const n = (x, d, lo, hi) => { const y = parseInt(x, 10); return isNaN(y) ? d : Math.max(lo, Math.min(hi, y)); };
    function save(x) {
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        const out = {};
        TEXTS.forEach((k) => { out[k] = String(x[k] || "").trim(); });
        out.searxngUrl = out.searxngUrl.replace(/\/+$/, "");
        Object.entries(NUMS).forEach(([k, [lo, hi]]) => { out[k] = n(x[k], D[k], lo, hi); });
        BOOLS.forEach((k) => { out[k] = !!x[k]; });
        try {
          await C.setConfig(out);
          setState({ ok: true, text: "Saved." });
        } catch (e) { setState({ ok: false, text: "Couldn't save: " + e.message }); }
      }, 600);
    }
    const set = (k) => (e) => { const x = Object.assign({}, v, { [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }); setV(x); setState(null); save(x); };

    async function runTest() {
      setTest({ ok: true, text: "Testing…" });
      try {
        const r = await C.op("web.test", { url: v.searxngUrl.trim() });
        setTest({ ok: true, text: `Works: ${r.results} image results for "test"` + (r.engines.length ? ` from ${r.engines.join(", ")}.` : ".") });
      } catch (e) { setTest({ ok: false, text: e.message }); }
    }

    const row = (label, field, hint) => h("div", { className: "cu-set-row" },
      h("label", { className: "cu-set-label" }, label),
      h("div", null, field, hint ? h("div", { className: "cu-set-help" }, hint) : null));
    const text = (k) => h("input", { className: "form-control form-control-sm", value: v[k], placeholder: D[k], onChange: set(k) });
    const num = (k) => h("input", { type: "number", min: NUMS[k][0], max: NUMS[k][1], className: "form-control form-control-sm cu-set-num", value: v[k], onChange: set(k) });
    const tick = (k, label) => h("label", { className: "cu-set-inline m-0" }, h("input", { type: "checkbox", checked: !!v[k], onChange: set(k) }), " " + label);
    const words = (k, example, what) => row("Search words", text(k),
      `Added to every ${what} search, e.g. "${example} ${String(v[k]).trim() || D[k]}". Default: ${D[k]}`);
    const noServer = v && !v.searxngUrl.trim()
      ? h("div", { className: "cu-set-help cu-set-intro" }, "Web search is off until the SearXNG server is set in General.") : null;

    let body;
    if (!v) body = h("div", { className: "cu-set-help" }, state ? state.text : "Loading…");
    else if (tab === "general") {
      body = h("div", null,
        h("h6", null, "SearXNG server"),
        h("div", { className: "cu-set-help cu-set-intro" }, "Web image search for every Coverart page. Searches run from inside Stash, so use the address Stash reaches the server at."),
        row("Server address",
          h("div", { className: "cu-set-inline" },
            h("input", { className: "form-control form-control-sm", value: v.searxngUrl, placeholder: "http://searxng:8080", onChange: set("searxngUrl") }),
            h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: !v.searxngUrl.trim(), onClick: runTest }, "Test")),
          "Empty = web search off. SearXNG needs the json format turned on in its settings.yml."),
        test ? h("div", { className: test.ok ? "cu-set-ok cu-set-under" : "cu-set-err cu-set-under" }, test.text) : null,
        row("Number of results", num("webResults"), `Web images loaded per search, on every Coverart page (1-100). Default: ${D.webResults}`));
    } else if (tab === "files") {
      body = window.CleanupFiles ? h(window.CleanupFiles.SettingsTab) : h("div", { className: "cu-set-help" }, "Files didn't load.");
    } else if (tab === "coverart") {
      let part;
      if (sub === "performers") {
        part = h("div", null,
          h("h6", null, "Performers › Coverart"), noServer,
          words("webSearchWords", "Jane Doe", "performer"),
          row("Minimum height", num("webMinHeight"), `Pixels; shorter images (thumbnails) are hidden. Default: ${D.webMinHeight}`));
      } else if (sub === "studios") {
        part = h("div", null,
          h("h6", null, "Studios › Coverart"), noServer,
          words("studioSearchWords", "Example Studio", "studio"),
          row("Minimum width", num("studioMinWidth"), `Pixels; narrower images are hidden (logos are wide, not tall). Default: ${D.studioMinWidth}`),
          row("PNG only", tick("studioPngOnly", "Start with PNG only ticked"),
            "Logos with a see-through background are usually PNGs. The box can still be changed on the Web results. Default: on"));
      } else {
        part = h("div", null,
          h("h6", null, "Tags › Coverart"), noServer,
          h("div", { className: "cu-set-help cu-set-intro" }, "Tag images come from the web only (no stash-boxes); the search runs as soon as Modify opens."),
          words("tagSearchWords", "Example Tag", "tag"),
          row("Minimum width", num("tagMinWidth"), `Pixels; narrower images are hidden. Default: ${D.tagMinWidth}`),
          row("GIF only", tick("tagGifOnly", "Start with GIF only ticked"),
            "Unticked shows GIFs and still images. The box can still be changed on the Web results. Default: on"));
      }
      body = h("div", null,
        h("div", { className: "cu-tabs cu-subtabs" }, SUBTABS.coverart.map((t) => h("button", { key: t.id, type: "button",
          className: "cu-tab" + (sub === t.id ? " cu-tab-on" : ""), onClick: () => pickSub(t.id) }, t.label))),
        part);
    }

    return h("div", { className: "cu-set" },
      h("div", { className: "cu-set-head" },
        h("h1", { className: "cu-set-title" }, "Goon Cleanup"),
        h("div", { className: "cu-set-inline" },
          state ? h("span", { className: state.ok ? "cu-set-ok" : "cu-set-err" }, state.text) : null,
          onExit ? h("button", { type: "button", className: "btn btn-sm btn-secondary", title: "Back to the page you came from (Esc)",
            onClick: onExit }, "✕ Close") : null)),
      h("div", { className: "cu-tabs" }, TABS.map((t) => h("button", { key: t.id, type: "button",
        className: "cu-tab" + (tab === t.id ? " cu-tab-on" : ""), onClick: () => pickTab(t.id) }, t.label))),
      h("div", { className: "cu-set-body" }, body));
  }

  // ------------------------------------------------ tab in Stash's Settings --
  // Stash has no hook for a settings tab, so (like Goon UI) a "Goon Cleanup" link is added to its
  // tab list and, while it is on, our panel is drawn in the settings area with Stash's own pane
  // hidden. Address: /settings?tab=interface#goon-cleanup (Stash turns an unknown ?tab= into Tasks).
  // "On" is a flag kept in this browser tab: set by our link or the #goon-cleanup address, cleared
  // by any other settings tab or by leaving Settings.
  const STASH_TAB = "goon-cleanup";
  const LINK_ID = "configuration-tabs-tab-goon-cleanup";
  const SS_ON = "goon-cleanup.settings-on";
  const ADDRESS = "/settings?tab=interface#" + STASH_TAB;
  function setOn(v) { try { v ? sessionStorage.setItem(SS_ON, "1") : sessionStorage.removeItem(SS_ON); } catch (e) { /* ignore */ } }
  function onSettings() { return window.location.pathname.replace(/\/+$/, "") === "/settings"; }
  function onOurTab() {
    if (!onSettings()) { setOn(false); return false; }
    if (window.location.hash === "#" + STASH_TAB) setOn(true);
    try { return sessionStorage.getItem(SS_ON) === "1"; } catch (e) { return false; }
  }

  let host = null;
  function getHost() {
    if (host) return host;
    const C = window.Cleanup, RD = window.PluginApi && window.PluginApi.ReactDOM;
    if (!C || !RD) return null;
    host = document.createElement("div");
    host.id = "cu-settings-host";
    host.className = "cleanup-page";
    const el = C.React.createElement(C.ErrorBoundary || "div", null, C.React.createElement(Page, {}));
    if (RD.createRoot) RD.createRoot(host).render(el); else RD.render(el, host);
    return host;
  }

  function place() {
    const iface = document.getElementById("configuration-tabs-tab-interface");
    if (!iface) { if (host && host.parentElement) host.remove(); document.documentElement.classList.remove("cu-settings-on"); return; }
    // right after Goon UI's tab when it's there, else right after Interface
    const ui = document.getElementById("configuration-tabs-tab-goon-ui");
    const after = ((ui && ui.closest(".nav-item")) || iface.closest(".nav-item"));
    let ours = document.getElementById(LINK_ID);
    if (!ours) {
      const wrap = document.createElement("div");
      wrap.className = "nav-item";
      ours = document.createElement("a");
      ours.id = LINK_ID;
      ours.href = ADDRESS;
      ours.className = "nav-link";
      ours.setAttribute("role", "tab");
      ours.textContent = "Goon Cleanup";
      ours.addEventListener("click", (e) => { e.preventDefault(); setOn(true); window.Cleanup.navigate(ADDRESS); setTimeout(place, 0); setTimeout(place, 250); });
      wrap.appendChild(ours);
    }
    if (ours.parentElement.previousElementSibling !== after) after.parentElement.insertBefore(ours.parentElement, after.nextSibling);
    const on = onOurTab();
    ours.classList.toggle("active", on);
    if (on) {
      document.querySelectorAll("a.nav-link.active[id^='configuration-tabs-tab-']").forEach((a) => { if (a !== ours) a.classList.remove("active"); });
      const area = document.getElementById("settings-container");
      const hst = getHost();
      if (area && hst && hst.parentElement !== area) area.appendChild(hst);
    } else if (host && host.parentElement) {
      host.remove();
    }
    document.documentElement.classList.toggle("cu-settings-on", on);
  }

  // any other settings tab turns ours off
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a.nav-link[id^='configuration-tabs-tab-']");
    if (a && a.id !== LINK_ID) { setOn(false); setTimeout(place, 0); setTimeout(place, 250); }
  }, true);
  let queued = false;
  const run = () => { queued = false; try { place(); } catch (e) { console.warn("[Goon Cleanup] settings tab", e); } };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); setTimeout(run, 150); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("hashchange", run);
  window.addEventListener("popstate", () => setTimeout(run, 0));
  run();

  window.CleanupSettings = { Page, ADDRESS };
})();
