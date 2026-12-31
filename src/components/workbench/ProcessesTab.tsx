import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, RefreshCw, Search, X, Zap } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import {
  wbKillProcess,
  wbListProcesses,
  type ProcessItem,
  type ProcessListResult,
} from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";
import { formatBytes } from "../../lib/format";

interface ProcessesTabProps {
  hostId: string;
  visible: boolean;
  useSudo: boolean;
}

type SortKey = "pid" | "user" | "cpuPercent" | "memPercent" | "rssBytes" | "state" | "command";

function compareItems(a: ProcessItem, b: ProcessItem, key: SortKey): number {
  switch (key) {
    case "pid":
    case "cpuPercent":
    case "memPercent":
    case "rssBytes":
      return a[key] - b[key];
    default:
      return String(a[key]).localeCompare(String(b[key]));
  }
}

const processStates: Record<string, string> = {
  R: "运行中", S: "休眠", D: "不可中断", T: "已停止", t: "调试暂停",
  Z: "僵尸进程", I: "空闲", X: "已终止", W: "内存分页",
};

function processState(state: string) {
  const label = processStates[state[0]];
  return label ? `${label} (${state})` : state;
}

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-3 py-2.5 text-[12px] font-medium text-ink-muted whitespace-nowrap select-none";
const td = "px-3 py-2.5 border-b border-line/60 text-[13px] whitespace-nowrap";

