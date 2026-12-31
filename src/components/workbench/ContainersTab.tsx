import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search, Terminal } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import {
  wbContainerAction,
  wbListContainers,
  type ContainerAction,
  type ContainerItem,
  type ContainerListResult,
} from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";
import { LogStreamPanel } from "./LogStreamPanel";

interface ContainersTabProps {
  hostId: string;
  visible: boolean;
  useSudo: boolean;
}

function containerDot(state: string): string {
  if (state === "running") return "bg-ok";
  if (state === "paused" || state === "restarting" || state === "created") return "bg-warn";
  if (state === "dead" || state === "removing") return "bg-danger";
  return "bg-ink-muted/40";
}

const containerStates: Record<string, string> = {
  running: "运行中", paused: "已暂停", restarting: "重启中", created: "已创建",
  exited: "已退出", dead: "已失效", removing: "删除中", stopped: "已停止",
  configured: "已配置", initialized: "已初始化", unknown: "未知",
};

function containerState(state: string) {
  return containerStates[state] ?? state;
}

function statusText(status: string) {
  return status
    .replace(/^Up\b/, "已运行").replace(/^Exited\b/, "已退出")
    .replace(/^Restarting\b/, "重启中").replace(/^Created\b/, "已创建")
    .replace(/^Paused\b/, "已暂停").replace(/^Stopped\b/, "已停止")
    .replace(/less than a /i, "不到 1 ").replace(/\bAbout an? /i, "约 1 ")
    .replace(/just now/i, "刚刚")
    .replace(/\bseconds?\b/g, "秒").replace(/\bminutes?\b/g, "分钟")
    .replace(/\bhours?\b/g, "小时").replace(/\bdays?\b/g, "天")
    .replace(/\bweeks?\b/g, "周").replace(/\bmonths?\b/g, "个月")
    .replace(/\byears?\b/g, "年").replace(/ ago\b/, "前")
    .replace("(Paused)", "（已暂停）").replace("(healthy)", "（健康）")
    .replace("(unhealthy)", "（异常）").replace("(health: starting)", "（健康检查启动中）");
}

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-3 py-2.5 text-[12px] font-medium text-ink-muted whitespace-nowrap";
const td = "px-3 py-2.5 border-b border-line/60 text-[13px] whitespace-nowrap";

const actionLabel: Record<ContainerAction, string> = {
  start: "启动",
  stop: "停止",
  restart: "重启",
};

