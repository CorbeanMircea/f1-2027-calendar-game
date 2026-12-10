// Lights Out: unit tests of the push notification sender (T12a): supabase/functions/send-reminders/index.ts.
// The function is written so that its dependencies are passed in (handle(req, env, { createClient, webpush })). These tests give it a
// fake database and a fake push service, so nothing is sent anywhere. They pin: the wording of every reminder and change notice,
// who may call it (schedule secret, signed-in player, signed-in admin), that a failed push is retried later while a dead device is
// removed, that nothing is logged as delivered unless it was delivered, and that a problem with change notices never blocks reminders.
const { test, expect } = require("@playwright/test");
const { joinList, reminderPayload, noticePayload, handle } = require("../../supabase/functions/send-reminders/index.ts");

const NOW = new Date("2027-03-13T10:00:00Z");
const E1 = "https://push.test/e1";
const E2 = "https://push.test/e2";
const E3 = "https://push.test/e3";

function dueRow(over) {
  return Object.assign({
    endpoint: E1, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1", lock_id: "bahrain-2027-qualifying", kind: "h1",
    event_name: "Bahrain Grand Prix", lock_at: new Date(Date.now() + 40 * 60000).toISOString(), missing: ["qualifying", "race"],
  }, over || {});
}

function noticeRow(over) {
  return Object.assign({
    notification_id: "n1", endpoint: E1, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1", kind: "substitution",
    payload: { grand_prix: "Bahrain Grand Prix", out: { code: "STR" }, in: { code: "ZZR" }, sessions: ["qualifying", "race"] },
    created_at: NOW.toISOString(),
  }, over || {});
}

function penaltyNotice(kind, penalty, extra) {
  return noticeRow({ kind: kind, payload: Object.assign({ grand_prix: "Bahrain Grand Prix", driver: { code: "VER" }, session: "race", penalty: penalty }, extra || {}) });
}

// A fake push service. statusByEndpoint: endpoint -> HTTP status the service answers with (for example 410 = device gone).
function fakeWebpush(statusByEndpoint) {
  const calls = [];
  return {
    calls: calls,
    vapid: null,
    setVapidDetails: function (subject, pub, priv) { this.vapid = { subject: subject, pub: pub, priv: priv }; },
    sendNotification: async function (subscription, payload, options) {
      calls.push({ subscription: subscription, payload: JSON.parse(payload), options: options });
      const status = statusByEndpoint && statusByEndpoint[subscription.endpoint];
      if (status) { const e = new Error("push service answered " + status); e.statusCode = status; throw e; }
      return { statusCode: 201 };
    },
  };
}

// A fake database that records what the function does to it.
function world(opts) {
  opts = opts || {};
  const state = {
    tokens: opts.tokens || {}, // login token -> user id
    admins: new Set(opts.admins || []),
    subscriptions: opts.subscriptions || [], // { endpoint, p256dh, auth, user_id }
    rpc: { due_push_reminders: { data: opts.reminders || [] }, due_push_notices: { data: opts.notices || [] } },
  };
  Object.keys(opts.rpcErrors || {}).forEach(function (name) { state.rpc[name] = { data: null, error: new Error(opts.rpcErrors[name]) }; });
  const log = { rpc: [], deleted: [], updated: [], upserts: [], clients: [] };

  function query(table) {
    const q = { op: "select", filters: [], values: null };
    function run() {
      if (q.op === "delete") { log.deleted.push({ table: table, filters: q.filters }); return { error: null }; }
      if (q.op === "update") { log.updated.push({ table: table, values: q.values, filters: q.filters }); return { error: null }; }
      if (q.op === "upsert") { log.upserts.push({ table: table, row: q.values }); return { error: null }; }
      const filter = function (col) { const f = q.filters.find(function (x) { return x[0] === col; }); return f ? f[1] : undefined; };
      if (table === "group_members") {
        const isAdmin = state.admins.has(filter("user_id")) && (filter("role") === undefined || filter("role") === "admin");
        return { data: isAdmin ? [{ role: "admin" }] : [], error: null };
      }
      if (table === "push_subscriptions") {
        return { data: state.subscriptions.filter(function (s) { return s.user_id === filter("user_id"); }), error: null };
      }
      return { data: [], error: null };
    }
    const api = {
      select: function () { q.op = "select"; return api; },
      eq: function (col, val) { q.filters.push([col, val]); return api; },
      limit: function () { return api; },
      delete: function () { q.op = "delete"; return api; },
      update: function (values) { q.op = "update"; q.values = values; return api; },
      upsert: function (row) { q.op = "upsert"; q.values = row; return api; },
      then: function (resolve, reject) { try { resolve(run()); } catch (e) { reject(e); } },
    };
    return api;
  }

  const db = {
    auth: { getUser: async function (token) { return { data: { user: state.tokens[token] ? { id: state.tokens[token] } : null }, error: null }; } },
    rpc: async function (name) {
      log.rpc.push(name);
      const r = state.rpc[name] || { data: [] };
      return { data: r.data === undefined ? null : r.data, error: r.error || null };
    },
    from: query,
  };
  return { db: db, log: log, webpush: fakeWebpush(opts.pushStatus) };
}

