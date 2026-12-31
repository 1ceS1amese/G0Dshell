#[cfg(windows)]
#[test]
fn powershell_release_scripts_parse() {
    let scripts = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts");
    let output = std::process::Command::new("powershell.exe")
        .current_dir(scripts)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            r#"
            $ErrorActionPreference = 'Stop'
            $files = @(Get-ChildItem -File -Filter '*.ps1')
            if ($files.Count -lt 2) { throw 'Missing release scripts' }
            foreach ($file in $files) {
                $tokens = $null
                $errors = $null
                $null = [System.Management.Automation.Language.Parser]::ParseFile(
                    $file.FullName, [ref]$tokens, [ref]$errors)
                if ($errors.Count) { throw ($errors | Out-String) }
            }
        "#,
        ])
        .output()
        .expect("launch Windows PowerShell");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[cfg(windows)]
#[test]
fn portable_package_contains_only_the_release_files() -> std::io::Result<()> {
    let root = tempfile::tempdir()?;
    let scripts = root.path().join("scripts");
    let release = root.path().join("target/release");
    std::fs::create_dir(&scripts)?;
    std::fs::create_dir_all(&release)?;
    std::fs::copy(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/package-portable.ps1"),
        scripts.join("package-portable.ps1"),
    )?;
    std::fs::write(release.join("g0dshell.exe"), b"test fixture")?;
    std::fs::write(release.join("g0dshell.sqlite3"), b"must not ship")?;
    let output = std::process::Command::new("powershell.exe")
        .current_dir(root.path())
        .env_remove("CARGO_TARGET_DIR")
        .args(["-NoProfile", "-NonInteractive", "-Command", r#"
            $ErrorActionPreference = 'Stop'
            & .\scripts\package-portable.ps1
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $archive = (Get-Item -LiteralPath '.\dist-release\G0Dshell-portable-win64.zip').FullName
            [System.IO.Compression.ZipFile]::ExtractToDirectory($archive, (Join-Path $PWD 'unpacked'))
        "#])
        .output()?;
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let files = root.path().join("unpacked");
    assert_eq!(std::fs::read_dir(&files)?.count(), 3);
    assert_eq!(std::fs::read(files.join("g0dshell.exe"))?, b"test fixture");
    assert!(files.join("portable.flag").is_file());
    assert!(std::fs::read_to_string(files.join("README-PORTABLE.txt"))?.contains("portable.flag"));
    Ok(())
}
