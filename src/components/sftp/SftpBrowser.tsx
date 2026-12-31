import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Download,
  File,
  FileText,
  Folder,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import type { Tab } from "../../stores/tabs";
import {
  decodeBase64ToBytes,
  encodeBase64Bytes,
  sftpDelete,
  sftpDownloadBytes,
  sftpListDir,
  sftpMkdir,
  sftpRename,
  sftpUploadBytes,
  sftpUploadFile,
  type SftpDirListing,
  type SftpEntry,
  type TransferProgress,
} from "../../lib/ipc";
import { formatBytes } from "../../lib/format";
import {
  basenameFromLocalPath,
  formatModeOctal,
  formatMtime,
  joinRemotePath,
  normalizeRemotePath,
  parentRemotePath,
  remoteBreadcrumbs,
} from "../../lib/remotePath";
import { RemoteEditorModal, sftpErrorText } from "./RemoteEditorModal";

interface SftpBrowserProps {
  tab: Tab;
}

type SortKey = "name" | "size" | "mode" | "modified";

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-4 py-2.5 text-[12px] font-medium text-ink-muted whitespace-nowrap select-none";
const td = "px-4 py-2.5 border-b border-line/60 text-[13px] whitespace-nowrap";

function sortHeaderLabel(_key: SortKey, label: string) {
  return label;
}

