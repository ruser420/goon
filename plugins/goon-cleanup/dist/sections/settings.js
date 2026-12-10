/*
 * Cleanup - Settings page (⚙ at the right end of the page bar, address /cleanup/settings).
 * The only place to change them (stored in Stash's plugin settings store, not shown on Settings > Plugins):
 *   searxngUrl      SearXNG server as Stash reaches it (web image search; empty = off)
 *   webSearchWords  words added to every performer web search
 *   webMinHeight    smaller web images are hidden (px)
 *   webResults      web images per search
 * Tabs across the top (CLAUDE.md section 10): SearXNG. Every change saves on its own.
 * "Test" asks the server from inside Stash (scripts/sections/web.py), the same way searches do.
 * Classes start with cu-set-.
 */
(function () {
  "use strict";
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  // tabs across the top (CLAUDE.md section 10); the last one used is remembered in this browser
  const TABS = [{ id: "searxng", label: "SearXNG" }];
  const TAB_KEY = "goon-cleanup-options-tab";
  function startTab() {
    try { const t = window.localStorage.getItem(TAB_KEY); if (TABS.some((x) => x.id === t)) return t; } catch (e) { /* no storage */ }
    return TABS[0].id;
  }

  function Page({ onExit }) {
    const C = window.Cleanup;
    const { useState, useEffect, useRef } = C.React;
    const D = C.SETTINGS_DEFAULTS;
    const [tab, setTab] = useState(startTab);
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
      C.getSettings().then((s) => setV({ searxngUrl: s.searxngUrl, webSearchWords: s.webSearchWords,
        webMinHeight: String(s.webMinHeight), webResults: String(s.webResults) }))
        .catch((e) => setState({ ok: false, text: "Couldn't load the settings: " + e.message }));
      return () => clearTimeout(timer.current);
    }, []);
    const pickTab = (id) => { setTab(id); try { window.localStorage.setItem(TAB_KEY, id); } catch (e) { /* no storage */ } };

    // every change saves on its own, a moment after typing stops
    const n = (x, d, lo, hi) => { const y = parseInt(x, 10); return isNaN(y) ? d : Math.max(lo, Math.min(hi, y)); };
    function save(x) {
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        try {
          await C.setConfig({ searxngUrl: x.searxngUrl.trim().replace(/\/+$/, ""), webSearchWords: x.webSearchWords.trim(),
            webMinHeight: n(x.webMinHeight, D.webMinHeight, 0, 5000), webResults: n(x.webResults, D.webResults, 1, 100) });
          setState({ ok: true, text: "Saved." });
        } catch (e) { setState({ ok: false, text: "Couldn't save: " + e.message }); }
      }, 600);
    }
    const set = (k) => (e) => { const x = Object.assign({}, v, { [k]: e.target.value }); setV(x); setState(null); save(x); };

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

    let body;
    if (!v) body = h("div", { className: "cu-set-help" }, state ? state.text : "Loading…");
    else if (tab === "searxng") {
      body = h("div", null,
        h("h6", null, "Web image search"),
        h("div", { className: "cu-set-help cu-set-intro" }, "Used by Performers › Coverart's Web source. Searches run from inside Stash, so use the address Stash reaches the server at."),
        row("Server address",
          h("div", { className: "cu-set-inline" },
            h("input", { className: "form-control form-control-sm", value: v.searxngUrl, placeholder: "http://searxng:8080", onChange: set("searxngUrl") }),
            h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: !v.searxngUrl.trim(), onClick: runTest }, "Test")),
          "Empty = web search off. SearXNG needs the json format turned on in its settings.yml."),
        test ? h("div", { className: test.ok ? "cu-set-ok cu-set-under" : "cu-set-err cu-set-under" }, test.text) : null,
        row("Search words", h("input", { className: "form-control form-control-sm", value: v.webSearchWords, placeholder: D.webSearchWords, onChange: set("webSearchWords") }),
          `Added to every performer search, e.g. "Jane Doe ${v.webSearchWords.trim() || D.webSearchWords}". Default: ${D.webSearchWords}`),
        row("Minimum height", h("input", { type: "number", min: 0, className: "form-control form-control-sm cu-set-num", value: v.webMinHeight, onChange: set("webMinHeight") }),
          `Pixels; smaller images (thumbnails) are hidden. Default: ${D.webMinHeight}`),
        row("Number of results", h("input", { type: "number", min: 1, max: 100, className: "form-control form-control-sm cu-set-num", value: v.webResults, onChange: set("webResults") }),
          `Web images loaded per search (1-100). Default: ${D.webResults}`));
    }

    return h("div", { className: "cu-set" },
      h("div", { className: "cu-set-head" },
        h("h4", { className: "m-0" }, "Cleanup settings"),
        h("div", { className: "cu-set-inline" },
          state ? h("span", { className: state.ok ? "cu-set-ok" : "cu-set-err" }, state.text) : null,
          h("button", { type: "button", className: "btn btn-sm btn-secondary", title: "Back to the page you came from (Esc)",
            onClick: onExit }, "✕ Close"))),
      h("div", { className: "cu-tabs" }, TABS.map((t) => h("button", { key: t.id, type: "button",
        className: "cu-tab" + (tab === t.id ? " cu-tab-on" : ""), onClick: () => pickTab(t.id) }, t.label))),
      h("div", { className: "cu-set-body" }, body));
  }

  window.CleanupSettings = { Page };
})();
