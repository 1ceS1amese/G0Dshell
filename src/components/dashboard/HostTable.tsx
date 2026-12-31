import { Folder, Pencil, PlugZap, Power, Server, Terminal, Trash2 } from "lucide-react";
import type { ConnectionState, HostRecord, TcpProbeResult } from "../../lib/ipc";
import {
  expiryInfo,
  formatBytes,
  formatPercent,
  formatRate,
  formatUptimeZh,
  hostPortOf,
  pct,
} from "../../lib/format";
import { useHostMetrics } from "../../stores/metrics";
import { useHostsStore } from "../../stores/hosts";

interface HostTableProps {
  hosts: HostRecord[];
  onEdit: (host: HostRecord) => void;
  onOpenTerminal: (host: HostRecord) => void;
  onOpenHostTab: (host: HostRecord) => void;
  onOpenSftp: (host: HostRecord) => void;
}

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

function shortOsName(osInfo: string): string {
  const trimmed = osInfo.trim();
  if (!trimmed) return "未知系统";
  const parts = trimmed.split(/\s+/);
  if (parts.length <= 2) return trimmed;
  return `${parts[0]} ${parts[1]}`;
}

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-3 py-3 text-left text-[12px] font-medium text-ink-muted whitespace-nowrap";
const thAction =
  "sticky top-0 right-0 z-20 bg-surface border-b border-l border-line px-3 py-3 text-right text-[12px] font-medium text-ink-muted whitespace-nowrap";
const td =
  "px-3 py-3 border-b border-line/40 text-[13px] whitespace-nowrap align-middle";
const actionCol =
  "sticky right-0 z-10 bg-surface border-l border-line/30 group-hover:bg-[color-mix(in_srgb,var(--bg-elevated)_40%,var(--bg-surface))]";
const actionBtn =
  "inline-flex items-center justify-center w-7 h-7 rounded-[10px] text-ink-muted hover:bg-elevated transition-colors";

export function HostTable({ hosts, onEdit, onOpenTerminal, onOpenHostTab, onOpenSftp }: HostTableProps) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="主机列表"
      className="rounded-2xl border border-line/70 bg-surface overflow-hidden focus-visible:outline focus-visible:outline-1 focus-visible:outline-info"
    >
      <div className="overflow-auto max-h-[calc(100vh-240px)]">
        <table className="w-full min-w-[1120px] table-fixed border-collapse">
          <colgroup>
            <col />
            <col style={{ width: 60 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 58 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 58 }} />
            <col style={{ width: 146 }} />
            <col style={{ width: 58 }} />
            <col style={{ width: 96 }} />
            <col style={{ width: 74 }} />
            <col style={{ width: 206 }} />
          </colgroup>
          <thead>
            <tr>
              <th className={th}>主机</th>
              <th className={th}>分组</th>
              <th className={th}>系统</th>
              <th className={`${th} text-right`}>CPU</th>
              <th className={`${th} text-right`}>内存</th>
              <th className={`${th} text-right`}>磁盘</th>
              <th className={`${th} text-right`}>网络 ↑/↓</th>
              <th className={`${th} text-right`}>负载</th>
              <th className={th}>运行时间</th>
              <th className={th}>到期</th>
              <th className={thAction}>操作</th>
            </tr>
          </thead>
          <tbody>
            {hosts.map((host) => (
              <HostRow
                key={host.id}
                host={host}
                onEdit={onEdit}
                onOpenTerminal={onOpenTerminal}
                onOpenHostTab={onOpenHostTab}
                onOpenSftp={onOpenSftp}
              />
            ))}
          </tbody>
        </table>
        {hosts.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-ink-muted">
            没有符合当前筛选条件的主机。
          </div>
        ) : null}
      </div>
    </div>
  );
}

