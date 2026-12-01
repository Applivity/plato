param(
    [string]$Configuration = "Release",
    [string]$LocalNodeZip = "",
    [string]$MSBuild = "C:\Program Files\Microsoft Visual Studio\18\Community\MSBuild\Current\Bin\MSBuild.exe"
)

$ErrorActionPreference = "Stop"

$VsRoot = Split-Path -Parent $PSScriptRoot
$Project = Join-Path $VsRoot "src\Plato.Vs\Plato.Vs.csproj"
$Sidecar = Join-Path $VsRoot "src\Plato.Vs\sidecar"

Write-Host "== fetch the pinned Node 22 runtime =="
# The runtime is obtained from nodejs.org and its SHA-256 is checked against
# the constant in fetch-node.ps1. There is no dev-machine Node path.
$fetch = @{ Sidecar = $Sidecar }
if ($LocalNodeZip) { $fetch.LocalZip = $LocalNodeZip }
& (Join-Path $PSScriptRoot "fetch-node.ps1") @fetch

$Node = Join-Path $Sidecar "node.exe"
$env:PATH = "$Sidecar;$env:PATH"

Write-Host "== compile the shared shell =="
# The sidecar bundle imports packages/vscode/out/extension.js, which is a
# gitignored tsc output. If that copy is stale the VSIX ships old UI strings and
# nothing fails: 0.1.3's Settings page still said "SecretStorage" after a build
# that skipped this step. Compile when pnpm is available; otherwise refuse to
# build from output older than its sources.
$Vscode = Join-Path (Split-Path -Parent $VsRoot) "vscode"
$VscodeOut = Join-Path $Vscode "out\extension.js"
if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    & pnpm exec tsc -b
    if ($LASTEXITCODE -ne 0) { throw "tsc -b failed" }
} else {
    if (-not (Test-Path $VscodeOut)) {
        throw "packages/vscode/out/extension.js is missing and pnpm is not on PATH"
    }
    $newest = Get-ChildItem (Join-Path $Vscode "src") -Recurse -Filter *.ts |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($newest.LastWriteTime -gt (Get-Item $VscodeOut).LastWriteTime) {
        throw "packages/vscode/out/extension.js is older than $($newest.Name); run pnpm exec tsc -b first"
    }
}

Write-Host "== build the sidecar bundle =="
& $Node (Join-Path $VsRoot "scripts\gen-defaults.mjs")
if ($LASTEXITCODE -ne 0) { throw "gen-defaults failed" }
& $Node (Join-Path $VsRoot "esbuild.mjs")
if ($LASTEXITCODE -ne 0) { throw "esbuild failed" }

Write-Host "== stage plato-host.cjs and the codec wasm files =="
Copy-Item (Join-Path $VsRoot "dist\plato-host.cjs") (Join-Path $Sidecar "plato-host.cjs") -Force
# The sidecar bundle cannot resolve the codec packages from a VSIX, so the
# seven wasm files travel beside it (image round, 2026-12-01). The staged
# folder is `sidecar\dist\wasm`, which is what host/entry.ts names at start.
$WasmStage = Join-Path $Sidecar "dist\wasm"
if (Test-Path $WasmStage) { Remove-Item $WasmStage -Recurse -Force }
New-Item $WasmStage -ItemType Directory -Force | Out-Null
Copy-Item (Join-Path $VsRoot "dist\wasm\*") $WasmStage -Force
if ((Get-ChildItem $WasmStage -Filter *.wasm).Count -ne 7) {
    throw "expected 7 codec wasm files in $WasmStage"
}

Write-Host "== build the VSIX =="
# /restore matters: without it an incremental tree keeps the package versions
# resolved by the last build, so a changed PackageReference is silently ignored
# and the VSIX ships the old assembly binding.
& $MSBuild $Project /restore /p:Configuration=$Configuration /p:Platform=x64 /v:m /nologo
if ($LASTEXITCODE -ne 0) { throw "MSBuild failed" }

Get-ChildItem (Join-Path $VsRoot "src\Plato.Vs\bin") -Recurse -Filter *.vsix |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 3 FullName, Length
