/*
 * Goon UI - top bar: page buttons with icons, Orientation dropdown, SFW switch,
 * Stats (/goonstats, in place of Stash's statistics icon) and the tasks icon (beside the cog).
 * Also SFW mode itself: html.gu-sfw hides every picture (CSS) and pauses video; Esc flips it.
 *
 * SFW is saved in /plugins/data/global/sfw.json (shared by every device); this browser keeps
 * a copy for the first paint and checks the file again whenever the tab comes back.
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.op || !api) return;
  const React = api.React, h = React.createElement;
  const O = window.GoonUIOrientation;

  // -------------------------------------------------------------------- SFW --
  let sfw = !!G.readLS("goon-ui.sfw", false);
  const sfwListeners = [];
  function applySfw() {
    document.documentElement.classList.toggle("gu-sfw", sfw);
    if (sfw) document.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) { /* ignore */ } });
    sfwListeners.forEach((f) => f(sfw));
  }
  function setSfw(on, save) {
    sfw = !!on;
    G.writeLS("goon-ui.sfw", sfw);
    applySfw();
    if (save) G.op("sfw.set", { on: sfw }).catch((e) => G.alertLine("Couldn't save SFW: " + e.message));
  }
  function loadSfw() { G.op("sfw.get").then((r) => { if (!!r.on !== sfw) setSfw(r.on, false); }).catch(() => {}); }
  applySfw();
  loadSfw();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadSfw(); });
  // A video that starts while SFW is on is stopped straight away.
  document.addEventListener("play", (e) => { if (sfw && e.target && e.target.pause) e.target.pause(); }, true);

  function typing(el) {
    if (!el) return false;
    const t = (el.tagName || "").toLowerCase();
    return t === "input" || t === "textarea" || t === "select" || el.isContentEditable;
  }
  // Esc flips SFW unless a pop-up is open or you're typing. Pop-ups (ours and Stash's
  // modals / dropdowns) get the key first and stop it.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.repeat) return;
    if (typing(document.activeElement)) return;
    if (document.querySelector(".modal.show, .gu-modal-back, .gu-pop, .dropdown-menu.show, .popover.show, .gu-strip-open")) return;
    if (document.fullscreenElement) return;
    setSfw(!sfw, true);
  });

  function useSfw() {
    const [s, set] = React.useState(sfw);
    React.useEffect(() => {
      sfwListeners.push(set);
      return () => { const i = sfwListeners.indexOf(set); if (i >= 0) sfwListeners.splice(i, 1); };
    }, []);
    return s;
  }

  function SfwSwitch(props) {
    const on = useSfw();
    return h("button", {
      type: "button", className: "gu-sfw-switch" + (on ? " gu-sfw-switch--on" : "") + (props.compact ? " gu-sfw-switch--compact" : ""),
      title: on ? "SFW on - pictures hidden (Esc)" : "SFW off (Esc)", "aria-pressed": on,
      onClick: () => setSfw(!on, true),
    }, h("span", { className: "gu-sfw-track" }, h("span", { className: "gu-sfw-knob" })),
      props.compact ? null : h("span", { className: "gu-sfw-label" }, "SFW"));
  }

  // ------------------------------------------------------------ Orientation --
  const LABELS = { straight: "Straight", gay: "Gay", trans: "Trans", all: "All" };
  const ICONS = { straight: "venus", gay: "rainbow", trans: "trans", all: "all" };
  function OIcon(props) {
    if (props.name === "rainbow") {
      return h("span", { className: "gu-rainbow", "aria-hidden": "true" });
    }
    return G.icon(props.name, 16);
  }
  function Orientation() {
    const pop = G.ui.usePopover();
    const cur = O ? O.current() : "all";
    return h("div", { className: "gu-orient", ref: pop.ref },
      h("button", { type: "button", className: "gu-orient-btn", onClick: () => pop.setOpen(!pop.open), title: "Which scenes to show" },
        h("span", null, LABELS[cur]), h(OIcon, { name: ICONS[cur] }), G.icon("chevDown", 14)),
      pop.open ? h("div", { className: "gu-pop gu-orient-menu" },
        ["straight", "gay", "trans", "all"].map((k) => h("button", {
          key: k, type: "button", className: "gu-orient-item" + (k === cur ? " gu-orient-item--on" : ""),
          onClick: () => { pop.setOpen(false); if (k !== cur && O) O.set(k); },
        }, h(OIcon, { name: ICONS[k] }), h("span", null, LABELS[k])))) : null);
  }

  // ------------------------------------------------------------- Tasks icon --
  // 5 bars that fill with the running task's progress, red -> green; a number for queued tasks.
  // Finished tasks go to the plugin's task history (Stash drops them from jobQueue the moment they
  // end, and forgets them on a restart); the Tasks page shows a week. Stash numbers jobs 1, 2, 3...
  // and findJob still answers for finished ones, so each poll also asks for the next few numbers.
  const JOB = "id status subTasks description progress startTime endTime addTime error";
  const DONE = ["FINISHED", "FAILED", "CANCELLED"];
  const jobKey = (j) => (j.description || "") + "|" + (j.startTime || "") + "|" + (j.endTime || "");
  const recorded = new Set();
  let lastJob = Number(G.readLS("goon-ui.jobs.last", 0)) || 0;
  function recordJobs(list) {
    const fresh = list.filter((j) => j && DONE.indexOf(j.status) >= 0 && !recorded.has(jobKey(j)));
    if (!fresh.length) return;
    fresh.forEach((j) => recorded.add(jobKey(j)));
    G.op("tasks.record", { jobs: fresh.map((j) => ({ id: j.id, description: j.description, status: j.status, error: j.error, addTime: j.addTime, startTime: j.startTime, endTime: j.endTime })) })
      .then(() => window.dispatchEvent(new Event("gu-tasks-recorded")))
      .catch((e) => { fresh.forEach((j) => recorded.delete(jobKey(j))); console.warn("[Goon UI] task history", e); });
  }
  function pollJobs() {
    const ids = [];
    for (let i = Math.max(1, lastJob); i <= lastJob + 8; i++) ids.push(i);
    const q = "{ jobQueue { " + JOB + " } " + ids.map((i) => `j${i}: findJob(input: {id: "${i}"}) { ${JOB} }`).join(" ") + " }";
    return G.gql(q, null, { raw: true }).then((d) => {
      const found = ids.map((i) => d["j" + i]).filter(Boolean);
      const queue = d.jobQueue || [];
      const top = Math.max(0, ...found.map((j) => Number(j.id) || 0), ...queue.map((j) => Number(j.id) || 0));
      if (lastJob > 0 && !d["j" + lastJob] && !queue.length && top === 0) lastJob = 0; // Stash restarted: numbers start again
      else if (top > lastJob) lastJob = top;
      G.writeLS("goon-ui.jobs.last", lastJob);
      recordJobs(found);
      return queue;
    });
  }
  G.jobKey = jobKey;
  function useJobs(interval) {
    const [jobs, setJobs] = React.useState([]);
    React.useEffect(() => {
      let stop = false, timer = null;
      const tick = () => {
        pollJobs()
          .then((q) => { if (!stop) setJobs(q); }).catch(() => {})
          .finally(() => { if (!stop) timer = setTimeout(tick, document.hidden ? 10000 : interval || 2000); });
      };
      tick();
      return () => { stop = true; clearTimeout(timer); };
    }, []);
    return jobs;
  }
  function barColour(i) {
    // red -> amber -> green across the five bars
    return ["#dc3545", "#e8702a", "#e0b020", "#8cc43c", "#28a745"][i];
  }
  function TasksIcon() {
    const jobs = useJobs(2000);
    const running = jobs.find((j) => j.status === "RUNNING" || j.status === "STOPPING");
    const queued = jobs.filter((j) => j.status === "READY").length;
    const p = running && running.progress != null ? Math.max(0, Math.min(1, running.progress)) : running ? 0 : null;
    const lit = p == null ? 0 : Math.max(running ? 1 : 0, Math.ceil(p * 5));
    const title = running ? `${running.description}${p != null ? ` - ${Math.round(p * 100)}%` : ""}${queued ? `, ${queued} queued` : ""}` : queued ? `${queued} queued` : "Tasks";
    return h("a", { href: "/tasks", className: "gu-tasks-icon" + (running ? " gu-tasks-icon--busy" : ""), title,
      onClick: (e) => { e.preventDefault(); G.navigate("/tasks"); } },
      running ? h("span", { className: "gu-bars" }, [0, 1, 2, 3, 4].map((i) => h("span", { key: i, className: "gu-bar", style: i < lit ? { background: barColour(i) } : null })))
        : G.icon("tasks", 18),
      queued ? h("span", { className: "gu-badge" }, queued) : null);
  }

  function InsightsIcon() {
    return h("a", { href: "/goonstats", className: "gu-insights-icon", title: "Stats",
      onClick: (e) => { e.preventDefault(); G.navigate("/goonstats"); } }, G.icon("chart", 18));
  }

  // Queue (eye) - before Goon Browser's button; looks like the other Goon buttons
  function QueueBtn() {
    const n = G.watch.use().size;
    return h("a", { href: "/queue", id: "goon-ui-queue-nav", className: "btn nav-link d-flex align-items-center gu-extra gu-queue-nav", title: "Queue" + (n ? ` (${n})` : ""),
      onClick: (e) => { e.preventDefault(); G.navigate("/queue"); } }, G.icon("eye", 17), h("span", null, "Queue"));
  }

  // ------------------------------------------------------------ placement --
  function holder(id, cls) {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement("div"); el.id = id; el.className = cls || ""; }
    return el;
  }
  const midHost = holder("gu-nav-mid", "gu-nav-mid");
  G.mount(midHost, () => h(React.Fragment, null, h(Orientation), h(SfwSwitch)));
  const insightsHost = holder("gu-nav-insights", "gu-nav-util");
  G.mount(insightsHost, InsightsIcon);
  const tasksHost = holder("gu-nav-tasks", "gu-nav-util");
  G.mount(tasksHost, TasksIcon);
  const queueHost = holder("gu-nav-queue", "gu-nav-util gu-nav-queue");
  G.mount(queueHost, QueueBtn);

  // Filled, like Stash's other menu icons. phonenav.js draws the same shapes.
  G.NAV_SVG = {
    scenes: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="svg-inline--fa gu-nav-svg" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2.5" fill="currentColor"/><path d="M17 10.5l5-3v9l-5-3z" fill="currentColor"/></svg>',
    studios: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="svg-inline--fa gu-nav-svg" aria-hidden="true"><rect x="4" y="3" width="16" height="6" rx="1.5" fill="currentColor"/><path d="M6 9v4M18 9v4M3.5 13h17M6.5 13L17.5 21.5M17.5 13L6.5 21.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  };
  const HOME_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="svg-inline--fa gu-home-svg"><path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/></svg>';

  G.keepPlaced(() => {
    const nav = document.querySelector("nav.top-nav");
    if (!nav) return;
    // Home gets an icon like the others
    const homeLink = nav.querySelector('.navbar-collapse .navbar-nav [data-gu-key="home"] a');
    if (homeLink && !homeLink.querySelector(".gu-home-svg")) homeLink.insertAdjacentHTML("afterbegin", HOME_SVG);
    // Scenes gets the camera, Studios a director's chair (Stash's own icons hidden)
    [["scenes", G.NAV_SVG.scenes], ["studios", G.NAV_SVG.studios]].forEach(([k, svgText]) => {
      const a = nav.querySelector('.navbar-collapse .navbar-nav [data-gu-key="' + k + '"] a');
      if (!a || a.querySelector(".gu-nav-svg")) return;
      a.querySelectorAll("svg").forEach((x) => { x.style.display = "none"; });
      a.insertAdjacentHTML("afterbegin", svgText);
    });
    // Orientation + SFW right after the page buttons
    const menu = nav.querySelector(".navbar-collapse > .navbar-nav:first-child");
    if (menu && midHost.parentElement !== menu) menu.appendChild(midHost);
    else if (menu && menu.lastElementChild !== midHost) menu.appendChild(midHost);
    // Insights where the statistics icon was, tasks just before the cog
    const buttons = nav.querySelector(".navbar-buttons");
    if (buttons) {
      const stats = buttons.querySelector('a[href="/stats"]');
      if (stats && insightsHost.nextElementSibling !== stats) buttons.insertBefore(insightsHost, stats);
      // Queue first of the Goon buttons (before Browser), else before Stats
      const first = buttons.querySelector("#goon-browser-nav") || buttons.querySelector(".gu-extra:not(.gu-queue-nav)") || insightsHost;
      const at = first && first.parentElement === buttons ? first : first && first.closest(".navbar-buttons > *");
      if (at && queueHost.nextElementSibling !== at && at !== queueHost) buttons.insertBefore(queueHost, at);
      const cog = buttons.querySelector('a[href="/settings"]');
      if (cog && tasksHost.nextElementSibling !== cog) buttons.insertBefore(tasksHost, cog);
    }
  });

  // Desktop: the page menu sits on the left (Home through the SFW switch) and the
  // buttons (Browser, Cleanup... settings) on the right. The user's choice.
  function fitNav() {
    const root = document.documentElement;
    if (window.innerWidth < 1200) root.classList.remove("gu-nav-left");
    else root.classList.add("gu-nav-left");
  }
  window.addEventListener("resize", fitNav);
  G.keepPlaced(fitNav);
  setInterval(fitNav, 1500);

  G.sfw = { get: () => sfw, set: setSfw, use: useSfw, Switch: SfwSwitch };
  G.ui.Orientation = Orientation;
  G.ui.TasksIcon = TasksIcon;
  G.useJobs = useJobs;
})();
