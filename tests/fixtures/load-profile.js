// Lights Out: loads lo-profile.js (a browser script that sets window.LO_PROFILE) into Node for unit tests (T11a).
// The script is NOT changed. Every result is copied to plain JSON-safe values so tests can compare it normally.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function loadProfile() {
  const file = path.join(__dirname, "..", "..", "lo-profile.js");
  const source = fs.readFileSync(file, "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox, { filename: file });
  const api = sandbox.window.LO_PROFILE;
  if (!api || typeof api.levelFor !== "function") {
    throw new Error("lo-profile.js did not define window.LO_PROFILE");
  }
  const out = {};
  Object.keys(api).forEach(function (key) {
    const item = api[key];
    out[key] = typeof item === "function"
      ? function () { return plain(item.apply(null, arguments)); }
      : plain(item);
  });
  return out;
}

module.exports = { loadProfile };