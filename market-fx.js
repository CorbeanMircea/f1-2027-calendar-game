// Lights Out: small motion helpers for the Driver Market (purposeful, fast, and off for people who prefer reduced motion).
//   LO_FX.lift(node)          copies a node where it is now, so it can fly somewhere after the page has changed
//   LO_FX.count(el, a, b, f)  counts a number from a to b
//   LO_FX.pop(el)             a short "landed" pulse
// Nothing here changes data; it only animates what market.js has already decided.
(function () {
  "use strict";

  function off() { return window.LO_FX_OFF === true; }
  function reduced() {
    return off() || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function canFly() { return !reduced() && typeof document.body.animate === "function"; }

  function rectOf(node) {
    if (!node || !node.getBoundingClientRect) { return null; }
    var r = node.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) { return null; }
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  // Copy `node` over itself. go(toRect) moves the copy to the target and removes it; drop() removes it at once.
  function lift(node) {
    var from = rectOf(node);
    var handle = { from: from, clone: null,
      drop: function () { if (handle.clone && handle.clone.parentNode) { handle.clone.parentNode.removeChild(handle.clone); } handle.clone = null; },
      go: function () { return Promise.resolve(false); } };
    if (!from || !canFly()) { return handle; }
    var clone = node.cloneNode(true);
    clone.removeAttribute("id");
    clone.classList.add("fx-fly");
    clone.style.position = "fixed";
    clone.style.left = from.left + "px";
    clone.style.top = from.top + "px";
    clone.style.width = from.width + "px";
    clone.style.height = from.height + "px";
    clone.style.margin = "0";
    clone.style.zIndex = "120";
    clone.style.pointerEvents = "none";
    document.body.appendChild(clone);
    handle.clone = clone;
    handle.go = function (to, opts) {
      opts = opts || {};
      if (!to || !handle.clone) { handle.drop(); return Promise.resolve(false); }
      var dx = (to.left + to.width / 2) - (from.left + from.width / 2);
      var dy = (to.top + to.height / 2) - (from.top + from.height / 2);
      var sx = to.width / from.width, sy = to.height / from.height;
      var anim = handle.clone.animate([
        { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
        { transform: "translate(" + dx + "px, " + dy + "px) scale(" + sx + ", " + sy + ")", opacity: opts.fade ? 0 : 1 }
      ], { duration: opts.duration || 460, easing: "cubic-bezier(0.2, 0.8, 0.25, 1)", fill: "forwards" });
      return new Promise(function (resolve) {
        var done = function () { handle.drop(); resolve(true); };
        anim.onfinish = done;
        anim.oncancel = done;
      });
    };
    return handle;
  }

  function count(node, from, to, format, ms) {
    var token = {};
    node._fxToken = token;
    if (reduced() || from === to || from === null || !window.requestAnimationFrame) { node.textContent = format(to); return; }
    var start = null;
    var length = ms || 380;
    function frame(now) {
      if (node._fxToken !== token) { return; }
      if (start === null) { start = now; }
      var k = Math.min(1, (now - start) / length);
      var eased = 1 - Math.pow(1 - k, 3);
      node.textContent = format(from + (to - from) * eased);
      if (k < 1) { window.requestAnimationFrame(frame); } else { node.textContent = format(to); }
    }
    window.requestAnimationFrame(frame);
  }

  function pop(node) {
    if (!node || reduced()) { return; }
    node.classList.remove("fx-pop");
    void node.offsetWidth;
    node.classList.add("fx-pop");
  }

  // what changed in the standings. previous: { userId: { pos, total } } from the last look, rows: the leaderboard now
  function moves(previous, rows) {
    var out = {};
    if (!previous) { return out; }
    rows.forEach(function (r, i) {
      var old = previous[r.o_user];
      if (!old) { out[r.o_user] = { isNew: true, places: 0, points: 0 }; return; }
      var places = old.pos - (i + 1), points = r.o_total - old.total;     // places > 0 means he moved up
      if (places || points) { out[r.o_user] = { isNew: false, places: places, points: points }; }
    });
    return out;
  }

  window.LO_FX = { reduced: reduced, rectOf: rectOf, lift: lift, count: count, pop: pop, moves: moves };
})();
