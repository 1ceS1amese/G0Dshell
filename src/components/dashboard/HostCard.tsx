import { useEffect, useState, type ReactNode } from "react";
import {
  Folder,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Power,
  Server,
  Terminal,
  Trash2,
} from "lucide-react";
import type { ConnectionState, HostRecord, TcpProbeResult } from "../../lib/ipc";
import {
  expiryInfo,
  formatBytes,
  formatPercent,
  formatUptimeZh,
  hostPortOf,
  pct,
} from "../../lib/format";
import { useHostMetrics } from "../../stores/metrics";
import { useHostsStore } from "../../stores/hosts";

interface HostCardProps {
  host: HostRecord;
  onEdit: (host: HostRecord) => void;
  onOpenTerminal: (host: HostRecord) => void;
  onOpenHostTab: (host: HostRecord) => void;
  onOpenSftp: (host: HostRecord) => void;
}

const menuItemCls =
  "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-[12.5px] text-left text-ink hover:bg-surface transition-colors";

function statusDotClass(status: ConnectionState["status"] | undefined): string {
  switch (status) {
    case "connected":
      return "bg-ok";
    case "connecting":
    case "verifyingHostKey":
    case "reconnecting":
      return "bg-warn";
    case "error":
      return "bg-danger";
    default:
      return "bg-ink-muted/50";
  }
}

function statusSummary(
  status: ConnectionState["status"] | undefined,
  conn: ConnectionState | undefined,
  probe: TcpProbeResult | undefined,
  hasJumpHost: boolean,
): string {
  switch (status) {
    case "connected":
      return conn?.rttMs !== null && conn?.rttMs !== undefined
        ? `已连接 · 延迟 ${conn.rttMs} ms`
        : "已连接";
    case "connecting":
      return "连接中…";
    case "verifyingHostKey":
      return "正在验证主机密钥…";
    case "reconnecting":
      return "重连中…";
    case "error":
      return "连接失败";
    default: {
      if (hasJumpHost) return "未连接 · 经跳板机";
      if (!probe) return "未连接";
      if (probe.skippedViaJumpHost) return "未连接 · 经跳板机";
      if (!probe.reachable) return "未连接 · TCP 不可达";
      return `未连接 · TCP ${probe.latencyMs ?? "—"} ms`;
    }
  }
}

function MetricCell({
  value,
  sub,
  extra,
  title,
}: {
  value: ReactNode;
  sub: string;
  extra?: ReactNode;
  title?: string;
}) {
  return (
    <div className="flex flex-col justify-between min-h-[56px] min-w-0">
      <div className="min-w-0">
        <div
          className="text-[20px] leading-tight font-semibold text-ink tnum whitespace-nowrap tracking-tight"
          title={title ?? sub}
        >
          {value}
        </div>
        {extra}
      </div>
      <div className="text-[12px] text-ink-muted tnum mt-auto pt-1.5 truncate">{sub}</div>
    </div>
  );
}

