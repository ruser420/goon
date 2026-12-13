/*
 * Goon UI - phone navigation (screens under 768px). No top bar, no bottom bar: two small icons
 * stacked in the top left, pinned while scrolling.
 *   ☰  slides out a thin strip: Home, Scenes, Performers, Studios, Tags, and ⌄ which opens a
 *      row of icons: orientation, Queue, Browser, Cleanup, Tasks, Stats, Stash's settings.
 *      The strip closes on its ✕, and by itself once a pick changes the page.
 * Pages start at the very top of the screen; the icons sit over them.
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
    performers: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6",
    tags: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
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

  // The same filled camera / director's chair as the desktop bar (topbar.js)
  const raw = (k) => h("span", { className: "gu-pn-svg", dangerouslySetInnerHTML: { __html: (G.NAV_SVG || {})[k] || "" } });

  function Item(props) {
    const on = props.href && (props.href === "/" ? props.path === "/" : props.path.indexOf(props.href) === 0);
    return h("a", { href: props.href || "#", className: "gu-pn-item" + (on ? " on" : ""), title: props.label,
      onClick: (e) => { e.preventDefault(); if (props.onClick) props.onClick(); else G.navigate(props.href); if (props.done) props.done(); } },
      props.icon, props.text ? h("span", null, props.label) : null);
  }

  // Orientation on the phone: a button that opens its own row of choices (a pop-up would be
  // cut off by the scrolling icon row). Picking one reloads the page, which closes the menu.
  const ORI = [["straight", "Straight", "venus"], ["gay", "Gay", "rainbow"], ["trans", "Trans", "trans"], ["all", "All", "all"]];
  function oIcon(k) { return k === "rainbow" ? h("span", { className: "gu-rainbow", "aria-hidden": "true" }) : G.icon(k, 16); }

  function PhoneNav() {
    const phone = usePhone();
    const path = usePath();
    const [open, setOpen] = React.useState(false);
    const [more, setMore] = React.useState(false);
    const [ori, setOri] = React.useState(false);
    const close = () => { setOpen(false); setMore(false); setOri(false); };
    // a pick that changes the page closes the strip
    const last = React.useRef(path);
    React.useEffect(() => { if (last.current !== path) { last.current = path; close(); } }, [path]);
    if (!phone) return null;
    const O = window.GoonUIOrientation;
    const cur = O ? O.current() : "all";
    const curO = ORI.find((x) => x[0] === cur) || ORI[3];
    const other = (id) => document.getElementById(id);
    return h(React.Fragment, null,
      h("div", { className: "gu-pn-icons" + (open ? " gu-pn-icons--hidden" : "") },
        h("button", { type: "button", className: "gu-pn-btn", title: "Menu", onClick: () => setOpen(true) }, G.icon("menu", 18)),
        G.sfw ? h(G.sfw.Switch, { compact: true }) : null),
      h("div", { className: "gu-pn-strip" + (open ? " open" : ""), "aria-hidden": !open },
        h("div", { className: "gu-pn-row" },
          h(Item, { path, href: "/", label: "Home", icon: G.icon("home", 20), done: close }),
          h(Item, { path, href: "/scenes", label: "Scenes", icon: raw("scenes"), done: close }),
          h(Item, { path, href: "/performers", label: "Performers", icon: svg(P.performers), done: close }),
          h(Item, { path, href: "/studios", label: "Studios", icon: raw("studios"), done: close }),
          h(Item, { path, href: "/tags", label: "Tags", icon: svg(P.tags), done: close }),
          h("button", { type: "button", className: "gu-pn-item gu-pn-more" + (more ? " on" : ""), title: "More", onClick: () => { setMore(!more); setOri(false); } }, G.icon("chevDown", 20)),
          h("button", { type: "button", className: "gu-pn-item gu-pn-close", title: "Close", onClick: close }, G.icon("close", 20))),
        more ? h("div", { className: "gu-pn-more-row" },
          O ? h("button", { type: "button", className: "gu-pn-item gu-pn-ori" + (ori ? " on" : ""), title: "Which scenes to show",
            onClick: () => setOri(!ori) }, oIcon(curO[2]), h("span", null, curO[1]), G.icon("chevDown", 14)) : null,
          h(Item, { path, href: "/queue", label: "Queue", icon: G.icon("eye", 20), done: close }),
          other("goon-browser-nav") ? h(Item, { path, href: "/browser", label: "Goon Browser", icon: svg(P.globe), onClick: () => other("goon-browser-nav").click(), done: close }) : null,
          other("goon-cleanup-nav") ? h(Item, { path, href: "/cleanup", label: "Goon Cleanup", icon: svg(P.broom), onClick: () => other("goon-cleanup-nav").click(), done: close }) : null,
          G.ui.TasksIcon ? h("div", { className: "gu-pn-item gu-pn-tasks", title: "Tasks" }, h(G.ui.TasksIcon)) : null,
          h(Item, { path, href: "/goonstats", label: "Stats", icon: G.icon("chart", 20), done: close }),
          h(Item, { path, href: "/settings", label: "Stash settings", icon: svg(P.gear), done: close })) : null,
        more && ori ? h("div", { className: "gu-pn-more-row gu-pn-ori-row" }, ORI.map(([k, label, ic]) => h("button", {
          key: k, type: "button", className: "gu-pn-item" + (k === cur ? " on" : ""),
          onClick: () => { close(); if (k !== cur && O) O.set(k); } }, oIcon(ic), h("span", null, label)))) : null));
  }

  const host = document.createElement("div");
  host.id = "gu-phone-nav";
  const place = () => { if (!host.parentNode && document.body) { document.body.appendChild(host); G.mount(host, PhoneNav, {}); } };
  if (document.body) place(); else document.addEventListener("DOMContentLoaded", place);
})();
