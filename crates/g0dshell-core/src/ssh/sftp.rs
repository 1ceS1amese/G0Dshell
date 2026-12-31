use super::{Pool, pool::Counter};
use crate::*;
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use russh::ChannelMsg;
use russh_sftp::{
    client::{SftpSession, error::Error, fs::File},
    protocol::{FileAttributes, OpenFlags, StatusCode},
};
use std::{path::Path, sync::Arc, time::Duration};
use tokio::{
    fs,
    io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWrite, AsyncWriteExt},
    sync::OwnedSemaphorePermit,
    time::timeout,
};
use uuid::Uuid;

const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const BYTE_LIMIT: usize = 16 * 1024 * 1024;

struct Session {
    client: SftpSession,
    _counter: Counter,
    _permit: OwnedSemaphorePermit,
}
impl std::ops::Deref for Session {
    type Target = SftpSession;
    fn deref(&self) -> &Self::Target {
        &self.client
    }
}

impl Pool {
    async fn sftp(self: &Arc<Self>, id: &str) -> Result<Session> {
        let slot = self.connected(id).await?;
        let permit = slot.sftp_limit.clone().acquire_owned().await?;
        let mut active = slot.channel().await?;
        let client = timeout(Duration::from_secs(15), async {
            active.channel.request_subsystem(true, "sftp").await?;
            loop {
                match active.channel.wait().await {
                    Some(ChannelMsg::Success) => break,
                    Some(ChannelMsg::Failure | ChannelMsg::Eof | ChannelMsg::Close) | None => {
                        bail!("SFTP subsystem unavailable")
                    }
                    _ => {}
                }
            }
            Ok::<_, anyhow::Error>(SftpSession::new(active.channel.into_stream()).await?)
        })
        .await
        .context("SFTP subsystem timed out")??;
        Ok(Session {
            client,
            _counter: active.counter,
            _permit: permit,
        })
    }

    pub async fn sftp_list_dir(self: &Arc<Self>, id: &str, path: &str) -> Result<SftpDirListing> {
        let s = self.sftp(id).await?;
        let path = s
            .canonicalize(if path.is_empty() || path == "~" {
                "."
            } else {
                path
            })
            .await?;
        let mut entries = vec![];
        for entry in s.read_dir(path.as_str()).await? {
            let name = entry.file_name();
            ensure!(
                !name.is_empty() && !name.contains(['/', '\0']),
                "Invalid remote file name"
            );
            let m = entry.metadata();
            entries.push(SftpEntry {
                name,
                path: entry.path(),
                is_dir: m.is_dir(),
                is_symlink: m.is_symlink(),
                size: m.size.unwrap_or_default(),
                mode: m.permissions.unwrap_or_default() & 0o7777,
                modified_at: u64::from(m.mtime.unwrap_or_default()) * 1000,
            });
        }
        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
        Ok(SftpDirListing {
            host_id: id.into(),
            path,
            entries,
        })
    }
    pub async fn sftp_mkdir(self: &Arc<Self>, id: &str, path: &str) -> Result<()> {
        Ok(self.sftp(id).await?.create_dir(path).await?)
    }
    pub async fn sftp_rename(self: &Arc<Self>, id: &str, old: &str, new: &str) -> Result<()> {
        Ok(self.sftp(id).await?.rename(old, new).await?)
    }
    pub async fn sftp_delete(self: &Arc<Self>, id: &str, path: &str, is_dir: bool) -> Result<()> {
        let s = self.sftp(id).await?;
        if is_dir {
            s.remove_dir(path).await?;
        } else {
            s.remove_file(path).await?;
        }
        Ok(())
    }
    pub async fn sftp_read_text_file(
        self: &Arc<Self>,
        id: &str,
        path: &str,
    ) -> Result<RemoteTextFile> {
        let s = self.sftp(id).await?;
        let (bytes, m) = bounded_read(&s, path, TEXT_LIMIT).await?;
        let size_bytes = bytes.len() as u64;
        let content = String::from_utf8(bytes).context("Editor requires UTF-8 text")?;
        ensure!(!content.contains('\0'), "Binary file cannot be edited");
        let line_ending = if content.contains("\r\n") {
            LineEnding::Crlf
        } else {
            LineEnding::Lf
        };
        Ok(RemoteTextFile {
            path: path.into(),
            size_bytes,
            content,
            line_ending,
            mode: m.permissions.context("Missing file permissions")? & 0o7777,
        })
    }
    pub async fn sftp_write_text_file(
        self: &Arc<Self>,
        id: &str,
        path: &str,
        content: &str,
        ending: LineEnding,
        mode: u32,
    ) -> Result<()> {
        let data = encode_text(content, ending)?;
        ensure!(mode <= 0o7777, "Invalid POSIX mode");
        let s = self.sftp(id).await?;
        let target = target_path(&s, path).await?;
        if let Some(m) = existing(&s, &target).await? {
            check_size(m.size.context("Missing file size")?, TEXT_LIMIT)?;
            ensure!(
                m.permissions.context("Missing file permissions")? & 0o7777 == mode,
                "Remote permissions changed. Reopen the file."
            );
        }
        save_bytes(&s, &target, data.as_bytes(), mode, true).await
    }
    pub async fn sftp_upload_bytes(
        self: &Arc<Self>,
        id: &str,
        path: &str,
        data: &str,
    ) -> Result<()> {
        ensure!(
            data.len() <= BYTE_LIMIT.div_ceil(3) * 4,
            "Upload exceeds 16 MiB"
        );
        let bytes = STANDARD.decode(data)?;
        check_size(bytes.len() as u64, BYTE_LIMIT)?;
        let s = self.sftp(id).await?;
        let target = target_path(&s, path).await?;
        let mode = upload_mode(&s, &target).await?;
        save_bytes(&s, &target, &bytes, mode, false).await
    }
    pub async fn sftp_download_bytes(self: &Arc<Self>, id: &str, path: &str) -> Result<String> {
        let s = self.sftp(id).await?;
        Ok(STANDARD.encode(bounded_read(&s, path, BYTE_LIMIT).await?.0))
    }
}

