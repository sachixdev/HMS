<#
.SYNOPSIS
  MediQueue Phase 1 automated setup (Windows PowerShell).

.DESCRIPTION
  Checks prerequisites, creates .env from .env.example when missing, installs
  npm packages, builds the C++ engine, optionally resets the database and runs
  the verification tests. Does not store any credential in the project.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1 -ResetDb
#>
param(
  [switch]$SkipInstall,
  [switch]$SkipEngine,
  [switch]$ResetDb,
  [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Step($message) { Write-Host "`n=== $message ===" -ForegroundColor Cyan }
function Fail($message) { Write-Host "ERROR: $message" -ForegroundColor Red; exit 1 }

Step 'Checking prerequisites'
try { $nodeVersion = (& node -v).Trim() } catch { Fail 'Node.js not found on PATH. Install Node.js 20+ and reopen the terminal.' }
Write-Host "Node.js $nodeVersion"
$npmVersion = (& npm -v).Trim()
Write-Host "npm $npmVersion"
if (Get-Command g++ -ErrorAction SilentlyContinue) { Write-Host "g++ found: $((& g++ --version | Select-Object -First 1))" } else { Write-Host 'g++ not found on PATH. Engine build needs CMake + a compiler or g++ (MSYS2 MinGW-w64).' -ForegroundColor Yellow }
if (Get-Command cmake -ErrorAction SilentlyContinue) { Write-Host "cmake found: $((& cmake --version | Select-Object -First 1))" } else { Write-Host 'cmake not found. scripts/build-engine.js will fall back to g++.' -ForegroundColor Yellow }
if (Get-Command mysql -ErrorAction SilentlyContinue) { Write-Host "mysql found: $((& mysql --version))" } else { Write-Host 'mysql client not on PATH. Make sure the MySQL80 service is running and .env points at it.' -ForegroundColor Yellow }

Step 'Preparing .env'
if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  Write-Host 'Created .env from .env.example.'
  Write-Host 'IMPORTANT: open .env and set DB_PASSWORD.' -ForegroundColor Yellow
} else {
  Write-Host '.env already exists - kept as is.'
}

Step 'Installing npm packages'
if ($SkipInstall) { Write-Host 'Skipped (-SkipInstall).' }
else {
  & npm install
  if ($LASTEXITCODE -ne 0) { Fail 'npm install failed.' }
}

Step 'Building the C++ engine'
if ($SkipEngine) { Write-Host 'Skipped (-SkipEngine).' }
else {
  & npm run engine:build
  if ($LASTEXITCODE -ne 0) { Fail 'Engine build failed. See the messages above.' }
}

if ($ResetDb) {
  Step 'Resetting the database (init + migrate + seed)'
  $envText = Get-Content '.env' -Raw
  if ($envText -match 'DB_PASSWORD=replace_with_your_mysql_password') {
    Fail '.env still has the placeholder DB_PASSWORD. Set the real MySQL password first, then re-run with -ResetDb.'
  }
  & npm run db:reset
  if ($LASTEXITCODE -ne 0) { Fail 'Database reset failed. Check MySQL is running and the credentials in .env are correct.' }
} else {
  Step 'Database'
  Write-Host 'Not changed. To create/refresh the demo database run: npm run db:reset'
}

if (-not $SkipTests) {
  Step 'Running verification tests (requires a seeded database)'
  & npm run test
  if ($LASTEXITCODE -ne 0) { Write-Host 'Some tests failed or the database is not seeded yet. Run "npm run db:reset" first.' -ForegroundColor Yellow }
  & npm run test:api
  if ($LASTEXITCODE -ne 0) { Write-Host 'API tests failed or the database is not seeded yet.' -ForegroundColor Yellow }
}

Step 'Done'
Write-Host 'Start the API:   npm start'
Write-Host 'Health check:    http://127.0.0.1:3000/api/health/db'
Write-Host 'This is an academic prototype with fictional data - not for clinical use.'
