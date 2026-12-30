# Kivora Local Isolated Demo Startup Script (Windows PowerShell)
# Starts isolated test infrastructure (5433/6380), applies migrations, seeds demo data,
# and launches Backend (5000), Seller Web (3000), and Admin Web (3001) in separate windows.
# Never touches the development database on port 5432 or Redis on port 6379.

param(
  [string]$DemoPassword = $env:DEMO_SEED_PASSWORD,
  [switch]$SkipSeed
)

$ErrorActionPreference = 'Stop'

if (-not $DemoPassword -or $DemoPassword.Length -lt 10) {
  Write-Error "Provide -DemoPassword (min 10 chars) or set DEMO_SEED_PASSWORD in your environment."
  exit 1
}

Write-Host "1/4 Starting isolated PostgreSQL (5433) and Redis (6380)..." -ForegroundColor Cyan
docker compose -f docker-compose.test.yml up -d

$env:DATABASE_URL = 'postgresql://kivora_test:kivora_test_only@localhost:5433/kivora_test_db?schema=public'
$env:REDIS_URL = 'redis://:kivora_test_redis_only@localhost:6380'
$env:JWT_ACCESS_SECRET = 'kivora_isolated_demo_access_secret_min_32_chars_a'
$env:JWT_REFRESH_SECRET = 'kivora_isolated_demo_refresh_secret_min_32_chars_b'
$env:TRUST_PROXY = 'false'
$env:PAYMENT_PROVIDER = 'mock'
$env:MOCK_PAYMENT_WEBHOOK_SECRET = 'kivora_demo_mock_webhook_secret_123456'
$env:CORS_ORIGIN = 'http://localhost:3000,http://localhost:3001,http://localhost:3002'
$env:DEMO_SEED_PASSWORD = $DemoPassword
$env:ALLOW_DEMO_SEED = 'true'

Write-Host "2/4 Deploying migrations & generating Prisma Client (isolated DB 5433)..." -ForegroundColor Cyan
pnpm --filter @kivora/backend prisma:deploy
pnpm --filter @kivora/backend prisma:generate

if (-not $SkipSeed) {
  Write-Host "3/4 Seeding fictional demo marketplace data (idempotent)..." -ForegroundColor Cyan
  pnpm --filter @kivora/backend exec tsx prisma/seed-demo.ts
}

Write-Host "4/4 Launching Kivora services in new PowerShell windows..." -ForegroundColor Cyan
$root = (Get-Location).Path
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root'; `$env:DATABASE_URL='$($env:DATABASE_URL)'; `$env:REDIS_URL='$($env:REDIS_URL)'; `$env:JWT_ACCESS_SECRET='$($env:JWT_ACCESS_SECRET)'; `$env:JWT_REFRESH_SECRET='$($env:JWT_REFRESH_SECRET)'; `$env:TRUST_PROXY='false'; `$env:PAYMENT_PROVIDER='mock'; `$env:MOCK_PAYMENT_WEBHOOK_SECRET='$($env:MOCK_PAYMENT_WEBHOOK_SECRET)'; `$env:CORS_ORIGIN='$($env:CORS_ORIGIN)'; pnpm --filter @kivora/backend dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root'; pnpm --filter @kivora/seller-web dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$root'; pnpm --filter @kivora/admin-web dev"

Write-Host ""
Write-Host "Kivora Demo Environment launching:" -ForegroundColor Green
Write-Host "  Backend API : http://localhost:5000/api/v1/health"
Write-Host "  Seller Web  : http://localhost:3000"
Write-Host "  Admin Web   : http://localhost:3001"
Write-Host "  Expo Mobile : run 'pnpm --filter @kivora/mobile dev' in a terminal (port 8081)"
