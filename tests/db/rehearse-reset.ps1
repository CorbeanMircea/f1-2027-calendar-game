# LOCAL ONLY: rehearses the production reset against the local test database. It cannot be pointed anywhere else.
param([string]$Container = "supabase_db_lights-out-test")
$ErrorActionPreference = "Continue"
if ($Container -ne "supabase_db_lights-out-test") { throw "This rehearsal only runs against the local test container." }
$maint = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "supabase\maintenance"
$script:failed = 0

function Psql([string]$sql) {
  $out = $sql | docker exec -i $Container psql -U postgres -d postgres -v ON_ERROR_STOP=1 -tA -F "|" 2>&1
  [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($out | ForEach-Object { "$_" }) -join "`n") }
}
function Same($a, $b) { (($a.Text -split "`n" | Where-Object { $_.Trim() }) -join "`n") -eq (($b.Text -split "`n" | Where-Object { $_.Trim() }) -join "`n") }
function Check([string]$name, [bool]$pass, [string]$detail = "") {
  if ($pass) { "  PASS  $name" } else { "  FAIL  $name $detail"; $script:failed++ }
}

$inv = Get-Content "$maint\inventory_readonly.sql" -Raw
$fp = Get-Content "$maint\schema_fingerprint.sql" -Raw
$reset = Get-Content "$maint\reset_before_2027.sql" -Raw

"1. Before"
$invBefore = Psql $inv
$fpBefore = Psql $fp
Check "inventory and fingerprint readable" ($invBefore.Code -eq 0 -and $fpBefore.Code -eq 0) $invBefore.Text
$mustHaveRows = "prediction_corrections", "driver_substitution_sessions", "grid_penalties", "driver_substitutions", "push_notice_log", "player_notifications",
  "push_log", "import_log", "season_predictions", "scores", "results", "predictions", "push_subscriptions", "group_members", "groups", "profiles", "events", "drivers"
foreach ($t in $mustHaveRows) {
  $line = ($invBefore.Text -split "`n") | Where-Object { $_ -like "rows in table|$t|*" } | Select-Object -First 1
  $n = if ($line) { [int]($line.Split("|")[2]) } else { 0 }
  if ($n -eq 0) { "  NOTE  $t is empty before the reset, so the rehearsal does not exercise it" }
}

"2. Dry run (must stop with the expected error, and change nothing)"
$dry = Psql $reset
Check "the dry run ended with the report" ($dry.Code -ne 0 -and $dry.Text -match "DRY RUN OK") $dry.Text
($dry.Text -split "`n" | Where-Object { $_ -notmatch "^psql:" -and $_.Trim() }) | ForEach-Object { "    $_" }
Check "inventory unchanged after the dry run" (Same $invBefore (Psql $inv))

"3. Real run (the two switches are flipped in memory only; the file is not changed)"
$real = $reset -replace 'v_commit\s+boolean\s*:=\s*false;', 'v_commit        boolean := true;' -replace "v_confirm\s+text\s*:=\s*'';", "v_confirm       text    := 'RESET LIGHTS OUT 2027';"
Check "switches flipped" ($real -ne $reset -and $real -match "RESET LIGHTS OUT 2027';")
$done = Psql $real
Check "the real run finished" ($done.Code -eq 0 -and $done.Text -match "RESET DONE") $done.Text

"4. After"
$verify = Psql (Get-Content "$maint\verify_after_reset.sql" -Raw)
($verify.Text -split "`n" | Where-Object { $_.Trim() }) | ForEach-Object { "    $_" }
Check "verify_after_reset.sql has no FAIL" ($verify.Code -eq 0 -and $verify.Text -notmatch "\|FAIL\|")
Check "schema fingerprint identical to before (nothing but data changed)" (Same $fpBefore (Psql $fp))

""
if ($script:failed -eq 0) { "REHEARSAL PASSED" } else { "REHEARSAL FAILED: $($script:failed) check(s)" }
"The local test data is now gone. Restore it with: npm run db:fresh"