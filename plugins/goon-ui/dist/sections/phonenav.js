/*
 * Goon UI - phone navigation (screens under 768px). No top bar, no bottom bar: two small icons
 * stacked in the top left, pinned while scrolling.
 *   ☰  slides out a thin strip: Home, Scenes, Performers, Tags, and ⌄ which opens a horizontal
 *      row with everything else (Studios, orientation, tasks, Insights, Browser, Cleanup,
 *      settings). The strip stays open until its ✕.
 *   SFW a tiny toggle, the same as on desktop.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.ui || !api) return;
  const React = api.React, h = React.createElement;
  const MQ = window.matchMedia("(max-width: 767.98px)");

  const svg = (d, fill) => h("svg", { viewBox: "0 0 24 24", width: 20, height: 20, fill: fill ? "currentColor" : "none", stroke: "currentColor",
    strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d }));
  const P = {
    scenes: "M7 4l13 8-13 8z",
    performers: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6",
    tags: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
    studios: "M3 7h13v10H3zM16 10l5-3v10l-5-3",
    gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
    broom: "M19 3l-8 8M9 11l4 4-3 6-7-7 6-3z",
  };

  function usePath() {
    const [p, setP] = React.useState(location.pathname);
    React.useEffect(() => {
      const t = setInterval(() => { if (location.pathname !== p) setP(location.pathname); }, 300);
      return () => clearInterval(t);
    }, [p]);
    return p;
  }
  function usePhone() {
    const [on, setOn] = React.useState(MQ.matches);
    React.useEffect(() => { const f = () => setOn(MQ.matches); MQ.addEventListener("change", f); return () => MQ.removeEventListener("change", f); }, []);
    return on;
  }

  function Item(props) {
    const on = props.href && (props.href === "/" ? props.path === "/" : props.path.indexOf(props.href) === 0);
    return h("a", { href: props.href || "#", className: "gu-pn-item" + (on ? " on" : ""), title: props.label,
      onClick: (e) => { e.preventDefault(); if (props.onClick) props.onClick(); else G.navigate(props.href); } },
      props.icon, props.text ? h("span", null, props.label) : null);
  }

  function PhoneNav() {
    const phone = usePhone();
    const path = usePath();
    const [open, setOpen] = React.useState(false);
    const [more, setMore] = React.useState(false);
    if (!phone) return null;
    const other = (id) => document.getElementById(id);
    return h(React.Fragment, null,
      h("div", { className: "gu-pn-icons" + (open ? " gu-pn-icons--hidden" : "") },
        h("button", { type: "button", className: "gu-pn-btn", title: "Menu", onClick: () => setOpen(true) }, G.icon("menu", 18)),
        G.sfw ? h(G.sfw.Switch, { compact: true }) : null),
      h("div", { className: "gu-pn-strip" + (open ? " open" : ""), "aria-hidden": !open },
        h("div", { className: "gu-pn-row" },
          h(Item, { path, href: "/", label: "Home", icon: G.icon("home", 20) }),
          h(Item, { path, href: "/scenes", label: "Scenes", icon: svg(P.scenes, true) }),
          h(Item, { path, href: "/performers", label: "Performers", icon: svg(P.performers) }),
          h(Item, { path, href: "/tags", label: "Tags", icon: svg(P.tags) }),
          h("button", { type: "button", className: "gu-pn-item gu-pn-more" + (more ? " on" : ""), title: "More", onClick: () => setMore(!more) }, G.icon("chevDown", 20)),
          h("button", { type: "button", className: "gu-pn-item gu-pn-close", title: "Close", onClick: () => { setOpen(false); setMore(false); } }, G.icon("close", 20))),
        more ? h("div", { className: "gu-pn-more-row" },
          h(Item, { path, href: "/studios", label: "Studios", icon: svg(P.studios), text: true }),
          G.ui.Orientation ? h("div", { className: "gu-pn-orient" }, h(G.ui.Orientation)) : null,
          G.ui.TasksIcon ? h("div", { className: "gu-pn-item gu-pn-tasks" }, h(G.ui.TasksIcon), h("span", null, "Tasks")) : null,
          h(Item, { path, href: "/insights", label: "Insights", icon: G.icon("chart", 20), text: true }),
          other("goon-browser-nav") ? h(Item, { path, href: "/browser", label: "Browser", icon: svg(P.globe), text: true, onClick: () => other("goon-browser-nav").click() }) : null,
          other("goon-cleanup-nav") ? h(Item, { path, href: "/cleanup", label: "Cleanup", icon: svg(P.broom), text: true, onClick: () => other("goon-cleanup-nav").click() }) : null,
          h(Item, { path, href: "/settings", label: "Settings", icon: svg(P.gear), text: true })) : null));
  }

  const host = document.createElement("div");
  host.id = "gu-phone-nav";
  const place = () => { if (!host.parentNode && document.body) { document.body.appendChild(host); G.mount(host, PhoneNav, {}); } };
  if (document.body) place(); else document.addEventListener("DOMContentLoaded", place);
})();
