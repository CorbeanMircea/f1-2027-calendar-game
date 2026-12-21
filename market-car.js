// Lights Out: stylised side-view cars for the Driver Market (original artwork, not any team's real livery or logo).
// window.LO_CAR.element(team, options) returns the car for a constructor: a real image if one is registered in
// window.LO_CAR_IMAGES (for example { "mercedes": "assets/cars/mercedes.webp" }, keys are lower-case team names), otherwise the
// drawn SVG in the team's colours. Drop real car images into that map later and nothing else has to change.
(function () {
  "use strict";

  // [body, accent, dark]: the livery colours of the drawing
  var PALETTES = [
    ["mercedes",     "#c9d0d6", "#27f4d2", "#2a2f36"],
    ["ferrari",      "#e8002d", "#ffd200", "#3a0a10"],
    ["red bull",     "#2b3f8f", "#e30613", "#0b1230"],
    ["mclaren",      "#ff8000", "#47c7fc", "#4a2500"],
    ["aston",        "#0b6b5b", "#cedc00", "#06241f"],
    ["alpine",       "#0093cc", "#ff87bc", "#00364d"],
    ["williams",     "#0a4dd6", "#64c4ff", "#06204f"],
    ["racing bulls", "#e9eefb", "#6692ff", "#1c2a52"],
    ["rb f1",        "#e9eefb", "#6692ff", "#1c2a52"],
    ["haas",         "#eceef0", "#e10600", "#2a2c30"],
    ["audi",         "#4a4f58", "#f50537", "#14161a"],
    ["cadillac",     "#2a2f37", "#d8dce3", "#0a0b0e"]
  ];
  var FALLBACK = ["", "#8a8f98", "#d6dae0", "#23262b"];

  function palette(team) {
    var lower = String(team || "").toLowerCase();
    for (var i = 0; i < PALETTES.length; i++) {
      if (lower.indexOf(PALETTES[i][0]) !== -1) { return PALETTES[i]; }
    }
    return FALLBACK;
  }

  var NS = "http://www.w3.org/2000/svg";

  // One drawing, coloured with CSS variables so the same markup serves every team.
  function markup(id) {
    var wheel = function (cx, cy, r) {
      return '<g class="car-wheel">' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" class="car-tyre"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.74) + '" class="car-sidewall"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.9) + '" class="car-band"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.56) + '" class="car-rim"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.34) + '" class="car-hub"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.1) + '" class="car-nut"/>' +
        '</g>';
    };
    return '' +
      '<defs>' +
        '<linearGradient id="' + id + '-sheen" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/>' +
          '<stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient>' +
      '</defs>' +
      // floor and diffuser
      '<path class="car-dark" d="M78 176 L122 170 L584 174 L612 182 L92 188 Z"/>' +
      // rear wing: pylon, lower plane, upper flap, endplate
      '<path class="car-dark" d="M96 92 L106 92 L120 136 L104 138 Z"/>' +
      '<path class="car-body" d="M38 84 L126 88 L126 100 L42 98 Z"/>' +
      '<path class="car-accent" d="M44 70 L122 74 L122 82 L46 80 Z"/>' +
      '<path class="car-body" d="M34 62 L64 62 L76 130 L48 128 Z"/>' +
      '<path class="car-accent" d="M36 66 L62 66 L63 74 L37 74 Z"/>' +
      // suspension arms
      '<path class="car-arm" d="M470 152 L520 158 M486 164 L522 162 M150 150 L120 144"/>' +
      // main body: engine cover, airbox, cockpit, shoulder, nose
      '<path class="car-body" d="M90 166 C94 142 112 126 142 118 C172 110 190 94 214 86 C238 79 260 85 282 95 L338 99 C374 101 412 109 452 119 C522 134 596 146 676 155 L672 165 C614 167 548 166 500 168 L470 174 L262 177 L118 175 Z"/>' +
      '<path class="car-sheen" fill="url(#' + id + '-sheen)" d="M90 166 C94 142 112 126 142 118 C172 110 190 94 214 86 C238 79 260 85 282 95 L338 99 C374 101 412 109 452 119 C522 134 596 146 676 155 L672 165 C614 167 548 166 500 168 L470 174 L262 177 L118 175 Z"/>' +
      // livery stripe and sidepod inlet
      '<path class="car-accent" d="M146 122 C226 104 334 112 470 138 L474 145 C336 123 228 116 148 131 Z"/>' +
      '<path class="car-dark" d="M338 112 C372 116 400 128 426 146 L416 156 L336 152 Z"/>' +
      '<path class="car-dark" d="M128 150 L214 140 L260 150 L130 160 Z" opacity=".55"/>' +
      // cockpit, helmet, halo
      '<path class="car-dark" d="M222 92 C232 86 246 88 252 96 L240 100 C232 98 226 96 222 92 Z"/>' +
      '<ellipse class="car-dark" cx="316" cy="96" rx="27" ry="8"/>' +
      '<circle class="car-helmet" cx="314" cy="88" r="10"/>' +
      '<path class="car-halo" d="M280 98 C296 70 342 72 356 98 M352 76 L374 104"/>' +
      // front wing: main plane, flap, endplate
      '<path class="car-body" d="M566 167 L678 169 L684 179 L560 176 Z"/>' +
      '<path class="car-accent" d="M578 160 L678 162 L680 167 L576 166 Z"/>' +
      '<path class="car-body" d="M590 153 L676 156 L678 160 L588 158 Z"/>' +
      '<path class="car-dark" d="M664 150 L688 150 L690 183 L666 183 Z"/>' +
      // wheels on top of the arms
      wheel(150, 148, 45) + wheel(520, 152, 41);
  }

  var counter = 0;

  function svg(team, options) {
    var p = palette(team);
    var id = "car" + (++counter);
    var node = document.createElementNS(NS, "svg");
    node.setAttribute("viewBox", "0 0 700 220");
    node.setAttribute("class", "car-svg" + (options && options.className ? " " + options.className : ""));
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", (options && options.label) || ("Car of " + (team || "the constructor")));
    node.style.setProperty("--car", p[1]);
    node.style.setProperty("--car-accent", p[2]);
    node.style.setProperty("--car-dark", p[3]);
    node.innerHTML = markup(id);
    return node;
  }

  function element(team, options) {
    var images = window.LO_CAR_IMAGES || {};
    var lower = String(team || "").toLowerCase();
    var key = null;
    Object.keys(images).forEach(function (k) { if (!key && lower.indexOf(k) !== -1) { key = k; } });
    if (key) {
      var img = document.createElement("img");
      img.className = "car-photo" + (options && options.className ? " " + options.className : "");
      img.src = images[key];
      img.alt = (options && options.label) || ("Car of " + team);
      img.decoding = "async";
      // if the image is missing or broken, fall back to the drawing
      img.onerror = function () { if (img.parentNode) { img.parentNode.replaceChild(svg(team, options), img); } };
      return img;
    }
    return svg(team, options);
  }

  // team colour used for the signature bars (same list as the driver tiles)
  var TEAM_COLORS = [
    ["mercedes", "#27f4d2"], ["ferrari", "#e8002d"], ["mclaren", "#ff8000"], ["red bull", "#3671c6"],
    ["haas", "#b6babd"], ["rb f1", "#6692ff"], ["racing bulls", "#6692ff"], ["audi", "#8e949c"],
    ["alpine", "#0093cc"], ["williams", "#64c4ff"], ["cadillac", "#d0d4da"], ["aston", "#229971"]
  ];
  function teamColor(team) {
    var lower = String(team || "").toLowerCase();
    for (var i = 0; i < TEAM_COLORS.length; i++) {
      if (lower.indexOf(TEAM_COLORS[i][0]) !== -1) { return TEAM_COLORS[i][1]; }
    }
    return "#7a7f87";
  }

  window.LO_CAR = { element: element, svg: svg, palette: palette, teamColor: teamColor };
})();
