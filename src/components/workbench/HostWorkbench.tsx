import { useState } from "react";
import {
  Activity,
  Box,
  ChevronLeft,
  ChevronRight,
  FolderTree,
  Layers,
  List,
  Network,
  RefreshCw,
  Terminal,
  Wrench,
} from "lucide-react";
import type { Tab } from "../../stores/tabs";
import { useTabsStore } from "../../stores/tabs";
import { useHostsStore } from "../../stores/hosts";
import { useHostMetrics } from "../../stores/metrics";
import { useSettingsStore } from "../../stores/settings";
import type { ActivitySample, DiskMount, WorkbenchTab } from "../../lib/ipc";
import { formatBytes, formatPercent, pct } from "../../lib/format";
import { ActivityTab } from "./ActivityTab";
import { ProcessesTab } from "./ProcessesTab";
import { ServicesTab } from "./ServicesTab";
import { ContainersTab } from "./ContainersTab";
import { NetworkTab } from "./NetworkTab";
import { EnvTab } from "./EnvTab";

interface HostWorkbenchProps {
  tab: Tab;
  /** True only while this workbench tab is the active, visible tab. */
  visible: boolean;
}

const TAB_DEFS: Array<{ id: WorkbenchTab; label: string; icon: typeof Activity }> = [
  { id: "activity", label: "实时监控", icon: Activity },
  { id: "processes", label: "进程管理", icon: List },
  { id: "services", label: "系统服务", icon: Wrench },
  { id: "containers", label: "容器管理", icon: Box },
  { id: "network", label: "网络与转发", icon: Network },
  { id: "env", label: "运行环境", icon: Layers },
];

function ProgressBar({ percent, colorVar }: { percent: number; colorVar: string }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return (
    <div className="h-1.5 w-full rounded-full bg-canvas overflow-hidden">
      <div
        className="h-full rounded-full"
        style={{ width: `${clamped}%`, backgroundColor: colorVar }}
      />
    </div>
  );
}

function SpecRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[14px] font-semibold text-ink">{label}</span>
      <span className="text-[13px] text-ink break-words">{children}</span>
    </div>
  );
}

function statusLabel(status: string | undefined): string {
  switch (status) {
    case "connected":
      return "已连接";
    case "connecting":
      return "连接中…";
    case "verifyingHostKey":
      return "正在验证主机密钥…";
    case "reconnecting":
      return "正在重新连接…";
    case "error":
      return "连接失败";
    default:
      return "未连接";
  }
}

function statusDot(status: string | undefined): string {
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
      return "bg-ink-muted/40";
  }
}

/**
 * L2 Single-host workbench:
 * - Left collapsible 280px spec sidebar
 * - Right on-demand 6-tab workspace (only the active tab mounts & polls)
 */
