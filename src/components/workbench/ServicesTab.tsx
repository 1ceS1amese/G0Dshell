import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search, Terminal } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import {
  wbListServices,
  wbServiceAction,
  type ServiceAction,
  type ServiceItem,
  type ServiceListResult,
} from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";
import { LogStreamPanel } from "./LogStreamPanel";

interface ServicesTabProps {
  hostId: string;
  visible: boolean;
  useSudo: boolean;
}

type StatusFilter = "all" | "active" | "failed" | "inactive";

function statusDotClass(activeState: string): string {
  if (activeState === "active") return "bg-ok";
  if (activeState === "failed") return "bg-danger";
  if (
    activeState === "activating" ||
    activeState === "deactivating" ||
    activeState === "reloading"
  ) {
    return "bg-warn";
  }
  return "bg-ink-muted/40";
}

function matchesFilter(item: ServiceItem, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "active") return item.activeState === "active";
  if (filter === "failed") return item.activeState === "failed";
  return item.activeState === "inactive" || item.activeState === "dead";
}

const serviceStates: Record<string, string> = {
  active: "已激活", inactive: "未激活", failed: "失败", running: "运行中",
  exited: "已退出", dead: "已停止", activating: "正在激活", deactivating: "正在停用",
  reloading: "正在重新加载", reload: "正在重新加载", "auto-restart": "自动重启中",
  start: "启动中", "start-pre": "启动前准备", "start-post": "启动后处理",
  stop: "停止中", "stop-post": "停止后处理", "stop-sigterm": "等待终止",
  "stop-sigkill": "强制结束中", "dead-before-auto-restart": "等待自动重启",
};

function serviceState(value: string) {
  return serviceStates[value] ?? value;
}

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-3 py-2.5 text-[12px] font-medium text-ink-muted whitespace-nowrap";
const td = "px-3 py-2.5 border-b border-line/60 text-[13px] whitespace-nowrap";

const actionLabel: Record<ServiceAction, string> = {
  start: "启动",
  stop: "停止",
  restart: "重启",
  reload: "重新加载",
};

export function ServicesTab({ hostId, visible, useSudo }: ServicesTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [result, setResult] = useState<ServiceListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    item: ServiceItem;
    action: ServiceAction;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);

  const refresh = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await wbListServices(hostId);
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
    return list.filter((item) => {
      if (!matchesFilter(item, statusFilter)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.activeState.toLowerCase().includes(q) ||
        serviceState(item.activeState).includes(q) ||
        serviceState(item.subState).includes(q) ||
        item.subState.toLowerCase().includes(q)
      );
    });
  }, [result, query, statusFilter]);

  const unavailable = result ? !result.available : false;

  const runAction = async () => {
    if (!confirmTarget) return;
    setActing(true);
    setActionError(null);
    try {
      await wbServiceAction(hostId, confirmTarget.item.name, confirmTarget.action, useSudo);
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
            aria-label="搜索服务名称或描述"
            placeholder="搜索服务名称或描述…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="h-9 px-3 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="按服务状态筛选"
        >
          <option value="all">全部状态</option>
          <option value="active">已激活</option>
          <option value="failed">失败</option>
          <option value="inactive">未激活</option>
        </select>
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
          {items.length} / {result?.items.length ?? 0} 个服务
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-ink-muted tnum">
          {result ? `采集时间 ${new Date(result.collectedAt).toTimeString().slice(0, 8)}` : "—"}
        </span>
      </div>

      {result?.warning ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-warn/40 bg-warn/10 text-[13px] text-warn flex items-start gap-1.5">
          <span className="shrink-0">!</span>
          <span>{result.warning.replace("systemd is unavailable", "此主机不支持 systemd。").replace("Service changes may require sudo", "更改服务状态可能需要 sudo 权限。")}</span>
        </div>
      ) : null}
      {error ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          获取服务列表失败 · {error}
        </div>
      ) : null}
      {actionError && !confirmTarget ? (
        <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          服务操作失败 · {actionError}
        </div>
      ) : null}

      <div
        className="flex-1 min-h-36 overflow-auto rounded-2xl border border-line/70 bg-surface"
        tabIndex={0}
        role="region"
        aria-label="服务列表"
      >
        <table className="w-full min-w-[880px] table-fixed border-separate border-spacing-0 text-left">
          <colgroup>
            <col />
            <col className="w-[106px]" />
            <col className="w-[130px]" />
            <col className="w-[220px]" />
            <col className="w-[264px]" />
          </colgroup>
          <thead>
            <tr>
              <th className={th}>服务名称</th>
              <th className={th}>状态</th>
              <th className={th}>子状态</th>
              <th className={th}>描述</th>
              <th className={`${th} right-0 text-right`}>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isLogged = selectedUnit === item.name;
              return (
                <tr key={item.name} className="group hover:bg-elevated">
                  <td className={`${td} font-mono-ui`}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass(item.activeState)}`}
                        title={serviceState(item.activeState)}
                      />
                      <span className="truncate text-ink" title={item.name}>{item.name}</span>
                    </span>
                  </td>
                  <td className={`${td} text-ink-muted truncate`} title={serviceState(item.activeState)}>
                    {serviceState(item.activeState)}
                  </td>
                  <td className={`${td} text-ink-muted truncate`} title={serviceState(item.subState)}>
                    {serviceState(item.subState)}
                  </td>
                  <td className={`${td} text-ink-muted`}>
                    <span className="block max-w-[200px] truncate" title={item.description}>
                      {item.description}
                    </span>
                  </td>
                  <td className={`${td} sticky right-0 bg-surface text-right group-hover:bg-elevated`}>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        className="h-8 px-2.5 py-1 rounded-xl border border-line text-[13px] text-ok hover:bg-ok/10 disabled:opacity-40"
                        disabled={unavailable || item.activeState === "active"}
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
                        disabled={unavailable || item.activeState === "inactive"}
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
                        disabled={unavailable}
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
                          isLogged
                            ? "border-info/60 bg-info/15 text-info"
                            : "border-line text-ink-muted hover:text-ink hover:bg-canvas"
                        } disabled:opacity-40`}
                        disabled={unavailable}
                        title="查看实时服务日志"
                        onClick={() => setSelectedUnit(isLogged ? null : item.name)}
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
            {unavailable
              ? "此主机无法列出系统服务。"
              : result
                ? "没有符合筛选条件的服务。"
                : "正在加载系统服务…"}
          </div>
        ) : null}
      </div>

      {selectedUnit ? (
        <div className="h-[42%] min-h-[200px] shrink-0 overflow-hidden rounded-2xl border border-line/70">
          <LogStreamPanel
            key={selectedUnit}
            hostId={hostId}
            visible={visible}
            useSudo={useSudo}
            mode="journal"
            unit={selectedUnit}
            title={`服务日志 · ${selectedUnit}`}
            onClose={() => setSelectedUnit(null)}
          />
        </div>
      ) : null}

      <DialogShell
        open={confirmTarget !== null}
        title={
          confirmTarget
            ? `${actionLabel[confirmTarget.action]} ${confirmTarget.item.name}`
            : "服务操作"
        }
        subtitle={confirmTarget?.item.description}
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
          确定要{confirmTarget ? actionLabel[confirmTarget.action] : ""}服务{" "}
          <span className="font-mono-ui">{confirmTarget?.item.name}</span> 吗？
          {useSudo ? " 将使用 sudo -n 执行。" : ""}
        </p>
        {actionError ? (
          <p className="mt-2 px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            服务操作失败 · {actionError}
          </p>
        ) : null}
      </DialogShell>
    </div>
  );
}
