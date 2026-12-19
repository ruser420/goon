/*
 * Goon UI - Back button on scene, performer, tag and studio pages (top left): back to the list
 * you opened it from (Scenes, Performers, Tags, Studios - with its filters, sort and page).
 * The last list address of each kind is kept for this browser tab (sessionStorage).
 */
(function () {
  "use strict";
  const G = window.GoonUI;
  if (!G || !G.keepPlaced) return;
  const KINDS = { scenes: "Scenes", performers: "Performers", tags: "Tags", studios: "Studios" };
  const SS = "goon-ui.lists";
  const read = () => { try { return JSON.parse(sessionStorage.getItem(SS)) || {}; } catch (e) { return {}; } };
  let prev = null, cur = location.pathname + location.search;

  function track() {
    const here = location.pathname + location.search;
    if (here === cur) return;
    prev = cur; cur = here;
    const m = location.pathname.match(/^\/(scenes|performers|tags|studios)\/?$/);
    if (m) { const l = read(); l[m[1]] = here; try { sessionStorage.setItem(SS, JSON.stringify(l)); } catch (e) { /* private mode */ } }
  }
  // remember the list we are on right away too
  (function () { const m = location.pathname.match(/^\/(scenes|performers|tags|studios)\/?$/); if (m) { const l = read(); l[m[1]] = cur; try { sessionStorage.setItem(SS, JSON.stringify(l)); } catch (e) { /* */ } } })();

  let btn = null;
  G.keepPlaced(() => {
    track();
    const m = location.pathname.match(/^\/(scenes|performers|tags|studios)\/\d+/);
    const main = m && document.querySelector(".main");
    if (!main) { if (btn && btn.parentNode) btn.remove(); return; }
    const kind = m[1];
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button"; btn.id = "gu-back"; btn.className = "btn btn-secondary btn-sm gu-back";
      btn.addEventListener("click", () => {
        const k = btn.dataset.kind, list = read()[k] || "/" + k;
        // opened from another Goon / Stash page in this tab: go back to exactly that page
        if (btn.dataset.prev) window.history.back(); else G.navigate(list);
      });
    }
    // label: the page it goes back to (Scenes, Queue, ...), else the list of this kind
    const pm = prev && prev.match(/^\/([a-z]*)\/?(\?|$)/);   // a list or other top page (not a detail page)
    const prevName = !prev ? null : pm ? (KINDS[pm[1]] || { queue: "Queue", goonstats: "Stats", "": "Home" }[pm[1]] || "Back") : "Back";
    const label = "‹ " + (prevName || KINDS[kind]);
    if (btn.dataset.kind !== kind || btn.textContent !== label) {
      btn.dataset.kind = kind; btn.textContent = label; btn.title = "Back";
      if (prevName) btn.dataset.prev = "1"; else delete btn.dataset.prev;
    }
    if (btn.parentNode !== main || main.firstChild !== btn) main.insertBefore(btn, main.firstChild);
  });
})();
