# Runs the UNCHANGED supabase/functions/import-results/index.ts (mounted read-only) in a throw-away Deno container
# against the LOCAL Supabase stack and the local mock API. Never use a production URL or key with this script.
# Before running: $env:IMPORT_SECRET = "<any local value>"; $env:LOCAL_SERVICE_ROLE_KEY = "<service_role key from npm run db:status>"
param(
  [string]$SupabaseUrl = "http://host.docker.internal:54321",
  [string]$MockUrl = "http://host.docker.internal:8099/ergast/f1",
  [int]$Port = 8787
)
$ErrorActionPreference = "Stop"

if ($SupabaseUrl -notmatch '^http://(host\.docker\.internal|127\.0\.0\.1|localhost|supabase_kong_)') {
  throw "Refusing to run: SupabaseUrl must be a local address."
}
foreach ($name in "IMPORT_SECRET", "LOCAL_SERVICE_ROLE_KEY") {
  if (-not (Test-Path "Env:$name")) { throw "Set `$env:$name first (do not paste it into chat)." }
}
$env:SUPABASE_SERVICE_ROLE_KEY = $env:LOCAL_SERVICE_ROLE_KEY   # passed to the container by name, not on the command line

$source = (Resolve-Path (Join-Path $PSScriptRoot "..\..\supabase\functions\import-results")).Path
Write-Host "Importer: http://127.0.0.1:$Port/   API: $MockUrl   DB: $SupabaseUrl"
Write-Host "Stop it from another terminal with: docker stop lo-importer-test"

docker run --rm --name lo-importer-test `
  -p "127.0.0.1:${Port}:8000" `
  --mount "type=bind,source=$source,target=/app,readonly" `
  -e IMPORT_SECRET -e SUPABASE_SERVICE_ROLE_KEY `
  -e "SUPABASE_URL=$SupabaseUrl" -e "JOLPICA_API_URL=$MockUrl" `
  denoland/deno:2.1.4 run -A /app/index.ts