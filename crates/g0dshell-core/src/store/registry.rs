//! Narrow, current-user REG_SZ access shared by Windows front ends.
use anyhow::{Result, ensure};
use std::{
    ffi::{OsStr, OsString},
    os::windows::ffi::{OsStrExt, OsStringExt},
    ptr,
};
use windows_sys::Win32::{
    Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS},
    System::Registry::{
        HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
    },
};

fn wide(s: &OsStr) -> Result<Vec<u16>> {
    let mut words: Vec<_> = s.encode_wide().collect();
    ensure!(!words.contains(&0), "Unexpected NUL in registry string");
    words.push(0);
    Ok(words)
}

fn check(code: u32) -> Result<()> {
    if code != ERROR_SUCCESS {
        return Err(std::io::Error::from_raw_os_error(code as i32).into());
    }
    Ok(())
}

pub fn read_user_string(key: &str, name: &str) -> Result<Option<OsString>> {
    let key = wide(key.as_ref())?;
    let name = wide(name.as_ref())?;
    let mut size = 0;
    // SAFETY: the key and value name are terminated and live for both calls.
    // First query the byte count, then provide that many writable bytes.
    unsafe {
        let code = RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut size,
        );
        if code == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        check(code)?;
        let mut data = vec![0u16; size as usize / 2 + 1];
        size = (data.len() * 2).try_into()?;
        check(RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            data.as_mut_ptr().cast(),
            &mut size,
        ))?;
        let value = &data[..size as usize / 2];
        Ok(Some(OsString::from_wide(
            value.strip_suffix(&[0]).unwrap_or(value),
        )))
    }
}

pub fn write_user_string(key: &str, name: &str, value: Option<&OsStr>) -> Result<()> {
    let key = wide(key.as_ref())?;
    let name = wide(name.as_ref())?;
    if let Some(value) = value {
        let data = wide(value)?;
        // SAFETY: all strings are terminated and the byte count includes the terminator.
        check(unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name.as_ptr(),
                REG_SZ,
                data.as_ptr().cast(),
                (data.len() * 2).try_into()?,
            )
        })
    } else {
        // SAFETY: both terminated strings remain live through the call.
        let code = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) };
        if code == ERROR_FILE_NOT_FOUND {
            Ok(())
        } else {
            check(code)
        }
    }
}
