/*
 * Goon UI - /tasks: running, queued and completed tasks, with cancel buttons.
 * Completed tasks: Stash's own plus the plugin's task history (finished tasks are saved as
 * they end, kept 7 days - backend tasks.history / tasks.record).
 */
(function () {
  "use strict";
  const G = window.GoonUI, api = window.PluginApi;
  if (!G || !G.useJobs || !api) return;
  const React = api.React, h = React.createElement;

  function ago(t) {
    if (!t) return "";
    return new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) +
      (new Date(t).toDateString() !== new Date().toDateString() ? " " + new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");
  }
  function span(a, b) {
    if (!a) return "";
    const s = Math.max(0, Math.round(((b ? new Date(b) : new Date()) - new Date(a)) / 1000));
    if (s < 60) return s + "s";
    if (s < 3600) return Math.floor(s / 60) + "m " + (s % 60) + "s";
    return Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m";
  }
  function left(job) {
    if (!job.startTime || !job.progress || job.progress <= 0.01) return "";
    const el = (Date.now() - new Date(job.startTime)) / 1000;
    const rest = el / job.progress - el;
    return "about " + span(new Date(Date.now() - rest * 1000)) + " left";
  }
  function stop(id) {
    G.gql("mutation($id: ID!) { stopJob(job_id: $id) }", { id }, { raw: true }).catch((e) => G.alertLine(e.message));
  }

  function Running(props) {
    const j = props.job;
    const p = j.progress != null ? Math.round(j.progress * 100) : null;
    return h("div", { className: "gu-job gu-job--running" },
      h("div", { className: "gu-job-head" },
        h("div", { className: "gu-job-name" }, j.description),
        h("button", { type: "button", className: "gu-round-btn", title: "Cancel", onClick: () => stop(j.id) }, G.icon("close", 14))),
      (j.subTasks || []).length ? h("div", { className: "gu-job-sub" }, j.subTasks[j.subTasks.length - 1]) : null,
      h("div", { className: "gu-job-progress" }, h("div", { className: "gu-job-progress-bar", style: { width: (p || 0) + "%" } })),
      h("div", { className: "gu-job-meta" },
        h("span", null, p != null ? p + "%" : "Starting…"),
        h("span", null, "Started " + ago(j.startTime)),
        h("span", null, span(j.startTime) + " so far"),
        left(j) ? h("span", null, left(j)) : null,
        j.status === "STOPPING" ? h("span", { className: "gu-job-warn" }, "Stopping…") : null));
  }
  function Queued(props) {
    const j = props.job;
    return h("div", { className: "gu-job gu-job--queued" },
      h("div", { className: "gu-job-head" },
        h("div", null, h("span", { className: "gu-job-num" }, props.n), h("span", { className: "gu-job-name" }, j.description)),
        h("button", { type: "button", className: "gu-round-btn", title: "Cancel", onClick: () => stop(j.id) }, G.icon("close", 14))),
      h("div", { className: "gu-job-meta" }, h("span", null, "Added " + ago(j.addTime))));
  }
  function Done(props) {
    const j = props.job;
    const ok = j.status === "FINISHED";
    const state = { FINISHED: "Finished", FAILED: "Failed", CANCELLED: "Cancelled" }[j.status] || j.status;
    return h("div", { className: "gu-job gu-job--done" },
      h("div", { className: "gu-job-head" },
        h("div", { className: "gu-job-name" }, j.description),
        h("span", { className: "gu-job-state " + (ok ? "gu-job-state--ok" : "gu-job-state--bad") }, state)),
      j.error ? h("div", { className: "gu-job-error" }, j.error) : null,
      h("div", { className: "gu-job-meta" },
        h("span", null, "Ended " + ago(j.endTime)),
        j.startTime ? h("span", null, "Took " + span(j.startTime, j.endTime)) : null));
  }

  function TasksPage() {
    const jobs = G.useJobs(1500);
    const [, tick] = React.useState(0);
    React.useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
    const running = jobs.filter((j) => j.status === "RUNNING" || j.status === "STOPPING");
    const queued = jobs.filter((j) => j.status === "READY");
    const live = jobs.filter((j) => ["FINISHED", "FAILED", "CANCELLED"].indexOf(j.status) >= 0);
    const [hist, setHist] = React.useState([]);
    const [shown, setShown] = React.useState(10);
    React.useEffect(() => {
      let ok = true;
      const load = () => G.op("tasks.history").then((r) => ok && setHist(r.jobs || [])).catch(() => {});
      load();
      window.addEventListener("gu-tasks-recorded", load);
      return () => { ok = false; window.removeEventListener("gu-tasks-recorded", load); };
    }, []);
    const key = G.jobKey || ((j) => j.description + "|" + j.startTime + "|" + j.endTime);
    const seen = new Set(live.map(key));
    const done = live.concat(hist.filter((j) => !seen.has(key(j))))
      .sort((a, b) => new Date(b.endTime || 0) - new Date(a.endTime || 0));
    const section = (title, list, render, empty, max) => h("section", { className: "gu-tasks-section" },
      h("h2", null, title, h("span", { className: "gu-muted" }, " " + list.length)),
      list.length ? (max ? list.slice(0, max) : list).map(render) : h("div", { className: "gu-tasks-empty" }, empty),
      max && list.length > max ? h("button", { type: "button", className: "btn btn-secondary btn-sm gu-tasks-more", onClick: () => setShown(max + 10) },
        "Show " + Math.min(10, list.length - max) + " more") : null);
    return h("div", { className: "gu-tasks-page" },
      h("h1", null, "Tasks"),
      section("Running", running, (j) => h(Running, { key: j.id, job: j }), "Nothing running."),
      section("Queued", queued, (j, i) => h(Queued, { key: j.id, job: j, n: i + 1 }), "Nothing waiting."),
      section("Completed (last 7 days)", done, (j) => h(Done, { key: key(j), job: j }), "No tasks finished in the last 7 days.", shown),
      h("div", { className: "gu-set-note" }, "Start tasks from Settings > Tasks."));
  }

  api.register.route("/tasks", TasksPage);
})();
