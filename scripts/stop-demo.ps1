# Kivora Safe Shutdown Script (Windows PowerShell)
# Stops ONLY confirmed Kivora-owned processes tracked in .kivora-runtime/pids.json
# or listening on Kivora app ports (5000, 3000, 3001, 3002, 8081).
# Never terminates unrelated processes and never touches dev DB (5432) or Redis (6379).

param(
  [switch]$StopDocker
)

$ErrorActionPreference = 'SilentlyContinue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pidFile = Join-Path $root '.kivora-runtime\pids.json'

function Stop-ProcessTreeIfKivora([int]$procId, [string]$label) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
  if (-not $proc) { return }
  $cmd = [string]$proc.CommandLine
  if ($cmd -notmatch [regex]::Escape($root) -and $cmd -notmatch 'Kivora') {
    Write-Host "  Skipping PID $procId ($label) - does not look Kivora-owned." -ForegroundColor Yellow
    return
  }

  # Kill child processes first
  $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$procId" -ErrorAction SilentlyContinue
  foreach ($child in $children) {
    Stop-ProcessTreeIfKivora -procId $child.ProcessId -label "$label child"
  }

  Write-Host "  Stopping $label (PID $procId)..." -ForegroundColor Cyan
  Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
}

Write-Host "=== Kivora Safe Shutdown ===" -ForegroundColor Cyan

if (Test-Path $pidFile) {
  try {
    $entries = Get-Content $pidFile -Raw | ConvertFrom-Json
    foreach ($entry in @($entries)) {
      if ($entry.pid) {
        Stop-ProcessTreeIfKivora -procId ([int]$entry.pid) -label ([string]$entry.name)
      }
    }
  } catch { }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

# Also catch any lingering confirmed Kivora listeners on app ports
foreach ($port in @(5000, 3000, 3001, 3002, 8081)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and ([string]$proc.CommandLine -match 'Kivora')) {
      Write-Host "  Stopping lingering Kivora listener on port $port (PID $($c.OwningProcess))..." -ForegroundColor Cyan
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
}

if ($StopDocker) {
  Write-Host "  Stopping isolated test Docker containers (5433/6380)..." -ForegroundColor Cyan
  docker compose -f (Join-Path $root 'docker-compose.test.yml') down
}

Write-Host "Safe shutdown complete. Dev DB (5432) and Redis (6379) were untouched." -ForegroundColor Green