function envOf(over) {
  const map = Object.assign({
    SUPABASE_URL: "http://db.test", SUPABASE_SERVICE_ROLE_KEY: "service-key", VAPID_PUBLIC_KEY: "pub-key", VAPID_PRIVATE_KEY: "priv-key",
    VAPID_SUBJECT: "mailto:league@example.test", IMPORT_SECRET: "s3cret",
  }, over || {});
  Object.keys(map).forEach(function (k) { if (map[k] === null) { delete map[k]; } });
  return { get: function (name) { return map[name]; } };
}

async function call(w, options) {
  options = options || {};
  const req = new Request("https://fn.test/send-reminders" + (options.query || ""), { method: options.method || "POST", headers: options.headers || {} });
  const res = await handle(req, envOf(options.env), {
    createClient: function (url, key) { w.log.clients.push([url, key]); return w.db; },
    webpush: w.webpush,
  });
  const text = await res.text();
  return { res: res, text: text, body: text ? JSON.parse(text) : null };
}

const SCHEDULE = { "x-import-secret": "s3cret" };

async function quietly(fn) { // the function logs failures with console.error; keep the test output clean
  const original = console.error;
  console.error = function () {};
  try { return await fn(); } finally { console.error = original; }
}

// ---------------------------------------------------------------- Wording
test.describe("the notification texts", function () {
  test("joinList reads naturally for none, one, two and several items", function () {
    expect(joinList([])).toBe("");
    expect(joinList(["Race"])).toBe("Race");
    expect(joinList(["Qualifying", "Race"])).toBe("Qualifying and Race");
    expect(joinList(["Sprint", "Qualifying", "Race"])).toBe("Sprint, Qualifying and Race");
  });

  test("an h3 reminder says about how many hours are left and what is missing", function () {
    const row = dueRow({ kind: "h3", lock_at: new Date(NOW.getTime() + 120 * 60000).toISOString() });
    expect(reminderPayload(row, NOW)).toEqual({
      title: "Full-value predictions close in about 2 hours",
      body: "Bahrain Grand Prix: you have not picked Qualifying and the Race yet. Race and Sprint predictions stay open afterwards at 70%.",
      url: "predict.html",
      tag: "lock-bahrain-2027-qualifying",
    });
  });

  test("an h1 reminder counts minutes and never says less than 1 minute", function () {
    const at = function (ms) { return dueRow({ kind: "h1", lock_at: new Date(NOW.getTime() + ms).toISOString() }); };
    expect(reminderPayload(at(25 * 60000), NOW).title).toBe("Full-value predictions close in 25 minutes");
    expect(reminderPayload(at(60000), NOW).title).toBe("Full-value predictions close in 1 minute");
    expect(reminderPayload(at(20000), NOW).title).toBe("Full-value predictions close in 1 minute");
  });

  test("the 70% sentence appears only when a Race or Sprint is missing, and a sprint weekend lists every session", function () {
    const row = dueRow({ lock_at: new Date(NOW.getTime() + 30 * 60000).toISOString() });
    const qualifyingOnly = reminderPayload(Object.assign({}, row, { missing: ["qualifying"] }), NOW);
    expect(qualifyingOnly.body).toBe("Bahrain Grand Prix: you have not picked Qualifying yet.");
    const sprintWeekend = reminderPayload(Object.assign({}, row, { missing: ["sprint_qualifying", "sprint", "qualifying", "race"] }), NOW);
    expect(sprintWeekend.body).toBe(
      "Bahrain Grand Prix: you have not picked Sprint Qualifying, Sprint, Qualifying and the Race yet. " +
      "Race and Sprint predictions stay open afterwards at 70%.");
  });

  test("an h3 row with under an hour left still counts minutes, and an unknown session type is shown as it is", function () {
    const row = dueRow({ kind: "h3", lock_at: new Date(NOW.getTime() + 45 * 60000).toISOString(), missing: ["warmup"] });
    const p = reminderPayload(row, NOW);
    expect(p.title).toBe("Full-value predictions close in 45 minutes");
    expect(p.body).toBe("Bahrain Grand Prix: you have not picked warmup yet.");
  });

  test("driver changes are announced with codes and sessions, and always say the saved prediction is unchanged", function () {
    const sub = noticePayload(noticeRow({ notification_id: "abc" }));
    expect(sub).toEqual({
      title: "Driver change: Bahrain Grand Prix",
      body: "STR is replaced by ZZR for Qualifying and Race. Your saved prediction is unchanged.",
      url: "predict.html",
      tag: "notice-abc",
    });
    const reverted = noticePayload(noticeRow({ kind: "substitution_reverted", payload: { grand_prix: "Bahrain Grand Prix", out: { code: "STR" }, in: { code: "ZZR" }, sessions: ["race"] } }));
    expect(reverted.title).toBe("Driver change reverted: Bahrain Grand Prix");
    expect(reverted.body).toBe("The replacement of STR by ZZR was reverted for Race. Your saved prediction is unchanged.");
  });

  test("grid penalties say that predictions and scoring are not affected, for every kind of penalty", function () {
    const note = "Predictions and scoring are not affected.";
    expect(noticePayload(penaltyNotice("grid_penalty", { type: "places", places: 5 }))).toMatchObject({
      title: "Grid penalty: Bahrain Grand Prix", body: "VER (Race): 5-place grid penalty. " + note });
    expect(noticePayload(penaltyNotice("grid_penalty", { type: "pit_lane" })).body).toBe("VER (Race): pit-lane start. " + note);
    expect(noticePayload(penaltyNotice("grid_penalty", { type: "back_of_grid" })).body).toBe("VER (Race): start from the back of the grid. " + note);
    expect(noticePayload(penaltyNotice("grid_penalty_revoked", { type: "places", places: 5 }))).toMatchObject({
      title: "Grid penalty withdrawn: Bahrain Grand Prix", body: "VER (Race): the penalty was withdrawn. " + note });
    expect(noticePayload(penaltyNotice("grid_penalty_updated", { type: "pit_lane" }))).toMatchObject({
      title: "Grid penalty corrected: Bahrain Grand Prix", body: "VER (Race): now pit-lane start. " + note });
  });

  test("a corrected or restored prediction says it was not a change made by the player", function () {
    const base = { grand_prix: "Bahrain Grand Prix", session: "race" };
    expect(noticePayload(noticeRow({ kind: "prediction_corrected", payload: base }))).toMatchObject({
      title: "Prediction corrected: Bahrain Grand Prix",
      body: "An administrator corrected your Race prediction. This was not a change made by you." });
    expect(noticePayload(noticeRow({ kind: "prediction_corrected", payload: Object.assign({ reverted: true }, base) }))).toMatchObject({
      title: "Prediction restored: Bahrain Grand Prix",
      body: "An administrator restored your original Race prediction." });
  });

  test("an unknown kind gets a safe generic message, and missing details never make it throw", function () {
    expect(noticePayload(noticeRow({ notification_id: "z9", kind: "something_new", payload: { grand_prix: "Bahrain Grand Prix" } }))).toEqual({
      title: "Update: Bahrain Grand Prix", body: "There is an update for this weekend. Your saved prediction is unchanged.", url: "predict.html", tag: "notice-z9" });
    ["substitution", "substitution_reverted", "grid_penalty", "grid_penalty_revoked", "grid_penalty_updated", "prediction_corrected", "nothing"].forEach(function (kind) {
      [{}, null, undefined].forEach(function (payload) {
        const p = noticePayload(noticeRow({ kind: kind, payload: payload }));
        expect(typeof p.title).toBe("string");
        expect(typeof p.body).toBe("string");
        expect(p.url).toBe("predict.html");
      });
    });
  });
});

