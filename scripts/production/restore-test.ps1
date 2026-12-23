<#
  Restore test (docs/PRODUCTION_SETUP.md section 6): opens the newest backup on this computer, puts it into an empty throw-away database,
  lets CoreGuard check every company's books in it, and removes the database again. Production is not touched.
  Before: Docker Desktop runs, and a backup file (bookone-....dump.age) from the backup bucket is in the folder with bookone-backup.key.
  The key and the backup are only read. No secret and no customer's name is shown.
#>
param(
  [string]$Folder = (Join-Path $env:USERPROFILE 'bookone-production'),
  # The version of BookOne's backup tool; the newest image already on this computer when left out.
  [string]$Tag
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot)
$name = 'bookone-restore-test'
$port = 55440

$key = Join-Path $Folder 'bookone-backup.key'
if (-not (Test-Path -LiteralPath $key)) { throw "bookone-backup.key is not in $Folder." }
$backup = Get-ChildItem -LiteralPath $Folder -Filter '*.dump.age' | Sort-Object Name | Select-Object -Last 1
if (-not $backup) { throw "No backup file (bookone-....dump.age) in $Folder. Download the newest one from the backup bucket first." }

# Windows PowerShell stops on anything a program writes to its error output, so these run with errors read from the exit code.
$ErrorActionPreference = 'Continue'
if (-not $Tag) { $Tag = docker image ls ghcr.io/dinu-sri/bookone-backup --format '{{.Tag}}' 2>$null | Where-Object { $_ -like 'sha-*' } | Select-Object -First 1 }
if (-not $Tag) { throw 'No BookOne backup image on this computer, or Docker Desktop is not running. Give the version with -Tag sha-....' }
docker container inspect $name *> $null
if ($LASTEXITCODE -eq 0) { throw "A container named $name is already there. Remove it first if an earlier test was stopped halfway." }

$password = [guid]::NewGuid().ToString('N')
$ok = $false
$clock = [Diagnostics.Stopwatch]::StartNew()
try {
  Write-Host "Backup: $($backup.Name), $([math]::Round($backup.Length / 1MB, 1)) MB"
  docker network create $name *> $null
  docker run -d --name $name --network $name -p "127.0.0.1:${port}:5432" -e "POSTGRES_PASSWORD=$password" -e POSTGRES_DB=bookone_test postgres:16-alpine *> $null
  if ($LASTEXITCODE -ne 0) { throw 'The empty database could not be started.' }
  # The image starts the server twice; only the second one listens on the network.
  foreach ($try in 1..60) {
    docker exec $name pg_isready -h 127.0.0.1 -U postgres -d bookone_test *> $null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
  }
  docker run --rm --network $name -v "${Folder}:/in:ro" "ghcr.io/dinu-sri/bookone-backup:$Tag" /usr/local/lib/bookone/restore.sh "/in/$($backup.Name)" /in/bookone-backup.key "postgres://postgres:$password@${name}:5432/bookone_test"
  if ($LASTEXITCODE -ne 0) { throw 'THE BACKUP DID NOT RESTORE. Keep the file and tell the developer.' }
  Write-Host "Restored in $([math]::Round($clock.Elapsed.TotalSeconds)) seconds. CoreGuard now checks the books in the copy..."
  Push-Location $repo
  try { npx tsx scripts/coreguard/sentinel-cli.ts --db "postgres://postgres:$password@127.0.0.1:${port}/bookone_test" --all } finally { Pop-Location }
  $ok = $true
} finally {
  # Only what this test made: the copy holds customers' books.
  docker rm -f -v $name *> $null
  docker network rm $name *> $null
}
if ($ok) {
  Write-Host ''
  Write-Host "Restore test finished: $($backup.Name), $([math]::Round($clock.Elapsed.TotalSeconds)) seconds. The copy is removed."
  Write-Host '"CG-P03 web login unknown" is normal here. Any other finding must also show in Control Room, Health check.'
  Write-Host 'You can now delete the downloaded backup file. Keep bookone-backup.key safe.'
}
