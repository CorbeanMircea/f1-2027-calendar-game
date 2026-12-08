# Dot-source it:  . .\tests\importer\import-test-helpers.ps1
$ImporterUrl = "http://127.0.0.1:8787/"
$MockControl = "http://127.0.0.1:8099/__mode/"
$DbContainer = "supabase_db_lights-out-test"

function Set-MockMode([string]$Name) { (Invoke-RestMethod ($MockControl + $Name)).mode }

function Invoke-Import([string]$Query) {
  $r = Invoke-RestMethod -Headers @{ "x-import-secret" = $env:IMPORT_SECRET } -Uri ($ImporterUrl + "?" + $Query)
  "{0} | {1} | events_checked={2}" -f $r.task, $r.mode, $r.events_checked
  $r.report | ForEach-Object { "{0,-18} {1,-16} {2}" -f $_.session, $_.action, $_.detail }
}

# Read-only: every query runs in a read-only transaction that is rolled back.
function Invoke-LocalSql([string]$Sql) {
  "begin transaction read only;`n$Sql`nrollback;" | docker exec -i $DbContainer psql -U postgres -d postgres
}
function Show-ImportLog { Invoke-LocalSql "select created_at::time(0) as at, session_type, action, left(detail, 100) as detail, result_id is not null as has_result from public.import_log order by created_at, id;" }
function Show-Results { Invoke-LocalSql "select session_id, version, status, source, (api_snapshot is not null) as snap from public.results order by session_id, version;" }
function Show-ResultData([string]$SessionId) { Invoke-LocalSql "select version, status, data::text from public.results where session_id = '$SessionId' order by version;" }
function Show-SessionTimes([string]$EventIds = "'australia-2026','china-2026'") { Invoke-LocalSql "select id, start_utc from public.sessions where event_id in ($EventIds) order by id;" }
function Test-NoUrlLeak { Invoke-LocalSql "select count(*) as log_rows_mentioning_mock from public.import_log where detail ilike '%8099%' or detail ilike '%host.docker.internal%' or detail ilike '%MOCK-ERROR-BODY%';" }