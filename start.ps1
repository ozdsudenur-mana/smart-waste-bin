# Sunucuyu ve arayuzu birlikte baslatir. Durdurmak icin Ctrl+C.
#   .\start.ps1         Deneyap Kart ile
#   .\start.ps1 -Demo   kart olmadan, ornek fotograflarla
param([switch]$Demo)
$ErrorActionPreference = 'Stop'
$py = if ($env:YOLO_PYTHON) { $env:YOLO_PYTHON } else { "$env:USERPROFILE\anaconda3\envs\yolo\python.exe" }
if (-not (Test-Path $py)) { throw "yolo ortami bulunamadi: $py (baska yerdeyse YOLO_PYTHON degiskenine yazin)" }

Push-Location "$PSScriptRoot\frontend"
try {
    if (-not (Test-Path node_modules)) { npm install; if ($LASTEXITCODE) { throw 'npm install basarisiz' } }
    if (-not (Test-Path .next\BUILD_ID)) { npm run build; if ($LASTEXITCODE) { throw 'npm run build basarisiz' } }
} finally { Pop-Location }

$arayuz = Start-Process node -ArgumentList 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1' `
    -WorkingDirectory "$PSScriptRoot\frontend" -NoNewWindow -PassThru
try {
    Start-Process 'http://127.0.0.1:3000'
    $ek = if ($Demo) { '--demo' } else { @() }
    & $py -X utf8 "$PSScriptRoot\backend\server.py" $ek
} finally {
    Stop-Process -Id $arayuz.Id -ErrorAction SilentlyContinue
}
