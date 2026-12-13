// Goon UI - a "Query" tick in Stash's bulk Edit Performers dialog (next to Favorite).
// The performers ticked in the list are captured when the dialog opens; on Apply, with the tick
// on, all of them are added to query_me.txt as "performer | Name" (one backend call, one write).
(function () {
  "use strict";
  const G = window.GoonUI;
  if (!G) return;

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
    const l = document.createElement("label");
    l.className = "gu-bulkq-item";
    l.title = "Add every selected performer to the search list (query_me.txt) on Apply";
    const box = document.createElement("input");
    box.type = "checkbox";
    l.appendChild(box);
    l.appendChild(document.createTextNode(" Add to query"));
    row.appendChild(l);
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
      if (!box.checked || !ids.length) return;
      names(ids)
        .then((texts) => G.op("query.addMany", { kind: "performer", texts }))
        .then((r) => G.alertLine(`Query: ${r.added} of ${r.count} performer${r.count === 1 ? "" : "s"} added`))
        .catch((e) => { console.warn("[Goon UI] bulk query", e); G.alertLine("Query: couldn't add - " + e.message); });
    }, true);
  }

  G.keepPlaced(() => document.querySelectorAll(".modal-dialog").forEach(attach));
})();
