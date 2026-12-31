import { useEffect, useState } from "react";
import { DialogShell } from "../common/DialogShell";
import {
  sftpReadTextFile,
  sftpWriteTextFile,
  type RemoteTextFile,
} from "../../lib/ipc";
import { formatBytes } from "../../lib/format";
import { formatModeOctal } from "../../lib/remotePath";

/** Translate known SFTP diagnostics while keeping remote paths and server details intact. */
export function sftpErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace("SFTP subsystem unavailable", "SFTP 子系统不可用")
    .replace("SFTP subsystem timed out", "SFTP 子系统响应超时")
    .replace("Invalid remote file name", "远程文件名无效")
    .replace("Editor requires UTF-8 text", "在线编辑仅支持 UTF-8 文本")
    .replace(/Binary (file|content) cannot be edited/, "无法在线编辑二进制内容")
    .replace("Missing file permissions", "无法获取文件权限")
    .replace("Missing file size", "无法获取文件大小")
    .replace("Invalid POSIX mode", "文件权限无效")
    .replace("Remote permissions changed. Reopen the file.", "远程文件权限已更改，请重新打开文件。")
    .replace("Upload exceeds 16 MiB", "上传文件超过 16 MiB，请在文件管理中按路径上传。")
    .replace(/File exceeds the (\d+) MiB limit/, "文件大小超过 $1 MiB 的限制")
    .replace("Expected a file", "请选择文件")
    .replace("Permission denied", "权限不足")
    .replace("No such file or directory", "文件或目录不存在");
}

interface RemoteEditorModalProps {
  open: boolean;
  hostId: string;
  path: string | null;
  onClose: () => void;
  onSaved?: () => void;
}

/**
 * Safe inline remote text editor (<= 2 MiB) preserving original line ending
 * (LF/CRLF) and POSIX permission bits on save.
 */
export function RemoteEditorModal({
  open,
  hostId,
  path,
  onClose,
  onSaved,
}: RemoteEditorModalProps) {
  const [file, setFile] = useState<RemoteTextFile | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !path) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaveError(null);
    setSavedNotice(null);
    setFile(null);
    setDraft("");
    sftpReadTextFile(hostId, path)
      .then((result) => {
        if (cancelled) return;
        setFile(result);
        setDraft(result.content);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(sftpErrorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, hostId, path]);

  const dirty = file !== null && draft !== file.content;

  const handleSave = async () => {
    if (!file || !path) return;
    setSaving(true);
    setSaveError(null);
    setSavedNotice(null);
    try {
      await sftpWriteTextFile(hostId, path, draft, file.lineEnding, file.mode);
      const sizeBytes = new TextEncoder().encode(draft).length;
      setFile({ ...file, content: draft, sizeBytes });
      setSavedNotice("已保存，原换行符和权限已保留。");
      onSaved?.();
    } catch (err) {
      setSaveError(sftpErrorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={open}
      title="在线编辑远程文件"
      subtitle={path ?? ""}
      onClose={onClose}
      widthClass="w-[min(96vw,980px)]"
      dismissOnBackdrop={false}
      footer={
        <>
          <div className="flex-1 text-[13px] min-w-0">
            {savedNotice && !dirty ? (
              <span className="text-ok">{savedNotice}</span>
            ) : dirty ? (
              <span className="text-warn">● 有未保存的更改</span>
            ) : file ? (
              <span className="text-ink-muted">未修改</span>
            ) : null}
          </div>
          <button
            type="button"
            className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
            onClick={onClose}
            disabled={saving}
          >
            关闭
          </button>
          <button
            type="button"
            className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-40"
            onClick={() => void handleSave()}
            disabled={!file || !dirty || saving}
          >
            {saving ? "正在保存…" : "保存"}
          </button>
        </>
      }
    >
      {loading ? (
        <div className="py-10 text-center text-[13px] text-ink-muted">正在读取文件…</div>
      ) : error ? (
        <div className="flex flex-col gap-2">
          <div className="px-3 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            读取文件失败 · {error}
          </div>
          <p className="text-[13px] text-ink-muted leading-relaxed">
            在线编辑仅支持不超过 2 MiB 的 UTF-8 文本文件。较大的文件可通过 SFTP 下载，或在终端中编辑。
          </p>
        </div>
      ) : file ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2 flex-wrap text-[12px]">
            <span className="px-2.5 py-1 rounded-full border border-line text-ink-muted tnum">
              大小 {formatBytes(file.sizeBytes, 1)}
            </span>
            <span className="px-2.5 py-1 rounded-full border border-line text-ink-muted">
              编码 UTF-8
            </span>
            <span
              className={`px-2.5 py-1 rounded-full border tnum ${
                file.lineEnding === "crlf"
                  ? "border-warn/40 text-warn"
                  : "border-info/40 text-info"
              }`}
              title="保存时保留原换行符"
            >
              换行符 {file.lineEnding === "crlf" ? "CRLF" : "LF"}
            </span>
            <span
              className="px-2.5 py-1 rounded-full border border-line text-ink-muted font-mono-ui tnum"
              title="保存时保留原 POSIX 权限"
            >
              权限 {formatModeOctal(file.mode)}
            </span>
            <span className="flex-1" />
            {dirty ? <span className="text-warn">已修改</span> : null}
          </div>
          <textarea
            aria-label="文件内容"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            className="w-full h-[56vh] resize-none rounded-xl bg-canvas border border-line p-4 font-mono-ui text-[13px] leading-relaxed text-ink outline-none focus:border-info"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSavedNotice(null);
            }}
          />
          {saveError ? (
            <p className="px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
              保存失败 · {saveError}
            </p>
          ) : null}
        </div>
      ) : null}
    </DialogShell>
  );
}
