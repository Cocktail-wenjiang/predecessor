param(
  [switch]$SkipInstall,
  [switch]$SkipDocker,
  [switch]$SkipDb,
  [switch]$SkipSeed
)

$ErrorActionPreference = "Stop"

function Write-Step {
  param([string]$Message)
  Write-Host ""
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-Command {
  param(
    [string]$Name,
    [string]$Hint
  )

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    Write-Host ""
    Write-Host "Missing command: $Name" -ForegroundColor Red
    Write-Host $Hint -ForegroundColor Yellow
    exit 1
  }
}

function Invoke-Step {
  param(
    [string]$Label,
    [string]$Command
  )

  Write-Step $Label
  Write-Host $Command -ForegroundColor DarkGray
  Invoke-Expression $Command
}

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

Write-Host ""
Write-Host "Predecessor launcher" -ForegroundColor Magenta
Write-Host "Project root: $ProjectRoot" -ForegroundColor DarkGray

Assert-Command -Name "npm" -Hint "Please install Node.js 20+ and make sure npm is available in PATH."

if (-not $SkipDocker) {
  Assert-Command -Name "docker" -Hint "Please install Docker Desktop and make sure docker compose is available."
}

if (-not (Test-Path ".env")) {
  Write-Step "No .env found, copying from .env.example"
  Copy-Item ".env.example" ".env"
}

if (-not $SkipInstall) {
  if (-not (Test-Path "node_modules")) {
    Invoke-Step -Label "Installing workspace dependencies" -Command "npm install"
  }
  else {
    Write-Step "node_modules already exists, skipping install"
  }
}
else {
  Write-Step "Skipping install by flag"
}

if (-not $SkipDocker) {
  Invoke-Step -Label "Starting Docker infra (MySQL and Redis)" -Command "docker compose up -d mysql redis"
}
else {
  Write-Step "Skipping Docker by flag"
}

if (-not $SkipDb) {
  Invoke-Step -Label "Generating Prisma client" -Command "npm run db:generate"
  Invoke-Step -Label "Pushing database schema" -Command "npm run db:push"

  if (-not $SkipSeed) {
    Invoke-Step -Label "Seeding database" -Command "npm run db:seed"
  }
  else {
    Write-Step "Skipping seed by flag"
  }
}
else {
  Write-Step "Skipping database setup by flag"
}

Write-Step "Starting development services"
Write-Host "Frontend: http://127.0.0.1:1314" -ForegroundColor Green
Write-Host "Backend : http://127.0.0.1:3001" -ForegroundColor Green
Write-Host "Bridge  : http://127.0.0.1:1315" -ForegroundColor Green
Write-Host ""
Write-Host "Press Ctrl + C to stop the dev services." -ForegroundColor Yellow
Write-Host ""

npm run dev