export function HostWorkbench({ tab, visible }: HostWorkbenchProps) {
  const hostId = tab.hostId ?? "";
  const host = useHostsStore((s) => s.hosts.find((h) => h.id === hostId));
  const jumpHost = useHostsStore((s) =>
    host?.jumpHostId ? s.hosts.find((h) => h.id === host.jumpHostId) ?? null : null,
  );
  const conn = useHostsStore((s) => s.connectionStates[hostId]);
  const snapshot = useHostsStore((s) => s.snapshots[hostId]);
  const connect = useHostsStore((s) => s.connect);
  const disconnect = useHostsStore((s) => s.disconnect);
  const metrics = useHostMetrics(hostId);
  const pollSec = useSettingsStore((s) => s.settings.workbenchPollSec);

  const openTerminalTab = useTabsStore((s) => s.openTerminalTab);
  const openSftpTab = useTabsStore((s) => s.openSftpTab);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeTabState, setActiveTabState] = useState<WorkbenchTab>("activity");
  const [useSudo, setUseSudo] = useState(false);
  const [lastActivity, setLastActivity] = useState<ActivitySample | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  if (!host) {
    return (
      <div className="p-6 text-[13px] text-ink-muted">该主机已不存在。</div>
    );
  }

  const handleReconnect = async () => {
    if (reconnecting) return;
    setReconnecting(true);
    try {
      if (
        conn?.status === "connected" ||
        conn?.status === "connecting" ||
        conn?.status === "reconnecting"
      ) {
        await disconnect(host.id);
      }
      await connect(host.id);
    } finally {
      setReconnecting(false);
    }
  };

  const memUsed = metrics?.memUsedBytes ?? lastActivity?.memUsedBytes ?? 0;
  const memTotal =
    metrics?.memTotalBytes ?? lastActivity?.memTotalBytes ?? snapshot?.memTotalBytes ?? 0;
  const memPercent = pct(memUsed, memTotal);
  const swapUsed = metrics?.swapUsedBytes ?? lastActivity?.swapUsedBytes ?? 0;
  const swapTotal = metrics?.swapTotalBytes ?? lastActivity?.swapTotalBytes ?? 0;
  const swapPercent = pct(swapUsed, swapTotal);

  let diskMounts: DiskMount[] = [];
  if (lastActivity?.disks?.length) {
    diskMounts = lastActivity.disks;
  } else if (metrics && metrics.rootDiskTotalBytes > 0) {
    diskMounts = [
      {
        mountPoint: "/",
        filesystem: "root",
        usedBytes: metrics.rootDiskUsedBytes,
        totalBytes: metrics.rootDiskTotalBytes,
        usedPercent: pct(metrics.rootDiskUsedBytes, metrics.rootDiskTotalBytes),
      },
    ];
  } else if (snapshot && snapshot.diskTotalBytes > 0) {
    diskMounts = [
      {
        mountPoint: "/",
        filesystem: "snapshot",
        usedBytes: 0,
        totalBytes: snapshot.diskTotalBytes,
        usedPercent: 0,
      },
    ];
  }

  const osInfo = metrics?.osInfo ?? snapshot?.osInfo ?? "未知操作系统";
  const kernel = metrics?.kernel ?? snapshot?.kernel ?? "—";
  const cpuModel = metrics?.cpuModel ?? snapshot?.cpuModel ?? "—";
  const cpuCores = metrics?.cpuCores ?? snapshot?.cpuCores ?? 0;

  return (
    <div className="h-full min-h-0 flex bg-canvas">
      {/* Left spec sidebar */}
      <aside
        className={`shrink-0 border-r border-line bg-surface flex flex-col min-h-0 ${
          sidebarCollapsed ? "w-11" : "w-[280px]"
        }`}
      >
        <div
          className={`h-11 shrink-0 flex items-center border-b border-line/70 ${
            sidebarCollapsed ? "justify-center px-1" : "justify-between pl-5 pr-3"
          }`}
        >
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${statusDot(conn?.status)}`}
                title={statusLabel(conn?.status)}
              />
              <span className="text-[14px] font-semibold text-ink truncate">{host.name}</span>
            </div>
          ) : null}
          <button
            type="button"
            className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated shrink-0"
            title={sidebarCollapsed ? "展开主机规格栏" : "收起主机规格栏"}
            onClick={() => setSidebarCollapsed((v) => !v)}
          >
            {sidebarCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        {sidebarCollapsed ? (
          <div className="flex-1 flex flex-col items-center pt-2 gap-2">
            <span
              className={`h-2 w-2 rounded-full ${statusDot(conn?.status)}`}
              title={statusLabel(conn?.status)}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto p-5 flex flex-col gap-5">
            {/* System */}
            <section className="flex flex-col gap-4 border-b border-line/70 pb-5">
              <SpecRow label="系统与内核">
                <span className="block break-words" title={osInfo}>
                  {osInfo}
                </span>
                <span className="block text-[12px] font-mono-ui text-ink-muted truncate" title={kernel}>
                  {kernel}
                </span>
              </SpecRow>
              <SpecRow label="处理器">
                <span className="block break-words" title={cpuModel}>
                  {cpuModel}
                </span>
                <span className="block text-[12px] font-mono-ui text-ink-muted tnum">
                  {cpuCores > 0 ? `${cpuCores} 个虚拟核心` : "—"}
                </span>
              </SpecRow>
            </section>

            {/* Memory & swap */}
            <section className="flex flex-col gap-4 border-b border-line/70 pb-5">
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between text-[12px] text-ink-muted">
                  <span className="text-[14px] font-semibold text-ink">内存</span>
                  <span className="tnum text-[13px] text-ink">
                    {memTotal > 0
                      ? `${formatBytes(memUsed, 1)} / ${formatBytes(memTotal, 0)}`
                      : "—"}
                  </span>
                </div>
                <ProgressBar percent={memPercent} colorVar="var(--chart-mem)" />
                <span className="text-[12px] text-ink-muted tnum">
                  {formatPercent(memPercent, 1)}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between text-[12px] text-ink-muted">
                  <span className="text-[14px] font-semibold text-ink">交换分区</span>
                  <span className="tnum text-[13px] text-ink">
                    {swapTotal > 0
                      ? `${formatBytes(swapUsed, 1)} / ${formatBytes(swapTotal, 0)}`
                      : "—"}
                  </span>
                </div>
                <ProgressBar percent={swapPercent} colorVar="var(--chart-disk)" />
                <span className="text-[12px] text-ink-muted tnum">
                  {formatPercent(swapPercent, 1)}
                </span>
              </div>
            </section>

            {/* Disks */}
            <section className="flex flex-col gap-4 border-b border-line/70 pb-5">
              <span className="text-[14px] font-semibold text-ink">磁盘挂载</span>
              {diskMounts.length === 0 ? (
                <span className="text-[13px] text-ink-muted">暂无磁盘数据</span>
              ) : (
                diskMounts.map((disk) => (
                  <div key={`${disk.mountPoint}:${disk.filesystem}`} className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2 text-[12px]">
                      <span className="font-mono-ui text-ink truncate" title={disk.mountPoint}>
                        {disk.mountPoint}
                      </span>
                      <span className="tnum text-ink-muted shrink-0">
                        {formatBytes(disk.usedBytes, 1)} / {formatBytes(disk.totalBytes, 0)}
                      </span>
                    </div>
                    <ProgressBar percent={disk.usedPercent} colorVar="var(--chart-disk)" />
                    <div className="flex items-baseline justify-between text-[12px] text-ink-muted tnum">
                      <span className="truncate">
                        {disk.filesystem === "snapshot" ? "快照" : disk.filesystem === "root" ? "根分区" : disk.filesystem}
                      </span>
                      <span>{formatPercent(disk.usedPercent, 0)}</span>
                    </div>
                  </div>
                ))
              )}
            </section>

            {/* Connection */}
            <section className="flex flex-col gap-3">
              <SpecRow label="连接信息">
                <span className="font-mono-ui tnum break-all block">
                  {host.username}@{host.host}:{host.port}
                </span>
              </SpecRow>
              {host.jumpHostId ? (
                <div className="inline-flex items-center gap-1 self-start px-1.5 py-px rounded-xl border border-info/40 bg-info/5 text-[12px] text-info">
                  <span>跳板机</span>
                  <span className="font-mono-ui truncate max-w-[150px]">
                    {jumpHost?.name ?? host.jumpHostId}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-ink-muted">SSH 复用通道</span>
                <span className="font-mono-ui tnum text-ink">{conn?.activeChannels ?? 0}</span>
              </div>
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-ink-muted">网络延迟</span>
                <span className="font-mono-ui tnum text-ink">
                  {conn?.rttMs !== null && conn?.rttMs !== undefined ? `${conn.rttMs} ms` : "—"}
                </span>
              </div>
            </section>

            {/* Sudo toggle */}
            <section className="border-t border-line/70 pt-4">
              <button
                type="button"
                role="switch"
                aria-checked={useSudo}
                className="inline-flex h-8 items-center gap-2 text-[13px] text-ink"
                onClick={() => setUseSudo((v) => !v)}
                title="使用 sudo -n 执行需要提权的诊断与操作，不提示输入密码"
              >
                <span
                  className={`relative inline-block h-3.5 w-7 rounded-full border shrink-0 ${
                    useSudo ? "border-info/60 bg-info/25" : "border-line bg-canvas"
                  }`}
                >
                  <span
                    className={`absolute top-[1px] h-2.5 w-2.5 rounded-full ${
                      useSudo ? "right-[2px] bg-info" : "left-[2px] bg-ink-muted"
                    }`}
                  />
                </span>
                <span>免密提权 (sudo -n)</span>
                <span className="text-[12px] text-ink-muted">{useSudo ? "已开启" : "已关闭"}</span>
              </button>
            </section>
          </div>
        )}

        {!sidebarCollapsed && (
          <section className="shrink-0 border-t border-line/60 p-3.5 bg-surface flex flex-col gap-2.5">
            <span className="text-[14px] font-semibold text-ink">快捷操作</span>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25"
                onClick={() => openTerminalTab(host)}
              >
                <Terminal size={15} />
                新建终端
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
                onClick={() => openSftpTab(host)}
              >
                <FolderTree size={15} />
                文件管理
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-50"
                onClick={() => void handleReconnect()}
                disabled={reconnecting}
              >
                <RefreshCw size={15} className={reconnecting ? "animate-spin" : ""} />
                {reconnecting ? "正在重新连接…" : "重新连接"}
              </button>
            </div>
          </section>
        )}
      </aside>

      {/* Right tabbed workbench */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <div role="navigation" aria-label="工作台标签页" className="flex items-center gap-1.5 h-11 px-4 bg-surface shrink-0 overflow-x-auto whitespace-nowrap">
          {TAB_DEFS.map((tabDef) => {
            const Icon = tabDef.icon;
            const active = activeTabState === tabDef.id;
            return (
              <button
                key={tabDef.id}
                aria-pressed={active}
                type="button"
                className={[
                  "inline-flex items-center gap-2 px-3 h-8 rounded-full text-[13px] font-medium cursor-pointer shrink-0",
                  active
                    ? "bg-elevated text-ink border border-line/80"
                    : "border border-transparent text-ink-muted hover:text-ink hover:bg-elevated",
                ].join(" ")}
                onClick={() => setActiveTabState(tabDef.id)}
              >
                <Icon size={15} />
                {tabDef.label}
              </button>
            );
          })}
          <span className="flex-1" />
          <div className="flex shrink-0 items-center text-[12px] text-ink-muted tnum">
            {statusLabel(conn?.status)}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          {activeTabState === "activity" ? (
            <ActivityTab
              hostId={host.id}
              visible={visible}
              intervalSec={pollSec}
              onSample={setLastActivity}
            />
          ) : null}
          {activeTabState === "processes" ? (
            <ProcessesTab hostId={host.id} visible={visible} useSudo={useSudo} />
          ) : null}
          {activeTabState === "services" ? (
            <ServicesTab hostId={host.id} visible={visible} useSudo={useSudo} />
          ) : null}
          {activeTabState === "containers" ? (
            <ContainersTab hostId={host.id} visible={visible} useSudo={useSudo} />
          ) : null}
          {activeTabState === "network" ? (
            <NetworkTab hostId={host.id} visible={visible} useSudo={useSudo} />
          ) : null}
          {activeTabState === "env" ? <EnvTab hostId={host.id} visible={visible} /> : null}
        </div>
      </div>
    </div>
  );
}
