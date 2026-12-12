// Goon UI - "Query" ticks in Stash's bulk Edit Performers dialog (next to Favorite).
// The performers ticked in the list are captured when the dialog opens; on Apply each ticked
// identifier is added for all of them to query_me.txt (one backend call, one write).
(function () {
  "use strict";
  const G = window.GoonUI;
  if (!G) return;
  const SETS = [["60", "Find scenes"], ["61", "Find new scenes"], ["62", "Update card"]];

  // Performer ids ticked in the list (grid cards or table rows).
  function selectedIds() {
    const ids = new Set();
    document.querySelectorAll("input.card-check:checked, table input[type=checkbox]:checked").forEach((box) => {
      const host = box.closest(".performer-card, tr, .card");
      const a = host && host.querySelector('a[href*="/performers/"]');
      const m = a && a.getAttribute("href").match(/\/performers\/(\d+)/);
      if (m) ids.add(m[1]);
    });
    return Array.from(ids);
  }

  async function names(ids) {
    if (!ids.length) return [];
    const q = "query {" + ids.map((id, i) => ` p${i}: findPerformer(id: "${id}") { name }`).join("") + " }";
    const d = await G.gql(q, {}, { raw: true });
    return ids.map((_, i) => d["p" + i] && d["p" + i].name).filter(Boolean);
  }

  function attach(modal) {
    if (modal.dataset.guBulkq) return;
    const head = modal.querySelector(".modal-header");
    if (!head || !/Edit \d+ Performers?/i.test(head.textContent)) return;
    const fav = modal.querySelector("#favorite");
    const apply = [...modal.querySelectorAll(".modal-footer .btn-primary")].pop();
    if (!fav || !apply) return;
    modal.dataset.guBulkq = "1";
    const ids = selectedIds();

    const row = document.createElement("div");
    row.className = "gu-bulkq";
    const title = document.createElement("span");
    title.className = "gu-bulkq-title";
    title.textContent = "Query";
    title.title = "Add every selected performer to the search list (query_me.txt) on Apply";
    row.appendChild(title);
    SETS.forEach(([ident, label]) => {
      const l = document.createElement("label");
      l.className = "gu-bulkq-item";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = ident;
      l.appendChild(box);
      l.appendChild(document.createTextNode(" " + label + " "));
      const n = document.createElement("span");
      n.className = "gu-muted";
      n.textContent = ident;
      l.appendChild(n);
      row.appendChild(l);
    });
    if (!ids.length) {
      const hint = document.createElement("span");
      hint.className = "gu-muted";
      hint.textContent = "(no selected performers found on this page)";
      row.appendChild(hint);
    }
    const check = fav.closest(".form-check") || fav.parentElement;
    const group = check.parentElement;
    group.classList.add("gu-bulkq-group");
    check.insertAdjacentElement("afterend", row);

    apply.addEventListener("click", () => {
      const idents = [...row.querySelectorAll("input:checked")].map((b) => b.value);
      if (!idents.length || !ids.length) return;
      names(ids)
        .then((texts) => G.op("query.addMany", { kind: "performer", texts, idents }))
        .then((r) => G.alertLine(`Query: ${r.count} performer${r.count === 1 ? "" : "s"} added (${idents.join(", ")})`))
        .catch((e) => { console.warn("[Goon UI] bulk query", e); G.alertLine("Query: couldn't add - " + e.message); });
    }, true);
  }

  G.keepPlaced(() => document.querySelectorAll(".modal-dialog").forEach(attach));
})();
