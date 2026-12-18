# Manual backup of the PRODUCTION database into a folder OUTSIDE the repository. It only READS from production.
# Uses a throw-away Postgres 17 container (no PostgreSQL install needed). Connection details and password are typed by you, never stored.
param([string]$OutDir = (Join-Path $HOME "lo-backups"))
$ErrorActionPreference = "Stop"
if ($OutDir.StartsWith((Get-Location).Path, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Choose a backup folder outside the repository." }
New-Item -ItemType Directory -Force $OutDir | Out-Null

$env:PGHOST = Read-Host "Session pooler host (Dashboard > Connect > Session pooler), e.g. aws-0-xx.pooler.supabase.com"
$env:PGPORT = "5432"
$env:PGUSER = Read-Host "User (postgres.<project-ref>)"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"
$secure = Read-Host "Database password (not shown, not saved)" -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$stamp = Get-Date -Format "yyyyMMdd-HHmm"

function Dump([string[]]$more) {
  docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE -e PGPASSWORD `
    --mount "type=bind,source=$OutDir,target=/backup" postgres:17 pg_dump @more
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (see the message above)" }
}

try {
  Dump @("--format=custom", "--no-owner", "--no-privileges", "--schema=public", "--file=/backup/lo-public-$stamp.dump")
  Dump @("--format=plain", "--data-only", "--column-inserts", "--no-owner", "--no-privileges", "--schema=public", "--file=/backup/lo-public-data-$stamp.sql")
  Dump @("--format=plain", "--data-only", "--column-inserts", "--no-owner", "--no-privileges", "--table=auth.users", "--table=auth.identities", "--file=/backup/lo-auth-$stamp.sql")
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

"`nFiles:"
Get-ChildItem $OutDir -Filter "*$stamp*" | ForEach-Object { "  {0,-38} {1,10:N0} bytes   sha256 {2}" -f $_.Name, $_.Length, (Get-FileHash $_.FullName).Hash.Substring(0, 16) }
"`nRows in the auth dump (it contains password hashes: keep it private):"
foreach ($t in "users", "identities") {
  "  auth.$t : " + @(Select-String -Path "$OutDir\lo-auth-$stamp.sql" -Pattern "^INSERT INTO auth\.$t ").Count
}
"`nRows per table in the public data dump:"
Select-String -Path "$OutDir\lo-public-data-$stamp.sql" -Pattern '^INSERT INTO public\.(\w+) ' |
  ForEach-Object { $_.Matches[0].Groups[1].Value } | Group-Object | Sort-Object Name | ForEach-Object { "  {0,-30} {1}" -f $_.Name, $_.Count }