export function ProcessesTab({ hostId, visible, useSudo }: ProcessesTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [result, setResult] = useState<ProcessListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("cpuPercent");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [confirmTarget, setConfirmTarget] = useState<{ item: ProcessItem; force: boolean } | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);

  const refresh = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await wbListProcesses(hostId);
        setResult(res);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [hostId],
  );

  useEffect(() => {
    if (!active) return;
    void refresh(true);
    const timer = window.setInterval(() => {
      void refresh(false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  const items = useMemo(() => {
    const list = result?.items ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (item) =>
            item.command.toLowerCase().includes(q) ||
            item.user.toLowerCase().includes(q) ||
            processState(item.state).toLowerCase().includes(q) ||
            String(item.pid).includes(q),
        )
      : list;
    const sorted = [...filtered].sort((a, b) => {
      const diff = compareItems(a, b, sortKey);
      return sortDir === "asc" ? diff : -diff;
    });
    return sorted;
  }, [result, query, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "command" || key === "user" || key === "state" ? "asc" : "desc");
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
        onClick={() => toggleSort(k)}
        title={`按${label}排序`}
      >
        {label}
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

  const runKill = async () => {
    if (!confirmTarget) return;
    setActing(true);
    setActionError(null);
    try {
      await wbKillProcess(hostId, confirmTarget.item.pid, confirmTarget.force, useSudo);
      setConfirmTarget(null);
      await refresh(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-canvas p-5 lg:p-6 gap-5 overflow-auto">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3 rounded-2xl border border-line/70 bg-surface shrink-0">
        <div className="relative flex items-center max-w-full">
          <Search size={15} className="absolute left-3 text-ink-muted pointer-events-none" />
          <input
            className="h-9 w-56 max-w-full pl-9 pr-3 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
            aria-label="搜索进程号、用户或命令"
            placeholder="搜索进程号、用户或命令…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
          onClick={() => void refresh(true)}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          刷新
        </button>
        <span className="text-[12px] text-ink-muted tnum">
          {items.length} / {result?.items.length ?? 0} 个进程
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-ink-muted tnum">
          {result ? `采集时间 ${new Date(result.collectedAt).toTimeString().slice(0, 8)}` : "—"}
        </span>
      </div>

      {result?.warning ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-warn/40 bg-warn/10 text-[13px] text-warn">
          提示 · {result.warning}
        </div>
      ) : null}
      {error ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          获取进程列表失败 · {error}
        </div>
      ) : null}
      {actionError && !confirmTarget ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          进程操作失败 · {actionError}
        </div>
      ) : null}

      <div
        className="flex-1 min-h-36 overflow-auto rounded-2xl border border-line/70 bg-surface"
        tabIndex={0}
        role="region"
        aria-label="进程列表"
      >
        <table className="w-full min-w-[880px] table-fixed border-separate border-spacing-0 text-left">
          <colgroup>
            <col className="w-[80px]" />
            <col className="w-[88px]" />
            <col className="w-[100px]" />
            <col className="w-[88px]" />
            <col className="w-[104px]" />
            <col className="w-[106px]" />
            <col />
            <col className="w-[188px]" />
          </colgroup>
          <thead>
            <tr>
              <SortHeader label="进程号" k="pid" right />
              <SortHeader label="用户" k="user" />
              <SortHeader label="处理器占用" k="cpuPercent" right />
              <SortHeader label="内存占用" k="memPercent" right />
              <SortHeader label="常驻内存" k="rssBytes" right />
              <SortHeader label="状态" k="state" />
              <SortHeader label="命令" k="command" />
              <th className={`${th} right-0 text-right`}>发送信号</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.pid} className="group hover:bg-elevated">
                <td className={`${td} text-right tnum font-mono-ui`}>{item.pid}</td>
                <td className={`${td} text-ink-muted truncate`} title={item.user}>{item.user}</td>
                <td className={`${td} text-right tnum truncate`}>{item.cpuPercent.toFixed(1)}%</td>
                <td className={`${td} text-right tnum truncate`}>{item.memPercent.toFixed(1)}%</td>
                <td className={`${td} text-right tnum truncate`} title={formatBytes(item.rssBytes, 1)}>{formatBytes(item.rssBytes, 1)}</td>
                <td className={`${td} text-ink-muted truncate`} title={processState(item.state)}>
                  {processState(item.state)}
                </td>
                <td className={`${td} font-mono-ui`}>
                  <span className="block max-w-[200px] xl:max-w-[260px] truncate" title={item.command}>
                    {item.command}
                  </span>
                </td>
                <td className={`${td} sticky right-0 bg-surface text-right group-hover:bg-elevated`}>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 h-8 px-2.5 py-1 rounded-xl border border-line text-[12px] text-ink-muted hover:text-warn hover:bg-canvas"
                      title="结束进程 (SIGTERM)"
                      onClick={() => {
                        setActionError(null);
                        setConfirmTarget({ item, force: false });
                      }}
                    >
                      <X size={14} />
                      结束
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 h-8 px-2.5 py-1 rounded-xl border border-danger/40 text-[12px] text-danger hover:bg-danger/10"
                      title="强制结束进程 (SIGKILL)"
                      onClick={() => {
                        setActionError(null);
                        setConfirmTarget({ item, force: true });
                      }}
                    >
                      <Zap size={14} />
                      强制结束
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!error && items.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-ink-muted">
            {result ? "没有符合筛选条件的进程。" : "正在加载进程…"}
          </div>
        ) : null}
      </div>

      <DialogShell
        open={confirmTarget !== null}
        title={confirmTarget?.force ? "强制结束进程 (SIGKILL)" : "结束进程 (SIGTERM)"}
        subtitle={
          confirmTarget
            ? `进程号 ${confirmTarget.item.pid} · ${confirmTarget.item.user} · ${confirmTarget.item.command}`
            : undefined
        }
        onClose={() => {
          if (!acting) setConfirmTarget(null);
        }}
        dismissOnBackdrop={false}
        footer={
          <>
            <button
              type="button"
              autoFocus
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setConfirmTarget(null)}
              disabled={acting}
            >
              取消
            </button>
            <button
              type="button"
              className={`h-9 px-3 rounded-xl border text-[13px] disabled:opacity-50 ${
                confirmTarget?.force
                  ? "border-danger/60 bg-danger/15 text-danger hover:bg-danger/25"
                  : "border-warn/60 bg-warn/15 text-warn hover:bg-warn/25"
              }`}
              onClick={() => void runKill()}
              disabled={acting}
            >
              {acting ? "正在发送…" : confirmTarget?.force ? "发送 SIGKILL" : "发送 SIGTERM"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ink leading-relaxed break-words">
          确定要向该主机上的进程 <span className="font-mono-ui tnum">{confirmTarget?.item.pid}</span> 发送{" "}
          <span className="font-mono-ui text-ink">
            {confirmTarget?.force ? "SIGKILL" : "SIGTERM"}
          </span>{" "}
          信号吗？{confirmTarget?.force ? "进程无法捕获或忽略 SIGKILL 信号。" : ""}
          {useSudo ? " 将使用 sudo -n 执行。" : ""}
        </p>
        {actionError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            进程操作失败 · {actionError}
          </p>
        ) : null}
      </DialogShell>
    </div>
  );
}
