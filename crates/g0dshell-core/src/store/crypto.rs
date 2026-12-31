use anyhow::{Result, bail};
use zeroize::Zeroizing;

// DPAPI's default scope binds each blob to the signed-in Windows account.
// Bind it to the record ID as well, preventing cross-row blob substitution.
#[cfg(windows)]
fn transform(id: &str, bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    use std::{ptr, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    use zeroize::Zeroize;

    fn blob(bytes: &[u8]) -> Result<CRYPT_INTEGER_BLOB> {
        Ok(CRYPT_INTEGER_BLOB {
            cbData: bytes.len().try_into()?,
            pbData: bytes.as_ptr().cast_mut(),
        })
    }
    let input = blob(bytes)?;
    let entropy = blob(id.as_bytes())?;
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: input and entropy remain live for the entire synchronous call.
    // DPAPI supplies a LocalAlloc buffer on success, released exactly once below.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                ptr::null(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            bail!(
                "Windows credential protection failed: {}",
                std::io::Error::last_os_error()
            )
        }
        let mut result = Vec::new();
        if !out.pbData.is_null() {
            let buffer = slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
            result.extend_from_slice(buffer);
            buffer.zeroize();
            LocalFree(out.pbData.cast());
        }
        Ok(result)
    }
}

#[cfg(not(windows))]
fn transform(_: &str, _: &[u8], _: bool) -> Result<Vec<u8>> {
    bail!("Credential storage requires Windows DPAPI")
}

pub fn encrypt(id: &str, text: &str) -> Result<Vec<u8>> {
    transform(id, text.as_bytes(), true)
}

pub fn decrypt(id: &str, encrypted: &[u8]) -> Result<Zeroizing<String>> {
    Ok(Zeroizing::new(String::from_utf8(transform(
        id, encrypted, false,
    )?)?))
}

#[test]
#[cfg(windows)]
fn dpapi_roundtrip() {
    let bytes = encrypt("a", "test-密码").unwrap();
    assert_ne!(bytes, "test-密码".as_bytes());
    assert_eq!(&*decrypt("a", &bytes).unwrap(), "test-密码");
    assert!(decrypt("b", &bytes).is_err());
}
