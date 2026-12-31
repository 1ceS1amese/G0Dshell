import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Braces,
  Columns2,
  Download,
  FolderTree,
  LayoutDashboard,
  Palette,
  Plus,
  Rows2,
  Search,
  Server,
  Settings,
  Terminal,
  Upload,
} from "lucide-react";
import { countLeaves, MAX_PANES_PER_TAB } from "../../lib/splitTree";
import { sendToTerminalPane } from "../../lib/terminalBridge";
import { useHostsStore } from "../../stores/hosts";
import { useSnippetsStore } from "../../stores/snippets";
import { useTabsStore } from "../../stores/tabs";
import { useUiStore } from "../../stores/ui";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

interface PalettePill {
  label: string;
  onClick: () => void;
}

type PaletteSection = "主机" | "已打开标签" | "代码片段" | "快捷操作";

interface PaletteItem {
  id: string;
  section: PaletteSection;
  title: string;
  subtitle: string;
  keywords: string;
  score: number;
  icon: ReactNode;
  hint?: string;
  pills?: PalettePill[];
  run: () => void;
}

function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) {
    return 1000 - direct * 2 - Math.max(0, t.length - q.length) * 0.05;
  }
  let cursor = 0;
  let score = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, cursor);
    if (found < 0) return null;
    if (found === cursor) {
      streak += 1;
      score += 8 + streak * 2;
    } else {
      streak = 0;
      score += 2 - Math.min(1.9, (found - cursor) * 0.1);
    }
    cursor = found + 1;
  }
  return score - t.length * 0.04;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

const SECTION_ORDER: PaletteSection[] = ["主机", "已打开标签", "代码片段", "快捷操作"];

function tabKindIcon(kind: string): ReactNode {
  if (kind === "dashboard") return <LayoutDashboard size={14} className="shrink-0 text-ink-muted" />;
  if (kind === "host") return <Server size={14} className="shrink-0 text-ink-muted" />;
  if (kind === "sftp") return <FolderTree size={14} className="shrink-0 text-ink-muted" />;
  return <Terminal size={14} className="shrink-0 text-ink-muted" />;
}

function tabKindLabel(kind: string): string {
  if (kind === "dashboard") return "仪表盘";
  if (kind === "host") return "工作台";
  if (kind === "sftp") return "文件管理";
  return "终端";
}

