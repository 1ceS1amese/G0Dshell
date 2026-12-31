use anyhow::Result;

#[cfg(windows)]
use g0dshell_core::store::registry::{read_user_string, write_user_string};
#[cfg(windows)]
use std::{ffi::OsString, path::Path};

#[cfg(windows)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const VALUE: &str = "G0Dshell";

#[cfg(windows)]
fn quoted_command(exe: &Path) -> OsString {
    let mut command = OsString::from("\"");
    command.push(exe);
    command.push("\"");
    command
}

#[cfg(windows)]
pub fn enabled() -> Result<bool> {
    let expected = quoted_command(&std::env::current_exe()?);
    Ok(read_user_string(RUN_KEY, VALUE)?.as_ref() == Some(&expected))
}

#[cfg(windows)]
pub fn set_enabled(enabled: bool) -> Result<bool> {
    let command = quoted_command(&std::env::current_exe()?);
    write_user_string(RUN_KEY, VALUE, enabled.then_some(command.as_os_str()))?;
    Ok(enabled)
}

#[cfg(not(windows))]
pub fn enabled() -> Result<bool> {
    Ok(false)
}

#[cfg(not(windows))]
pub fn set_enabled(enabled: bool) -> Result<bool> {
    anyhow::ensure!(!enabled, "Autostart requires Windows");
    Ok(false)
}

#[cfg(all(test, windows))]
#[test]
fn run_command_quotes_the_entire_executable_path() {
    let path = Path::new(r"C:\Program Files\测试\g0dshell.exe");
    assert_eq!(
        quoted_command(path),
        r#""C:\Program Files\测试\g0dshell.exe""#
    );
}