function HostRow({
  host,
  onEdit,
  onOpenTerminal,
  onOpenHostTab,
  onOpenSftp,
}: {
  host: HostRecord;
  onEdit: (host: HostRecord) => void;
  onOpenTerminal: (host: HostRecord) => void;
  onOpenHostTab: (host: HostRecord) => void;
  onOpenSftp: (host: HostRecord) => void;
}) {
  // Fine-grained: each row only re-renders when its own host's metrics change.
  const metrics = useHostMetrics(host.id);
  const conn = useHostsStore((s) => s.connectionStates[host.id]);
  const snapshot = useHostsStore((s) => s.snapshots[host.id]);
  const probe = useHostsStore((s) => s.probes[host.id]);
  const connect = useHostsStore((s) => s.connect);
  const disconnect = useHostsStore((s) => s.disconnect);
  const removeHost = useHostsStore((s) => s.removeHost);

  const online = conn?.status === "connected";
  const offline = !online;
  const osInfo = metrics?.osInfo ?? snapshot?.osInfo ?? "未知系统";
  const exp = expiryInfo(host.expiresAt);
  const memRatio = metrics ? pct(metrics.memUsedBytes, metrics.memTotalBytes) : null;
  const diskRatio = metrics ? pct(metrics.rootDiskUsedBytes, metrics.rootDiskTotalBytes) : null;

  return (
    <tr className="group hover:bg-elevated/40 transition-colors">
      <td className={`${td} ${offline ? "text-ink-muted" : ""}`}>
        <div className="flex items-start gap-2 min-w-0">
          <span
            className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${statusDotClass(conn?.status)}`}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <button
              type="button"
              className="max-w-full font-medium text-ink hover:text-info truncate bg-transparent border-0 p-0 cursor-pointer transition-colors"
              onClick={() => onOpenHostTab(host)}
              title={`进入工作台 · ${host.name}`}
            >
              {host.name}
            </button>
            <div className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[12px] text-ink-muted">
              <span className="font-mono-ui truncate" title={hostPortOf(host)}>
                {host.username} · {hostPortOf(host)}
              </span>
              {host.jumpHostId ? (
                <span className="shrink-0 px-1.5 py-px rounded-md border border-info/30 bg-info/10 text-info text-[11.5px]">
                  经跳板机
                </span>
              ) : probe ? (
                <ProbeInline probe={probe} />
              ) : null}
            </div>
          </div>
        </div>
      </td>
      <td className={`${td} text-ink-muted`}>
        <div className="truncate">{host.groupName || "—"}</div>
      </td>
      <td className={`${td} text-ink-muted`} title={osInfo}>
        <div className="max-w-[130px] truncate">{shortOsName(osInfo)}</div>
      </td>
      <td className={`${td} text-right tnum`}>
        {metrics ? formatPercent(metrics.cpuPercent, 0) : <span className="text-ink-muted">—</span>}
      </td>
      <td className={`${td} text-right tnum`}>
        {metrics ? (
          <span title={`${formatBytes(metrics.memUsedBytes)} / ${formatBytes(metrics.memTotalBytes)}`}>
            {formatPercent(memRatio ?? 0, 0)}
            <span className="text-ink-muted text-[11.5px]"> · {formatBytes(metrics.memTotalBytes, 0)}</span>
          </span>
        ) : snapshot ? (
          <span className="text-ink-muted">{formatBytes(snapshot.memTotalBytes, 0)}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
      <td className={`${td} text-right tnum`}>
        {diskRatio !== null ? (
          formatPercent(diskRatio, 0)
        ) : snapshot ? (
          <span className="text-ink-muted">{formatBytes(snapshot.diskTotalBytes, 0)}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
      <td className={`${td} text-right tnum font-mono-ui text-[11.5px] leading-tight`}>
        {metrics ? (
          <div className="flex flex-col items-end">
            <span>
              <span className="text-ink-muted">↑</span> {formatRate(metrics.netTxBytesPerSec)}
            </span>
            <span>
              <span className="text-ink-muted">↓</span> {formatRate(metrics.netRxBytesPerSec)}
            </span>
          </div>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
      <td className={`${td} text-right tnum`}>
        {metrics ? metrics.loadAvg[0].toFixed(2) : <span className="text-ink-muted">—</span>}
      </td>
      <td className={`${td} text-ink-muted`}>
        {metrics ? formatUptimeZh(metrics.uptimeText) : "—"}
      </td>
      <td className={`${td}`}>
        {exp ? (
          <span
            className={
              exp.level === "warn"
                ? "text-warn tnum"
                : exp.level === "danger" || exp.level === "expired"
                  ? "text-danger tnum"
                  : "text-ink-muted tnum"
            }
          >
            {exp.label}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
      <td className={`${td} ${actionCol} text-right`}>
        <div className="flex items-center justify-end gap-0.5">
          {online ? (
            <button
              type="button"
              className={`${actionBtn} hover:text-warn`}
              title="断开连接"
              aria-label="断开连接"
              onClick={() => void disconnect(host.id)}
            >
              <Power size={14} />
            </button>
          ) : (
            <button
              type="button"
              className={`${actionBtn} hover:text-ok`}
              title="连接主机"
              aria-label="连接主机"
              onClick={() => void connect(host.id)}
            >
              <PlugZap size={14} />
            </button>
          )}
          <button
            type="button"
            className={`${actionBtn} hover:text-ink`}
            title="进入工作台"
            aria-label="进入工作台"
            onClick={() => onOpenHostTab(host)}
          >
            <Server size={14} />
          </button>
          <button
            type="button"
            className={`${actionBtn} hover:text-info`}
            title="文件管理 (SFTP)"
            aria-label="文件管理 (SFTP)"
            onClick={() => onOpenSftp(host)}
          >
            <Folder size={14} />
          </button>
          <button
            type="button"
            className={`${actionBtn} hover:text-info`}
            title="打开终端"
            aria-label="打开终端"
            onClick={() => onOpenTerminal(host)}
          >
            <Terminal size={14} />
          </button>
          <button
            type="button"
            className={`${actionBtn} hover:text-ink`}
            title="编辑服务器"
            aria-label="编辑服务器"
            onClick={() => onEdit(host)}
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            className={`${actionBtn} hover:text-danger`}
            title="删除主机"
            aria-label="删除主机"
            onClick={() => {
              if (window.confirm(`确认删除主机「${host.name}」？`)) void removeHost(host.id);
            }}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
}

function ProbeInline({ probe }: { probe: TcpProbeResult }) {
  if (probe.skippedViaJumpHost) return null;
  return probe.reachable ? (
    <span className="shrink-0 tnum text-ok text-[11.5px]">TCP {probe.latencyMs ?? "—"} ms</span>
  ) : (
    <span className="shrink-0 text-danger text-[11.5px]">不可达</span>
  );
}
