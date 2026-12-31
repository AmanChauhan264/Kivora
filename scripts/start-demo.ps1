# Kivora Single-Command Local Runtime Launcher (Windows PowerShell)
# - Starts isolated PostgreSQL (5433) and Redis (6380) without touching dev 5432/6379
# - Safely checks port conflicts and prevents duplicate Kivora instances
# - Deploys migrations & generates Prisma Client on isolated DB 5433
# - Starts Backend (5000) and waits until /api/v1/health reports healthy
# - Starts Seller Web (3000), Admin Web (3001), and optionally Expo Metro (8081) / Web (3002)
# - Logs PIDs and output to .kivora-runtime/ for safe shutdown via .\scripts\stop-demo.ps1

param(
  [string]$DemoPassword = $env:DEMO_SEED_PASSWORD,
  [switch]$SkipSeed,
  [switch]$SkipExpo,
  [switch]$SyncLanIp,
  [switch]$Restart
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $root

$runtimeDir = Join-Path $root '.kivora-runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
$pidFile = Join-Path $runtimeDir 'pids.json'

function Get-LanIp {
  $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.InterfaceAlias -notmatch 'Loopback|vEthernet|WSL|Bluetooth|VMware|VirtualBox' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.IPAddress -ne '127.0.0.1'
    } |
    Select-Object -First 1 -ExpandProperty IPAddress
  if (-not $ip) { return 'localhost' }
  return $ip
}

function Get-PortOwner([int]$port) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { return $null }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
  return [PSCustomObject]@{
    Port    = $port
    Pid     = $conn.OwningProcess
    Name    = $proc.Name
    Command = [string]$proc.CommandLine
  }
}

function Assert-PortReady([int]$port, [string]$label) {
  $owner = Get-PortOwner $port
  if (-not $owner) { return $true }

  $isKivora = $owner.Command -match [regex]::Escape($root) -or $owner.Command -match 'Kivora'
  if ($isKivora -and $Restart) {
    Write-Host "  Stopping existing Kivora $label (PID $($owner.Pid)) on port $port..." -ForegroundColor Yellow
    Stop-Process -Id $owner.Pid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    return $true
  }

  if ($isKivora) {
    Write-Host "  $label is already running (PID $($owner.Pid)) on port $port - skipping duplicate start." -ForegroundColor Yellow
    return $false
  }

  Write-Error "PORT CONFLICT: Port $port ($label) is occupied by non-Kivora process PID $($owner.Pid) ($($owner.Name)). Refusing to kill unrelated processes."
  exit 1
}

function Wait-HttpHealthy([string]$url, [int]$timeoutSeconds = 60) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $resp = Invoke-RestMethod -Uri $url -TimeoutSec 3 -ErrorAction Stop
      if ($resp -and ($resp.success -eq $true -or $resp.status -eq 'healthy')) {
        return $true
      }
    } catch {
      Start-Sleep -Milliseconds 1000
    }
  }
  return $false
}

function Wait-PortOpen([int]$port, [int]$timeoutSeconds = 60) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($c) { return $true }
    Start-Sleep -Milliseconds 1000
  }
  return $false
}

$lanIp = Get-LanIp
$corsOrigins = @(
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:8081'
)
if ($lanIp -ne 'localhost') {
  $corsOrigins += @(
    "http://${lanIp}:3000",
    "http://${lanIp}:3001",
    "http://${lanIp}:3002",
    "http://${lanIp}:8081"
  )
}
$corsOriginStr = $corsOrigins -join ','

Write-Host "=== Kivora Local Runtime Launcher ===" -ForegroundColor Cyan
Write-Host "Workspace : $root"
Write-Host "LAN IP    : $lanIp"
Write-Host ""

# 1. Start isolated Docker PostgreSQL (5433) and Redis (6380)
Write-Host "[1/5] Ensuring isolated PostgreSQL (5433) and Redis (6380) are running..." -ForegroundColor Cyan
docker compose -f docker-compose.test.yml up -d | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to start Docker containers. Is Docker Desktop running?"
  exit 1
}
if (-not (Wait-PortOpen 5433 45) -or -not (Wait-PortOpen 6380 45)) {
  Write-Error "Isolated PostgreSQL (5433) or Redis (6380) did not become ready in time."
  exit 1
}

