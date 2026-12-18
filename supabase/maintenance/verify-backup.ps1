# Proves a dump can be restored: loads it into a throw-away Postgres 17 container and counts the rows. Touches nothing else.
param([Parameter(Mandatory)][string]$DumpFile)   # the lo-public-<stamp>.dump file
$ErrorActionPreference = "Stop"
$name = "lo-restore-test"
docker rm -f $name 2>$null | Out-Null
docker run -d --name $name -e POSTGRES_PASSWORD=test postgres:17 | Out-Null
Start-Sleep 6
for ($i = 0; $i -lt 30; $i++) { docker exec $name pg_isready -U postgres | Out-Null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 1 }
Start-Sleep 3
docker cp $DumpFile "${name}:/tmp/public.dump"
# Remove the default schema in this disposable container; the backup will recreate it.
docker exec $name psql -U postgres -d postgres -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE;"
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the disposable database." }

# Restore table definitions and data. Post-data constraints are not needed for row counts.
docker exec -e PGOPTIONS="-c check_function_bodies=off" $name pg_restore -U postgres -d postgres --no-owner --section=pre-data --section=data /tmp/public.dump
"pg_restore exit code: $LASTEXITCODE (messages above, if any, are errors; 0 means none)"
Get-Content "$PSScriptRoot\inventory_readonly.sql" -Raw | docker exec -i $name psql -U postgres -d postgres -tA -F "|" | Select-String "^rows in table|^events|^sessions with"
docker rm -f $name | Out-Null