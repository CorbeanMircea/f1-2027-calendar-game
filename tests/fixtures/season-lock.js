// Lights Out: lets only ONE test file at a time use throw-away seasons (T11d).
// The Predictions page shows a single season (the lowest open one), so two files that each create an open season at the same
// time would disturb each other. A file takes the lock in beforeAll and gives it back in afterAll. The lock is a folder in the
// temp directory; a folder that is more than five minutes old is treated as left over from a crashed run.
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.join(os.tmpdir(), "lights-out-season-lock");
const OWNER_FILE = path.join(DIR, "owner");
const STALE_MS = 5 * 60 * 1000;

function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

async function acquireSeasonLock(owner) {
  const deadline = Date.now() + 4 * 60 * 1000;
  for (;;) {
    try {
      fs.mkdirSync(DIR);
      fs.writeFileSync(OWNER_FILE, owner);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") { throw e; }
      let held = "";
      let age = 0;
      try { held = fs.readFileSync(OWNER_FILE, "utf8"); } catch (x) { /* just being created or removed */ }
      try { age = Date.now() - fs.statSync(DIR).mtimeMs; } catch (x) { continue; }
      if (held === owner || age > STALE_MS) { fs.rmSync(DIR, { recursive: true, force: true }); continue; } // our own, or abandoned
      if (Date.now() > deadline) { throw new Error("Could not get the season lock: it is held by " + held); }
      await sleep(250);
    }
  }
}

function releaseSeasonLock(owner) {
  try {
    if (fs.readFileSync(OWNER_FILE, "utf8") === owner) { fs.rmSync(DIR, { recursive: true, force: true }); }
  } catch (e) { /* already gone */ }
}

module.exports = { acquireSeasonLock, releaseSeasonLock };