fn check_size(size: u64, limit: usize) -> Result<()> {
    ensure!(
        size <= limit as u64,
        "File exceeds the {} MiB limit",
        limit / 1024 / 1024
    );
    Ok(())
}
fn encode_text(content: &str, ending: LineEnding) -> Result<String> {
    check_size(content.len() as u64, TEXT_LIMIT)?;
    ensure!(!content.contains('\0'), "Binary content cannot be edited");
    let lf = content.replace("\r\n", "\n");
    let data = if ending == LineEnding::Crlf {
        lf.replace('\n', "\r\n")
    } else {
        lf
    };
    check_size(data.len() as u64, TEXT_LIMIT)?;
    Ok(data)
}
async fn bounded_read(
    s: &SftpSession,
    path: &str,
    limit: usize,
) -> Result<(Vec<u8>, FileAttributes)> {
    let mut f = s.open(path).await?;
    let m = f.metadata().await?;
    check_size(m.size.unwrap_or(0), limit)?;
    let mut bytes = vec![];
    (&mut f)
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .await?;
    f.close().await?;
    check_size(bytes.len() as u64, limit)?;
    Ok((bytes, m))
}
async fn existing(s: &SftpSession, path: &str) -> Result<Option<FileAttributes>> {
    match s.symlink_metadata(path).await {
        Ok(m) => Ok(Some(m)),
        Err(Error::Status(v)) if v.status_code == StatusCode::NoSuchFile => Ok(None),
        Err(e) => Err(e.into()),
    }
}
async fn target_path(s: &SftpSession, path: &str) -> Result<String> {
    ensure!(
        !path.is_empty() && !path.ends_with('/'),
        "Expected a file path"
    );
    if let Some(m) = existing(s, path).await? {
        if m.is_symlink() {
            return Ok(s.canonicalize(path).await?);
        }
        ensure!(!m.is_dir(), "Expected a file");
    }
    Ok(path.into())
}
async fn upload_mode(s: &SftpSession, path: &str) -> Result<u32> {
    Ok(existing(s, path)
        .await?
        .and_then(|m| m.permissions)
        .unwrap_or(0o644)
        & 0o777)
}
fn neighbor(path: &str) -> String {
    let prefix = &path[..path.rfind('/').map_or(0, |i| i + 1)];
    format!("{prefix}.g0dshell-{}", Uuid::new_v4())
}
fn permissions(mode: u32) -> FileAttributes {
    FileAttributes {
        permissions: Some(mode),
        ..FileAttributes::empty()
    }
}
async fn create_temp(s: &SftpSession, path: &str) -> Result<File, Error> {
    s.open_with_flags_and_attributes(
        path,
        OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE,
        permissions(0o600),
    )
    .await
}
async fn commit(s: &SftpSession, mut f: File, temp: &str, path: &str, mode: u32) -> Result<()> {
    f.flush().await?;
    f.set_metadata(permissions(mode)).await?;
    f.sync_all().await?;
    f.close().await?;
    match s.posix_rename(temp, path).await {
        Ok(true) => return Ok(()),
        Ok(false) => {}
        Err(Error::Status(v)) if v.status_code == StatusCode::OpUnsupported => {}
        Err(e) => return Err(e.into()),
    }
    match s.rename(temp, path).await {
        Ok(()) => return Ok(()),
        Err(Error::Status(v))
            if matches!(
                v.status_code,
                StatusCode::Failure | StatusCode::PermissionDenied
            ) && existing(s, path)
                .await?
                .is_some_and(|m| !m.is_dir() && !m.is_symlink()) => {}
        Err(e) => return Err(e.into()),
    }
    // SFTP v3 forbids replacing a name on many servers. Keep the original
    // recoverable until the staged file has its final name.
    let backup = neighbor(path);
    s.rename(path, backup.as_str()).await?;
    if let Err(e) = s.rename(temp, path).await {
        s.rename(backup.as_str(), path)
            .await
            .with_context(|| format!("Replace failed. Recover original from {backup}"))?;
        return Err(e.into());
    }
    s.remove_file(backup.as_str())
        .await
        .with_context(|| format!("Saved. Previous copy remains at {backup}"))?;
    Ok(())
}
async fn save_bytes(
    s: &SftpSession,
    path: &str,
    data: &[u8],
    mode: u32,
    editor: bool,
) -> Result<()> {
    let temp = neighbor(path);
    let mut f = match create_temp(s, &temp).await {
        Ok(f) => f,
        Err(Error::Status(v)) if editor && v.status_code == StatusCode::PermissionDenied => {
            return inplace(s, path, data, mode).await;
        }
        Err(e) => return Err(e.into()),
    };
    let result = async {
        f.write_all(data).await?;
        commit(s, f, &temp, path, mode).await
    }
    .await;
    if result.is_err() {
        let _ = s.remove_file(temp).await;
    }
    result
}

