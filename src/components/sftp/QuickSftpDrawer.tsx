import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Download,
  FileText,
  Folder,
  RefreshCw,
  Upload,
} from "lucide-react";
import {
  decodeBase64ToBytes,
  encodeBase64Bytes,
  sftpDownloadBytes,
  sftpListDir,
  sftpUploadBytes,
  type SftpDirListing,
  type SftpEntry,
} from "../../lib/ipc";
import { formatBytes } from "../../lib/format";
import {
  formatModeOctal,
  joinRemotePath,
  normalizeRemotePath,
  parentRemotePath,
} from "../../lib/remotePath";
import { RemoteEditorModal, sftpErrorText } from "./RemoteEditorModal";

interface QuickSftpDrawerProps {
  hostId: string;
}

const MAX_INLINE = 2 * 1024 * 1024;

/** Compact collapsible SFTP tree docked to the right side of a terminal. */
export function QuickSftpDrawer({ hostId }: QuickSftpDrawerProps) {
  const [cwd, setCwd] = useState("/");
  const [listing, setListing] = useState<SftpDirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editorPath, setEditorPath] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = useCallback(
    async (path: string, showSpinner = true) => {
      const target = normalizeRemotePath(path);
      if (showSpinner) setLoading(true);
      try {
        const res = await sftpListDir(hostId, target);
        setListing(res);
        setCwd(res.path);
        setError(null);
      } catch (err) {
        setError(`读取目录失败 · ${sftpErrorText(err)}`);
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [hostId],
  );

  useEffect(() => {
    void loadDir("/", true);
  }, [loadDir]);

  const entries = useMemo(() => {
    const list = listing?.entries ?? [];
    return [...list].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [listing]);

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of files) {
        const buf = await file.arrayBuffer();
        const remote = joinRemotePath(cwd, file.name);
        await sftpUploadBytes(hostId, remote, encodeBase64Bytes(new Uint8Array(buf)));
      }
      await loadDir(cwd, false);
    } catch (err) {
      setError(`上传失败 · ${sftpErrorText(err)}`);
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (entry: SftpEntry) => {
    setError(null);
    setDownloadingPath(entry.path);
    try {
      const b64 = await sftpDownloadBytes(hostId, entry.path);
      const bytes = decodeBase64ToBytes(b64);
      const buffer = new ArrayBuffer(bytes.length);
      new Uint8Array(buffer).set(bytes);
      const blob = new Blob([buffer], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    } catch (err) {
      setError(`下载失败 · ${sftpErrorText(err)}`);
    } finally {
      setDownloadingPath(null);
    }
  };

  const openEntry = (entry: SftpEntry) => {
    if (entry.isDir) {
      void loadDir(entry.path, true);
      return;
    }
    if (entry.size > MAX_INLINE) {
      setError(
        `${entry.name} 的大小为 ${formatBytes(entry.size, 2)}，超过 2 MiB 的在线编辑上限。`,
      );
      return;
    }
    setError(null);
    setEditorPath(entry.path);
  };

  const iconBtn =
    "inline-flex items-center justify-center h-8 w-8 rounded-xl border border-line text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40";

  return (
    <div className="h-full min-h-0 flex flex-col bg-surface">
      <div className="flex items-center gap-2 h-10 px-3 border-b border-line/70 shrink-0">
        <span className="text-[14px] font-semibold text-ink truncate">快速文件</span>
        <span className="flex-1" />
        <button
          type="button"
          className={iconBtn}
          title="返回上级"
          disabled={cwd === "/"}
          onClick={() => void loadDir(parentRemotePath(cwd), true)}
        >
          <ArrowUp size={15} />
        </button>
        <button
          type="button"
          className={iconBtn}
          title="刷新"
          disabled={loading}
          onClick={() => void loadDir(cwd, true)}
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void handleFiles(files);
          }}
        />
        <button
          type="button"
          className={iconBtn}
          title="上传文件到当前目录"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={15} />
        </button>
      </div>

      <div className="px-4 py-2.5 border-b border-line/70 text-[13px] font-mono-ui text-ink-muted truncate shrink-0" title={cwd}>
        {cwd}
      </div>

      {error ? (
        <div className="break-all px-4 py-2.5 border-b border-danger/40 bg-danger/10 text-[12px] text-danger">
          {error}
        </div>
      ) : null}

      <div className="flex-1 min-h-0 overflow-auto py-2">
        {entries.length === 0 && !error ? (
          <div className="px-2 py-4 text-center text-[13px] text-ink-muted">{loading ? "正在读取目录…" : "此目录为空。"}</div>
        ) : null}
        {entries.map((entry) => (
          <div
            key={entry.path}
            className="flex items-center gap-2 px-4 py-2.5 hover:bg-elevated"
          >
            <button
              type="button"
              className="flex items-center gap-2 h-8 min-w-0 flex-1 bg-transparent border-0 p-0 text-left text-[13px] text-ink cursor-pointer hover:text-info"
              onClick={() => openEntry(entry)}
              title={
                entry.isDir
                  ? `打开文件夹 ${entry.name}`
                  : `在线编辑 ${entry.name}（权限 ${formatModeOctal(entry.mode)}）`
              }
            >
              {entry.isDir ? (
                <Folder size={15} className="shrink-0 text-info" />
              ) : (
                <FileText size={15} className="shrink-0 text-ink-muted" />
              )}
              <span className="truncate">{entry.name}</span>
              {!entry.isDir && <span className="ml-auto shrink-0 text-[12px] text-ink-muted tnum">{formatBytes(entry.size)}</span>}
            </button>
            {!entry.isDir ? (
              <button
                type="button"
                className="inline-flex justify-center items-center h-8 w-8 rounded-xl text-ink-muted hover:text-info hover:bg-canvas disabled:opacity-40 shrink-0"
                title={`下载 ${entry.name}`}
                disabled={downloadingPath === entry.path}
                onClick={() => void handleDownload(entry)}
              >
                <Download size={15} />
              </button>
            ) : null}
          </div>
        ))}
      </div>

      <RemoteEditorModal
        open={editorPath !== null}
        hostId={hostId}
        path={editorPath}
        onClose={() => setEditorPath(null)}
        onSaved={() => void loadDir(cwd, false)}
      />
    </div>
  );
}
