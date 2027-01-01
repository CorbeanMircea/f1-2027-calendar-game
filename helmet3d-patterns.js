// The 15 helmet patterns, drawn for the whole 3D shell (same order as LO_PROFILE.PATTERNS).
// Side canvas: u = 0 front of chin ... 1 back of head, h = 0 bottom ... 2 top. Both sides mirror each other.
// Top canvas: x = -1.3 front ... 1.3 back, z = distance from the centre line (used for true centre stripes).
(function () {
  "use strict";
  function draw(index, side, top, col) {
    const W = side.canvas.width, H = side.canvas.height, TW = top.canvas.width, TH = top.canvas.height;
    side.clearRect(0, 0, W, H); top.clearRect(0, 0, TW, TH);
    const X = (u) => u * W, Y = (h) => (1 - h / 2) * H;
    const acc = col.accent, ink = col.ink, sh = col.shade;

    // path in (u, h): [u,h] = line, [cu,ch,u,h] = curve
    function path(p) {
      side.beginPath(); side.moveTo(X(p[0][0]), Y(p[0][1]));
      p.slice(1).forEach((s) => s.length === 2 ? side.lineTo(X(s[0]), Y(s[1]))
        : side.quadraticCurveTo(X(s[0]), Y(s[1]), X(s[2]), Y(s[3])));
    }
    function fill(p, c) { path(p); side.closePath(); side.fillStyle = c; side.fill(); }
    function line(p, c, w) { path(p); side.strokeStyle = c; side.lineWidth = w; side.lineJoin = "miter"; side.stroke(); }
    function shape(p, c, key) { fill(p, c); if (key) { path(p); side.closePath(); side.strokeStyle = key; side.lineWidth = 9; side.stroke(); } }
    function stripe(from, to, c) {
      top.fillStyle = c; top.fillRect(0, from * TH, TW, (to - from) * TH);
    }

    const tint = "#" + [1, 3, 5].map((i) => Math.round(parseInt(acc.slice(i, i + 2), 16) * .45 + 255 * .55)
      .toString(16).padStart(2, "0")).join("");
    // a tapering ribbon along a centre line: flame tongues and lightning forks
    function ribbon(centre, width, steps) {
      const a = [], b = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, p = centre(t), q = centre(Math.min(1, t + .01)), r = centre(Math.max(0, t - .01));
        const dx = X(q[0]) - X(r[0]), dy = Y(q[1]) - Y(r[1]), n = Math.hypot(dx, dy) || 1, w = width(t) / 2;
        a.push([X(p[0]) - dy / n * w, Y(p[1]) + dx / n * w]);
        b.push([X(p[0]) + dy / n * w, Y(p[1]) - dx / n * w]);
      }
      const pts = a.concat(b.reverse());
      side.beginPath();
      pts.forEach((p, i) => i ? side.lineTo(p[0], p[1]) : side.moveTo(p[0], p[1]));
      side.closePath();
    }
    // outline first, then fill: overlapping ribbons read as one shape
    function group(list, colour, outline, glow) {
      if (outline) { side.strokeStyle = outline; side.lineWidth = 16; side.lineJoin = "round";
        list.forEach((r) => { ribbon(r[0], r[1], r[2]); side.stroke(); }); }
      side.fillStyle = colour; side.shadowColor = colour; side.shadowBlur = glow || 0;
      list.forEach((r) => { ribbon(r[0], r[1], r[2]); side.fill(); });
      side.shadowBlur = 0;
    }

    const designs = [
      function trim() {
        const a = [[0, 1.6], [.35, 1.68, .6, 1.38], [.72, 1.15, .68, .82], [.72, .5, 1, .46]];
        line(a, acc, 92); line(a.map((s) => s.map((v, i) => i % 2 ? v - .13 : v)), ink, 14);
        const b = [[0, .17], [.5, .06, 1, .2]];
        line(b, acc, 74);
      },
      function stripeOne() { stripe(0, .25, acc); stripe(.29, .32, ink); line([[.6, .25], [.8, .42, 1, .44]], acc, 34); },
      function twin() {
        stripe(.1, .24, acc); stripe(.29, .36, acc); stripe(.06, .075, ink);
        line([[0, .4], [.6, .25, 1, .62]], acc, 40); line([[0, .3], [.6, .14, 1, .48]], ink, 14);
      },
      function chevron() {
        [0, .16, .32].forEach((d, i) => shape([[.98 - d, 1.85], [.72 - d, 1.0], [.98 - d, .15], [.89 - d, .15], [.62 - d, 1.0], [.89 - d, 1.85]],
          i === 1 ? ink : acc));
      },
      function split() {
        shape([[0, 0], [0, .78], [.4, .62, .62, .92], [.82, 1.25, 1, 1.3], [1, 0]], acc);
        line([[0, .88], [.4, .72, .62, 1.02], [.82, 1.35, 1, 1.4]], acc, 30);
        line([[0, .78], [.4, .62, .62, .92], [.82, 1.25, 1, 1.3]], ink, 14);
      },
      function diagonal() {
        shape([[.02, 0], [.3, 0], [.98, 2], [.62, 2]], acc);
        shape([[.35, 0], [.44, 0], [1.08, 1.9], [1.03, 2]], ink);
        shape([[.49, 0], [.54, 0], [1.1, 1.65], [1.1, 1.82]], acc);
      },
      function dots() {
        for (let r = 0; r < 24; r++) for (let c = 0; c < 22; c++) {
          const u = .22 + c * .04 + (r % 2) * .02, h = r * .087, k = Math.min(1, Math.max(0, (u - .28) / .62));
          if (k > 0) { side.beginPath(); side.arc(X(u), Y(h), 3 + 27 * k, 0, 7); side.fillStyle = acc; side.fill(); }
        }
      },
      function checker() {
        const wave = (u) => .42 + .75 * u * u + .09 * Math.sin(u * 9);
        for (let c = 2; c < 26; c++) for (let r = 0; r < 6; r++) {
          const u = c * .04, v = u + .04, s = .11 * Math.min(1, .25 + u), a = wave(u) + (r - 3) * s, b = wave(v) + (r - 3) * s;
          if ((r + c) % 2 === 0) fill([[u, a], [v, b], [v, b + s], [u, a + s]], acc);
        }
      },
      function front() {
        shape([[0, 0], [0, .84], [.22, .8, .34, .62], [.4, .35, .66, .18], [.4, .12, .3, 0]], acc, ink);
        shape([[0, 2], [0, 1.52], [.2, 1.56, .42, 1.5], [.5, 1.7, .72, 2]], acc, ink);
        line([[0, .14], [.3, .2, .82, .1]], acc, 30);
      },
      function cap() {
        shape([[0, 2], [0, 1.55], [.35, 1.62, .55, 1.48], [.76, 1.18, 1, 1.12], [1, 2]], acc);
        line([[0, 1.47], [.35, 1.54, .55, 1.4], [.76, 1.1, 1, 1.03]], ink, 20);
        line([[0, 1.39], [.35, 1.46, .55, 1.32], [.76, 1.02, 1, .95]], acc, 20);
      },
      function ring() {
        [[150, 56, acc], [255, 22, ink], [340, 70, acc], [465, 30, acc], [560, 12, ink]].forEach((r) => {
          side.beginPath(); side.arc(X(.54), Y(1.14), r[0], 0, 7); side.strokeStyle = r[2]; side.lineWidth = r[1]; side.stroke();
        });
      },
      function zigzag() {
        const zz = (h, a) => Array.from({ length: 15 }, (_, i) => [i / 14, h + (i % 2 ? a : -a) + .25 * i / 14]);
        line(zz(.55, .17), acc, 78); line(zz(.33, .17), ink, 16); line(zz(1.5, .13), acc, 46);
      },
      function lightning() {
        // [points, width] for the main bolt and its forks, running from the back of the crown to the chin
        const zig = (pts) => (t) => {
          const k = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1))), f = t * (pts.length - 1) - k;
          return [pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f];
        };
        const bolt = (pts, w) => [zig(pts), (t) => w * Math.pow(1 - t, .7) + 2, 160];
        const all = [
          bolt([[1, 1.75], [.78, 1.36], [.86, 1.34], [.6, .86], [.7, .87], [.4, .52], [.47, .51], [.22, .24], [.28, .25], [.02, .06]], 190),
          bolt([[.76, 1.42], [.58, 1.74], [.62, 1.76], [.4, 1.68], [.44, 1.76], [.06, 1.72]], 120),
          bolt([[.64, .9], [.44, .9], [.48, .77], [.3, .82], [.33, .72], [.03, .68]], 80),
          bolt([[.8, 1.3], [.84, .82], [.9, .84], [.86, .42], [.92, .44], [.82, .08]], 100)
        ];
        group(all, acc, ink, 30);
        group(all.map((r) => [r[0], (t) => r[1](t) * .28, r[2]]), tint);
      },
      function flames() {
        // S-shaped tongues: start, end, how far they wave, width
        const tongue = (u0, h0, u1, h1, wave, w) => [
          (t) => [u0 + (u1 - u0) * t, h0 + (h1 - h0) * t + wave * Math.sin(t * Math.PI * 2) * (.35 + .65 * t)],
          (t) => w * Math.pow(1 - t, .85) * (1 + .15 * Math.sin(t * Math.PI * 3)), 90];
        const set = [
          tongue(-.04, .12, .74, .22, .07, 200), tongue(-.04, .38, .95, .66, -.12, 250),
          tongue(-.04, .66, .6, .84, .09, 190), tongue(.05, .45, .68, 1.36, .1, 120),
          tongue(-.04, 1.62, .72, 1.86, -.08, 240), tongue(-.04, 1.9, .93, 1.52, .11, 200),
          tongue(.12, 1.56, .52, 1.5, .06, 100), tongue(.1, .2, .5, .06, -.04, 110)
        ];
        group(set, acc, ink);
        const inner = (k, len) => set.map((r) => [(t) => r[0](t * len), (t) => r[1](t) * k, r[2]]);
        group(inner(.56, .72), sh);
        group(inner(.24, .5), tint);
      },
      function laurel() {
        const P = (t) => [1 - .86 * t, .28 + 1.5 * Math.pow(t, .8)];
        line(Array.from({ length: 30 }, (_, i) => P(i / 29)), acc, 30);
        for (let i = 1; i < 12; i++) {
          const t = i / 12, a = P(t), b = P(t + .02), ang = Math.atan2(Y(b[1]) - Y(a[1]), X(b[0]) - X(a[0]));
          [-1, 1].forEach((s) => {
            side.save(); side.translate(X(a[0]), Y(a[1])); side.rotate(ang + s * .75);
            side.beginPath(); side.ellipse(105 - t * 30, 0, 108 - t * 40, 40 - t * 13, 0, 0, 7);
            side.fillStyle = s > 0 ? acc : sh; side.fill(); side.restore();
          });
        }
        stripe(0, .07, acc);
      }
    ];
    designs[index]();
  }
  const cache = {};
  // side view of a design for the small flat avatars: x = front on the right, as in lo-profile.js
  function flat(index, col) {
    const key = [index, col.accent, col.ink].join();
    if (cache[key]) return cache[key];
    const make = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const side = make(768, 512), top = make(512, 192), out = make(192, 164);
    draw(index, side.getContext("2d"), top.getContext("2d"), col);
    const g = out.getContext("2d");
    for (let x = 0; x < out.width; x++) {
      const u = Math.acos(Math.max(-1, Math.min(1, x / (out.width - 1) * 2 - 1))) / Math.PI;
      g.drawImage(side, Math.min(766, u * 768), 0, 2, 512, x, 0, 1, out.height);
    }
    if (index === 1 || index === 2) {                     // centre stripes show along the crown line
      g.strokeStyle = col.accent; g.lineWidth = index === 1 ? 26 : 20;
      g.beginPath(); g.ellipse(96, 100, 92, 94, 0, Math.PI, Math.PI * 2); g.stroke();
    }
    return (cache[key] = out.toDataURL());
  }
  window.LO_PATTERNS_3D = { draw, flat };
})();
