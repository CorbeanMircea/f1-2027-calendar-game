// Lights Out: substitutions and grid penalties for tests (T9).
// Substitutions, penalties and corrections are APPEND-ONLY by design: once one exists, its race weekend can no longer be deleted.
// So a test that registers one "retires" its weekend instead (marks it cancelled, which closes every window) rather than deleting it.
// Reserve drivers created by a substitution are inactive and invisible to the forms; they stay in the local database until db:fresh.
const crypto = require("crypto");
const db = require("./local-db");
const t = require("./test-event");

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

// A made-up reserve driver. code = Z + two random letters; id in the database = "2026-" + lower-case code.
function newReserve() {
  const code = "Z" + LETTERS[crypto.randomInt(LETTERS.length)] + LETTERS[crypto.randomInt(LETTERS.length)];
  return {
    code: code,
    id: "2026-" + code.toLowerCase(),
    spec: {
      code: code,
      full_name: "Reserve " + code,
      team_name: "Aston Martin",
      car_number: String(60 + crypto.randomInt(39)),
      external_id: "e2e_" + crypto.randomBytes(4).toString("hex")
    }
  };
}

// Registers a substitution through the real admin function. Returns the response body.
async function registerSubstitution(api, admin, event, outCode, reserve, sessionIds, confirmUnknown) {
  const res = await api.rpc("admin_register_substitution", {
    p_event_id: event.id, p_out_driver: "2026-" + outCode, p_in_driver: null, p_new_driver: reserve.spec,
    p_session_ids: sessionIds, p_confirm_unknown: confirmUnknown || [], p_note: "e2e"
  }, admin.token);
  return res;
}

async function registerPenalty(api, admin, sessionId, driverCode, details) {
  const d = Object.assign({ type: "places", places: 5, original: 2, adjusted: 7, reason: "Unsafe release", reference: "Doc 12", confirm: false }, details || {});
  return api.rpc("admin_register_grid_penalty", {
    p_session_id: sessionId, p_driver: "2026-" + driverCode, p_penalty_type: d.type, p_places: d.places, p_original: d.original,
    p_adjusted: d.adjusted, p_reason: d.reason, p_reference: d.reference, p_confirm_unknown: d.confirm
  }, admin.token);
}

// Deletes the weekend if nothing is attached to it, otherwise cancels it (closing all its sessions).
function retireTestEvent(event) {
  try {
    t.deleteTestEvent(event);
  } catch (e) {
    db.psql("update public.events set status = 'cancelled' where id = " + db.literal(event.id));
  }
}

// True when the database refuses the statement because the table is append-only.
function refusedAsAppendOnly(sql) {
  try {
    db.psql(sql);
    return false;
  } catch (e) {
    return String(e.stderr || e.message).indexOf("append-only") !== -1;
  }
}

module.exports = { newReserve, registerSubstitution, registerPenalty, retireTestEvent, refusedAsAppendOnly };
