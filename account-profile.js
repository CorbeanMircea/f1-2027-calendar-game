// Lights Out: the driver card on the Account page (avatar, level, rank, XP).
// account.js calls render() once the player is a group member and clear() on sign-out.
// Needs lo-profile.js. If the database update (019) has not been run yet, the page still
// works: XP is added up from scores and the avatar is a generated default.
(function () {
  "use strict";

  var P = window.LO_PROFILE;
  var card = document.getElementById("driver-card");
  if (!P || !card) { return; }

  var TYPE_LABEL = { sprint_qualifying: "Sprint Qualifying", sprint: "Sprint", qualifying: "Qualifying", race: "Race" };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    levelup: $("levelup"), levelupText: $("levelup-text"), levelupClose: $("levelup-close"),
    avatar: $("driver-avatar"), badge: $("driver-badge"), name: $("driver-name"), rank: $("driver-rank"),
    bar: $("xp-bar"), fill: $("xp-fill"), left: $("xp-left"), right: $("xp-right"),
    edit: $("edit-avatar"),
    sXp: $("stat-xp"), sSessions: $("stat-sessions"), sBest: $("stat-best"), sAvg: $("stat-avg"),
    ladder: $("ladder"), recent: $("recent-list"),
    picker: $("avatar-picker"), pkPreview: $("picker-preview"), pkPatterns: $("pk-patterns"),
    pkColours: $("pk-colours"), pkBases: $("pk-bases"), pkVisors: $("pk-visors"), pkStyles: $("pk-styles"),
    pkRandom: $("picker-random"), pkNumber: $("pk-number"), pkSave: $("picker-save"), pkRewards: $("pk-rewards"),
    pkNext: $("pk-next"), pkStrips: $("pk-strips"), pkNumberRewards: $("pk-number-rewards"), pkExtraRewards: $("pk-extra-rewards"),
    pkCancel: $("picker-cancel"), pkMsg: $("picker-msg")
  };

  var state = { client: null, user: null, avatar: null, draft: null, openRewardGroup: null };

  function reduced() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function fmt(n) { return Number(n).toLocaleString("en-GB"); }

  function countUp(node, to) {
    if (reduced() || to === 0) { node.textContent = fmt(to); return; }
    var start = null;
    function frame(t) {
      if (start === null) { start = t; }
      var p = Math.min(1, (t - start) / 900);
      node.textContent = fmt(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) { window.requestAnimationFrame(frame); }
    }
    window.requestAnimationFrame(frame);
  }

  // ---------- Card ----------

  function drawAvatar() {
    var a = state.avatar || P.defaultAvatar(state.user.id);
    els.avatar.innerHTML = P.avatarSvg(a, 112);
  }

  function drawLevel(xp, sessions, best, sessionXp) {
    var lv = P.levelFor(xp);
    state.level = lv.level;
    var rank = P.rankFor(lv.level);

    els.badge.innerHTML = P.badgeSvg(rank.tier, 44);
    els.rank.innerHTML = "<b>Level " + lv.level + "</b> \u00b7 " + rank.name;
    els.left.innerHTML = lv.maxed ? "<b>" + fmt(lv.xp) + "</b> XP" : "<b>" + fmt(lv.into) + "</b> / " + fmt(lv.ceil - lv.floor) + " XP";
    els.right.textContent = lv.maxed ? "Maximum level" : fmt(lv.toNext) + " XP to Level " + (lv.level + 1);
    els.bar.setAttribute("aria-valuenow", String(Math.round(lv.progress * 100)));
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () { els.fill.style.width = Math.round(lv.progress * 100) + "%"; });
    });

    countUp(els.sXp, lv.xp);
    els.sSessions.textContent = fmt(sessions);
    els.sBest.textContent = fmt(best);
    els.sAvg.textContent = sessions > 0 ? fmt(Math.round((typeof sessionXp === "number" ? sessionXp : lv.xp) / sessions)) : "0";

    // Rank ladder: shows how the badge changes as the player climbs.
    var html = "";
    P.RANKS.forEach(function (r, i) {
      var cls = i < rank.tier ? "is-done" : (i === rank.tier ? "is-current" : "");
      html += '<li class="' + cls + '">' + P.badgeSvg(i, 40) + '<span class="rl-name">' + r.name +
        '</span><span class="rl-lv">LV ' + r.from + "+</span></li>";
    });
    els.ladder.innerHTML = html;

    // Level up: compare with the level seen on the last visit.
    var key = "lo-level-" + state.user.id;
    var seen = null;
    try { seen = parseInt(window.localStorage.getItem(key), 10); } catch (e) { seen = null; }
    if (seen && lv.level > seen) {
      var prevTier = P.tierFor(seen);
      showLevelUp(seen, lv.level, rank, rank.tier > prevTier);
      els.levelup.hidden = false;
    }
    try { window.localStorage.setItem(key, String(lv.level)); } catch (e) { /* ignore */ }
  }

  function drawRecent(rows) {
    if (!rows || rows.length === 0) {
      els.recent.innerHTML = '<li class="rc-empty">No scored sessions yet. XP arrives after an admin approves a result.</li>';
      return;
    }
    els.recent.textContent = "";
    rows.forEach(function (row) {
      var s = row.sessions;
      if (Array.isArray(s)) { s = s[0]; }
      var ev = s && s.events;
      if (Array.isArray(ev)) { ev = ev[0]; }
      var label = (ev && ev.name ? ev.name : "Session") + " \u00b7 " + ((s && TYPE_LABEL[s.session_type]) || "");
      var li = document.createElement("li");
      var a = document.createElement("span");
      a.textContent = label.replace(/ \u00b7 $/, "");
      var b = document.createElement("span");
      b.className = "rc-gain";
      b.textContent = "+" + row.points + " XP";
      li.appendChild(a);
      li.appendChild(b);
      els.recent.appendChild(li);
    });
  }

  function load() {
    var uid = state.user.id;
    var client = state.client;
    return Promise.all([
      client.from("player_xp").select("avatar, xp, session_xp, sessions_scored, best_session").eq("user_id", uid).limit(1),
      client.from("scores").select("points, computed_at, sessions(session_type, events(name))")
        .eq("user_id", uid).order("computed_at", { ascending: false }).limit(5)
    ]).then(function (res) {
      if (!state.user || state.user.id !== uid) { return; }
      var xpRes = res[0];
      var recent = res[1].error ? [] : (res[1].data || []);
      var row = !xpRes.error && xpRes.data && xpRes.data[0];

      if (row) {
        state.avatar = P.parseAvatar(row.avatar);
        drawAvatar();
        drawLevel(row.xp, row.sessions_scored, row.best_session, typeof row.session_xp === "number" ? row.session_xp : row.xp);
        drawRecent(recent);
        return;
      }
      // Database update not run yet: add up the player's own scores instead.
      return client.from("scores").select("points").eq("user_id", uid).then(function (all) {
        var rows = all.error ? [] : (all.data || []);
        var total = 0;
        var best = 0;
        rows.forEach(function (r) { total += r.points; if (r.points > best) { best = r.points; } });
        drawAvatar();
        drawLevel(total, rows.length, best);
        drawRecent(recent);
      });
    });
  }

  // ---------- Avatar picker ----------

  // locked until the level is reached; whatever is already worn stays usable
  function lockedAt(key, i) {
    var need = P.unlockLevel(key, i);
    var worn = state.avatar && (state.avatar[key] || 0) === i;
    return need > (state.level || 1) && !worn ? need : 0;
  }
  function lockAttrs(key, i) {
    var need = lockedAt(key, i);
    return need ? ' disabled data-need="L' + need + '" title="Unlocks at level ' + need + '"' : "";
  }

  var rewardBox = els.pkRewards;
  rewardBox.addEventListener("click", function (e) {
    var summary = e.target.closest("summary");
    if (summary && summary.parentNode.matches("details[data-group]")) {
      var details = summary.parentNode;
      var top = summary.getBoundingClientRect().top;
      var handleToggle = function () {
        details.removeEventListener("toggle", handleToggle);
        window.requestAnimationFrame(function () {
          var open = rewardBox.querySelector("details[open]");
          state.openRewardGroup = open ? open.getAttribute("data-group") : null;
          var shift = summary.getBoundingClientRect().top - top;
          if (Math.abs(shift) > 1) {
            window.scrollTo({ top: window.scrollY + shift, behavior: "instant" });
          }
        });
      };
      details.addEventListener("toggle", handleToggle);
    }
    var b = e.target.closest("button[data-slot]");
    if (!b || b.disabled) { return; }
    var group = b.closest("details[data-group]");
    state.openRewardGroup = group ? group.getAttribute("data-group") : null;
    state.draft[b.getAttribute("data-slot")] = parseInt(b.getAttribute("data-i"), 10);
    drawPicker();
  });

  function rewardButtons(g, d) {
    var html = "";
    g[2].forEach(function (item, i) {
      var name = item.name || item, need = lockedAt(g[0], i), emptyStrip = g[0] === "strip" && i === 0;
      html += '<button type="button" data-slot="' + g[0] + '" data-i="' + i + '" aria-pressed="' + ((d[g[0]] || 0) === i) + '"' + lockAttrs(g[0], i) +
        ' aria-label="' + g[1] + ": " + name + (need ? ", unlocks at level " + need : "") + '"' +
        (item.hex ? ' style="background:' + item.hex + '">' : ">" +
          (emptyStrip ? "" : (item.hex === "" ? name : name + (need ? " (L" + need + ")" : "")))) + "</button>";
    });
    return html;
  }

  function rewardSet(g, d) {
    var setClass = g[0] === "design" ? " pk-design-set" : "";
    return '<div class="pk-reward-set' + setClass + '"><h4>' + g[1] + '</h4><div class="' +
      (g[2][0].hex !== undefined ? "pk-colours" : "pk-opts") + '">' + rewardButtons(g, d) + "</div></div>";
  }

  function drawRewards(d) {
    var next = P.rewardsBetween(state.level || 1, 50)[0];
    els.pkNext.innerHTML = next
      ? "Next unlock at level " + next.level + ": <b>" + P.itemName(next) + "</b>"
      : "Every collectible is unlocked.";
    els.pkStrips.innerHTML = rewardButtons(["strip", "Visor strip", P.STRIPS], d);
    els.pkNumberRewards.innerHTML = [
      ["design", "Number design", P.NUMBER_SETS],
      ["place", "Number position", P.PLACES],
      ["plate", "Plate shape (Classic numbers)", P.PLATES]
    ].map(function (g) { return rewardSet(g, d); }).join("");
    var groups = [
      { key: "background", name: "Avatar background", items: [["background", "Background", P.BACKGROUNDS]] },
      { key: "chin-decal", name: "Chin decal", items: [["decal", "Chin decal", P.DECALS], ["tint", "Decal colour", P.TINTS]] }
    ];
    var html = "";
    groups.forEach(function (group) {
      html += '<details class="pk-reward-group" name="avatar-reward-group" data-group="' + group.key + '"' +
        (state.openRewardGroup === group.key ? " open" : "") + '><summary>' + group.name + "</summary><div class=\"pk-reward-options\">";
      group.items.forEach(function (g) { html += rewardSet(g, d); });
      html += "</div></details>";
    });
    els.pkExtraRewards.innerHTML = html;
    // each number design is shown with the player's own number
    els.pkNumberRewards.querySelectorAll('button[data-slot="design"]').forEach(function (b) {
      var i = +b.getAttribute("data-i");
      if (!i || !window.LO_NUMBERS) { return; }
      var art = window.LO_NUMBERS.art(i, d.number, P.numberColours(d));
      b.insertAdjacentHTML("afterbegin", '<svg class="pk-num" viewBox="-20 -20 ' + art.width + ' 180" aria-hidden="true">' + art.body + "</svg>");
    });
  }

  // an ordinary level-up lists the new collectibles; a rank promotion is bigger and shows the reward on the helmet
  function showLevelUp(from, to, rank, promoted) {
    var gained = P.rewardsBetween(from, to);
    var worn = state.avatar || P.defaultAvatar(state.user.id);
    els.levelup.classList.toggle("is-promotion", !!promoted);
    els.levelup.querySelector("strong").textContent = promoted ? "Promoted: " + rank.name : "Level up";
    els.levelupText.textContent = "You reached Level " + to + (gained.length ? ". New: " + gained.map(P.itemName).join(", ") + "." : ".");
    var old = els.levelup.querySelector(".levelup-items");
    if (old) { els.levelup.removeChild(old); }
    var row = document.createElement("span");
    row.className = "levelup-items";
    // at most six previews, the newest first
    gained.slice().reverse().slice(0, 6).forEach(function (u) {
      var a = {};
      Object.keys(worn).forEach(function (k) { a[k] = worn[k]; });
      a[u.key] = u.index;
      var one = document.createElement("span");
      one.title = P.itemName(u);
      one.innerHTML = P.avatarSvg(a, promoted ? 96 : 56);
      row.appendChild(one);
    });
    els.levelup.insertBefore(row, els.levelupClose);
  }

  function swatches(list, key, selected, label) {
    var html = "";
    list.forEach(function (c, i) {
      html += '<button type="button" data-' + key + '="' + i + '" aria-pressed="' + (i === selected) + '" aria-label="' +
        label + ": " + c.name + (lockedAt(key, i) ? ", unlocks at level " + lockedAt(key, i) : "") + '"' +
        (lockedAt(key, i) ? lockAttrs(key, i) : ' title="' + c.name + '"') + ' style="background:' + c.hex + '"></button>';
    });
    return html;
  }

  function options(list, key, selected, label) {
    var html = "";
    list.forEach(function (name, i) {
      html += '<button type="button" data-' + key + '="' + i + '" aria-pressed="' + (i === selected) + '" aria-label="' +
        label + ": " + name + '"' + lockAttrs(key, i) + '>' + name + (lockedAt(key, i) ? " (L" + lockedAt(key, i) + ")" : "") + "</button>";
    });
    return html;
  }

  // ---------- 3D preview (loaded the first time the editor opens; the flat helmet is the fallback) ----------
  var view3d = null, box3d = null, loading3d = false;
  function start3d() {
    if (loading3d || !window.WebGLRenderingContext) { return; }
    loading3d = true;
    var column = els.pkPreview.parentNode;
    var wrap = document.createElement("div");
    wrap.className = "pk-3d";
    wrap.innerHTML = '<div class="pk-3d-view"></div><div class="pk-3d-views"></div>';
    column.appendChild(wrap);
    box3d = wrap.firstChild;
    function fail(err) { console.error(err); wrap.remove(); column.classList.remove("has-3d"); view3d = null; }
    window.addEventListener("lo-helmet3d-ready", function () {
      try {
        view3d = window.LO_HELMET3D.create(box3d, function (err) { if (err) { fail(err); } });
      } catch (e) { fail(e); return; }
      [["Front", 0, 0.2], ["Side", 90, 0.2], ["Rear", 180, 0.5], ["3/4", 38, 1]].forEach(function (v) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = v[0];
        b.addEventListener("click", function () { view3d.look(v[1], v[2]); });
        wrap.lastChild.appendChild(b);
      });
      column.classList.add("has-3d");
      if (state.draft) { preview(); }
    }, { once: true });
    var script = document.createElement("script");
    script.type = "module";
    script.src = "helmet3d.js";
    script.onerror = fail;
    document.head.appendChild(script);
  }

  function preview() {
    var d = state.draft;
    els.pkPreview.innerHTML = P.avatarSvg(d, 132);
    if (view3d) {
      view3d.set(d);
      box3d.style.backgroundColor = P.BACKGROUNDS[d.background || 0].hex;
    }
  }

  function drawPicker() {
    var d = state.draft;
    preview();

    var html = "";
    P.PATTERNS.map(function (name, i) {
      return { name: name, index: i, level: P.unlockLevel("pattern", i) };
    }).sort(function (a, b) {
      return a.level - b.level || a.index - b.index;
    }).forEach(function (pattern) {
      var name = pattern.name, i = pattern.index;
      var a = { pattern: i, colour: d.colour, base: d.base, visor: d.visor, style: d.style, number: d.number };
      html += '<button type="button" data-pattern="' + i + '" aria-pressed="' + (i === d.pattern) + '" aria-label="' + name +
        ' pattern"' + lockAttrs("pattern", i) + '><span class="av-tile">' + P.avatarSvg(a, 64) + "</span></button>";
    });
    els.pkPatterns.innerHTML = html;
    els.pkBases.innerHTML = swatches(P.BASES, "base", d.base, "Shell");
    els.pkColours.innerHTML = swatches(P.COLOURS, "colour", d.colour, "Pattern");
    els.pkVisors.innerHTML = options(P.VISORS.map(function (v) { return v.name; }), "visor", d.visor, "Visor");
    els.pkStyles.innerHTML = options(P.STYLES, "style", d.style, "Number colour");
    els.pkNumber.value = String(d.number);
    drawRewards(d);
  }

  function openPicker() {
    var a = state.avatar || P.defaultAvatar(state.user.id);
    state.draft = { pattern: a.pattern, colour: a.colour, base: a.base || 0, visor: a.visor || 0, style: a.style || 0, number: a.number,
      background: a.background || 0, strip: a.strip || 0, plate: a.plate || 0, decal: a.decal || 0,
      design: a.design || 0, place: a.place || 0, tint: a.tint || 0 };
    els.pkMsg.textContent = "";
    drawPicker();
    els.picker.hidden = false;
    start3d();
    els.edit.setAttribute("aria-expanded", "true");
  }

  function closePicker() {
    els.picker.hidden = true;
    els.edit.setAttribute("aria-expanded", "false");
  }

  els.edit.addEventListener("click", function () { if (els.picker.hidden) { openPicker(); } else { closePicker(); } });
  els.pkCancel.addEventListener("click", closePicker);
  els.levelupClose.addEventListener("click", function () { els.levelup.hidden = true; });

  els.pkPatterns.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-pattern]");
    if (!b) { return; }
    state.draft.pattern = parseInt(b.getAttribute("data-pattern"), 10);
    drawPicker();
  });

  els.pkColours.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-colour]");
    if (!b) { return; }
    state.draft.colour = parseInt(b.getAttribute("data-colour"), 10);
    drawPicker();
  });

  function pick(box, attr, field) {
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-" + attr + "]");
      if (!b) { return; }
      state.draft[field] = parseInt(b.getAttribute("data-" + attr), 10);
      drawPicker();
    });
  }

  pick(els.pkBases, "base", "base");
  pick(els.pkVisors, "visor", "visor");
  pick(els.pkStyles, "style", "style");

  els.pkRandom.addEventListener("click", function () {
    state.draft = P.randomAvatar();
    drawPicker();
  });

  els.pkNumber.addEventListener("input", function () {
    var n = parseInt(els.pkNumber.value, 10);
    if (isNaN(n)) { return; }
    state.draft.number = Math.max(1, Math.min(99, n));
    preview();
  });

  els.pkNumber.addEventListener("change", function () {
    els.pkNumber.value = String(state.draft.number);
    drawPicker();
  });

  els.pkSave.addEventListener("click", function () {
    var code = P.buildCode(state.draft);
    els.pkSave.disabled = true;
    els.pkMsg.textContent = "Saving...";
    state.client.rpc("set_avatar", { p_avatar: code }).then(function (res) {
      els.pkSave.disabled = false;
      if (res.error) {
        console.error(res.error);
        var why = res.error.message || "unknown error";
        var missing = /schema cache|could not find|does not exist|PGRST202|42883/i.test(why + " " + (res.error.code || ""));
        els.pkMsg.textContent = missing
          ? "Saving is not available yet: the database update (048_number_designs.sql) has not been run in Supabase. (" + why + ")"
          : "Could not save the avatar: " + why;
        return;
      }
      state.avatar = P.parseAvatar(code);
      drawAvatar();
      els.pkMsg.textContent = "";
      closePicker();
    }).catch(function (err) {
      els.pkSave.disabled = false;
      console.error(err);
      els.pkMsg.textContent = "Something went wrong. Please try again.";
    });
  });

  // ---------- Public ----------

  window.AccountProfile = {
    render: function (client, user, displayName) {
      state.client = client;
      state.user = user;
      state.avatar = null;
      state.openRewardGroup = null;
      rewardBox.querySelectorAll("details[open]").forEach(function (group) { group.open = false; });
      els.name.textContent = displayName || "Driver";
      els.levelup.hidden = true;
      closePicker();
      card.hidden = false;
      load().catch(function (err) { console.error(err); });
    },
    clear: function () {
      state.user = null;
      state.openRewardGroup = null;
      rewardBox.querySelectorAll("details[open]").forEach(function (group) { group.open = false; });
      card.hidden = true;
      els.fill.style.width = "0";
    }
  };
})();
