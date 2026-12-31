[CmdletBinding()]
param([switch]$Build)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
try {
    if ($Build) { & (Join-Path $PSScriptRoot 'build-release.ps1') }

    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    $exe = Join-Path $target 'release\g0dshell.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw "Missing $exe. Run package-portable.ps1 -Build first."
    }

    $out = Join-Path $root 'dist-release'
    [void][System.IO.Directory]::CreateDirectory($out)
    $zip = Join-Path $out 'G0Dshell-portable-win64.zip'
    $temp = (Get-Item -LiteralPath ([System.IO.Path]::GetTempPath())).FullName
    $stageName = 'G0Dshell-' + [guid]::NewGuid().ToString('N')
    $stage = (New-Item -ItemType Directory -Path (Join-Path $temp $stageName)).FullName
    try {
        $binary = Join-Path $stage 'g0dshell.exe'
        $flag = Join-Path $stage 'portable.flag'
        $readme = Join-Path $stage 'README-PORTABLE.txt'
        Copy-Item -LiteralPath $exe -Destination $binary
        [System.IO.File]::WriteAllText($flag, '')
        @'
G0Dshell for Windows x64

Extract all files to a writable folder and run g0dshell.exe.
Keep portable.flag beside the executable to store the database and themes
in the local data folder. Windows WebView2 Runtime is required.

Closing the window hides it by default. Use Quit in the tray menu before
moving the folder. Disable autostart before moving or removing this copy.
Saved SSH credentials are tied to your Windows account and machine.
Use encrypted backup export and import to migrate them to another machine.
'@ | Set-Content -LiteralPath $readme -Encoding ASCII
        Compress-Archive -LiteralPath $binary, $flag, $readme -DestinationPath $zip -Force
        $archive = Get-Item -LiteralPath $zip
        Write-Host ("{0} ({1:N0} bytes)" -f $archive.FullName, $archive.Length)
    }
    finally {
        $resolved = (Resolve-Path -LiteralPath $stage).ProviderPath
        if ($resolved -eq (Join-Path $temp $stageName)) {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
finally {
    Pop-Location
}
