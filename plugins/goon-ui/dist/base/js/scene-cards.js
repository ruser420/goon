/* ───────────────────────────────────────────────────────────────────
   Sticky — scene card additions

   Uses Stash's card hooks (PluginApi.patch) and the data each card
   already has, so no extra requests. Top to bottom:
     thumbnail   duration top right; Stash's counts (markers, O-count,
                 galleries…) bottom right, still hoverable and
                 clickable; within a group, the scene's number as a
                 white disc top left
     studio logo · "Aug 2021"
     title, always two lines tall
     "Performer One, Performer Two +3"
     synopsis, 2 lines
     tag pills (first 2 + "+N")

   Stash's own content is always rendered too, so nothing is lost, and
   the CSS only hides the old pieces once these additions exist.
   If anything here throws, the card falls back to Stash's original.
   ─────────────────────────────────────────────────────────────────── */
(function () {
    "use strict";
    if (window.GoonUI && window.GoonUI.off) return;   // ?goonui=off

    var api = window.PluginApi;
    if (!api || !api.patch || !api.React) return;

    var React = api.React;
    var h = React.createElement;

    // Shared card pieces (gu-cards.js): links, pill rows with
    // their "+N" popover, dates, the studio tile, and the safety net.
    var C = window.GoonUI && window.GoonUI.cards;
    if (!C) return;
    var pills = C.pills, formatDate = C.formatDate;
    function safe(fn) { return C.safe(fn, "scene card"); }
    var MAX_TAGS = 2;

    // Title is drawn by GridCard; this adds the row above it (pulled
    // up with order:-1 in cards.css — nothing React owns is moved),
    // the performers under it, then Stash's own details (synopsis;
    // its date is hidden by CSS).
    // Goon UI: under the title only the performers and a duration pill
    // (title + ⓘ is drawn in the GridCard patch below). Stash's own details
    // (synopsis) are left out.
    api.patch.instead("SceneCard.Details", safe(function (props) {
        var scene = props.scene || {};
        var isPhone = C.useIsPhone();
        var file = (scene.files || [])[0] || {};
        var G = window.GoonUI;
        return h("div", { className: "gu-sc-line" },
            C.names(scene.performers, isPhone),
            file.duration ? h("span", { className: "gu-dur-pill" }, G.fmt.duration(file.duration)) : null
        );
    }));

    /* ── Scene number within a group ──────────────────────────────
       Stash writes "Scene #1" as a line of text in the footer. On a
       card that already carries a studio, a date, performers and
       tags, that line reads as another fact rather than as the
       scene's place in the group. The same number as a disc in the
       thumbnail's top-left corner says it at a glance and costs the
       card no height. Overlays is Stash's own slot inside the
       thumbnail, so nothing is positioned by hand. */
    function sceneNumber(props) {
        var groupId = props.fromGroupId;
        if (!groupId) return undefined;
        var groups = (props.scene && props.scene.groups) || [];
        for (var i = 0; i < groups.length; i++) {
            if (groups[i].group && groups[i].group.id === groupId) {
                return groups[i].scene_index == null
                    ? undefined : groups[i].scene_index;
            }
        }
        return undefined;
    }

    api.patch.instead("SceneCard.Overlays", safe(function (props, renderOriginal) {
        var n = sceneNumber(props);
        if (n === undefined) return renderOriginal();   // not in a group
        return h(React.Fragment, null,
            renderOriginal(),
            h("span", { className: "gu-scene-no", "aria-label": "Scene " + n }, n)
        );
    }));

    // Stash's counts go onto the thumbnail and the footer becomes the
    // tag row. Done on GridCard, which receives the counts as a
    // not-yet-drawn element, so they are placed, not moved.
    api.patch.instead("GridCard", function () {
        var args = Array.prototype.slice.call(arguments);
        var original = args.pop();
        var props = args[0] || {};
        var scene = props.popovers && props.popovers.props && props.popovers.props.scene;
        if (!scene || !/\bscene-card\b/.test(props.className || "")) {
            return original.apply(null, args);
        }
        try {
            var G = window.GoonUI;
            var hasCounts = (scene.groups || []).length || (scene.scene_markers || []).length ||
                scene.o_counter || (scene.galleries || []).length || scene.organized || scene.play_count;
            var next = Object.assign({}, props, {
                title: h(React.Fragment, null, props.title,
                    G.cards && G.cards.SceneInfo ? h(G.cards.SceneInfo, { scene: scene }) : null),
                overlays: h(React.Fragment, null, props.overlays,
                    hasCounts ? C.thumbCounts(h("div", { className: "card-popovers gu-thumb-row" },
                        scene.play_count ? h("div", { className: "gu-thumb-plays" },
                            h("span", { className: "minimal btn btn-secondary", title: "Plays" },
                                G.icon ? G.icon("play", 12) : "▶", h("span", null, scene.play_count))) : null,
                        props.popovers)) : null,
                    G.cards && G.cards.SceneMenu ? h(G.cards.SceneMenu, { scene: scene }) : null),
                popovers: null
            });
            return original.apply(null, [next].concat(args.slice(1)));
        } catch (e) {
            console.warn("[Goon UI] scene card patch failed, using Stash's default", e);
            return original.apply(null, args);
        }
    });
})();
