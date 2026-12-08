// Lights Out: throw-away SEASONS for season picks and season results tests (T11c, T11d). Everything is created in the LOCAL
// database and deleted afterwards. A season has a Round 1 event (its earliest session decides the lock), optionally a Round 5
// event (decides the late-entry deadline) and drivers in two teams (three with { teams: 3 }, which season results need).
// The season number is always higher than every existing season (and above 10000), so when the card has nothing open to show
// it picks this season, and it never touches the seeded 2026 or 2027 data.
const crypto = require("crypto");
const db = require("./local-db");

const ALL_TEAMS = [["Alpha Racing", ["AAA", "BBB"]], ["Bravo Racing", ["CCC", "DDD"]], ["Charlie Racing", ["EEE", "FFF"]]];

function plusDay(expression) {
  return expression === "null" ? "null" : "(" + expression + ") + interval '1 day'";
}

function addEvent(id, season, round, name, startExpression) {
  db.psql(
    "insert into public.events (id, season, round, name, circuit, locality, country, start_date, end_date, has_sprint, status) values (" +
    [db.literal(id), String(season), String(round), db.literal(name), "'Test Circuit'", "'Testville'", "'Testland'",
      // 'cancelled' on purpose: the season windows ignore an event's status, but the Predictions page only offers sessions of
      // scheduled events, so these throw-away sessions never appear in another test's list of open sessions.
      "current_date", "current_date + 2", "false", "'cancelled'"].join(", ") + ")"
  );
  db.psql(
    "insert into public.sessions (id, event_id, session_type, start_utc) values (" +
    [db.literal(id + "-qualifying"), db.literal(id), "'qualifying'", startExpression].join(", ") + "), (" +
    [db.literal(id + "-race"), db.literal(id), "'race'", plusDay(startExpression)].join(", ") + ")"
  );
}

// times.lock: SQL expression for Round 1's first session ("null" = not confirmed).
// times.late: SQL expression for Round 5's first session; leave it out for a season with no Round 5.
// options.teams: 2 (default) or 3 teams, two drivers each.
function createTestSeason(label, times, options) {
  const teamCount = options && options.teams ? options.teams : 2;
  const season = Number(db.psql("select greatest(coalesce(max(season), 0), 10000) + 1 from public.events"));
  const suffix = crypto.randomBytes(3).toString("hex");
  const prefix = "e2e-sp-" + label + "-" + suffix;
  const round1 = prefix + "-r1";
  addEvent(round1, season, 1, "E2E season " + label + " " + suffix + " Round 1", times.lock);
  let round5 = null;
  if (times.late !== undefined) {
    round5 = prefix + "-r5";
    addEvent(round5, season, 5, "E2E season " + label + " " + suffix + " Round 5", times.late);
  }
  const drivers = [];
  let number = 1;
  ALL_TEAMS.slice(0, teamCount).forEach(function (team) {
    team[1].forEach(function (code) {
      const id = season + "-" + code.toLowerCase();
      db.psql("insert into public.drivers (id, season, code, full_name, team_name, car_number, is_active) values (" +
        [db.literal(id), String(season), db.literal(code), db.literal("Test " + code), db.literal(team[0]), String(number++), "true"].join(", ") + ")");
      drivers.push({ id: id, code: code, team: team[0] });
    });
  });
  return { season: season, round1: round1, round5: round5, drivers: drivers };
}

function moveRound(eventId, expression) {
  db.psql("update public.sessions set start_utc = " + expression + " where id = " + db.literal(eventId + "-qualifying"));
  db.psql("update public.sessions set start_utc = " + plusDay(expression) + " where id = " + db.literal(eventId + "-race"));
}

// Moves Round 1's lock (its first session). The second session follows one day later.
function moveLock(s, expression) { moveRound(s.round1, expression); }

// Moves the late-entry deadline (Round 5's first session).
function moveLate(s, expression) {
  if (!s.round5) { throw new Error("this test season has no Round 5"); }
  moveRound(s.round5, expression);
}

// Pretends the player joined the group long ago (before any lock in these tests).
function joinedLongAgo(user) {
  db.psql("update public.group_members set joined_at = now() - interval '10 days' where user_id = " + db.literal(user.id) + "::uuid");
}

// Puts a pick straight into the database (the way a past save would have).
function insertPick(user, s, code, team, half) {
  db.psql("insert into public.season_predictions (user_id, season, drivers_pick, constructors_pick, half_value) values (" +
    [db.literal(user.id) + "::uuid", String(s.season), db.literal(s.season + "-" + code.toLowerCase()), db.literal(team), half ? "true" : "false"].join(", ") + ")");
}

// What the database holds: "driver|team|half" or null.
function savedPick(user, s) {
  const out = db.psql("select drivers_pick || '|' || constructors_pick || '|' || half_value::text from public.season_predictions where user_id = " +
    db.literal(user.id) + "::uuid and season = " + s.season);
  return out === "" ? null : out;
}

// The versions and statuses of a season's official results, for example ["1:superseded", "2:approved"].
function resultStatuses(s) {
  return db.psqlJson("select coalesce(json_agg(version::text || ':' || status order by version), '[]'::json) from public.season_results where season = " + s.season);
}

function deleteWhere(condition) {
  db.psql("delete from public.season_prediction_log where season " + condition);
  db.psql("delete from public.season_predictions where season " + condition);
  db.psql("delete from public.season_scores where season " + condition);
  db.psql("delete from public.season_results where season " + condition);
  db.psql("delete from public.events where season " + condition);
  db.psql("delete from public.drivers where season " + condition);
}

function deleteTestSeason(s) { deleteWhere("= " + s.season); }

// Removes anything a crashed earlier run left behind (throw-away seasons are always 10001 or higher; practice is 9999).
function deleteLeftovers() { deleteWhere(">= 10000"); }

module.exports = {
  createTestSeason, moveLock, moveLate, joinedLongAgo, insertPick, savedPick, resultStatuses, deleteTestSeason, deleteLeftovers,
};