export function HostCard({ host, onEdit, onOpenTerminal, onOpenHostTab, onOpenSftp }: HostCardProps) {
  const metrics = useHostMetrics(host.id);
  const conn = useHostsStore((s) => s.connectionStates[host.id]);
  const snapshot = useHostsStore((s) => s.snapshots[host.id]);
  const probe = useHostsStore((s) => s.probes[host.id]);
  const jumpHostName = useHostsStore((s) =>
    host.jumpHostId ? s.hosts.find((h) => h.id === host.jumpHostId)?.name ?? null : null,
  );
  const connect = useHostsStore((s) => s.connect);
  const disconnect = useHostsStore((s) => s.disconnect);
  const removeHost = useHostsStore((s) => s.removeHost);

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!menuOpen) {
      setConfirmDelete(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const online = conn?.status === "connected";
  const status = conn?.status;
  const exp = expiryInfo(host.expiresAt);
  const showExpiryPill = exp !== null && exp.days <= 30;

  const memPct = metrics ? pct(metrics.memUsedBytes, metrics.memTotalBytes) : null;
  const memMeterClass =
    memPct === null || memPct <= 80
      ? "bg-info"
      : memPct > 90
        ? "bg-danger"
        : "bg-warn";
  const memSubText = (() => {
    if (!metrics) return "内存占用";
    const usedText = formatBytes(metrics.memUsedBytes, 1);
    const totalText = formatBytes(metrics.memTotalBytes, 1);
    const [usedNum, usedUnit] = usedText.split(" ");
    const [, totalUnit] = totalText.split(" ");
    if (usedUnit && usedUnit === totalUnit) {
      return `${usedNum} / ${totalText}`;
    }
    const usedCompact =
      usedUnit === "MiB" && Number(usedNum) >= 100
        ? `${Math.round(Number(usedNum))} MiB`
        : usedText;
    return `${usedCompact} / ${totalText}`;
  })();

  const closeMenu = () => setMenuOpen(false);

  return (
    <article className="bg-surface border border-line/70 hover:border-line rounded-2xl p-5 flex flex-col gap-5 min-w-0 transition-colors">
      {/* 顶部信息区 */}
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-info/12 text-info flex items-center justify-center shrink-0">
          <Server size={18} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              className="text-[16px] font-semibold text-ink truncate hover:text-info bg-transparent border-0 p-0 cursor-pointer text-left transition-colors"
              onClick={() => onOpenHostTab(host)}
              title={`进入工作台 · ${host.name}`}
            >
              {host.name}
            </button>
            {showExpiryPill && exp ? (
              <span
                className={[
                  "text-[11.5px] px-2 py-0.5 rounded-full border tnum shrink-0",
                  exp.level === "expired" || exp.level === "danger"
                    ? "border-danger/50 text-danger bg-danger/10"
                    : "border-warn/50 text-warn bg-warn/10",
                ].join(" ")}
                title={host.expiresAt ? `到期日期：${host.expiresAt}` : undefined}
              >
                {exp.label}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex items-center gap-2 min-w-0 text-[12.5px] text-ink-muted">
            <span className="truncate" title={hostPortOf(host)}>
              {host.username} · {host.host}
            </span>
            {host.jumpHostId ? (
              <span
                className="shrink-0 px-1.5 py-px rounded-md border border-info/30 bg-info/10 text-info text-[11.5px]"
                title={jumpHostName ? `经跳板机 · ${jumpHostName}` : "经跳板机"}
              >
                经跳板机
              </span>
            ) : null}
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-line/70 transition-colors"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreHorizontal size={18} />
          </button>

          {menuOpen ? (
            <>
              <div className="fixed inset-0 z-30" onClick={closeMenu} aria-hidden="true" />
              <div
                role="menu"
                className="absolute right-0 top-10 z-40 w-44 rounded-xl border border-line bg-elevated p-1.5 shadow-2xl shadow-black/50"
              >
                {confirmDelete ? (
                  <div className="px-1.5 py-1.5 flex flex-col gap-2">
                    <p className="text-[12px] text-ink-muted leading-snug">
                      确认删除「{host.name}」？
                    </p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        className="flex-1 h-8 rounded-[10px] border border-danger/50 bg-danger/15 text-danger text-[12px] hover:bg-danger/25 transition-colors"
                        onClick={() => void removeHost(host.id)}
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        className="flex-1 h-8 rounded-[10px] border border-line text-ink-muted text-[12px] hover:text-ink hover:bg-surface transition-colors"
                        onClick={() => setConfirmDelete(false)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemCls}
                      onClick={() => {
                        closeMenu();
                        onOpenHostTab(host);
                      }}
                    >
                      <Server size={14} className="text-ink-muted" />
                      进入工作台
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemCls}
                      onClick={() => {
                        closeMenu();
                        if (online) void disconnect(host.id);
                        else void connect(host.id);
                      }}
                    >
                      {online ? (
                        <Power size={14} className="text-ink-muted" />
                      ) : (
                        <PlugZap size={14} className="text-ink-muted" />
                      )}
                      {online ? "断开连接" : "连接主机"}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemCls}
                      onClick={() => {
                        closeMenu();
                        onEdit(host);
                      }}
                    >
                      <Pencil size={14} className="text-ink-muted" />
                      编辑服务器
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={`${menuItemCls} text-danger hover:bg-danger/10`}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={14} />
                      删除主机
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* 核心指标 3 列大字区 */}
      {online ? (
        <div className="grid grid-cols-[minmax(0,0.96fr)_minmax(0,1.06fr)_minmax(0,1.12fr)] gap-3 items-stretch min-w-0">
          <MetricCell
            value={metrics ? metrics.loadAvg[0].toFixed(2) : "—"}
            sub={
              metrics
                ? `负载 · CPU ${formatPercent(metrics.cpuPercent, 0)}`
                : "平均负载"
            }
            title={
              metrics
                ? `1 分钟平均负载 ${metrics.loadAvg[0].toFixed(2)} · CPU ${formatPercent(metrics.cpuPercent, 0)}`
                : undefined
            }
          />
          <MetricCell
            value={memPct !== null ? formatPercent(memPct, 0) : "—"}
            extra={
              <div className="mt-1.5 h-[3px] w-full rounded-full bg-elevated overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-500 ${memMeterClass}`}
                  style={{ width: `${Math.max(0, Math.min(100, memPct ?? 0))}%` }}
                />
              </div>
            }
            sub={memSubText}
          />
          <MetricCell
            value={metrics ? formatUptimeZh(metrics.uptimeText) : "—"}
            sub="运行时间"
            title={metrics?.uptimeText}
          />
        </div>
      ) : snapshot ? (
        <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.18fr)] gap-3 items-stretch min-w-0">
          <MetricCell value={`${snapshot.cpuCores} 核`} sub="处理器" />
          <MetricCell value={formatBytes(snapshot.memTotalBytes, 0)} sub="内存配置" />
          <MetricCell value={formatBytes(snapshot.diskTotalBytes, 0)} sub="磁盘配置" />
        </div>
      ) : (
        <div className="min-h-[64px] flex items-center text-[12.5px] text-ink-muted">
          暂无历史快照，点击连接或终端即可采集
        </div>
      )}

      {/* 卡片底栏 */}
      <div className="mt-auto border-t border-line/50 pt-3.5 flex items-center gap-3">
        <div className="min-w-0 flex-1 flex items-center gap-2 text-[12.5px] text-ink-muted">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass(status)}`}
            aria-hidden="true"
          />
          <span
            className="truncate"
            title={status === "error" ? conn?.errorMessage ?? "连接失败" : undefined}
          >
            {statusSummary(status, conn, probe, !!host.jumpHostId)}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="w-9 h-9 rounded-xl bg-elevated/80 border border-line/70 hover:border-info/50 text-ink-muted hover:text-ink flex items-center justify-center transition-colors"
            title="打开终端"
            aria-label="打开终端"
            onClick={() => onOpenTerminal(host)}
          >
            <Terminal size={16} />
          </button>
          <button
            type="button"
            className="w-9 h-9 rounded-xl bg-elevated/80 border border-line/70 hover:border-info/50 text-ink-muted hover:text-ink flex items-center justify-center transition-colors"
            title="文件管理 (SFTP)"
            aria-label="文件管理 (SFTP)"
            onClick={() => onOpenSftp(host)}
          >
            <Folder size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}
