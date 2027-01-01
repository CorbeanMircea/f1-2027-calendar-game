const { test, expect } = require("../fixtures/base");
const path = require("path");

test("avatar picker stays within narrow and desktop viewports", async ({ page }) => {
  await page.route(/\.js(?:\?|$)/, function (route) { return route.abort(); });
  await page.goto("/account.html");
  await page.locator("#driver-card").evaluate(function (el) {
    document.body.replaceChildren(el);
    el.hidden = false;
  });
  await page.locator("#avatar-picker").evaluate(function (el) {
    el.hidden = false;
    var preview = el.querySelector(".picker-preview");
    preview.classList.add("has-3d");
    var view = document.createElement("div");
    view.className = "pk-3d";
    view.innerHTML = '<div class="pk-3d-view"></div><div class="pk-3d-views"><button>Front</button><button>Side</button><button>Rear</button><button>3/4</button></div>';
    preview.appendChild(view);
    document.getElementById("pk-patterns").innerHTML = Array.from({ length: 12 }, function () {
      return '<button><span class="av-tile"><svg viewBox="0 0 64 64"></svg></span></button>';
    }).join("");
    document.getElementById("pk-bases").innerHTML = Array.from({ length: 10 }, function () { return "<button></button>"; }).join("");
    document.getElementById("pk-colours").innerHTML = Array.from({ length: 20 }, function () { return "<button></button>"; }).join("");
    document.getElementById("pk-visors").innerHTML = ["Smoke", "Gold", "Mirror", "Blue"].map(function (name) { return "<button>" + name + "</button>"; }).join("");
    document.getElementById("pk-styles").innerHTML = ["White", "Accent", "Dark"].map(function (name) { return "<button>" + name + "</button>"; }).join("");
    var rewards = document.getElementById("pk-rewards");
    rewards.innerHTML = '<p class="pk-next">Next unlock</p>' +
      '<details class="pk-reward-group" name="avatar-reward-group" data-group="numbers"><summary>Number styles</summary><div class="pk-reward-options"><div class="pk-reward-set"><h4>Number design</h4><div class="pk-opts">' +
      Array.from({ length: 7 }, function (_, i) { return '<button data-slot="design">' + (i + 1) + '</button>'; }).join("") +
      '</div></div></div></details><details class="pk-reward-group" name="avatar-reward-group" data-group="helmet"><summary>Helmet finish</summary><div class="pk-reward-options"><div class="pk-reward-set"><h4>Background</h4><div class="pk-colours">' +
      Array.from({ length: 11 }, function () { return "<button></button>"; }).join("") +
      '</div></div></div></details><details class="pk-reward-group" name="avatar-reward-group" data-group="details"><summary>Plate &amp; decals</summary><div class="pk-reward-options"><div class="pk-reward-set"><h4>Chin decal</h4><div class="pk-opts">' +
      Array.from({ length: 10 }, function (_, i) { return "<button>Decal " + i + "</button>"; }).join("") +
      "</div></div></div></details>";
  });

  for (const width of [320, 375, 560, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.locator("#avatar-picker").evaluate(function (picker) {
      var controls = picker.querySelector(".picker-controls");
      var preview = picker.querySelector(".picker-preview");
      var view3d = picker.querySelector(".pk-3d-view");
      var bounds = controls.getBoundingClientRect();
      var pickerBounds = picker.getBoundingClientRect();
      return {
        pickerOverflow: picker.scrollWidth > picker.clientWidth,
        controlsOverflow: controls.scrollWidth > controls.clientWidth,
        controlsOutsidePicker: bounds.left < pickerBounds.left || bounds.right > pickerBounds.right,
        previewWidth: preview.getBoundingClientRect().width,
        view3dWidth: view3d.getBoundingClientRect().width
      };
    });
    expect(layout.pickerOverflow, "picker overflows at " + width + "px").toBe(false);
    expect(layout.controlsOverflow, "controls overflow at " + width + "px").toBe(false);
    expect(layout.controlsOutsidePicker, "controls leave picker at " + width + "px").toBe(false);
    expect(layout.view3dWidth, "3D preview remains large at " + width + "px").toBeGreaterThan(200);
  }

  await page.locator('.pk-reward-group[data-group="numbers"] summary').click();
  await page.locator('.pk-reward-group[data-group="helmet"] summary').click();
  await expect(page.locator('.pk-reward-group[data-group="numbers"]')).not.toHaveAttribute("open", "");
  await expect(page.locator('.pk-reward-group[data-group="helmet"]')).toHaveAttribute("open", "");
});

test("reward categories stay open while a choice is applied", async ({ page }) => {
  await page.route(/\.js(?:\?|$)/, function (route) { return route.abort(); });
  await page.goto("/account.html");
  await page.locator("#driver-card").evaluate(function (el) {
    document.body.replaceChildren(el);
    el.hidden = false;
  });
  await page.addScriptTag({ path: path.join(__dirname, "..", "..", "lo-profile.js") });
  await page.addScriptTag({ path: path.join(__dirname, "..", "..", "account-profile.js") });
  await page.evaluate(function () {
    window.WebGLRenderingContext = undefined;
    function query(table) {
      return {
        select: function () { return this; },
        eq: function () { return this; },
        limit: function () { return this; },
        order: function () { return this; },
        then: function (resolve, reject) {
          var data = table === "player_xp"
            ? [{ avatar: "p3-c5-n27", xp: 1000000, session_xp: 1000000, sessions_scored: 1, best_session: 1000000 }]
            : [];
          return Promise.resolve({ data: data, error: null }).then(resolve, reject);
        }
      };
    }
    window.AccountProfile.render({ from: query }, { id: "avatar-layout-test" }, "Driver");
  });
  await page.locator("#edit-avatar").click();

  const numberGroup = page.locator('.pk-reward-group[data-group="numbers"]');
  await numberGroup.locator("summary").click();
  await numberGroup.locator('button[data-slot="design"][data-i="1"]').click();
  await expect(numberGroup).toHaveAttribute("open", "");
  await expect(numberGroup.locator('button[data-slot="design"][data-i="1"]')).toHaveAttribute("aria-pressed", "true");

  const helmetGroup = page.locator('.pk-reward-group[data-group="helmet"]');
  await helmetGroup.locator("summary").click();
  await expect(helmetGroup).toHaveAttribute("open", "");
  expect(await numberGroup.evaluate(function (el) { return el.open; })).toBe(false);

  const noStrip = helmetGroup.locator('button[data-slot="strip"][data-i="0"]');
  await expect(noStrip).toHaveText("");
  await expect(noStrip).toHaveAttribute("aria-label", "Visor strip: None");
  await noStrip.click();
  const selectedNoStrip = helmetGroup.locator('button[data-slot="strip"][data-i="0"]');
  await expect(selectedNoStrip).toHaveAttribute("aria-pressed", "true");
  const noStripStyle = await selectedNoStrip.evaluate(function (el) {
    var style = window.getComputedStyle(el);
    return { background: style.backgroundImage, border: style.borderTopColor };
  });
  expect(noStripStyle.background).toContain("repeating-conic-gradient");
  expect(noStripStyle.border).toBe("rgb(255, 212, 0)");
});