# 2. Ensure frontend env files exist (never overwrite custom overrides unless -SyncLanIp)
Write-Host "[2/5] Checking frontend environment configuration..." -ForegroundColor Cyan
if (-not (Test-Path 'apps/seller-web/.env.local')) {
  Set-Content -Path 'apps/seller-web/.env.local' -Value "NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1"
}
if (-not (Test-Path 'apps/admin-web/.env.local')) {
  Set-Content -Path 'apps/admin-web/.env.local' -Value "NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1"
}
if (-not (Test-Path 'apps/mobile/.env') -or $SyncLanIp) {
  $mobileEnv = @(
    "# Auto-configured for physical devices on same Wi-Fi (LAN IP: $lanIp)",
    "# Android emulator: http://10.0.2.2:5000/api/v1",
    "# Local web only  : http://localhost:5000/api/v1",
    "EXPO_PUBLIC_API_BASE_URL=http://${lanIp}:5000/api/v1"
  ) -join "`n"
  Set-Content -Path 'apps/mobile/.env' -Value $mobileEnv
}

# 3. Deploy migrations & generate Prisma Client on isolated DB 5433
$dbUrl = 'postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public'
$redisUrl = 'redis://:kivora_test_redis_only@localhost:6380'
$jwtAccess = 'kivora_isolated_demo_access_secret_min_32_chars_a'
$jwtRefresh = 'kivora_isolated_demo_refresh_secret_min_32_chars_b'
$mockSecret = 'kivora_demo_mock_webhook_secret_123456'

$env:DATABASE_URL = $dbUrl
$env:REDIS_URL = $redisUrl
$env:JWT_ACCESS_SECRET = $jwtAccess
$env:JWT_REFRESH_SECRET = $jwtRefresh
$env:TRUST_PROXY = 'false'
$env:PAYMENT_PROVIDER = 'mock'
$env:MOCK_PAYMENT_WEBHOOK_SECRET = $mockSecret
$env:CORS_ORIGIN = $corsOriginStr

Write-Host "[3/5] Applying additive migrations & generating Prisma Client (isolated DB 5433)..." -ForegroundColor Cyan
pnpm --filter @kivora/backend prisma:deploy | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Error "Prisma migrate deploy failed on isolated DB 5433."; exit 1 }
pnpm --filter @kivora/backend prisma:generate | Out-Null

if (-not $SkipSeed -and $DemoPassword -and $DemoPassword.Length -ge 10) {
  Write-Host "      Seeding demo marketplace data (idempotent)..." -ForegroundColor Cyan
  $env:DEMO_SEED_PASSWORD = $DemoPassword
  $env:ALLOW_DEMO_SEED = 'true'
  pnpm --filter @kivora/backend exec tsx prisma/seed-demo.ts
}

# Load previous tracked PIDs so we preserve entries for already-running services
$tracked = @()
if (Test-Path $pidFile) {
  try {
    $existing = Get-Content $pidFile -Raw | ConvertFrom-Json
    if ($existing) { $tracked = @($existing) }
  } catch { $tracked = @() }
}

function Register-Service([string]$name, [int]$port, [int]$procId, [string]$logOut) {
  $script:tracked = @($script:tracked | Where-Object { $_.name -ne $name })
  $script:tracked += [PSCustomObject]@{
    name   = $name
    port   = $port
    pid    = $procId
    log    = $logOut
    startedAt = (Get-Date).ToString('o')
  }
  $script:tracked | ConvertTo-Json -Depth 4 | Set-Content -Path $pidFile
}