// For a writable file in a read-only directory keep a bounded rollback copy.
// Open without truncation and resize only after all writes are acknowledged.
async fn inplace(s: &SftpSession, path: &str, data: &[u8], mode: u32) -> Result<()> {
    async fn overwrite(f: &mut File, data: &[u8], mode: u32) -> Result<()> {
        f.rewind().await?;
        f.write_all(data).await?;
        f.flush().await?;
        f.set_metadata(FileAttributes {
            size: Some(data.len() as u64),
            ..FileAttributes::empty()
        })
        .await?;
        // A writable file may belong to another user, who alone may chmod it.
        if f.metadata().await?.permissions.map(|v| v & 0o7777) != Some(mode) {
            f.set_metadata(permissions(mode)).await?;
        }
        f.sync_all().await?;
        Ok(())
    }
    let mut f = s
        .open_with_flags(path, OpenFlags::READ | OpenFlags::WRITE)
        .await?;
    let original = f.metadata().await?;
    ensure!(
        original.permissions.map(|v| v & 0o7777) == Some(mode),
        "File mode changed before save"
    );
    let mut old = vec![];
    (&mut f)
        .take(TEXT_LIMIT as u64 + 1)
        .read_to_end(&mut old)
        .await?;
    check_size(old.len() as u64, TEXT_LIMIT)?;
    ensure!(
        original.size == Some(old.len() as u64),
        "File changed during save"
    );
    if let Err(e) = overwrite(&mut f, data, mode).await {
        overwrite(&mut f, &old, mode)
            .await
            .context("In-place save and rollback failed. Check remote contents.")?;
        return Err(e);
    }
    f.close().await?;
    Ok(())
}

