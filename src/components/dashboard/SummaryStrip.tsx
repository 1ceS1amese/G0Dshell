import { useMemo } from "react";
import {
  Activity,
  Check,
  LayoutGrid,
  List,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import type { DashboardViewMode, HostRecord } from "../../lib/ipc";
import { expiryInfo } from "../../lib/format";
import { useHostsStore } from "../../stores/hosts";

interface SummaryStripProps {
  hosts: HostRecord[];
  totalHostCount: number;
  groups: string[];
  activeGroup: string | null;
  onGroupChange: (group: string | null) => void;
  search: string;
  onSearchChange: (value: string) => void;
  view: DashboardViewMode;
  onViewChange: (view: DashboardViewMode) => void;
  onAddHost: () => void;
  onImportSsh: () => void;
  onProbe: () => void;
  probing: boolean;
}

const pillBase =
  "inline-flex items-center gap-1.5 h-9 px-4 rounded-xl text-[13px] border transition-colors shrink-0";

const iconBtn =
  "inline-flex items-center justify-center w-9 h-9 rounded-xl bg-surface border border-line/80 text-ink-muted hover:text-ink hover:bg-elevated transition-colors disabled:opacity-50 disabled:pointer-events-none";

export function SummaryStrip({
  hosts,
  totalHostCount,
  groups,
  activeGroup,
  onGroupChange,
  search,
  onSearchChange,
  view,
  onViewChange,
  onAddHost,
  onImportSsh,
  onProbe,
  probing,
}: SummaryStripProps) {
  const connectionStates = useHostsStore((s) => s.connectionStates);

  const stats = useMemo(() => {
    let online = 0;
    let expiringSoon = 0;
    for (const host of hosts) {
      const state = connectionStates[host.id];
      if (state?.status === "connected") online += 1;
      const exp = expiryInfo(host.expiresAt);
      if (exp && exp.days <= 30) expiringSoon += 1;
    }
    return { online, expiringSoon };
  }, [hosts, connectionStates]);

  return (
    <div className="flex flex-wrap items-center gap-3 mb-6">
      {/* 左侧：分组过滤胶囊 + 极简状态摘要 */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onGroupChange(null)}
          className={[
            pillBase,
            activeGroup === null
              ? "bg-info/15 text-info border-info/35"
              : "border-transparent text-ink-muted hover:text-ink hover:bg-elevated/50",
          ].join(" ")}
        >
          {activeGroup === null ? <Check size={14} /> : null}
          全部
        </button>
        {groups.map((group) => {
          const active = activeGroup === group;
          return (
            <button
              key={group}
              type="button"
              onClick={() => onGroupChange(group)}
              className={[
                pillBase,
                active
                  ? "bg-info/15 text-info border-info/35"
                  : "border-transparent text-ink-muted hover:text-ink hover:bg-elevated/50",
              ].join(" ")}
            >
              {active ? <Check size={14} /> : null}
              {group}
            </button>
          );
        })}

        <div className="flex items-center gap-3 ml-1 text-[12.5px] text-ink-muted tnum whitespace-nowrap">
          <span>
            在线{" "}
            <span className="text-ink font-medium">
              {stats.online}/{hosts.length}
            </span>
          </span>
          {stats.expiringSoon > 0 ? (
            <span className="text-warn">即将到期 {stats.expiringSoon}</span>
          ) : null}
          {totalHostCount !== hosts.length ? <span>共 {totalHostCount} 台</span> : null}
        </div>
      </div>

      {/* 右侧：搜索 / 视图切换 / 导入 / 探测 / 添加 */}
      <div className="ml-auto flex flex-wrap items-center gap-2.5">
        <label className="relative flex items-center">
          <Search
            size={15}
            className="absolute left-3 text-ink-muted pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索主机、IP 或标签…"
            aria-label="搜索主机、IP 或标签"
            className="h-9 w-52 pl-9 pr-3 rounded-xl bg-surface border border-line/80 text-[13px] text-ink placeholder:text-ink-muted/70 focus:border-info outline-none transition-colors"
          />
        </label>

        <div
          className="inline-flex items-center h-9 rounded-xl bg-surface border border-line/80 overflow-hidden"
          role="group"
          aria-label="视图切换"
        >
          <button
            type="button"
            onClick={() => onViewChange("cards")}
            className={[
              "flex items-center justify-center w-9 h-full transition-colors",
              view === "cards"
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink",
            ].join(" ")}
            title="卡片视图"
            aria-label="卡片视图"
            aria-pressed={view === "cards"}
          >
            <LayoutGrid size={15} />
          </button>
          <button
            type="button"
            onClick={() => onViewChange("table")}
            className={[
              "flex items-center justify-center w-9 h-full transition-colors",
              view === "table"
                ? "bg-elevated text-ink"
                : "text-ink-muted hover:text-ink",
            ].join(" ")}
            title="列表视图"
            aria-label="列表视图"
            aria-pressed={view === "table"}
          >
            <List size={15} />
          </button>
        </div>

        <button
          type="button"
          className={iconBtn}
          onClick={onImportSsh}
          title="导入 ~/.ssh/config"
          aria-label="导入 ~/.ssh/config"
        >
          <Upload size={15} />
        </button>
        <button
          type="button"
          className={iconBtn}
          onClick={onProbe}
          disabled={probing || hosts.length === 0}
          title="批量 TCP 延迟探测"
          aria-label="批量 TCP 延迟探测"
        >
          <Activity size={15} className={probing ? "animate-pulse" : ""} />
        </button>

        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-info/18 text-info border border-info/35 hover:bg-info/25 font-medium text-[13px] transition-colors shrink-0"
          onClick={onAddHost}
        >
          <Plus size={15} />
          添加服务器
        </button>
      </div>
    </div>
  );
}