// ---------------------------------------------------------------- Set-up and answers
test.describe("answering a request", function () {
  test("a browser's preflight request is answered without needing keys, a login or the database", async function () {
    const res = await handle(new Request("https://fn.test/send-reminders", { method: "OPTIONS" }), { get: function () { return undefined; } },
      { createClient: function () { throw new Error("must not be used"); }, webpush: {} });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-headers")).toContain("x-import-secret");
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, OPTIONS");
  });

  test("without the push keys or the database settings it says so and touches nothing", async function () {
    for (const missing of ["VAPID_PRIVATE_KEY", "VAPID_PUBLIC_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_URL"]) {
      const w = world();
      const r = await call(w, { headers: SCHEDULE, env: { [missing]: null } });
      expect([r.res.status, r.body]).toEqual([500, { error: "Push keys are not set up yet" }]);
      expect(r.res.headers.get("access-control-allow-origin")).toBe("*");
      expect(w.log.clients).toEqual([]);
      expect(w.webpush.calls).toEqual([]);
    }
  });

  test("the push service is set up with the league's subject, or a safe default, and the keys", async function () {
    const w = world();
    await call(w, { headers: SCHEDULE });
    expect(w.webpush.vapid).toEqual({ subject: "mailto:league@example.test", pub: "pub-key", priv: "priv-key" });
    const w2 = world();
    await call(w2, { headers: SCHEDULE, env: { VAPID_SUBJECT: null } });
    expect(w2.webpush.vapid.subject).toBe("mailto:admin@example.com");
    expect(w2.log.clients).toEqual([["http://db.test", "service-key"]]);
  });

  test("an unexpected failure gives a generic answer and never leaks the cause", async function () {
    const w = world();
    const res = await quietly(function () {
      return handle(new Request("https://fn.test/send-reminders", { method: "POST", headers: SCHEDULE }), envOf(),
        { createClient: function () { throw new Error("secret detail xyz"); }, webpush: w.webpush });
    });
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "Something went wrong" });
    expect(text).not.toContain("xyz");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});

