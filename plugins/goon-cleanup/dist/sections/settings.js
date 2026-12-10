/*
 * Cleanup - Settings page (⚙ at the right end of the page bar, address /cleanup/settings).
 * The only place to change them (stored in Stash's plugin settings store, not shown on Settings > Plugins):
 *   searxngUrl      SearXNG server as Stash reaches it (web image search; empty = off)
 *   webSearchWords  words added to every performer web search
 *   webMinHeight    smaller web images are hidden (px)
 *   webResults      web images per search
 * "Test" asks the server from inside Stash (scripts/sections/web.py), the same way searches do.
 * Classes start with cu-set-.
 */
(function () {
  "use strict";
  function h() { return window.Cleanup.React.createElement.apply(null, arguments); }

  function Page({ onExit }) {
    const C = window.Cleanup;
    const { useState, useEffect } = C.React;
    const D = C.SETTINGS_DEFAULTS;
    const [v, setV] = useState(null);
    const [saved, setSaved] = useState(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState(null);     // { ok, text }
    const [test, setTest] = useState(null);     // { ok, text }

    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape" && onExit) onExit(); };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }, [onExit]);
    useEffect(() => {
      C.getSettings().then((s) => { const x = { searxngUrl: s.searxngUrl, webSearchWords: s.webSearchWords,
        webMinHeight: String(s.webMinHeight), webResults: String(s.webResults) }; setV(x); setSaved(x); })
        .catch((e) => setNote({ ok: false, text: "Couldn't load the settings: " + e.message }));
    }, []);
    if (!v) return h("div", { className: "cu-set" }, note ? h("div", { className: "cu-set-err" }, note.text) : "Loading…");

    const set = (k) => (e) => { setV(Object.assign({}, v, { [k]: e.target.value })); setNote(null); };
    const n = (x, d, lo, hi) => { const y = parseInt(x, 10); return isNaN(y) ? d : Math.max(lo, Math.min(hi, y)); };
    const changed = JSON.stringify(v) !== JSON.stringify(saved);

    async function save() {
      setBusy(true); setNote(null);
      const clean = { searxngUrl: v.searxngUrl.trim().replace(/\/+$/, ""), webSearchWords: v.webSearchWords.trim(),
        webMinHeight: n(v.webMinHeight, D.webMinHeight, 0, 5000), webResults: n(v.webResults, D.webResults, 1, 100) };
      try {
        await C.setConfig(clean);
        const x = { searxngUrl: clean.searxngUrl, webSearchWords: clean.webSearchWords,
          webMinHeight: String(clean.webMinHeight), webResults: String(clean.webResults) };
        setV(x); setSaved(x); setNote({ ok: true, text: "Saved." });
      } catch (e) { setNote({ ok: false, text: "Couldn't save: " + e.message }); }
      setBusy(false);
    }
    async function runTest() {
      setTest({ ok: true, text: "Testing…" });
      try {
        const r = await C.op("web.test", { url: v.searxngUrl.trim() });
        setTest({ ok: true, text: `Works: ${r.results} image results for "test"` + (r.engines.length ? ` from ${r.engines.join(", ")}.` : ".") });
      } catch (e) { setTest({ ok: false, text: e.message }); }
    }

    return h("div", { className: "cu-set" },
      h("div", { className: "cu-set-head" },
        h("h4", { className: "m-0" }, "Cleanup settings"),
        h("button", { type: "button", className: "btn btn-sm btn-secondary", title: "Back to the page you came from (Esc)",
          onClick: onExit }, "✕ Close")),
      h("div", { className: "cu-set-box" },
        h("h5", null, "Web image search (SearXNG)"),
        h("div", { className: "cu-set-help" }, "Used by Performers › Coverart's Web source. Searches run from inside Stash, so use the address Stash reaches the server at."),
        h("label", { className: "cu-set-label" }, "Server address"),
        h("div", { className: "cu-set-row" },
          h("input", { className: "form-control form-control-sm", value: v.searxngUrl, placeholder: "http://searxng:8080", onChange: set("searxngUrl") }),
          h("button", { type: "button", className: "btn btn-sm btn-secondary", disabled: !v.searxngUrl.trim(), onClick: runTest }, "Test")),
        h("div", { className: "cu-set-help" }, "Empty = web search off. SearXNG needs the json format turned on in its settings.yml."),
        test ? h("div", { className: test.ok ? "cu-set-ok" : "cu-set-err" }, test.text) : null,
        h("label", { className: "cu-set-label" }, "Words added to every performer search"),
        h("input", { className: "form-control form-control-sm", value: v.webSearchWords, placeholder: D.webSearchWords, onChange: set("webSearchWords") }),
        h("div", { className: "cu-set-help" }, `E.g. "Jane Doe ${v.webSearchWords.trim() || D.webSearchWords}". Default: ${D.webSearchWords}`),
        h("label", { className: "cu-set-label" }, "Minimum image height (pixels)"),
        h("input", { type: "number", min: 0, className: "form-control form-control-sm cu-set-num", value: v.webMinHeight, onChange: set("webMinHeight") }),
        h("div", { className: "cu-set-help" }, `Smaller images are hidden (thumbnails). Default: ${D.webMinHeight}`),
        h("label", { className: "cu-set-label" }, "Number of results"),
        h("input", { type: "number", min: 1, max: 100, className: "form-control form-control-sm cu-set-num", value: v.webResults, onChange: set("webResults") }),
        h("div", { className: "cu-set-help" }, `Web images loaded per search (1-100). Default: ${D.webResults}`)),
      h("div", { className: "cu-set-foot" },
        h("button", { type: "button", className: "btn btn-primary", disabled: busy || !changed, onClick: save }, busy ? "Saving…" : "Save"),
        note ? h("span", { className: note.ok ? "cu-set-ok" : "cu-set-err" }, note.text) : null));
  }

  window.CleanupSettings = { Page };
})();
