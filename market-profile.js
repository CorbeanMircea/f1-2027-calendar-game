// Lights Out: the driver / constructor profile panel of the Driver Market. A modal dialog (a bottom sheet on phones) that shows
// what we really know about a signing and lets you sign or release him. It draws what market.js gives it and calls back:
//   LO_PROFILE.open({ kind, code, name, team, color, visual, number, price, facts: [[label, value], ...], note,
//                     stats: [{ title, rows: [[label, value], ...], note }, ...],
//                     action: { label, kind: "sign" | "release", disabled }, opener, onAction(rect), onClose() })
// The #mk-pf-stats block shows the past season figures; it stays hidden when no stats are given.
(function () {
  "use strict";

  var current = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function fxOff() { return !!(window.LO_FX && window.LO_FX.reduced()); }

  function focusables(root) {
    return Array.prototype.slice.call(root.querySelectorAll("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"));
  }

  function onKey(e) {
    if (!current) { return; }
    if (e.key === "Escape") { e.preventDefault(); close(true); return; }
    if (e.key !== "Tab") { return; }
    var items = focusables(current.panel);
    if (items.length === 0) { e.preventDefault(); return; }
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!current.panel.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }

  function close(restoreFocus) {
    if (!current) { return; }
    var c = current;
    current = null;
    document.removeEventListener("keydown", onKey, true);
    document.body.classList.remove("mk-modal-open");
    var remove = function () { if (c.root.parentNode) { c.root.parentNode.removeChild(c.root); } };
    if (fxOff()) { remove(); } else { c.root.classList.add("is-leaving"); window.setTimeout(remove, 140); }
    if (restoreFocus && c.spec.opener && c.spec.opener.focus && document.contains(c.spec.opener)) { c.spec.opener.focus(); }
    if (c.spec.onClose) { c.spec.onClose(); }
  }

  function open(spec) {
    if (current) { close(false); }
    var root = el("div", "mk-pf-backdrop");
    var panel = el("div", "mk-pf");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.style.setProperty("--team", spec.color || "#7a7f87");
    var titleId = "mk-pf-title";
    panel.setAttribute("aria-labelledby", titleId);

    var closeBtn = el("button", "mk-pf-close", "\u00d7");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close");
    panel.appendChild(closeBtn);

    var visual = el("div", "mk-pf-visual" + (spec.kind === "constructor" ? " is-car" : ""));
    if (spec.visual) { visual.appendChild(spec.visual); }
    if (spec.number) { visual.appendChild(el("span", "mk-pf-number", String(spec.number))); }
    var stamp = el("span", "mk-pf-stamp", "Signed");
    stamp.setAttribute("aria-hidden", "true");
    visual.appendChild(stamp);
    panel.appendChild(visual);

    var body = el("div", "mk-pf-body");
    body.appendChild(el("p", "mk-pf-team", spec.team || ""));
    var h = el("h2", "mk-pf-name");
    h.id = titleId;
    if (spec.code) { h.appendChild(el("span", "mk-pf-code", spec.code)); }
    h.appendChild(document.createTextNode(spec.name || ""));
    body.appendChild(h);
    body.appendChild(el("p", "mk-pf-price", spec.price || ""));

    var dl = el("dl", "mk-pf-facts");
    (spec.facts || []).forEach(function (f) {
      var row = el("div", "mk-pf-fact");
      row.appendChild(el("dt", "", f[0]));
      row.appendChild(el("dd", "", f[1]));
      dl.appendChild(row);
    });
    body.appendChild(dl);

    var stats = el("div", "mk-pf-stats");
    stats.id = "mk-pf-stats";
    stats.hidden = !spec.stats;
    (spec.stats || []).forEach(function (block) {
      stats.appendChild(el("h3", "mk-pf-stats-title", block.title));
      var statList = el("dl", "mk-pf-facts");
      (block.rows || []).forEach(function (f) {
        var row = el("div", "mk-pf-fact");
        row.appendChild(el("dt", "", f[0]));
        row.appendChild(el("dd", "", f[1]));
        statList.appendChild(row);
      });
      stats.appendChild(statList);
      if (block.note) { stats.appendChild(el("p", "placeholder", block.note)); }
    });
    body.appendChild(stats);

    if (spec.note) { body.appendChild(el("p", "mk-pf-note", spec.note)); }

    var actions = el("div", "mk-pf-actions");
    var main = null;
    if (spec.action) {
      main = el("button", "btn btn-primary mk-pf-act" + (spec.action.kind === "release" ? " is-release" : ""), spec.action.label);
      main.type = "button";
      main.disabled = !!spec.action.disabled;
      actions.appendChild(main);
    }
    var other = el("button", "btn mk-pf-dismiss", "Close");
    other.type = "button";
    actions.appendChild(other);
    body.appendChild(actions);
    panel.appendChild(body);
    root.appendChild(panel);

    var acting = false;
    if (main) {
      main.addEventListener("click", function () {
        if (acting || main.disabled) { return; }
        acting = true;
        var rect = window.LO_FX ? window.LO_FX.rectOf(visual) : null;
        var go = function () { if (spec.onAction) { spec.onAction(rect, visual); } close(false); };
        if (spec.action.kind === "sign" && !fxOff()) {
          panel.classList.add("is-signing");           // the "Signed" stamp lands, then the portrait flies to the garage
          window.setTimeout(go, 240);
        } else { go(); }
      });
    }
    closeBtn.addEventListener("click", function () { close(true); });
    other.addEventListener("click", function () { close(true); });
    root.addEventListener("mousedown", function (e) { if (e.target === root) { close(true); } });

    document.body.appendChild(root);
    document.body.classList.add("mk-modal-open");
    document.addEventListener("keydown", onKey, true);
    current = { root: root, panel: panel, spec: spec };
    (main && !main.disabled ? main : other).focus();
    return panel;
  }

  window.LO_PROFILE = { open: open, close: function () { close(true); }, isOpen: function () { return !!current; } };
})();