# 4. Start Backend API (port 5000) and wait until healthy
Write-Host "[4/5] Starting Kivora Backend API (port 5000)..." -ForegroundColor Cyan
if (Assert-PortReady 5000 'Backend API') {
  $beOut = Join-Path $runtimeDir 'backend.out.log'
  $beErr = Join-Path $runtimeDir 'backend.err.log'
  $beCmd = "Set-Location '$root'; `$env:NODE_ENV='development'; `$env:PORT='5000'; `$env:DATABASE_URL='$dbUrl'; `$env:REDIS_URL='$redisUrl'; `$env:JWT_ACCESS_SECRET='$jwtAccess'; `$env:JWT_REFRESH_SECRET='$jwtRefresh'; `$env:TRUST_PROXY='false'; `$env:PAYMENT_PROVIDER='mock'; `$env:MOCK_PAYMENT_WEBHOOK_SECRET='$mockSecret'; `$env:CORS_ORIGIN='$corsOriginStr'; pnpm --filter @kivora/backend exec tsx src/server.ts"
  $beProc = Start-Process powershell -ArgumentList '-NoProfile', '-Command', $beCmd -WindowStyle Hidden -RedirectStandardOutput $beOut -RedirectStandardError $beErr -PassThru
  Register-Service 'backend' 5000 $beProc.Id $beOut
}

if (-not (Wait-HttpHealthy 'http://localhost:5000/api/v1/health' 60)) {
  Write-Error "Backend API did not become healthy on http://localhost:5000/api/v1/health. Check .kivora-runtime/backend.err.log"
  exit 1
}
Write-Host "      Backend API is HEALTHY (PostgreSQL 5433 + Redis 6380 connected)." -ForegroundColor Green

# 5. Start Seller Web (3000), Admin Web (3001), and Expo Mobile (8081)
Write-Host "[5/5] Starting frontend applications..." -ForegroundColor Cyan
if (Assert-PortReady 3000 'Seller Web') {
  $swOut = Join-Path $runtimeDir 'seller-web.out.log'
  $swErr = Join-Path $runtimeDir 'seller-web.err.log'
  $swCmd = "Set-Location '$root'; pnpm --filter @kivora/seller-web dev"
  $swProc = Start-Process powershell -ArgumentList '-NoProfile', '-Command', $swCmd -WindowStyle Hidden -RedirectStandardOutput $swOut -RedirectStandardError $swErr -PassThru
  Register-Service 'seller-web' 3000 $swProc.Id $swOut
}

if (Assert-PortReady 3001 'Admin Web') {
  $awOut = Join-Path $runtimeDir 'admin-web.out.log'
  $awErr = Join-Path $runtimeDir 'admin-web.err.log'
  $awCmd = "Set-Location '$root'; pnpm --filter @kivora/admin-web dev"
  $awProc = Start-Process powershell -ArgumentList '-NoProfile', '-Command', $awCmd -WindowStyle Hidden -RedirectStandardOutput $awOut -RedirectStandardError $awErr -PassThru
  Register-Service 'admin-web' 3001 $awProc.Id $awOut
}

if (-not $SkipExpo) {
  if (Assert-PortReady 8081 'Expo Mobile Metro') {
    $exOut = Join-Path $runtimeDir 'mobile.out.log'
    $exErr = Join-Path $runtimeDir 'mobile.err.log'
    $exCmd = "Set-Location '$root'; `$env:CI='1'; `$env:EXPO_NO_DOCTOR='1'; `$env:EXPO_OFFLINE='1'; pnpm --filter @kivora/mobile exec expo start --port 8081 --offline"
    $exProc = Start-Process powershell -ArgumentList '-NoExit', '-Command', $exCmd -PassThru
    Register-Service 'mobile' 8081 $exProc.Id $exOut
  }
}

$null = Wait-PortOpen 3000 60
$null = Wait-PortOpen 3001 60

Write-Host ""
Write-Host "=== Kivora Runtime Ready ===" -ForegroundColor Green
Write-Host "  Backend Health : http://localhost:5000/api/v1/health"
Write-Host "  Backend (LAN)  : http://${lanIp}:5000/api/v1/health"
Write-Host "  Seller Studio  : http://localhost:3000"
Write-Host "  Admin Console  : http://localhost:3001"
if (-not $SkipExpo) {
  Write-Host "  Expo Metro     : exp://${lanIp}:8081  (or http://localhost:8081)"
}
Write-Host "  Isolated DB    : localhost:5433 (kivora_test_db) | Redis: localhost:6380"
Write-Host "  Logs & PIDs    : .kivora-runtime/"
Write-Host "  Safe Shutdown  : .\scripts\stop-demo.ps1"
Write-Host ""
Write-Host "Note: Physical Android devices must be on the same Wi-Fi and reach http://${lanIp}:5000/api/v1" -ForegroundColor DarkGray
