import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import type { SnippetInput, SnippetRecord } from "../../lib/ipc";
import { sendToTerminalPane } from "../../lib/terminalBridge";
import { useHostsStore } from "../../stores/hosts";
import { useSnippetsStore } from "../../stores/snippets";

interface SnippetsDrawerProps {
  hostId: string;
  /** Currently focused terminal pane in the active tab (null if none). */
  paneId: string | null;
  onClose?: () => void;
}

interface SnippetFormState {
  title: string;
  command: string;
  groupName: string;
  targetScope: string;
  autoExec: boolean;
  sortOrder: string;
}

const EMPTY_FORM: SnippetFormState = {
  title: "",
  command: "",
  groupName: "通用",
  targetScope: "",
  autoExec: true,
  sortOrder: "0",
};

const inputCls =
  "h-9 w-full px-3 rounded-xl bg-canvas border border-line text-[13px] text-ink placeholder:text-ink-muted focus:border-info outline-none";
const textareaCls =
  "w-full min-h-24 resize-y px-3 py-2.5 rounded-xl bg-canvas border border-line text-[13px] font-mono-ui text-ink placeholder:text-ink-muted focus:border-info outline-none";
const labelCls = "text-[12px] text-ink-muted";

export function SnippetsDrawer({ hostId, paneId, onClose }: SnippetsDrawerProps) {
  const host = useHostsStore((s) => s.hosts.find((h) => h.id === hostId));
  const snippets = useSnippetsStore((s) => s.snippets);
  const loaded = useSnippetsStore((s) => s.loaded);
  const loadError = useSnippetsStore((s) => s.loadError);
  const loadSnippets = useSnippetsStore((s) => s.loadSnippets);
  const saveSnippet = useSnippetsStore((s) => s.saveSnippet);
  const removeSnippet = useSnippetsStore((s) => s.removeSnippet);

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [feedback, setFeedback] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SnippetRecord | null>(null);
  const [form, setForm] = useState<SnippetFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<SnippetRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) void loadSnippets();
  }, [loaded, loadSnippets]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const groups = useMemo(
    () => [...new Set(snippets.map((s) => s.groupName).filter(Boolean))].sort(),
    [snippets],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snippets
      .filter((s) => (groupFilter === "all" ? true : s.groupName === groupFilter))
      .filter((s) => {
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          s.command.toLowerCase().includes(q) ||
          s.groupName.toLowerCase().includes(q) ||
          (s.targetScope ?? "").toLowerCase().includes(q)
        );
      });
  }, [snippets, search, groupFilter]);

  const openAdd = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, sortOrder: String(snippets.length) });
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (snippet: SnippetRecord) => {
    setEditing(snippet);
    setForm({
      title: snippet.title,
      command: snippet.command,
      groupName: snippet.groupName,
      targetScope: snippet.targetScope ?? "",
      autoExec: snippet.autoExec,
      sortOrder: String(snippet.sortOrder),
    });
    setFormError(null);
    setFormOpen(true);
  };

  const submitForm = async () => {
    setFormError(null);
    if (!form.title.trim()) {
      setFormError("请输入片段名称。");
      return;
    }
    if (!form.command.trim()) {
      setFormError("请输入命令。");
      return;
    }
    const parsedOrder = Number.parseInt(form.sortOrder, 10);
    const input: SnippetInput = {
      id: editing?.id ?? null,
      title: form.title.trim(),
      command: form.command.trim(),
      groupName: form.groupName.trim() || "通用",
      targetScope: form.targetScope.trim() || null,
      autoExec: form.autoExec,
      sortOrder: Number.isFinite(parsedOrder) ? parsedOrder : snippets.length,
    };
    setSaving(true);
    try {
      await saveSnippet(input);
      setFormOpen(false);
      setFeedback(editing ? "已更新片段" : "已新建片段");
    } catch (err) {
      setFormError(`保存片段失败 · ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    setDeleting(true);
    try {
      await removeSnippet(deleteTarget.id);
      setDeleteTarget(null);
      setFeedback("已删除片段");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const sendSnippet = (snippet: SnippetRecord) => {
    if (!paneId) {
      setFeedback("请先选择终端窗格。");
      return;
    }
    const payload = snippet.command + (snippet.autoExec ? "\r" : "");
    const ok = sendToTerminalPane(paneId, payload);
    if (!ok) {
      setFeedback("当前窗格尚未就绪。");
      return;
    }
    setFeedback(
      snippet.autoExec
        ? `已发送到终端 · ${snippet.title}`
        : `已粘贴命令，请检查后按回车执行。`,
    );
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-surface">
      <div className="flex items-center h-10 gap-2 px-3 border-b border-line/70 shrink-0">
        <span className="text-[14px] font-semibold text-ink truncate">快捷命令</span>
        <span className="text-[12px] text-ink-muted tnum">{filtered.length}</span>
        <span className="flex-1" />
        <button
          type="button"
          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25"
          onClick={openAdd}
          title="新建片段"
        >
          <Plus size={15} />
          新建片段
        </button>
        {onClose ? (
          <button
            type="button"
            className="inline-flex items-center justify-center h-8 w-8 rounded-xl border border-line text-ink-muted hover:text-ink hover:bg-elevated"
            onClick={onClose}
            title="关闭抽屉"
            aria-label="关闭快捷命令抽屉"
          >
            <X size={15} />
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-2 px-3 py-3 border-b border-line/70 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
          />
          <input
            className="h-9 w-full pl-9 pr-2 rounded-xl bg-canvas border border-line text-[13px] text-ink placeholder:text-ink-muted focus:border-info outline-none"
            aria-label="搜索命令"
            placeholder="搜索命令…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="h-9 max-w-[112px] px-2 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          title="按分组筛选"
        >
          <option value="all">全部分组</option>
          {groups.map((group) => (
            <option key={group} value={group}>
              {group}
            </option>
          ))}
        </select>
      </div>

      {loadError ? (
        <div className="px-4 py-2.5 break-words border-b border-danger/40 bg-danger/10 text-[12px] text-danger">
          加载快捷命令失败 · {loadError}
        </div>
      ) : null}

      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
        {filtered.length === 0 ? (
          <div className="px-2 py-5 text-center text-[13px] text-ink-muted">
            {snippets.length === 0 ? "暂无快捷命令，点击“新建片段”即可添加。" : "没有匹配的快捷命令。"}
          </div>
        ) : null}
        {filtered.map((snippet) => (
          <div
            key={snippet.id}
            className="rounded-2xl border border-line/70 p-3 hover:bg-elevated"
          >
            <div className="flex items-start gap-1">
              <button
                type="button"
                className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
                onClick={() => sendSnippet(snippet)}
                aria-label={`发送到终端 · ${snippet.title}（${snippet.autoExec ? "自动执行" : "仅粘贴"}）`}
                title={
                  snippet.autoExec
                    ? `发送到终端并自动回车 · ${snippet.command}`
                    : `发送到终端，仅粘贴 · ${snippet.command}`
                }
              >
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="block w-full text-[14px] font-semibold text-ink truncate">{snippet.title}</span>
                  <span className="max-w-full truncate text-[12px] px-2 py-0.5 rounded-full border border-line text-ink-muted">
                    {snippet.groupName}
                  </span>
                  <span
                    className={`max-w-full truncate text-[12px] px-2 py-0.5 rounded-full border ${
                      snippet.autoExec
                        ? "border-info/40 text-info"
                        : "border-warn/40 text-warn"
                    }`}
                    title={
                      snippet.autoExec
                        ? "发送后自动按回车执行"
                        : "仅粘贴，检查后按回车执行"
                    }
                  >
                    {snippet.autoExec ? "自动执行" : "仅粘贴"}
                  </span>
                </div>
                <code
                  className="block mt-2 text-[13px] font-mono-ui text-ink break-all line-clamp-2"
                  title={snippet.command}
                >
                  {snippet.command}
                </code>
                {snippet.targetScope ? (
                  <span className="block text-[12px] text-ink-muted truncate mt-1">
                    适用范围 {snippet.targetScope}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated shrink-0"
                title="编辑片段"
                aria-label={`编辑片段 ${snippet.title}`}
                onClick={() => openEdit(snippet)}
              >
                <Pencil size={15} />
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-danger hover:bg-elevated shrink-0"
                title="删除片段"
                aria-label={`删除片段 ${snippet.title}`}
                onClick={() => {
                  setDeleteError(null);
                  setDeleteTarget(snippet);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {feedback ? (
        <div className="px-4 py-2.5 border-t border-line/70 text-[12px] text-info truncate shrink-0">
          {feedback}
        </div>
      ) : (
        <div className="px-4 py-2.5 border-t border-line/70 text-[12px] text-ink-muted truncate shrink-0">
          点击片段发送到终端 · {host?.name ?? hostId}
        </div>
      )}

      <DialogShell
        open={formOpen}
        title={editing ? "编辑片段" : "新建片段"}
        subtitle="命令将发送到当前终端标签页中选定的窗格。"
        onClose={() => setFormOpen(false)}
        widthClass="w-[min(94vw,560px)]"
        footer={
          <>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated"
              onClick={() => setFormOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-40"
              disabled={saving}
              onClick={() => void submitForm()}
            >
              {saving ? "正在保存…" : "保存片段"}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className={labelCls}>片段名称</span>
            <input
              autoFocus
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="例如 查看 nginx 错误日志"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>命令</span>
            <textarea
              className={textareaCls}
              value={form.command}
              onChange={(e) => setForm((prev) => ({ ...prev, command: e.target.value }))}
              placeholder="journalctl -u nginx -n 100 --no-pager"
              spellCheck={false}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className={labelCls}>分组</span>
              <input
                className={inputCls}
                value={form.groupName}
                onChange={(e) => setForm((prev) => ({ ...prev, groupName: e.target.value }))}
                placeholder="通用"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>排序值</span>
              <input
                className={inputCls}
                inputMode="numeric"
                value={form.sortOrder}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    sortOrder: e.target.value.replace(/[^0-9-]/g, ""),
                  }))
                }
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>适用范围（可选）</span>
            <input
              className={inputCls}
              value={form.targetScope}
              onChange={(e) => setForm((prev) => ({ ...prev, targetScope: e.target.value }))}
              placeholder="留空表示全局，也可填写主机 ID 或分组名称"
            />
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[var(--accent-info)]"
              checked={form.autoExec}
              onChange={(e) => setForm((prev) => ({ ...prev, autoExec: e.target.checked }))}
            />
            自动执行（发送后按回车）
            <span className="text-[12px] text-ink-muted">
              取消勾选则仅粘贴，便于执行前检查。
            </span>
          </label>
          {formError ? (
            <p className="px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
              {formError}
            </p>
          ) : null}
        </div>
      </DialogShell>

      <DialogShell
        open={deleteTarget !== null}
        title="删除片段"
        onClose={() => setDeleteTarget(null)}
        widthClass="w-[min(92vw,420px)]"
        footer={
          <>
            <button
              type="button"
              autoFocus
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-danger/60 bg-danger/15 text-[13px] text-danger hover:bg-danger/25 disabled:opacity-40"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "正在删除…" : "删除片段"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ink leading-relaxed break-words">
          确定要删除片段 <span className="font-medium">{deleteTarget?.title}</span> 吗？此操作无法撤销。
        </p>
        {deleteError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            删除片段失败 · {deleteError}
          </p>
        ) : null}
      </DialogShell>
    </div>
  );
}