export function SftpBrowser({ tab }: SftpBrowserProps) {
  const hostId = tab.hostId ?? "";

  const [cwd, setCwd] = useState("/");
  const [pathInput, setPathInput] = useState("/");
  const [listing, setListing] = useState<SftpDirListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const [editorPath, setEditorPath] = useState<string | null>(null);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renameTarget, setRenameTarget] = useState<SftpEntry | null>(null);
  const [renameName, setRenameName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SftpEntry | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [transfers, setTransfers] = useState<TransferProgress[]>([]);
  const [localPath, setLocalPath] = useState("");
  const [uploadingPath, setUploadingPath] = useState(false);
  const [dragActive, setDragActive] = useState(false);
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
        setPathInput(res.path);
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

  const navigate = (path: string) => {
    void loadDir(path, true);
  };

  const upsertTransfer = (progress: TransferProgress) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.transferId === progress.transferId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = progress;
        return next;
      }
      return [...prev, progress].slice(-10);
    });
  };

  const entries = useMemo(() => {
    const list = listing?.entries ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q ? list.filter((e) => e.name.toLowerCase().includes(q)) : list;
    const sorted = [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let diff = 0;
      if (sortKey === "name") diff = a.name.localeCompare(b.name);
      else if (sortKey === "size") diff = a.size - b.size;
      else if (sortKey === "mode") diff = a.mode - b.mode;
      else diff = a.modifiedAt - b.modifiedAt;
      return sortDir === "asc" ? diff : -diff;
    });
    return sorted;
  }, [listing, query, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const SortHeader = ({
    label,
    k,
    right,
  }: {
    label: string;
    k: SortKey;
    right?: boolean;
  }) => (
    <th
      className={`${th} ${right ? "text-right" : ""}`}
      aria-sort={sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="inline-flex items-center gap-0.5 bg-transparent border-0 p-0 text-inherit cursor-pointer hover:text-ink"
        title={`按${label}排序`}
        onClick={() => toggleSort(k)}
      >
        {sortHeaderLabel(k, label)}
        {sortKey === k ? (
          sortDir === "asc" ? (
            <ChevronUp size={14} />
          ) : (
            <ChevronDown size={14} />
          )
        ) : null}
      </button>
    </th>
  );

  /* --------------------------- uploads --------------------------- */

  const uploadSingleLocalFile = async (file: File) => {
    const transferId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const remotePath = joinRemotePath(cwd, file.name);
    const base: TransferProgress = {
      transferId,
      hostId,
      direction: "upload",
      remotePath,
      localName: file.name,
      transferredBytes: 0,
      totalBytes: file.size,
      done: false,
      error: null,
    };
    upsertTransfer(base);
    try {
      const buf = await file.arrayBuffer();
      const b64 = encodeBase64Bytes(new Uint8Array(buf));
      await sftpUploadBytes(hostId, remotePath, b64);
      upsertTransfer({ ...base, transferredBytes: file.size, done: true });
    } catch (err) {
      upsertTransfer({
        ...base,
        done: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    for (const file of files) {
      await uploadSingleLocalFile(file);
    }
    await loadDir(cwd, false);
  };

  const handleUploadLocalPath = async () => {
    const lp = localPath.trim();
    if (!lp) return;
    setError(null);
    setUploadingPath(true);
    try {
      const remote = joinRemotePath(cwd, basenameFromLocalPath(lp) || "upload.bin");
      const final = await sftpUploadFile(hostId, lp, remote, upsertTransfer);
      upsertTransfer(final);
      setLocalPath("");
      await loadDir(cwd, false);
    } catch (err) {
      setError(`上传失败 · ${sftpErrorText(err)}`);
    } finally {
      setUploadingPath(false);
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

  /* --------------------------- dialogs --------------------------- */

  const submitNewFolder = async () => {
    const name = newFolderName.trim();
    if (!name) {
      setDialogError("请输入文件夹名称。");
      return;
    }
    if (name.includes("/")) {
      setDialogError("文件夹名称不能包含斜杠 /。");
      return;
    }
    setDialogBusy(true);
    setDialogError(null);
    try {
      await sftpMkdir(hostId, joinRemotePath(cwd, name));
      setNewFolderOpen(false);
      setNewFolderName("");
      await loadDir(cwd, false);
    } catch (err) {
      setDialogError(`新建文件夹失败 · ${sftpErrorText(err)}`);
    } finally {
      setDialogBusy(false);
    }
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const name = renameName.trim();
    if (!name) {
      setDialogError("请输入新名称。");
      return;
    }
    if (name.includes("/")) {
      setDialogError("名称不能包含斜杠 /。");
      return;
    }
    setDialogBusy(true);
    setDialogError(null);
    try {
      const newPath = joinRemotePath(parentRemotePath(renameTarget.path), name);
      await sftpRename(hostId, renameTarget.path, newPath);
      setRenameTarget(null);
      await loadDir(cwd, false);
    } catch (err) {
      setDialogError(`重命名失败 · ${sftpErrorText(err)}`);
    } finally {
      setDialogBusy(false);
    }
  };

  const submitDelete = async () => {
    if (!deleteTarget) return;
    setDialogBusy(true);
    setDialogError(null);
    try {
      await sftpDelete(hostId, deleteTarget.path, deleteTarget.isDir);
      setDeleteTarget(null);
      await loadDir(cwd, false);
    } catch (err) {
      setDialogError(`删除失败 · ${sftpErrorText(err)}`);
    } finally {
      setDialogBusy(false);
    }
  };

  /* --------------------------- drag & drop --------------------------- */

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    }
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) setDragActive(false);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) void handleFiles(files);
  };

  const crumbs = remoteBreadcrumbs(cwd);
  const activeTransfers = transfers.filter((t) => !t.done).length;

  return (
    <div
      className="h-full min-h-0 flex flex-col bg-canvas relative p-5 lg:p-6 gap-5 overflow-auto"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Row 1: breadcrumb + path jump */}
      <div className="flex flex-wrap items-center gap-3 px-5 py-3 rounded-2xl border border-line/70 bg-surface shrink-0">
        <button
          type="button"
          className="inline-flex items-center justify-center h-9 w-9 rounded-xl border border-line text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40"
          title="返回上级"
          disabled={cwd === "/"}
          onClick={() => navigate(parentRemotePath(cwd))}
        >
          <ArrowUp size={16} />
        </button>
        <div role="navigation" aria-label="路径导航" className="flex items-center flex-1 basis-40 gap-0.5 min-w-0 overflow-x-auto text-[13px] font-mono-ui">
          {crumbs.map((crumb, idx) => (
            <span key={crumb.path} className="inline-flex items-center shrink-0">
              {idx > 1 ? <span className="text-ink-muted px-0.5">/</span> : null}
              <button
                type="button"
                className={`h-8 px-2 rounded-xl border-0 bg-transparent cursor-pointer ${
                  idx === crumbs.length - 1
                    ? "text-ink"
                    : "text-ink-muted hover:text-ink hover:bg-elevated"
                }`}
                title={idx === 0 ? "根目录" : crumb.path}
                onClick={() => navigate(crumb.path)}
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </div>
        <form
          className="flex items-center max-w-full gap-2 whitespace-nowrap"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(pathInput.trim() || "/");
          }}
        >
          <input
            className="h-9 w-52 min-w-0 px-3 rounded-xl bg-canvas border border-line text-[13px] font-mono-ui text-ink outline-none focus:border-info"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder="输入远程路径…"
            aria-label="跳转到远程路径"
          />
          <button
            type="submit"
            className="h-9 px-2 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
          >
            跳转
          </button>
        </form>
      </div>

      {/* Row 2: toolbar / upload */}
      <div className="flex items-center gap-3 px-5 py-3 rounded-2xl border border-line/70 bg-surface shrink-0 flex-wrap">
        <button
          type="button"
          className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated disabled:opacity-40"
          onClick={() => void loadDir(cwd, true)}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          刷新
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
          onClick={() => {
            setDialogError(null);
            setNewFolderName("");
            setNewFolderOpen(true);
          }}
        >
          <Plus size={15} />
          新建文件夹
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
          className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={15} />
          上传文件
        </button>
        <div className="relative flex items-center">
          <Search size={15} className="absolute left-3 text-ink-muted pointer-events-none" />
          <input
            className="h-9 w-48 pl-9 pr-2 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
            aria-label="搜索文件或文件夹"
            placeholder="搜索文件或文件夹…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="flex-1" />
        <div className="flex items-center gap-2 max-w-full whitespace-nowrap">
          <input
            className="h-9 min-w-0 w-60 px-3 rounded-xl bg-canvas border border-line text-[13px] font-mono-ui text-ink outline-none focus:border-info"
            value={localPath}
            onChange={(e) => setLocalPath(e.target.value)}
            placeholder="大文件上传 · 输入本地文件路径"
            aria-label="要上传的本地文件路径"
          />
          <button
            type="button"
            className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated disabled:opacity-40"
            onClick={() => void handleUploadLocalPath()}
            disabled={uploadingPath || !localPath.trim()}
            title="按本地路径流式上传大文件"
          >
            <Upload size={15} />
            {uploadingPath ? "正在上传…" : "按路径上传"}
          </button>
        </div>
      </div>

      {dragActive ? (
        <div className="px-3 py-1.5 text-[13px] text-info bg-info/10 border-b border-info/40">
          松开鼠标即可上传文件到 <span className="font-mono-ui">{cwd}</span>
        </div>
      ) : null}

      {error ? (
        <div className="px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger flex items-center gap-2">
          <span className="flex-1 min-w-0 break-all">{error}</span>
          <button
            type="button"
            className="inline-flex items-center justify-center h-8 w-8 rounded-xl hover:bg-danger/10"
            onClick={() => setError(null)}
            aria-label="关闭错误提示"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {/* File table */}
      <div
        className="flex-1 min-h-40 overflow-auto rounded-2xl border border-line/70 bg-surface"
        tabIndex={0}
        role="region"
        aria-label="远程文件列表"
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              <SortHeader label="名称" k="name" />
              <SortHeader label="大小" k="size" right />
              <SortHeader label="权限" k="mode" right />
              <SortHeader label="修改时间" k="modified" />
              <th className={`${th} text-right`}>操作</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.path} className="hover:bg-elevated">
                <td className={`${td} max-w-[420px]`}>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 max-w-full h-8 min-w-0 bg-transparent border-0 p-0 text-inherit cursor-pointer hover:text-info"
                    onClick={() => {
                      if (entry.isDir) navigate(entry.path);
                      else setEditorPath(entry.path);
                    }}
                    title={entry.isDir ? `打开文件夹 ${entry.name}` : `在线编辑 ${entry.name} (≤ 2 MiB)`}
                  >
                    {entry.isDir ? (
                      <Folder size={16} className="shrink-0 text-info" />
                    ) : (
                      <FileText size={16} className="shrink-0 text-ink-muted" />
                    )}
                    <span className="truncate">{entry.name}</span>
                    {entry.isSymlink ? (
                      <span className="text-[12px] px-1 rounded-xl border border-line text-ink-muted shrink-0">
                        符号链接
                      </span>
                    ) : null}
                  </button>
                </td>
                <td className={`${td} text-right tnum`}>
                  {entry.isDir ? <span className="text-ink-muted">—</span> : formatBytes(entry.size, 1)}
                </td>
                <td className={`${td} text-right font-mono-ui tnum`}>
                  {formatModeOctal(entry.mode)}
                </td>
                <td className={`${td} text-ink-muted font-mono-ui tnum`}>
                  {formatMtime(entry.modifiedAt)}
                </td>
                <td className={`${td} text-right`}>
                  <div className="inline-flex items-center gap-1">
                    {!entry.isDir ? (
                      <>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-info hover:bg-canvas"
                          title={`在线编辑 ${entry.name}`}
                          onClick={() => setEditorPath(entry.path)}
                        >
                          <File size={15} />
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-info hover:bg-canvas disabled:opacity-40"
                          title={`下载 ${entry.name}`}
                          disabled={downloadingPath === entry.path}
                          onClick={() => void handleDownload(entry)}
                        >
                          <Download size={15} />
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-ink hover:bg-canvas"
                      title={`重命名 ${entry.name}`}
                      onClick={() => {
                        setDialogError(null);
                        setRenameName(entry.name);
                        setRenameTarget(entry);
                      }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-danger hover:bg-canvas"
                      title={`删除 ${entry.name}`}
                      onClick={() => {
                        setDialogError(null);
                        setDeleteTarget(entry);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!error && entries.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-ink-muted">
            {loading ? "正在读取目录…" : query.trim() ? "未找到匹配的文件或文件夹。" : "此目录为空。"}
          </div>
        ) : null}
      </div>

      {/* Transfer progress queue bar */}
      {transfers.length > 0 ? (
        <div className="shrink-0 rounded-2xl border border-line/70 bg-surface max-h-[180px] overflow-auto">
          <div className="flex items-center gap-2 sticky top-0 bg-surface px-5 py-3 border-b border-line/70 text-[12px] text-ink-muted">
            <span className="text-ink text-[14px] font-semibold">传输任务</span>
            <span className="tnum">
              {activeTransfers} 项进行中 · 共 {transfers.length} 项
            </span>
            <span className="flex-1" />
            <button
              type="button"
              className="h-8 px-2.5 rounded-xl border border-line text-[12px] text-ink-muted hover:text-ink hover:bg-elevated"
              onClick={() => setTransfers((prev) => prev.filter((t) => !t.done))}
            >
              清除已结束任务
            </button>
          </div>
          {transfers.map((t) => {
            const percent =
              t.totalBytes > 0
                ? Math.min(100, (t.transferredBytes / t.totalBytes) * 100)
                : t.done
                  ? 100
                  : 0;
            return (
              <div key={t.transferId} className="px-5 py-2.5 flex flex-col gap-2">
                <div className="flex items-center gap-2 text-[12px]">
                  <span
                    className={`px-1 rounded-xl border shrink-0 ${
                      t.direction === "upload"
                        ? "border-info/40 text-info"
                        : "border-ok/40 text-ok"
                    }`}
                  >
                    {t.direction === "upload" ? "上传" : "下载"}
                  </span>
                  <span className="font-mono-ui text-ink truncate min-w-0 flex-1" title={t.remotePath}>
                    {t.localName} → {t.remotePath}
                  </span>
                  <span className="tnum text-ink-muted shrink-0">
                    {formatBytes(t.transferredBytes, 1)} / {formatBytes(t.totalBytes, 1)}
                  </span>
                  <span className="tnum text-ink-muted shrink-0 w-9 text-right">
                    {percent.toFixed(0)}%
                  </span>
                  {t.done ? (
                    <span className={`shrink-0 ${t.error ? "text-danger" : "text-ok"}`}>
                      {t.error ? "失败" : "已完成"}
                    </span>
                  ) : null}
                </div>
                <div className="h-1 w-full rounded-full bg-canvas overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${percent}%`,
                      backgroundColor: t.error
                        ? "var(--accent-danger)"
                        : t.done
                          ? "var(--accent-ok)"
                          : "var(--accent-info)",
                    }}
                  />
                </div>
                {t.error ? <span className="text-[12px] text-danger">{sftpErrorText(t.error)}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Dialogs */}
      <DialogShell
        open={newFolderOpen}
        title="新建文件夹"
        subtitle={`所在目录 ${cwd}`}
        onClose={() => {
          if (!dialogBusy) setNewFolderOpen(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setNewFolderOpen(false)}
              disabled={dialogBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-50"
              onClick={() => void submitNewFolder()}
              disabled={dialogBusy}
            >
              {dialogBusy ? "正在创建…" : "创建文件夹"}
            </button>
          </>
        }
      >
        <label className="flex flex-col gap-1">
          <span className="text-[13px] text-ink-muted">文件夹名称</span>
          <input
            autoFocus
            className="h-9 w-full px-2 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info font-mono-ui"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="输入文件夹名称…"
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitNewFolder();
            }}
          />
        </label>
        {dialogError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            {dialogError}
          </p>
        ) : null}
      </DialogShell>

      <DialogShell
        open={renameTarget !== null}
        title="重命名"
        subtitle={renameTarget?.path}
        onClose={() => {
          if (!dialogBusy) setRenameTarget(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setRenameTarget(null)}
              disabled={dialogBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-50"
              onClick={() => void submitRename()}
              disabled={dialogBusy}
            >
              {dialogBusy ? "正在重命名…" : "重命名"}
            </button>
          </>
        }
      >
        <label className="flex flex-col gap-1">
          <span className="text-[13px] text-ink-muted">新名称</span>
          <input
            autoFocus
            className="h-9 w-full px-2 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info font-mono-ui"
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitRename();
            }}
          />
        </label>
        {dialogError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            {dialogError}
          </p>
        ) : null}
      </DialogShell>

      <DialogShell
        open={deleteTarget !== null}
        title={deleteTarget?.isDir ? "删除文件夹" : "删除文件"}
        subtitle={deleteTarget?.path}
        dismissOnBackdrop={false}
        onClose={() => {
          if (!dialogBusy) setDeleteTarget(null);
        }}
        footer={
          <>
            <button
              type="button"
              autoFocus
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setDeleteTarget(null)}
              disabled={dialogBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-danger/60 bg-danger/15 text-[13px] text-danger hover:bg-danger/25 disabled:opacity-50"
              onClick={() => void submitDelete()}
              disabled={dialogBusy}
            >
              {dialogBusy ? "正在删除…" : "删除"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ink leading-relaxed break-words">
          确定要永久删除 <span className="font-mono-ui">{deleteTarget?.name}</span>
          {deleteTarget?.isDir ? " 文件夹" : ""} 吗？此操作无法撤销。
        </p>
        {dialogError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            {dialogError}
          </p>
        ) : null}
      </DialogShell>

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
