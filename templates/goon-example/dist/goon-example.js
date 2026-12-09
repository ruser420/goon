/*
 * Goon Example - main page file.
 *
 * Plain JavaScript using Stash's built-in React (window.PluginApi), no build step.
 * Talks to scripts/backend.py through Stash's runPluginOperation.
 * Address: /example  (never under /plugin/... - a refresh there would 404)
 */
(function () {
  "use strict";

  const PLUGIN_ID = "goon-example";   // the plugin id (folder + <id>.yml) - used for operations and settings
  const ROUTE = "/example";
  const LABEL = "Example";            // top-bar button text

  const api = window.PluginApi;
  if (!api) {
    console.error("[Goon Example] PluginApi not found");
    return;
  }
  const React = api.React;
  const { useState, useEffect } = React;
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

  // quick call to scripts/backend.py
  async function op(mode, args) {
    const d = await gql(
      "mutation($p: ID!, $a: Map) { runPluginOperation(plugin_id: $p, args: $a) }",
      { p: PLUGIN_ID, a: Object.assign({ mode }, args || {}) }
    );
    return d.runPluginOperation;
  }

  function navigate(path) {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  // --------------------------------------------------------------- page --

  function ExamplePage() {
    const [info, setInfo] = useState(null);
    const [error, setError] = useState("");
    useEffect(() => {
      op("ping").then(setInfo).catch((e) => setError(e.message));
    }, []);
    return h("div", { className: "goon-example container-fluid" },
      h("h2", null, "Goon Example"),
      error ? h("div", { className: "alert alert-danger" }, error)
        : h("p", null, info ? `Backend says hello - version ${info.version}` : "Loading..."));
  }

  api.register.route(ROUTE, ExamplePage);

  // --------------------------------------------------- top-bar button --
  // Re-added if Stash redraws the bar. Goon buttons sit together: put a new one after the
  // last existing goon-*-nav button.
  function addNavButton() {
    if (document.getElementById("goon-example-nav")) return;
    const bar = document.querySelector(".navbar-buttons");
    if (!bar) return;
    const goon = bar.querySelectorAll('[id^="goon-"][id$="-nav"]');
    const after = goon.length ? goon[goon.length - 1] : null;
    const b = document.createElement("button");
    b.id = "goon-example-nav";
    b.type = "button";
    b.className = "btn nav-link d-flex align-items-center";
    b.title = "Goon Example";
    b.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px">' +
      '<circle cx="12" cy="12" r="9"/></svg>' +
      "<span>" + LABEL + "</span>";
    b.addEventListener("click", () => navigate(ROUTE));
    bar.insertBefore(b, after ? after.nextSibling : bar.firstChild);
  }
  addNavButton();
  new MutationObserver(addNavButton).observe(document.body, { childList: true, subtree: true });
})();
