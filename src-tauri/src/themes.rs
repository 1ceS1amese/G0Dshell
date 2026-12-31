use anyhow::{Result, ensure};
use serde::Serialize;
use std::{fs, io::Write, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalThemeEntry {
    file_name: String,
    raw_json: String,
    error: Option<String>,
}

fn is_json(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
}

fn validate(raw: &str) -> Result<()> {
    ensure!(
        serde_json::from_str::<serde_json::Value>(raw)?.is_object(),
        "Expected a JSON object"
    );
    Ok(())
}

pub fn list(dir: &Path) -> Result<Vec<ExternalThemeEntry>> {
    let mut themes = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() || !is_json(&entry.path()) {
            continue;
        }
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let (raw_json, error) = match fs::read_to_string(entry.path()) {
            Ok(raw) => {
                let raw = raw.trim_start_matches('\u{feff}').to_owned();
                let error = validate(&raw).err().map(|e| e.to_string());
                (raw, error)
            }
            Err(e) => (String::new(), Some(e.to_string())),
        };
        themes.push(ExternalThemeEntry {
            file_name,
            raw_json,
            error,
        });
    }
    themes.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(themes)
}

fn validate_file_name(file_name: &str) -> Result<()> {
    let path = Path::new(file_name);
    ensure!(
        is_json(path)
            && !file_name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
            && !file_name.contains(char::is_control)
            && path.file_name() == Some(file_name.as_ref()),
        "Expected a .json file name without a directory"
    );
    Ok(())
}

pub fn delete_external_theme(dir: &Path, file_name: &str) -> Result<()> {
    validate_file_name(file_name)?;
    fs::remove_file(dir.join(file_name))?;
    Ok(())
}

pub fn open_themes_dir(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(dir)
            .spawn()?;
        Ok(())
    }
    #[cfg(not(windows))]
    anyhow::bail!("Opening the themes directory requires Windows")
}

pub fn import(dir: &Path, file_name: String, raw: String) -> Result<ExternalThemeEntry> {
    validate_file_name(&file_name)?;
    let raw_json = raw.trim_start_matches('\u{feff}').to_owned();
    validate(&raw_json)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(raw_json.as_bytes())?;
    tmp.persist(dir.join(&file_name))?;
    Ok(ExternalThemeEntry {
        file_name,
        raw_json,
        error: None,
    })
}

#[test]
fn delete_external_theme_rejects_traversal() -> Result<()> {
    let root = tempfile::tempdir()?;
    let dir = root.path().join("themes");
    fs::create_dir(&dir)?;
    let outside = root.path().join("outside.json");
    fs::write(&outside, "{}")?;
    fs::write(dir.join("keep.txt"), "keep")?;
    fs::write(dir.join("local.JSON"), "{}")?;
    for name in [
        "..\\outside.json",
        "../outside.json",
        "C:outside.json",
        "./local.JSON",
        "local.JSON:stream.json",
        "keep.txt",
        ".json",
        "a\0.json",
        outside.to_str().unwrap(),
    ] {
        assert!(delete_external_theme(&dir, name).is_err(), "{name:?}");
    }
    assert!(outside.exists() && dir.join("keep.txt").exists());
    delete_external_theme(&dir, "local.JSON")?;
    assert!(!dir.join("local.JSON").exists());
    Ok(())
}

#[test]
fn only_local_json_and_per_file_errors() -> Result<()> {
    let root = tempfile::tempdir()?;
    let dir = root.path();
    for name in [
        "..\\outside.json",
        "../outside.json",
        "C:outside.json",
        "test.txt",
    ] {
        assert!(import(dir, name.into(), "{}".into()).is_err());
    }
    import(dir, "a.json".into(), r#"{"id":"a"}"#.into())?;
    fs::write(dir.join("b.JSON"), "invalid")?;
    let entries = list(dir)?;
    assert_eq!(entries.len(), 2);
    assert!(entries[0].error.is_none() && entries[1].error.is_some());
    Ok(())
}
