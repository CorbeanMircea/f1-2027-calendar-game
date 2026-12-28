// Lights Out: shared navigation. One source for the top bar and the mobile bottom bar.
// Add <script src="site-nav.js"></script> as the first thing inside <body> on every page,
// and link site-chrome.css in <head>. The script runs before the page is painted, so
// there is no flash. This file reads no user data; the markup is fixed. The unread-notification badge is a separate
// script (nav-badge.js) that this file loads: it reads only the signed-in player's own unread count.
(function () {
  "use strict";

  var PAGES = [
    { file: "index.html", label: "Home", short: "Home",
      icon: "M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10" },
    { file: "predict.html", label: "Predictions", short: "Predict",
      icon: "M4 21V4h13v6H8M4 14h9" },
    { file: "leaderboard.html", label: "Leaderboard", short: "Board",
      icon: "M3 21h18M5 21v-8h4v8M10 21V5h4v16M15 21v-5h4v5" },
    { file: "scorecard.html", label: "Score check", short: "Scores",
      icon: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h4" },
    { file: "market.html", label: "Market", short: "Market", topOnly: true, icon: "" },
    { file: "account.html", label: "Account", short: "Account",
      icon: "M5 21v-3a4 4 0 014-4h6a4 4 0 014 4v3M9 8a3 3 0 106 0 3 3 0 00-6 0" },
    // Top bar only: the phone bottom bar keeps five tabs. Phones reach it from the footer of the home page.
    { file: "how-to-play.html", label: "Rules", short: "Rules", topOnly: true, icon: "" }
  ];

  // A password-reset link that lands on any other page is sent on to the reset page.
  (function () {
    var here = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    var link = window.location.hash + "&" + window.location.search;
    if (here !== "reset-password.html" && /type=recovery/.test(link)) {
      window.location.replace(new URL("reset-password.html", window.location.href).pathname +
        window.location.search + window.location.hash);
    }
  })();

  var current = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
  if (current === "") { current = "index.html"; }
  if (current === "picks.html") { current = "scorecard.html"; } // the reveal lives under Score check

  function aria(file) { return current === file ? ' aria-current="page"' : ""; }

  var top = "";
  var bottom = "";
  PAGES.forEach(function (p) {
    top += '<a href="' + p.file + '"' + aria(p.file) + ">" + p.label + "</a>";
    if (p.topOnly) { return; }
    bottom += '<a href="' + p.file + '"' + aria(p.file) + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + p.icon + '"/></svg>' +
      "<span>" + p.short + "</span></a>";
  });

  var html =
    '<header class="lo-header"><div class="lo-header-in">' +
      '<a class="lo-mark" href="index.html" aria-label="Lights Out, home">' +
        '<span class="lo-mark-lights" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>' +
        "<span>Lights Out</span></a>" +
      '<nav class="lo-nav" aria-label="Main">' + top +
        '<a href="admin.html" id="admin-link"' + aria("admin.html") + " hidden>Admin</a></nav>" +
    "</div></header>" +
    '<nav class="lo-bottom" aria-label="Main">' + bottom + "</nav>";

  document.body.insertAdjacentHTML("afterbegin", html);
  document.body.classList.add("has-chrome");

  // ---------- Installable app (PWA) ----------
  // Makes every page installable and keeps the install prompt for the Account page.
  function addHead(tag, attrs) {
    var key = Object.keys(attrs)[0];
    var existing = document.head.querySelector(tag + "[" + key + '="' + attrs[key] + '"]');
    if (existing) { return existing; }
    var node = document.createElement(tag);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    document.head.appendChild(node);
    return node;
  }

  addHead("link", { rel: "manifest", href: "manifest.webmanifest" });
  addHead("link", { rel: "apple-touch-icon", href: "icons/apple-touch-icon.png" });
  addHead("meta", { name: "mobile-web-app-capable", content: "yes" });
  addHead("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
  addHead("meta", { name: "apple-mobile-web-app-title", content: "Lights Out" });
  addHead("meta", { name: "apple-mobile-web-app-status-bar-style", content: "black" });
  var icon = document.head.querySelector('link[rel="icon"]');
  if (icon) { icon.setAttribute("href", "icons/favicon.png"); icon.setAttribute("type", "image/png"); }

  window.LO_PWA = { prompt: null };
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    window.LO_PWA.prompt = e;
    window.dispatchEvent(new Event("lo-install-ready"));
  });
  window.addEventListener("appinstalled", function () {
    window.LO_PWA.prompt = null;
    window.dispatchEvent(new Event("lo-installed"));
  });

  // Unread-notification badge on the Predictions link (loads after the page; does nothing without the site configuration).
  var badgeScript = document.createElement("script");
  badgeScript.src = "nav-badge.js";
  badgeScript.defer = true;
  document.head.appendChild(badgeScript);

  if ("serviceWorker" in navigator && (window.location.protocol === "https:" || window.location.hostname === "localhost")) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* the site works without it */ });
    });
  }
})();
