$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

Set-Location $root
& uv sync

Set-Location (Join-Path $root "app")
& npm run dev