/**
 * 全局 Ctrl+K / Cmd+K 命令面板。
 * Native <dialog> opened with showModal(); no role="dialog"/aria-modal; search
 * input autofocus; full ArrowUp/ArrowDown/Enter/Esc keyboard navigation.
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const pointerDownOutsideRef = useRef(false);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const hosts = useHostsStore((s) => s.hosts);
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const openTerminalTab = useTabsStore((s) => s.openTerminalTab);
  const openHostTab = useTabsStore((s) => s.openHostTab);
  const openSftpTab = useTabsStore((s) => s.openSftpTab);
  const openDashboard = useTabsStore((s) => s.openDashboard);
  const setActiveTab = useTabsStore((s) => s.setActiveTab);
  const openSettings = useTabsStore((s) => s.openSettings);
  const splitPane = useTabsStore((s) => s.splitPane);

  const snippets = useSnippetsStore((s) => s.snippets);
  const snippetsLoaded = useSnippetsStore((s) => s.loaded);
  const loadSnippets = useSnippetsStore((s) => s.loadSnippets);

  const requestAction = useUiStore((s) => s.requestAction);
  const requestSettingsSection = useUiStore((s) => s.requestSettingsSection);
  const showNotice = useUiStore((s) => s.showNotice);

  /* Open / close the native dialog. */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      setActiveIndex(0);
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open && !snippetsLoaded) void loadSnippets();
  }, [open, snippetsLoaded, loadSnippets]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const terminalFocusedPaneId =
    activeTab?.kind === "terminal" ? activeTab.focusedPaneId : null;

  const items = useMemo<PaletteItem[]>(() => {
    const q = query;
    const scoreItem = (title: string, subtitle: string, keywords: string): number | null =>
      fuzzyScore(q, `${title} ${subtitle} ${keywords}`);

    const sections = new Map<PaletteSection, PaletteItem[]>();
    for (const section of SECTION_ORDER) sections.set(section, []);

    /* Hosts — Enter opens Terminal, pills for Workbench / SFTP. */
    const hostItems: PaletteItem[] = [];
    for (const host of hosts) {
      const subtitle = `${host.username}@${host.host}:${host.port}${
        host.groupName ? ` · ${host.groupName}` : ""
      }`;
      const keywords = [host.name, host.host, host.username, host.groupName, ...host.tags, host.billingNote ?? ""].join(" ");
      const score = scoreItem(host.name, subtitle, keywords);
      if (score === null) continue;
      hostItems.push({
        id: `host-${host.id}`,
        section: "主机",
        title: host.name,
        subtitle,
        keywords,
        score,
        icon: <Server size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车 · 终端",
        pills: [
          {
            label: "工作台",
            onClick: () => {
              openHostTab(host);
              onClose();
            },
          },
          {
            label: "文件管理",
            onClick: () => {
              openSftpTab(host);
              onClose();
            },
          },
        ],
        run: () => {
          openTerminalTab(host);
          onClose();
        },
      });
    }
    sections.set("主机", hostItems);

    /* Open tabs. */
    const tabItems: PaletteItem[] = [];
    for (const tab of tabs) {
      const subtitle = `${tabKindLabel(tab.kind)}${tab.hostPort ? ` · ${tab.hostPort}` : ""}${
        tab.id === activeTabId ? " · 当前" : ""
      }`;
      const keywords = `${tab.title} ${tab.hostName ?? ""} ${tab.kind} ${tabKindLabel(tab.kind)}`;
      const score = scoreItem(tab.title, subtitle, keywords);
      if (score === null) continue;
      tabItems.push({
        id: `tab-${tab.id}`,
        section: "已打开标签",
        title: tab.title,
        subtitle,
        keywords,
        score,
        icon: tabKindIcon(tab.kind),
        hint: "回车 · 切换",
        run: () => {
          setActiveTab(tab.id);
          onClose();
        },
      });
    }
    sections.set("已打开标签", tabItems);

    /* Snippets — send to focused terminal pane, or copy to clipboard. */
    const snippetItems: PaletteItem[] = [];
    for (const snippet of snippets) {
      const subtitle = `${snippet.command} · ${snippet.groupName}`;
      const keywords = `${snippet.title} ${snippet.command} ${snippet.groupName} ${snippet.targetScope ?? ""}`;
      const score = scoreItem(snippet.title, subtitle, keywords);
      if (score === null) continue;
      const terminalPane = terminalFocusedPaneId;
      snippetItems.push({
        id: `snippet-${snippet.id}`,
        section: "代码片段",
        title: snippet.title,
        subtitle,
        keywords,
        score,
        icon: <Braces size={14} className="shrink-0 text-ink-muted" />,
        hint: terminalPane
          ? snippet.autoExec
            ? "回车 · 在终端运行"
            : "回车 · 插入（不执行）"
          : "回车 · 复制命令",
        run: () => {
          if (terminalPane) {
            const payload = snippet.command + (snippet.autoExec ? "\r" : "");
            const ok = sendToTerminalPane(terminalPane, payload);
            if (ok) {
              showNotice(
                snippet.autoExec
                  ? `已发送到终端：${snippet.title}`
                  : `已插入代码片段（未回车）：${snippet.title}`,
              );
              onClose();
              return;
            }
          }
          onClose();
          void copyTextToClipboard(snippet.command).then((ok) => {
            showNotice(
              ok
                ? `已复制命令到剪贴板：${snippet.command}`
                : "复制失败 — 剪贴板不可用",
            );
          });
        },
      });
    }
    sections.set("代码片段", snippetItems);

    /* Quick actions. */
    const actionItems: PaletteItem[] = [];
    const pushAction = (
      item: Omit<PaletteItem, "section" | "score" | "keywords">,
      keywords: string,
    ) => {
      const score = scoreItem(item.title, item.subtitle, keywords);
      if (score === null) return;
      actionItems.push({ ...item, section: "快捷操作", keywords, score });
    };

    pushAction(
      {
        id: "action-add-host",
        title: "添加服务器",
        subtitle: "创建新的 SSH 服务器条目",
        icon: <Plus size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => {
          openDashboard();
          requestAction("addHost");
          onClose();
        },
      },
      "添加 新建 服务器 add host new server ssh create",
    );
    pushAction(
      {
        id: "action-import-ssh",
        title: "导入 SSH 配置",
        subtitle: "从 ~/.ssh/config 导入候选主机",
        icon: <Upload size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => {
          openDashboard();
          requestAction("importSsh");
          onClose();
        },
      },
      "导入 ssh config import candidates open 配置",
    );
    pushAction(
      {
        id: "action-settings",
        title: "打开系统设置",
        subtitle: "系统设置、主题、桌面与备份",
        icon: <Settings size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => {
          openSettings();
          onClose();
        },
      },
      "系统设置 设置 偏好 settings preferences extensions",
    );
    pushAction(
      {
        id: "action-themes",
        title: "打开主题管理",
        subtitle: "主题扩展管理（深空曜石 + 外部 JSON）",
        icon: <Palette size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => {
          requestSettingsSection("themes");
          openSettings();
          onClose();
        },
      },
      "主题 外观 扩展 theme themes external json palette tokyo-night 深空曜石",
    );
    pushAction(
      {
        id: "action-backup",
        title: "打开备份与恢复",
        subtitle: "加密便携导出与导入（Argon2id + AES-256-GCM）",
        icon: <Download size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => {
          requestSettingsSection("backup");
          openSettings();
          onClose();
        },
      },
      "备份 恢复 导出 导入 backup restore export import encrypted",
    );

    const runSplit = (direction: "horizontal" | "vertical") => {
      const current = useTabsStore.getState();
      const tab = current.tabs.find((t) => t.id === current.activeTabId) ?? null;
      if (!tab || tab.kind !== "terminal" || !tab.focusedPaneId) {
        showNotice("请先打开终端标签页，再拆分窗格");
        onClose();
        return;
      }
      const paneCount = countLeaves(tab.splitTree);
      if (paneCount >= MAX_PANES_PER_TAB) {
        showNotice(`每个终端标签页最多 ${MAX_PANES_PER_TAB} 个窗格`);
        onClose();
        return;
      }
      splitPane(tab.id, tab.focusedPaneId, direction);
      onClose();
    };

    pushAction(
      {
        id: "action-split-right",
        title: "向右拆分终端",
        subtitle: "将当前聚焦的终端窗格水平拆分",
        icon: <Columns2 size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => runSplit("horizontal"),
      },
      "向右 拆分 终端 窗格 split right terminal pane horizontal columns",
    );
    pushAction(
      {
        id: "action-split-down",
        title: "向下拆分终端",
        subtitle: "将当前聚焦的终端窗格垂直拆分",
        icon: <Rows2 size={14} className="shrink-0 text-ink-muted" />,
        hint: "回车",
        run: () => runSplit("vertical"),
      },
      "向下 拆分 终端 窗格 split down terminal pane vertical rows",
    );
    sections.set("快捷操作", actionItems);

    const flat: PaletteItem[] = [];
    for (const section of SECTION_ORDER) {
      const list = sections.get(section) ?? [];
      if (q.trim()) list.sort((a, b) => b.score - a.score);
      flat.push(...list);
    }
    return flat;
  }, [
    query,
    hosts,
    tabs,
    activeTabId,
    snippets,
    terminalFocusedPaneId,
    openTerminalTab,
    openHostTab,
    openSftpTab,
    openDashboard,
    setActiveTab,
    openSettings,
    splitPane,
    requestAction,
    requestSettingsSection,
    showNotice,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (items.length === 0) return 0;
      return Math.min(prev, items.length - 1);
    });
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (items.length > 0) setActiveIndex((prev) => (prev + 1) % items.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const item = items[activeIndex];
      if (item) item.run();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const isOutsideRect = (target: HTMLDialogElement, clientX: number, clientY: number) => {
    const rect = target.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  let lastSection: PaletteSection | null = null;

  return (
    <dialog
      ref={dialogRef}
      aria-label="命令面板"
      className="w-[min(94vw,660px)] bg-surface text-ink border border-line rounded-2xl p-0 m-auto overscroll-contain shadow-2xl shadow-black/50"
      onKeyDown={handleKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        (e.currentTarget as HTMLDialogElement).returnValue = "";
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) {
          pointerDownOutsideRef.current = false;
          return;
        }
        pointerDownOutsideRef.current = isOutsideRect(
          e.currentTarget,
          e.clientX,
          e.clientY,
        );
      }}
      onPointerUp={(e) => {
        if (e.target !== e.currentTarget) {
          pointerDownOutsideRef.current = false;
          return;
        }
        const startedOutside = pointerDownOutsideRef.current;
        pointerDownOutsideRef.current = false;
        if (startedOutside && isOutsideRect(e.currentTarget, e.clientX, e.clientY)) {
          e.currentTarget.close();
        }
      }}
    >
      <div className="flex flex-col max-h-[72vh]">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-line/70 shrink-0">
          <Search size={16} className="text-ink-muted shrink-0" />
          <input
            ref={inputRef}
            autoFocus
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[14px] text-ink placeholder:text-ink-muted/70"
            placeholder="搜索主机、标签页、代码片段或操作…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            spellCheck={false}
            autoComplete="off"
          />
          <kbd className="shrink-0 text-[11.5px] px-1.5 py-0.5 rounded-md border border-line text-ink-muted font-mono-ui">
            Esc
          </kbd>
        </div>

        <div
          ref={listRef}
          className="dialog-scroll flex-1 min-h-0 max-h-[54vh] overflow-y-auto overscroll-contain py-2"
        >
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-ink-muted">
              没有匹配的主机、标签页、代码片段或操作。
            </div>
          ) : (
            items.map((item, index) => {
              const showHeader = item.section !== lastSection;
              lastSection = item.section;
              const active = index === activeIndex;
              return (
                <div key={item.id}>
                  {showHeader ? (
                    <div className="px-4 pt-3 pb-1.5 text-[11.5px] font-semibold tracking-wide text-ink-muted">
                      {item.section}
                    </div>
                  ) : null}
                  <div
                    data-idx={index}
                    className={`flex items-center gap-3 mx-2 px-3 py-2.5 rounded-xl cursor-pointer transition-colors ${
                      active ? "bg-elevated" : "hover:bg-elevated/50"
                    }`}
                    onMouseEnter={() => {
                      if (!active) setActiveIndex(index);
                    }}
                    onClick={() => item.run()}
                  >
                    {item.icon}
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] text-ink truncate">{item.title}</div>
                      <div className="text-[12px] text-ink-muted truncate font-mono-ui">
                        {item.subtitle}
                      </div>
                    </div>
                    {item.pills?.length ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.pills.map((pill) => (
                          <button
                            key={pill.label}
                            type="button"
                            className="h-7 px-2.5 rounded-[10px] border border-line text-[11.5px] text-ink-muted hover:text-ink hover:bg-canvas transition-colors"
                            onClick={(e) => {
                              e.stopPropagation();
                              pill.onClick();
                            }}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {item.hint ? (
                      <span className="shrink-0 text-[11.5px] px-1.5 py-0.5 rounded-md border border-line text-ink-muted">
                        {item.hint}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-3.5 px-4 py-2.5 border-t border-line/70 text-[11.5px] text-ink-muted shrink-0">
          <span>↑↓ 选择</span>
          <span>回车 执行</span>
          <span>Esc 关闭</span>
          <span className="flex-1" />
          <span className="font-mono-ui">共 {items.length} 项</span>
        </div>
      </div>
    </dialog>
  );
}
