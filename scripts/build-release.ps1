[CmdletBinding()]
param([switch]$Installer)

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed (exit $LASTEXITCODE)" }

    # Embed dist/ when building directly with Cargo, as the Tauri CLI does.
    & cargo build --release -p g0dshell --features custom-protocol
    if ($LASTEXITCODE -ne 0) { throw "Cargo build failed (exit $LASTEXITCODE)" }

    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    $exe = Get-Item -LiteralPath (Join-Path $target 'release\g0dshell.exe')
    Write-Host ("{0} ({1:N0} bytes)" -f $exe.FullName, $exe.Length)

    if ($Installer) {
        & npx.cmd tauri build
        if ($LASTEXITCODE -ne 0) { throw "Installer build failed (exit $LASTEXITCODE)" }
    }
}
finally {
    Pop-Location
}