impl Pool {
    pub async fn sftp_upload_file(
        self: &Arc<Self>,
        host: &str,
        local: &str,
        remote: &str,
        send: impl Fn(TransferProgress) -> bool,
    ) -> Result<TransferProgress> {
        self.transfer(host, local, remote, TransferDirection::Upload, send)
            .await
    }
    pub async fn sftp_download_file(
        self: &Arc<Self>,
        host: &str,
        remote: &str,
        local: &str,
        send: impl Fn(TransferProgress) -> bool,
    ) -> Result<TransferProgress> {
        self.transfer(host, local, remote, TransferDirection::Download, send)
            .await
    }
    async fn transfer(
        self: &Arc<Self>,
        host: &str,
        local: &str,
        remote: &str,
        direction: TransferDirection,
        send: impl Fn(TransferProgress) -> bool,
    ) -> Result<TransferProgress> {
        let local = Path::new(local);
        let mut progress = TransferProgress {
            transfer_id: Uuid::new_v4().to_string(),
            host_id: host.into(),
            direction,
            remote_path: remote.into(),
            local_name: local
                .file_name()
                .context("Missing local file name")?
                .to_string_lossy()
                .into_owned(),
            transferred_bytes: 0,
            total_bytes: 0,
            done: false,
            error: None,
        };
        let result: Result<()> = async {
            let s = self.sftp(host).await?;
            match direction {
                TransferDirection::Upload => {
                    let mut input = fs::File::open(local).await?;
                    progress.total_bytes = input.metadata().await?.len();
                    let path = target_path(&s, remote).await?;
                    let mode = upload_mode(&s, &path).await?;
                    let temp = neighbor(&path);
                    let mut out = create_temp(&s, &temp).await?;
                    let result = async {
                        pump(&mut input, &mut out, &mut progress, &send).await?;
                        commit(&s, out, &temp, &path, mode).await
                    }
                    .await;
                    if result.is_err() {
                        let _ = s.remove_file(temp).await;
                    }
                    result
                }
                TransferDirection::Download => {
                    let mut input = s.open(remote).await?;
                    progress.total_bytes = input
                        .metadata()
                        .await?
                        .size
                        .context("Missing remote file size")?;
                    let temp = local.with_file_name(format!(".g0dshell-{}", progress.transfer_id));
                    let mut out = fs::File::create_new(&temp).await?;
                    let result = async {
                        pump(&mut input, &mut out, &mut progress, &send).await?;
                        input.close().await?;
                        out.sync_all().await?;
                        drop(out);
                        fs::rename(&temp, local).await?;
                        Ok(())
                    }
                    .await;
                    if result.is_err() {
                        let _ = fs::remove_file(temp).await;
                    }
                    result
                }
            }
        }
        .await;
        progress.done = true;
        progress.error = result.as_ref().err().map(ToString::to_string);
        send(progress.clone());
        result?;
        Ok(progress)
    }
}

async fn pump(
    input: &mut (impl AsyncRead + Unpin),
    out: &mut (impl AsyncWrite + Unpin),
    p: &mut TransferProgress,
    send: &impl Fn(TransferProgress) -> bool,
) -> Result<()> {
    let mut buffer = vec![0; 128 * 1024];
    ensure!(send(p.clone()), "Transfer listener closed");
    loop {
        let n = input.read(&mut buffer).await?;
        if n == 0 {
            break;
        }
        out.write_all(&buffer[..n]).await?;
        p.transferred_bytes += n as u64;
        ensure!(send(p.clone()), "Transfer listener closed");
    }
    out.flush().await?;
    ensure!(
        p.transferred_bytes == p.total_bytes,
        "File size changed during transfer"
    );
    Ok(())
}

#[test]
fn line_endings_and_size_guards() -> Result<()> {
    assert_eq!(encode_text("a\r\nb\n", LineEnding::Crlf)?, "a\r\nb\r\n");
    assert_eq!(encode_text("a\r\nb", LineEnding::Lf)?, "a\nb");
    assert!(encode_text(&"x".repeat(TEXT_LIMIT), LineEnding::Lf).is_ok());
    assert!(encode_text(&"x".repeat(TEXT_LIMIT + 1), LineEnding::Lf).is_err());
    assert!(encode_text(&"\n".repeat(TEXT_LIMIT / 2 + 1), LineEnding::Crlf).is_err());
    assert!(check_size(BYTE_LIMIT as u64 + 1, BYTE_LIMIT).is_err());
    assert!(neighbor("/etc/example").starts_with("/etc/.g0dshell-"));
    Ok(())
}
