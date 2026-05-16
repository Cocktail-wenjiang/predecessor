param(
  [int]$Port = 8083,
  [string]$Upstream = "",
  [string]$ApiKey = "",
  [string]$Model = ""
)

$scriptPath = Join-Path $PSScriptRoot "claude_code_guard_proxy.py"

if (-not $Upstream) {
  $Upstream = $env:SAFE_CLAUDE_UPSTREAM
}

if (-not $ApiKey) {
  $ApiKey = $env:SAFE_CLAUDE_API_KEY
}

if (-not $Model) {
  $Model = $env:SAFE_CLAUDE_MODEL
}

$env:SAFE_CLAUDE_PORT = "$Port"
if ($Upstream) {
  $env:SAFE_CLAUDE_UPSTREAM = $Upstream
} else {
  Remove-Item Env:SAFE_CLAUDE_UPSTREAM -ErrorAction SilentlyContinue
}
if ($Model) {
  $env:SAFE_CLAUDE_MODEL = $Model
} else {
  Remove-Item Env:SAFE_CLAUDE_MODEL -ErrorAction SilentlyContinue
}
if ($ApiKey) {
  $env:SAFE_CLAUDE_API_KEY = $ApiKey
} else {
  Remove-Item Env:SAFE_CLAUDE_API_KEY -ErrorAction SilentlyContinue
}

$healthUrl = "http://127.0.0.1:$Port/health"
try {
  $existing = Invoke-WebRequest -UseBasicParsing $healthUrl -TimeoutSec 2
  if ($existing.Content -match 'claude-code-guard') {
    Write-Output "Claude guard already running on port $Port."
    exit 0
  }
} catch {}

$python = Get-Command python -ErrorAction SilentlyContinue
if ($python) {
  & $python.Source $scriptPath
  exit $LASTEXITCODE
}

$py = Get-Command py -ErrorAction SilentlyContinue
if ($py) {
  & $py.Source -3 $scriptPath
  exit $LASTEXITCODE
}

Write-Error "Python not found. Install Python 3 or run the script with an available interpreter."
exit 1