export function ContainersTab({ hostId, visible, useSudo }: ContainersTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [result, setResult] = useState<ContainerListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<{
    runtime: "docker" | "podman";
    id: string;
    name: string;
  } | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    item: ContainerItem;
    action: ContainerAction;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);

  const refresh = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await wbListContainers(hostId, useSudo);
        setResult(res);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [hostId, useSudo],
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
    if (!q) return list;
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.image.toLowerCase().includes(q) ||
        item.state.toLowerCase().includes(q) ||
        containerState(item.state).includes(q) ||
        statusText(item.status).includes(q) ||
        item.status.toLowerCase().includes(q) ||
        item.ports.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q),
    );
  }, [result, query]);

  const runtime = result?.runtime ?? null;

  const runAction = async () => {
    if (!confirmTarget || !runtime) return;
    setActing(true);
    setActionError(null);
    try {
      await wbContainerAction(
        hostId,
        runtime,
        confirmTarget.item.id,
        confirmTarget.action,
        useSudo,
      );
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
            className="h-9 w-52 max-w-full pl-9 pr-3 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
            aria-label="搜索名称、镜像或状态"
            placeholder="搜索名称、镜像或状态…"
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
        {runtime ? (
          <span className="text-[12px] px-1.5 py-px rounded-xl border border-info/40 text-info bg-info/5">
            {runtime === "docker" ? "Docker" : "Podman"}
          </span>
        ) : null}
        <span className="text-[12px] text-ink-muted tnum">
          {items.length} / {result?.items.length ?? 0} 个容器
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-ink-muted tnum">
          {result ? `采集时间 ${new Date(result.collectedAt).toTimeString().slice(0, 8)}` : "—"}
        </span>
      </div>

      {result?.warning ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-warn/40 bg-warn/10 text-[13px] text-warn">
          提示 · {result.warning.replace("Docker and Podman are unavailable", "Docker 和 Podman 均不可用。")}
        </div>
      ) : null}
      {error ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          获取容器列表失败 · {error}
        </div>
      ) : null}
      {actionError && !confirmTarget ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          容器操作失败 · {actionError}
        </div>
      ) : null}

      <div
        className="flex-1 min-h-36 overflow-auto rounded-2xl border border-line/70 bg-surface"
        tabIndex={0}
        role="region"
        aria-label="容器列表"
      >
        <table className="w-full min-w-[880px] table-fixed border-separate border-spacing-0 text-left">
          <colgroup>
            <col />
            <col className="w-[92px]" />
            <col className="w-[150px]" />
            <col className="w-[160px]" />
            <col className="w-[86px]" />
            <col className="w-[264px]" />
          </colgroup>
          <thead>
            <tr>
              <th className={th}>名称</th>
              <th className={th}>状态</th>
              <th className={th}>运行详情</th>
              <th className={th}>端口</th>
              <th className={th}>运行时</th>
              <th className={`${th} right-0 text-right`}>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isSelected = selected?.id === item.id && selected.runtime === item.runtime;
              return (
                <tr key={`${item.runtime}:${item.id}`} className="group hover:bg-elevated">
                  <td className={`${td} font-mono-ui text-ink`}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${containerDot(item.state)}`}
                        title={containerState(item.state)}
                      />
                      <span className="truncate" title={`${item.name} · ${item.id}`}>{item.name}</span>
                    </span>
                    <span className="mt-0.5 block max-w-[200px] truncate text-[12px] text-ink-muted" title={item.image}>
                      {item.image}
                    </span>
                  </td>
                  <td className={`${td} text-ink-muted truncate`} title={containerState(item.state)}>
                    {containerState(item.state)}
                  </td>
                  <td className={`${td} text-ink-muted truncate`} title={statusText(item.status)}>
                    {statusText(item.status)}
                  </td>
                  <td className={`${td} font-mono-ui text-ink-muted max-w-[160px] truncate tnum`} title={item.ports}>
                    {item.ports || "—"}
                  </td>
                  <td className={`${td} text-ink-muted`}>{item.runtime === "docker" ? "Docker" : "Podman"}</td>
                  <td className={`${td} sticky right-0 bg-surface text-right group-hover:bg-elevated`}>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        className="h-8 px-2.5 py-1 rounded-xl border border-line text-[13px] text-ok hover:bg-ok/10 disabled:opacity-40"
                        disabled={item.state === "running"}
                        onClick={() => {
                          setActionError(null);
                          setConfirmTarget({ item, action: "start" });
                        }}
                      >
                        启动
                      </button>
                      <button
                        type="button"
                        className="h-8 px-2.5 py-1 rounded-xl border border-line text-[13px] text-warn hover:bg-warn/10 disabled:opacity-40"
                        disabled={item.state === "exited" || item.state === "dead"}
                        onClick={() => {
                          setActionError(null);
                          setConfirmTarget({ item, action: "stop" });
                        }}
                      >
                        停止
                      </button>
                      <button
                        type="button"
                        className="h-8 px-2.5 py-1 rounded-xl border border-line text-[13px] text-info hover:bg-info/10 disabled:opacity-40"
                        onClick={() => {
                          setActionError(null);
                          setConfirmTarget({ item, action: "restart" });
                        }}
                      >
                        重启
                      </button>
                      <button
                        type="button"
                        className={`inline-flex items-center gap-1 h-8 px-2.5 py-1 rounded-xl border text-[12px] ${
                          isSelected
                            ? "border-info/60 bg-info/15 text-info"
                            : "border-line text-ink-muted hover:text-ink hover:bg-canvas"
                        }`}
                        title="查看实时容器日志"
                        onClick={() =>
                          setSelected(
                            isSelected
                              ? null
                              : { runtime: item.runtime, id: item.id, name: item.name },
                          )
                        }
                      >
                        <Terminal size={14} />
                        日志
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!error && items.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-ink-muted">
            {result && !runtime
              ? "此主机未检测到 Docker 或 Podman。"
              : result
                ? "没有符合筛选条件的容器。"
                : "正在检测容器运行时…"}
          </div>
        ) : null}
      </div>

      {selected ? (
        <div className="h-[42%] min-h-[200px] shrink-0 overflow-hidden rounded-2xl border border-line/70">
          <LogStreamPanel
            key={`${selected.runtime}:${selected.id}`}
            hostId={hostId}
            visible={visible}
            useSudo={useSudo}
            mode="container"
            runtime={selected.runtime}
            containerId={selected.id}
            title={`容器日志 · ${selected.name}`}
            onClose={() => setSelected(null)}
          />
        </div>
      ) : null}

      <DialogShell
        open={confirmTarget !== null}
        title={
          confirmTarget
            ? `${actionLabel[confirmTarget.action]}容器 ${confirmTarget.item.name}`
            : "容器操作"
        }
        subtitle={confirmTarget?.item.image}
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
              className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-50"
              onClick={() => void runAction()}
              disabled={acting}
            >
              {acting
                ? "正在执行…"
                : confirmTarget
                  ? `确认${actionLabel[confirmTarget.action]}`
                  : "确认"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ink leading-relaxed break-words">
          确定要{confirmTarget ? actionLabel[confirmTarget.action] : ""}容器{" "}
          <span className="font-mono-ui">{confirmTarget?.item.name}</span> (
          <span className="font-mono-ui text-[13px]">{confirmTarget?.item.id}</span>) 吗？
          {useSudo ? " 将使用 sudo -n 执行。" : ""}
        </p>
        {actionError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            容器操作失败 · {actionError}
          </p>
        ) : null}
      </DialogShell>
    </div>
  );
}
