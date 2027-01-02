// Lights Out: see any player's helmet in 3D (LO_SHOWCASE.open) and still pictures for the podium (LO_SHOWCASE.still).
// Reads nothing from the database itself; the page passes in what it already has.
(function () {
  "use strict";
  var P = window.LO_PROFILE;
  var loading = null;

  function load3d() {
    if (window.LO_HELMET3D) { return Promise.resolve(); }
    if (loading) { return loading; }
    loading = new Promise(function (resolve, reject) {
      if (!window.WebGLRenderingContext) { reject(new Error("no WebGL")); return; }
      window.addEventListener("lo-helmet3d-ready", function () { resolve(); }, { once: true });
      var s = document.createElement("script");
      s.type = "module";
      s.src = "helmet3d.js";
      s.onerror = function () { loading = null; reject(new Error("helmet3d.js did not load")); };
      document.head.appendChild(s);
    });
    return loading;
  }
  function viewer(box) {
    return load3d().then(function () {
      return new Promise(function (resolve, reject) {
        var v = window.LO_HELMET3D.create(box, function (err) { if (err) { reject(err); } else { resolve(v); } });
      });
    });
  }
  function look(avatar, userId) { return P.parseAvatar(avatar) || P.defaultAvatar(userId); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  // ---------- still pictures: one hidden viewer draws them one after another ----------
  var stills = {}, queue = Promise.resolve(), camera = null;
  function still(avatar, userId) {
    var a = look(avatar, userId), key = P.buildCode(a);
    if (!stills[key]) {
      stills[key] = queue.then(function () {
        if (!camera) {
          var box = el("div", "sh-offscreen");
          box.setAttribute("aria-hidden", "true");
          document.body.appendChild(box);
          camera = viewer(box);
        }
        return camera.then(function (v) {
          return v.set(a).then(function () { v.look(38, 1); return v.snapshot(); });
        });
      });
      queue = stills[key].catch(function () { delete stills[key]; });
    }
    return stills[key];
  }

  // ---------- the showcase window ----------
  var dialog = null, ui = {}, live = null, wanted = null;
  function build() {
    dialog = el("dialog", "sh-dialog");
    dialog.setAttribute("aria-labelledby", "sh-name");
    var head = el("div", "sh-head");
    var titles = el("div");
    ui.name = el("h2");
    ui.name.id = "sh-name";
    ui.rank = el("p", "sh-rank");
    titles.appendChild(ui.name);
    titles.appendChild(ui.rank);
    var close = el("button", "sh-close", "Close");
    close.type = "button";
    close.addEventListener("click", function () { dialog.close(); });
    head.appendChild(titles);
    head.appendChild(close);
    ui.stage = el("div", "sh-stage");
    ui.flat = el("div", "sh-flat");
    ui.box = el("div", "sh-box");
    ui.stage.appendChild(ui.flat);
    ui.stage.appendChild(ui.box);
    ui.views = el("div", "sh-views");
    [["Front", 0, 0.2], ["Side", 90, 0.2], ["Rear", 180, 0.5], ["3/4", 38, 1]].forEach(function (view) {
      var b = el("button", "", view[0]);
      b.type = "button";
      b.addEventListener("click", function () { if (live) { live.then(function (v) { v.look(view[1], view[2]); }); } });
      ui.views.appendChild(b);
    });
    ui.facts = el("dl", "sh-facts");
    [head, ui.stage, ui.views, ui.facts].forEach(function (n) { dialog.appendChild(n); });
    // a tap on the dark area outside closes it
    dialog.addEventListener("click", function (e) { if (e.target === dialog) { dialog.close(); } });
    document.body.appendChild(dialog);
  }

  function open(player) {
    if (!dialog) { build(); }
    var a = look(player.avatar, player.userId);
    wanted = a;
    ui.name.textContent = player.name;
    ui.rank.textContent = "";
    if (typeof player.xp === "number") {
      var level = P.levelFor(player.xp).level;
      ui.rank.innerHTML = P.badgeSvg(P.tierFor(level), 20);
      ui.rank.appendChild(document.createTextNode(" " + P.rankFor(level).name + " \u00b7 Level " + level));
    }
    ui.facts.textContent = "";
    (player.facts || []).forEach(function (f) {
      var d = el("div");
      d.appendChild(el("dt", "", f[0]));
      d.appendChild(el("dd", "", String(f[1])));
      ui.facts.appendChild(d);
    });
    ui.stage.style.backgroundColor = P.BACKGROUNDS[a.background || 0].hex;
    // the flat helmet shows while the 3D one loads, and stays if it cannot
    ui.flat.innerHTML = P.avatarSvg(a, 180);
    ui.stage.classList.remove("is-3d");
    dialog.showModal();
    if (!live) { live = viewer(ui.box); }
    live.then(function (v) {
      if (wanted !== a) { return; }
      return v.set(a).then(function () { v.look(38, 1); ui.stage.classList.add("is-3d"); });
    }).catch(function (e) { console.error(e); live = null; ui.box.textContent = ""; });
  }

  window.LO_SHOWCASE = { open: open, still: still };
})();
