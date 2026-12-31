import { useRef } from "react";
import {
  FolderTree,
  LayoutDashboard,
  Plus,
  Search,
  Server,
  Settings,
  Terminal,
  X,
} from "lucide-react";
import { useTabsStore, type Tab } from "../../stores/tabs";
import { useUiStore } from "../../stores/ui";

function TabIcon({ kind }: { kind: Tab["kind"] }) {
  if (kind === "dashboard") return <LayoutDashboard size={14} className="shrink-0 opacity-80" />;
  if (kind === "host") return <Server size={14} className="shrink-0 opacity-80" />;
  if (kind === "sftp") return <FolderTree size={14} className="shrink-0 opacity-80" />;
  return <Terminal size={14} className="shrink-0 opacity-80" />;
}

/**
 * 顶栏 — 极简宽松胶囊导航：
 * - 左侧字标 + 固定「仪表盘」首标签 + 可拖拽排序/关闭的胶囊标签页
 * - 右侧：命令面板 (Ctrl+K)、系统设置、快捷添加服务器
 */
export function TopBar() {
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const setActiveTab = useTabsStore((s) => s.setActiveTab);
  const closeTab = useTabsStore((s) => s.closeTab);
  const moveTab = useTabsStore((s) => s.moveTab);
  const openDashboard = useTabsStore((s) => s.openDashboard);
  const openSettings = useTabsStore((s) => s.openSettings);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const requestAction = useUiStore((s) => s.requestAction);
  const dragIdRef = useRef<string | null>(null);

  return (
    <header className="h-[52px] shrink-0 flex items-center gap-4 px-5 bg-canvas border-b border-line/60 select-none">
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-[15px] font-semibold tracking-tight text-ink">G0Dshell</span>
      </div>

      <div className="no-scrollbar flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto py-1">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const pinned = tab.kind === "dashboard";
          return (
            <div
              key={tab.id}
              draggable={!pinned}
              onDragStart={(e) => {
                if (pinned) return;
                dragIdRef.current = tab.id;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tab.id);
              }}
              onDragOver={(e) => {
                if (!pinned) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const sourceId = dragIdRef.current ?? e.dataTransfer.getData("text/plain");
                dragIdRef.current = null;
                if (sourceId && !pinned) moveTab(sourceId, tab.id);
              }}
              onDragEnd={() => {
                dragIdRef.current = null;
              }}
              className={[
                "group flex items-center gap-1.5 h-9 pl-3.5 pr-2 rounded-xl text-[13px] border shrink-0 max-w-[210px] transition-colors",
                active
                  ? "bg-elevated text-ink border-line/80"
                  : "bg-transparent text-ink-muted border-transparent hover:text-ink hover:bg-elevated/50",
              ].join(" ")}
              title={tab.hostPort ? `${tab.title} — ${tab.hostPort}` : tab.title}
            >
              <button
                type="button"
                className="flex items-center gap-2 min-w-0 h-full bg-transparent border-0 p-0 text-inherit cursor-pointer"
                onClick={() => setActiveTab(tab.id)}
              >
                <TabIcon kind={tab.kind} />
                <span className="truncate">{tab.title}</span>
              </button>
              {!pinned ? (
                <button
                  type="button"
                  className="ml-0.5 p-1 rounded-[10px] text-ink-muted opacity-55 group-hover:opacity-100 focus-visible:opacity-100 hover:opacity-100 hover:text-ink hover:bg-canvas transition-opacity"
                  aria-label={`关闭 ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          className="flex items-center gap-2 h-9 px-3 rounded-xl text-[12.5px] text-ink-muted hover:text-ink hover:bg-elevated/70 border border-line/70 bg-surface/60 transition-colors"
          onClick={() => setPaletteOpen(true)}
          title="全局命令面板 (Ctrl+K)"
          aria-label="打开命令面板"
        >
          <Search size={15} />
          <kbd className="font-mono-ui text-[11.5px] px-1.5 py-0.5 rounded-md border border-line/80 bg-canvas text-ink-muted tnum">
            Ctrl+K
          </kbd>
        </button>
        <button
          type="button"
          className="flex items-center justify-center w-9 h-9 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated/70 border border-transparent hover:border-line/70 transition-colors"
          onClick={openSettings}
          title="系统设置"
          aria-label="系统设置"
        >
          <Settings size={16} />
        </button>
        <button
          type="button"
          className="flex items-center justify-center w-9 h-9 rounded-xl bg-info/15 text-info border border-info/35 hover:bg-info/25 transition-colors"
          onClick={() => {
            openDashboard();
            requestAction("addHost");
          }}
          title="添加服务器"
          aria-label="添加服务器"
        >
          <Plus size={17} />
        </button>
      </div>
    </header>
  );
}
