// Local-only fake of the Jolpica (Ergast) API for testing supabase/functions/import-results.
// Usage: node tests/importer/mock-jolpica.mjs      (listens on port 8099, or MOCK_PORT)
// Switch behaviour while it runs:  GET http://127.0.0.1:8099/__mode/<name>
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 8099);
const MODES = [
  "good", "http500", "badjson", "drop", "empty", "utc-next-day", "wrong-date",
  "unknown-driver", "outside-lineup", "no-fastest-lap", "pitlane-sprint", "shifted-times",
  "shifted-2027", "no-sprint-2027",
];
let mode = "good";

// Race: finishing order (the last four retire). Grid: Stroll starts from the pit lane (grid 0).
const RACE_FINISH = ["russell", "antonelli", "leclerc", "hamilton", "norris", "piastri", "max_verstappen", "hadjar",
  "bearman", "ocon", "lawson", "arvid_lindblad", "bortoleto", "hulkenberg", "gasly", "colapinto", "albon", "sainz",
  "perez", "bottas", "alonso", "stroll"];
const RACE_GRID = { antonelli: 1, russell: 2, hamilton: 3, leclerc: 4, piastri: 5, norris: 6, hadjar: 7, max_verstappen: 8,
  bearman: 9, ocon: 10, lawson: 11, arvid_lindblad: 12, bortoleto: 13, hulkenberg: 14, gasly: 15, colapinto: 16,
  albon: 17, sainz: 18, perez: 19, bottas: 20, alonso: 21, stroll: 0 };

// Qualifying: 20 drivers with a time; Alonso and Stroll set no time and are missing from the list.
const QUALI = ["antonelli", "russell", "hamilton", "leclerc", "piastri", "norris", "hadjar", "max_verstappen", "bearman",
  "ocon", "lawson", "arvid_lindblad", "bortoleto", "hulkenberg", "gasly", "colapinto", "albon", "sainz", "perez", "bottas"];

// Sprint (China): finishing order and starting grid.
const SPRINT_FINISH = ["leclerc", "hamilton", "russell", "antonelli", "piastri", "norris", "max_verstappen", "hadjar",
  "bearman", "ocon", "lawson", "arvid_lindblad", "bortoleto", "hulkenberg", "gasly", "colapinto", "albon", "sainz",
  "perez", "bottas", "alonso", "stroll"];
const SPRINT_GRID = ["russell", "antonelli", "norris", "piastri", "leclerc", "hamilton", "max_verstappen", "hadjar",
  "bearman", "ocon", "lawson", "arvid_lindblad", "bortoleto", "hulkenberg", "gasly", "colapinto", "albon", "sainz",
  "perez", "bottas", "alonso", "stroll"];

function raceResults() {
  return RACE_FINISH.map((id, i) => {
    const retired = i >= 18;
    const row = {
      position: String(i + 1),
      positionText: retired ? "R" : String(i + 1),
      grid: String(RACE_GRID[id]),
      status: retired ? "Retired" : "Finished",
      Driver: { driverId: mode === "unknown-driver" && id === "hadjar" ? "zz_unknown" : id },
    };
    if (id === "norris" && mode !== "no-fastest-lap") { row.FastestLap = { rank: "1" }; }
    return row;
  });
}

function qualifyingResults() {
  return QUALI.map((id, i) => ({
    position: String(i + 1),
    Driver: { driverId: mode === "outside-lineup" && id === "max_verstappen" ? "outside_driver" : id },
  }));
}

function sprintResults() {
  return SPRINT_FINISH.map((id, i) => {
    let grid = SPRINT_GRID.indexOf(id) + 1;
    if (mode === "pitlane-sprint" && id === "stroll") { grid = 0; }
    return { position: String(i + 1), positionText: String(i + 1), grid: String(grid), status: "Finished", Driver: { driverId: id } };
  });
}

function schedule() {
  const hour = mode === "shifted-times" ? "05" : "04";
  const aus = {
    round: "1", date: mode === "utc-next-day" ? "2026-03-09" : mode === "wrong-date" ? "2026-06-01" : "2026-03-08",
    time: hour + ":00:00Z",
    Qualifying: { date: "2026-03-07", time: mode === "shifted-times" ? "06:00:00Z" : "05:00:00Z" },
  };
  const chn = {
    round: "2", date: "2026-03-15", time: "07:00:00Z",
    Qualifying: { date: "2026-03-14", time: mode === "shifted-times" ? "08:00:00Z" : "07:00:00Z" },
    Sprint: { date: "2026-03-14", time: "03:00:00Z" },
    SprintQualifying: { date: "2026-03-13", time: "07:30:00Z" },
  };
  return [aus, chn];
}

// 2027 (future season, sessions have no time yet): lets the time sync SET and then CHANGE session times.
// shifted-2027: every session one hour later. no-sprint-2027: the API drops Bahrain's sprint sessions.
function schedule2027() {
  const shifted = mode === "shifted-2027";
  const bahrain = {
    round: "1", date: "2027-03-14", time: shifted ? "16:00:00Z" : "15:00:00Z",
    Qualifying: { date: "2027-03-13", time: shifted ? "16:00:00Z" : "15:00:00Z" },
  };
  if (mode !== "no-sprint-2027") {
    bahrain.Sprint = { date: "2027-03-13", time: shifted ? "12:00:00Z" : "11:00:00Z" };
    bahrain.SprintQualifying = { date: "2027-03-12", time: shifted ? "12:30:00Z" : "11:30:00Z" };
  }
  const saudi = {
    round: "2", date: "2027-03-21", time: shifted ? "18:00:00Z" : "17:00:00Z",
    Qualifying: { date: "2027-03-20", time: shifted ? "18:00:00Z" : "17:00:00Z" },
  };
  return [bahrain, saudi];
}

function table(races) { return { MRData: { RaceTable: { Races: races } } }; }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://mock.local");
  const path = url.pathname.replace(/\/+$/, "");

  if (path.startsWith("/__mode")) {
    const wanted = path.slice("/__mode".length).replace(/^\//, "");
    if (wanted && !MODES.includes(wanted)) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "unknown mode", modes: MODES }));
    }
    if (wanted) { mode = wanted; }
    console.log(new Date().toISOString(), "MODE ->", mode);
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ mode, modes: MODES }));
  }

  console.log(new Date().toISOString(), "[" + mode + "]", req.method, req.url);

  if (mode === "drop") { req.socket.destroy(); return; }
  if (mode === "http500") { res.writeHead(500, { "content-type": "text/plain" }); return res.end("MOCK-ERROR-BODY"); }
  if (mode === "badjson") { res.writeHead(200, { "content-type": "application/json" }); return res.end("this is {not json"); }

  const send = (body) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

  let m = path.match(/^\/ergast\/f1\/(\d+)\/races$/);
  if (m) { return send(table(m[1] === "2026" ? schedule() : m[1] === "2027" ? schedule2027() : [])); }

  m = path.match(/^\/ergast\/f1\/(\d+)\/(\d+)\/(results|qualifying|sprint)$/);
  if (m && m[1] === "2026" && (m[2] === "1" || m[2] === "2") && mode !== "empty") {
    const round = m[2];
    if (m[3] === "results") { return send(table([{ round, Results: raceResults() }])); }
    if (m[3] === "qualifying") { return send(table([{ round, QualifyingResults: qualifyingResults() }])); }
    if (m[3] === "sprint" && round === "2") { return send(table([{ round, SprintResults: sprintResults() }])); }
  }
  return send(table([]));
});

server.listen(PORT, "0.0.0.0", () => console.log("Mock Jolpica API on port " + PORT + ", mode: " + mode));