// ---------------------------------------------------------------- Who may call it
test.describe("who may call it", function () {
  test("without the schedule secret or a login, nothing runs, whatever the task", async function () {
    for (const query of ["", "?task=test", "?task=notices", "?task=anything"]) {
      const w = world({ reminders: [dueRow()], notices: [noticeRow()] });
      const r = await call(w, { query: query });
      expect([r.res.status, r.body]).toEqual([401, { error: "Not authorised" }]);
      expect(r.res.headers.get("access-control-allow-origin")).toBe("*");
      expect(w.log.rpc).toEqual([]);
      expect(w.webpush.calls).toEqual([]);
    }
  });

  test("a wrong secret is refused, and so is any secret when none is configured", async function () {
    const w = world({ reminders: [dueRow()] });
    const wrong = await call(w, { headers: { "x-import-secret": "nope" } });
    expect([wrong.res.status, wrong.body]).toEqual([401, { error: "Not authorised" }]);
    const unset = await call(w, { headers: { "x-import-secret": "undefined" }, env: { IMPORT_SECRET: null } });
    expect(unset.res.status).toBe(401);
    expect(w.log.rpc).toEqual([]);
    expect(w.webpush.calls).toEqual([]);
  });

  test("an unknown login and a signed-in player who is not an admin cannot deliver notices", async function () {
    const w = world({ tokens: { "tok-player": "u1" }, notices: [noticeRow()] });
    const unknown = await call(w, { query: "?task=notices", headers: { authorization: "Bearer not-a-token" } });
    expect(unknown.res.status).toBe(401);
    const player = await call(w, { query: "?task=notices", headers: { authorization: "Bearer tok-player" } });
    expect([player.res.status, player.body]).toEqual([401, { error: "Not authorised" }]);
    expect(w.log.rpc).toEqual([]);
    expect(w.webpush.calls).toEqual([]);
  });

  test("a signed-in admin delivers the pending change notices right away, and only those", async function () {
    const w = world({ tokens: { "tok-admin": "admin1" }, admins: ["admin1"], reminders: [dueRow()], notices: [noticeRow()] });
    const r = await call(w, { query: "?task=notices", headers: { authorization: "bearer tok-admin" } }); // the word Bearer is case-insensitive
    expect([r.res.status, r.body]).toEqual([200, { due: 1, sent: 1, removed: 0, failed: 0 }]);
    expect(w.log.rpc).toEqual(["due_push_notices"]);
    expect(w.log.upserts).toEqual([{ table: "push_notice_log", row: { endpoint: E1, notification_id: "n1" } }]);
    expect(w.webpush.calls[0].payload).toEqual(noticePayload(noticeRow()));
  });

  test("the test message goes only to the signed-in player's own devices", async function () {
    const w = world({
      tokens: { "tok-u1": "u1" },
      subscriptions: [
        { endpoint: E1, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1" },
        { endpoint: E2, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1" },
        { endpoint: E3, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u2" },
      ],
    });
    const r = await call(w, { query: "?task=test", headers: { authorization: "Bearer tok-u1" } });
    expect([r.res.status, r.body]).toEqual([200, { devices: 2, sent: 2 }]);
    expect(w.webpush.calls.map(function (c) { return c.subscription.endpoint; }).sort()).toEqual([E1, E2]);
    w.webpush.calls.forEach(function (c) {
      expect(c.payload).toEqual({
        title: "Reminders are on", body: "You will get a message like this before a deadline if you have not predicted.", url: "predict.html", tag: "test" });
      expect(c.options).toEqual({ TTL: 3600, urgency: "high" });
      expect(c.subscription.keys).toEqual({ p256dh: "p".repeat(30), auth: "a".repeat(12) });
    });
    expect(w.log.rpc).toEqual([]); // a test never touches the reminder queue
  });

  test("a test with a dead device removes it, and a player with no device gets zero", async function () {
    const w = world({
      tokens: { "tok-u1": "u1", "tok-u9": "u9" },
      subscriptions: [{ endpoint: E1, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1" },
        { endpoint: E2, p256dh: "p".repeat(30), auth: "a".repeat(12), user_id: "u1" }],
      pushStatus: { [E2]: 410 },
    });
    const dead = await call(w, { query: "?task=test", headers: { authorization: "Bearer tok-u1" } });
    expect(dead.body).toEqual({ devices: 2, sent: 1 });
    expect(w.log.deleted).toEqual([{ table: "push_subscriptions", filters: [["endpoint", E2]] }]);
    const none = await call(w, { query: "?task=test", headers: { authorization: "Bearer tok-u9" } });
    expect(none.body).toEqual({ devices: 0, sent: 0 });
  });
});

// ---------------------------------------------------------------- Sending on the schedule
test.describe("the 15-minute schedule", function () {
  test("reminders go to each due device with the right text, and each is logged and the device marked as working", async function () {
    const rows = [dueRow({ endpoint: E1 }), dueRow({ endpoint: E2 }), dueRow({ endpoint: E3, user_id: "u2", missing: ["qualifying"] })];
    const w = world({ reminders: rows });
    const r = await call(w, { headers: SCHEDULE });
    expect([r.res.status, r.body]).toEqual([200, { due: 3, sent: 3, removed: 0, failed: 0, notices: { due: 0, sent: 0, removed: 0, failed: 0 } }]);
    expect(w.log.rpc).toEqual(["due_push_reminders", "due_push_notices"]);
    expect(w.webpush.calls.length).toBe(3);
    w.webpush.calls.forEach(function (c) {
      expect(c.options).toEqual({ TTL: 3600, urgency: "high" });
      expect(c.payload.title).toMatch(/^Full-value predictions close in (39|40|41) minutes$/);
      expect(c.payload.tag).toBe("lock-bahrain-2027-qualifying");
      expect(c.payload.url).toBe("predict.html");
    });
    const forE3 = w.webpush.calls.find(function (c) { return c.subscription.endpoint === E3; });
    expect(forE3.payload.body).toBe("Bahrain Grand Prix: you have not picked Qualifying yet.");
    expect(w.log.upserts.map(function (u) { return [u.table, u.row.endpoint, u.row.session_id, u.row.kind]; }).sort()).toEqual(
      [E1, E2, E3].map(function (e) { return ["push_log", e, "bahrain-2027-qualifying", "h1"]; }));
    const marked = w.log.updated.filter(function (u) { return u.table === "push_subscriptions" && typeof u.values.last_ok_at === "string"; });
    expect(marked.map(function (u) { return u.filters[0][1]; }).sort()).toEqual([E1, E2, E3]);
  });

  test("a failed push is retried later (not logged), a gone device is removed, and neither stops the others", async function () {
    const w = world({ reminders: [dueRow({ endpoint: E1 }), dueRow({ endpoint: E2 }), dueRow({ endpoint: E3 })], pushStatus: { [E2]: 500, [E3]: 410 } });
    const r = await quietly(function () { return call(w, { headers: SCHEDULE }); });
    expect(r.body).toMatchObject({ due: 3, sent: 1, removed: 1, failed: 1 });
    expect(w.log.upserts.map(function (u) { return u.row.endpoint; })).toEqual([E1]); // only the delivered one is logged
    expect(w.log.deleted).toEqual([{ table: "push_subscriptions", filters: [["endpoint", E3]] }]); // only the gone device
    const marked = w.log.updated.filter(function (u) { return u.values.last_ok_at; }).map(function (u) { return u.filters[0][1]; });
    expect(marked).toEqual([E1]);
  });

  test("a large queue is sent in batches and every device gets exactly one message", async function () {
    const rows = [];
    for (let i = 0; i < 25; i++) { rows.push(dueRow({ endpoint: "https://push.test/d" + i, kind: "h3", lock_at: new Date(Date.now() + 2 * 3600000).toISOString() })); }
    const w = world({ reminders: rows });
    const r = await call(w, { headers: SCHEDULE });
    expect(r.body).toMatchObject({ due: 25, sent: 25, removed: 0, failed: 0 });
    expect(w.webpush.calls.length).toBe(25);
    expect(new Set(w.webpush.calls.map(function (c) { return c.subscription.endpoint; })).size).toBe(25);
    expect(w.log.upserts.length).toBe(25);
  });

  test("with nothing due, or an empty answer, nothing is sent and the report says zero", async function () {
    const w = world({ reminders: [], notices: [] });
    expect((await call(w, { headers: SCHEDULE })).body).toEqual({ due: 0, sent: 0, removed: 0, failed: 0, notices: { due: 0, sent: 0, removed: 0, failed: 0 } });
    const w2 = world();
    w2.db.rpc = async function () { return { data: null, error: null }; }; // the database answers with nothing at all
    expect((await call(w2, { headers: SCHEDULE })).body).toMatchObject({ due: 0, sent: 0 });
    expect(w.webpush.calls).toEqual([]);
  });

  test("if the reminder queue cannot be read, it fails safely and sends nothing", async function () {
    const w = world({ rpcErrors: { due_push_reminders: "boom detail" }, notices: [noticeRow()] });
    const r = await quietly(function () { return call(w, { headers: SCHEDULE }); });
    expect([r.res.status, r.body]).toEqual([500, { error: "Something went wrong" }]);
    expect(r.text).not.toContain("boom");
    expect(w.webpush.calls).toEqual([]);
  });

  test("change notices go to every device of the player, each logged once per device and notice", async function () {
    const r1 = noticeRow({ notification_id: "n1", endpoint: E1 });
    const r2 = noticeRow({ notification_id: "n1", endpoint: E2 }); // the same notice on a second device
    const r3 = penaltyNotice("grid_penalty", { type: "pit_lane" });
    r3.notification_id = "n2";
    const w = world({ notices: [r1, r2, r3] });
    const r = await call(w, { headers: SCHEDULE });
    expect(r.body).toEqual({ due: 0, sent: 0, removed: 0, failed: 0, notices: { due: 3, sent: 3, removed: 0, failed: 0 } });
    const sent = w.webpush.calls.map(function (c) { return c.subscription.endpoint + "|" + c.payload.tag; }).sort();
    expect(sent).toEqual([E1 + "|notice-n1", E1 + "|notice-n2", E2 + "|notice-n1"]);
    w.webpush.calls.forEach(function (c) {
      const row = [r1, r2, r3].find(function (x) { return x.endpoint === c.subscription.endpoint && "notice-" + x.notification_id === c.payload.tag; });
      expect(c.payload).toEqual(noticePayload(row));
    });
    expect(w.log.upserts.map(function (u) { return [u.table, u.row.endpoint, u.row.notification_id].join("|"); }).sort()).toEqual(
      ["push_notice_log|" + E1 + "|n1", "push_notice_log|" + E1 + "|n2", "push_notice_log|" + E2 + "|n1"]);
    expect(w.log.updated.filter(function (u) { return u.values.last_ok_at; }).length).toBe(3);
  });

  test("a notice that fails to send is not logged (so it is tried again), and a gone device is removed", async function () {
    const w = world({
      notices: [noticeRow({ endpoint: E1 }), noticeRow({ endpoint: E2 }), noticeRow({ endpoint: E3 })],
      pushStatus: { [E2]: 503, [E3]: 404 },
    });
    const r = await quietly(function () { return call(w, { headers: SCHEDULE }); });
    expect(r.body.notices).toEqual({ due: 3, sent: 1, removed: 1, failed: 1 });
    expect(w.log.upserts).toEqual([{ table: "push_notice_log", row: { endpoint: E1, notification_id: "n1" } }]);
    expect(w.log.deleted).toEqual([{ table: "push_subscriptions", filters: [["endpoint", E3]] }]);
  });

  test("a problem with change notices never blocks the reminders", async function () {
    const w = world({ reminders: [dueRow({ endpoint: E1 })], rpcErrors: { due_push_notices: "notice queue broke" } });
    const r = await quietly(function () { return call(w, { headers: SCHEDULE }); });
    expect(r.res.status).toBe(200);
    expect(r.body).toEqual({ due: 1, sent: 1, removed: 0, failed: 0, notices: { error: "change notices failed" } });
    expect(r.text).not.toContain("broke");
    expect(w.log.upserts.map(function (u) { return u.table; })).toEqual(["push_log"]);
  });
});