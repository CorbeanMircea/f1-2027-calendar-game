// Lights Out: "Invite friends" tab on the Admin page.
// You type the group's invite code; the browser draws a QR code (and a link) for account.html?invite=CODE. A friend who
// scans it lands on the account page with the code already filled in (welcome.js does that), so they only choose an
// e-mail, a password and a display name.
// Everything happens in this browser: the code is never sent anywhere, never stored (no localStorage, no database), and
// disappears when you leave the page or press Clear. The QR library is vendor/qrcode-generator.js (MIT).
(function () {
  "use strict";

  var body = document.getElementById("invite-body");
  if (!body) { return; }

  var CODE_OK = /^[A-Za-z0-9_-]{3,40}$/;   // the same characters welcome.js accepts from an invite link
  var CELL = 12;                            // pixels per QR module in the picture
  var MARGIN = 4;                           // quiet zone, in modules (the QR standard asks for 4)

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  if (typeof window.qrcode !== "function") {
    body.appendChild(el("p", "message ia-error", "The QR library did not load, so the code cannot be drawn. Reload the page; if it still fails, check that vendor/qrcode-generator.js is published."));
    return;
  }

  // The link that goes into the QR: the account page next to this admin page.
  function inviteLink(code) {
    var folder = window.location.pathname.replace(/[^\/]*$/, "");
    return window.location.origin + folder + "account.html?invite=" + encodeURIComponent(code);
  }

  function drawQr(canvas, text) {
    var qr = window.qrcode(0, "M");      // 0 = smallest version that fits; M = about 15% damage tolerance
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var size = (n + MARGIN * 2) * CELL;
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";           // always black on white, so every phone camera can read it
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#000000";
    for (var r = 0; r < n; r += 1) {
      for (var c = 0; c < n; c += 1) {
        if (qr.isDark(r, c)) { ctx.fillRect((c + MARGIN) * CELL, (r + MARGIN) * CELL, CELL, CELL); }
      }
    }
  }

  // ---------- the controls ----------

  var form = el("div", "ia-form");
  var label = el("label", "ia-label", "Invite code of the group");
  label.setAttribute("for", "ia-code");
  var input = el("input", "ia-input");
  input.id = "ia-code";
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("autocorrect", "off");
  input.placeholder = "Type or paste the code";
  form.appendChild(label);
  form.appendChild(input);
  body.appendChild(form);

  var message = el("p", "message ia-message");
  message.setAttribute("role", "status");
  message.setAttribute("aria-live", "polite");
  body.appendChild(message);

  var result = el("div", "ia-result");
  result.hidden = true;

  var qrBox = el("div", "ia-qr-box");
  var canvas = el("canvas", "ia-qr");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "QR code for the invite link");
  qrBox.appendChild(canvas);
  result.appendChild(qrBox);

  var side = el("div", "ia-side");
  var linkLabel = el("label", "ia-label", "Invite link");
  linkLabel.setAttribute("for", "ia-link");
  var linkInput = el("input", "ia-input");
  linkInput.id = "ia-link";
  linkInput.type = "text";
  linkInput.readOnly = true;
  side.appendChild(linkLabel);
  side.appendChild(linkInput);

  var actions = el("div", "actions ia-actions");
  var copyBtn = el("button", "btn btn-small", "Copy link");
  copyBtn.type = "button";
  var pngBtn = el("button", "btn btn-small", "Download PNG");
  pngBtn.type = "button";
  var clearBtn = el("button", "btn btn-small", "Clear");
  clearBtn.type = "button";
  actions.appendChild(copyBtn);
  actions.appendChild(pngBtn);
  actions.appendChild(clearBtn);
  side.appendChild(actions);

  side.appendChild(el("p", "placeholder ia-note",
    "Anyone who scans this code or opens the link can join the league, so send it privately (not in a public post or a group chat others can forward). If the code leaks, tell the assistant and it will write the SQL to change it."));
  result.appendChild(side);
  body.appendChild(result);

  function setMessage(kind, text) {
    message.textContent = text || "";
    message.classList.toggle("ia-error", kind === "error");
    message.classList.toggle("ia-ok", kind === "ok");
  }

  function update() {
    var code = input.value.trim();
    result.hidden = true;
    if (code === "") { setMessage("", ""); return; }
    if (!CODE_OK.test(code)) {
      setMessage("error", "An invite link can carry 3 to 40 letters, digits, dashes or underscores only. This code has other characters (or is too short or too long), so the link would not fill it in correctly.");
      return;
    }
    try {
      drawQr(canvas, inviteLink(code));
    } catch (e) {
      setMessage("error", "The QR code could not be drawn for this link.");
      return;
    }
    linkInput.value = inviteLink(code);
    setMessage("", "");
    result.hidden = false;
  }

  input.addEventListener("input", update);

  copyBtn.addEventListener("click", function () {
    var text = linkInput.value;
    var done = function () { setMessage("ok", "Link copied."); };
    var fallback = function () {
      linkInput.focus();
      linkInput.select();
      try {
        if (document.execCommand("copy")) { done(); } else { setMessage("error", "Copy did not work: select the link and copy it yourself."); }
      } catch (e) { setMessage("error", "Copy did not work: select the link and copy it yourself."); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  });

  pngBtn.addEventListener("click", function () {
    if (!canvas.toBlob) { setMessage("error", "This browser cannot save the picture: use a screenshot instead."); return; }
    canvas.toBlob(function (blob) {
      if (!blob) { setMessage("error", "The picture could not be saved: use a screenshot instead."); return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "lights-out-invite.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, "image/png");
  });

  clearBtn.addEventListener("click", function () {
    input.value = "";
    linkInput.value = "";
    result.hidden = true;
    setMessage("", "");
    input.focus();
  });
})();
