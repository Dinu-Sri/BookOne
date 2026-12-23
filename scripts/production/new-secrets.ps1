<#
  Makes the secrets of the production stack on the owner's own computer (docs/PRODUCTION_SETUP.md sections 2 and 4).
  Writes two files and never shows a secret on the screen:
    bookone-production.env  settings to load in Portainer; the lines left empty are filled in by hand
    bookone-backup.key      opens the backups; never goes to the server
  It stops if a file is already there: a second set would make stored data and backups unreadable.
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^sha-[0-9a-f]{7,40}$')][string]$Tag,
  [Parameter(Mandatory = $true)][ValidatePattern('^https://')][string]$S3Endpoint,
  # Not on the Desktop or in Documents: OneDrive would copy the secrets to the cloud.
  [string]$Folder = (Join-Path $env:USERPROFILE 'bookone-production')
)
$ErrorActionPreference = 'Stop'

$envFile = Join-Path $Folder 'bookone-production.env'
$keyFile = Join-Path $Folder 'bookone-backup.key'
foreach ($file in $envFile, $keyFile) {
  if (Test-Path -LiteralPath $file) { throw "$file is already there. Nothing was changed." }
}
if ($env:OneDrive -and [IO.Path]::GetFullPath($Folder).StartsWith($env:OneDrive, 'OrdinalIgnoreCase')) {
  throw 'This folder is in OneDrive. Choose one that is not copied to the cloud.'
}

$random = [Security.Cryptography.RandomNumberGenerator]::Create()
function New-HexSecret([int]$Bytes) {
  $buffer = New-Object byte[] $Bytes
  $random.GetBytes($buffer)
  -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

# age-keygen comes from BookOne's own backup image, so nothing has to be installed.
$ErrorActionPreference = 'Continue'
$key = @(docker run --rm --network none "ghcr.io/dinu-sri/bookone-backup:$Tag" age-keygen 2>$null)
$ErrorActionPreference = 'Stop'
$public = ($key | Where-Object { $_ -match '^# public key: (age1[0-9a-z]+)$' } | ForEach-Object { $Matches[1] })
if (-not $public -or -not ($key -match '^AGE-SECRET-KEY-(PQ-)?1')) {
  throw 'The backup key could not be made. Is Docker Desktop running?'
}

$lines = @(
  "BOOKONE_TAG=$Tag", 'WEB_HOST=app.bookone.lk', 'DOCS_HOST=docs.bookone.lk', 'CLOUDFLARE_TUNNEL_TOKEN='
  foreach ($name in 'DB_PASSWORD', 'DB_OWNER_PASSWORD', 'DB_APP_PASSWORD', 'DB_PLATFORM_PASSWORD', 'DB_MAINTENANCE_PASSWORD',
    'DB_MONITOR_PASSWORD', 'DB_MONITOR_WRITER_PASSWORD', 'DB_BACKUP_PASSWORD') { "$name=$(New-HexSecret 24)" }
  foreach ($name in 'BETTER_AUTH_SECRET', 'MFA_ENCRYPTION_KEY', 'PARTNER_DATA_KEY', 'PLATFORM_SECRETS_KEY') { "$name=$(New-HexSecret 32)" }
  "S3_ENDPOINT=$S3Endpoint", 'S3_BUCKET=bookone-files', 'S3_ACCESS_KEY=', 'S3_SECRET_KEY='
  'BACKUP_S3_BUCKET=bookone-backups', 'BACKUP_S3_ACCESS_KEY=', 'BACKUP_S3_SECRET_KEY='
  'FILES_READ_S3_ACCESS_KEY=', 'FILES_READ_S3_SECRET_KEY=', "BACKUP_AGE_RECIPIENT=$public"
  'RESEND_API_KEY=', 'EMAIL_FROM=BookOne <noreply@mail.bookone.lk>', 'PLATFORM_ADMIN_EMAIL='
)

New-Item -ItemType Directory -Force -Path $Folder | Out-Null
[IO.File]::WriteAllLines($keyFile, [string[]]$key)
[IO.File]::WriteAllLines($envFile, [string[]]$lines)

Write-Host "Made in ${Folder}:"
Write-Host '  bookone-production.env  12 secrets are in it. Fill in the empty lines.'
Write-Host '  bookone-backup.key      keep it in your password manager and in one more safe place.'
Write-Host 'Do not send either file to anyone. Delete both after the first start, once they are in your password manager.'
