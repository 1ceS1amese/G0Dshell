import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Braces,
  Columns2,
  FolderTree,
  Minus,
  Plus,
  Rows2,
  Server,
  X,
} from "lucide-react";
import { formatBytes } from "../../lib/format";
import {
  collectLeaves,
  computeSplitLayout,
  MAX_PANES_PER_TAB,
  type DividerLayoutRect,
} from "../../lib/splitTree";
import { refitTerminalPanes } from "../../lib/terminalBridge";
import { useHostMetrics } from "../../stores/metrics";
import { useHostsStore } from "../../stores/hosts";
import { useTabsStore, type Tab } from "../../stores/tabs";
import { QuickSftpDrawer } from "../sftp/QuickSftpDrawer";
import { SnippetsDrawer } from "./SnippetsDrawer";
import { TerminalPane, type TerminalRendererMode } from "./TerminalPane";

interface TerminalSplitContainerProps {
  tab: Tab;
  /** True only while this tab is the active, currently visible tab. */
  visible: boolean;
}

type DrawerMode = "snippets" | "sftp" | null;

const FONT_SIZE_KEY = "g0dshell.terminal.fontSize";
const RENDERER_MODE_KEY = "g0dshell.terminal.rendererMode";
const FONT_SIZE_MIN = 11;
const FONT_SIZE_MAX = 22;
const FONT_SIZE_DEFAULT = 14;

function clampFontSize(value: number): number {
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, value));
}

function loadFontSize(): number {
  try {
    const raw = window.localStorage.getItem(FONT_SIZE_KEY);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) return clampFontSize(parsed);
    }
  } catch {
    // localStorage unavailable (private mode) — fall back to default.
  }
  return FONT_SIZE_DEFAULT;
}

function loadRendererMode(): TerminalRendererMode {
  try {
    const raw = window.localStorage.getItem(RENDERER_MODE_KEY);
    if (raw === "auto" || raw === "dom" || raw === "webgl") return raw;
  } catch {
    // ignore
  }
  return "auto";
}

/**
 * Terminal tab shell:
 * - renders a recursive split tree as stable keyed panes (each pane owns its
 *   xterm.js session, so splitting never restarts existing shells)
 * - draggable 4px dividers clamped to ratio 0.2..0.8
 * - crisp 1px --accent-info focus border + per-pane host badge/close when >1
 * - WebGL context budget: visible tab only, and focused pane only when >2 panes
 * - dual-mode right collapsible drawer (Snippets / SFTP)
 */
export function TerminalSplitContainer({ tab, visible }: TerminalSplitContainerProps) {
  const setFocusedPane = useTabsStore((s) => s.setFocusedPane);
  const splitPane = useTabsStore((s) => s.splitPane);
  const closePane = useTabsStore((s) => s.closePane);
  const setSplitRatio = useTabsStore((s) => s.setSplitRatio);

  const hosts = useHostsStore((s) => s.hosts);
  const hostById = useMemo(
    () => new Map(hosts.map((host) => [host.id, host])),
    [hosts],
  );

  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [renderers, setRenderers] = useState<Record<string, "webgl" | "dom">>({});
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState<number>(() =>
    typeof window === "undefined" ? FONT_SIZE_DEFAULT : loadFontSize(),
  );
  const [rendererMode, setRendererMode] = useState<TerminalRendererMode>(() =>
    typeof window === "undefined" ? "auto" : loadRendererMode(),
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  const tree = tab.splitTree;
  const leaves = useMemo(() => collectLeaves(tree), [tree]);
  const paneCount = leaves.length;
  const focusedLeaf =
    leaves.find((leaf) => leaf.paneId === tab.focusedPaneId) ?? leaves[0] ?? null;
  const focusedPaneId = focusedLeaf?.paneId ?? null;
  const focusedHostId = focusedLeaf?.hostId || tab.hostId || "";
  const paneIds = useMemo(() => leaves.map((leaf) => leaf.paneId), [leaves]);
  const layout = useMemo(() => computeSplitLayout(tree), [tree]);

  const metrics = useHostMetrics(focusedHostId);
  const snapshot = useHostsStore((s) => s.snapshots[focusedHostId]);
  const conn = useHostsStore((s) => s.connectionStates[focusedHostId]);

  const handleRendererChange = useCallback(
    (paneId: string, renderer: "webgl" | "dom") => {
      setRenderers((prev) => (prev[paneId] === renderer ? prev : { ...prev, [paneId]: renderer }));
    },
    [],
  );

  /* Persist terminal typography + renderer preference. */
  useEffect(() => {
    try {
      window.localStorage.setItem(FONT_SIZE_KEY, String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RENDERER_MODE_KEY, rendererMode);
    } catch {
      // ignore
    }
  }, [rendererMode]);

  /* Ctrl+= / Ctrl+- / Ctrl+0 zoom while this terminal tab is visible. */
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key;
      const code = event.code;
      const zoomIn =
        key === "=" || key === "+" || code === "Equal" || code === "NumpadAdd";
      const zoomOut =
        key === "-" || key === "_" || code === "Minus" || code === "NumpadSubtract";
      const reset = key === "0" || code === "Digit0" || code === "Numpad0";
      if (!zoomIn && !zoomOut && !reset) return;
      event.preventDefault();
      event.stopPropagation();
      if (reset) {
        setFontSize(FONT_SIZE_DEFAULT);
      } else {
        setFontSize((prev) => clampFontSize(prev + (zoomIn ? 1 : -1)));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [visible]);

  /* Refit every pane whenever splits change, dividers drag, or drawer toggles. */
  useEffect(() => {
    if (!visible) return;
    const raf = window.requestAnimationFrame(() => {
      refitTerminalPanes(paneIds);
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tree, drawerMode]);

  const startDividerDrag = (event: React.PointerEvent, divider: DividerLayoutRect) => {
    event.preventDefault();
    event.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const direction = divider.direction;
    const pathKey = divider.path.join(".");
    setDraggingPath(pathKey);

    const onMove = (ev: PointerEvent) => {
      const relX = (ev.clientX - rect.left) / rect.width;
      const relY = (ev.clientY - rect.top) / rect.height;
      const raw =
        direction === "horizontal"
          ? (relX - divider.regionLeft) / divider.regionWidth
          : (relY - divider.regionTop) / divider.regionHeight;
      setSplitRatio(tab.id, divider.path, raw);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      setDraggingPath(null);
      window.requestAnimationFrame(() => refitTerminalPanes(paneIds));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    document.body.style.cursor = direction === "horizontal" ? "col-resize" : "row-resize";
  };

  if (!tree || !focusedPaneId) {
    return (
      <div className="h-full flex items-center justify-center text-[13px] text-ink-muted bg-canvas">
        此终端标签页暂无窗格。
      </div>
    );
  }

  const osLine = metrics
    ? `${metrics.osInfo} · ${metrics.kernel}`
    : snapshot
      ? `${snapshot.osInfo} · ${snapshot.kernel}`
      : "—";
  const memLine = metrics
    ? `${formatBytes(metrics.memUsedBytes, 0)} / ${formatBytes(metrics.memTotalBytes, 0)}`
    : snapshot
      ? formatBytes(snapshot.memTotalBytes, 0)
      : "—";
  const activeRenderer = renderers[focusedPaneId] ?? "dom";

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={containerRef}
          className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-canvas"
        >
          {layout.panes.map((pane) => {
            const focused = pane.paneId === focusedPaneId;
            const host =
              hostById.get(pane.hostId) ??
              (tab.hostId ? hostById.get(tab.hostId) : undefined);
            const allowWebgl = visible && (paneCount <= 2 || focused);
            const paneHostId = pane.hostId || tab.hostId || "";
            return (
              <div
                key={pane.paneId}
                className={`absolute box-border flex flex-col overflow-hidden bg-canvas border ${
                  focused ? "border-info" : "border-line/60"
                }`}
                style={{
                  left: `${pane.left * 100}%`,
                  top: `${pane.top * 100}%`,
                  width: `${pane.width * 100}%`,
                  height: `${pane.height * 100}%`,
                }}
                onMouseDownCapture={() => {
                  if (!focused) setFocusedPane(tab.id, pane.paneId);
                }}
                onFocusCapture={() => {
                  if (!focused) setFocusedPane(tab.id, pane.paneId);
                }}
              >
                {paneCount > 1 ? (
                  <div className="h-10 shrink-0 flex items-center gap-2 px-3 border-b border-line/70 bg-surface text-[12px] text-ink-muted">
                    <Server size={14} className="shrink-0" />
                    <span className="truncate text-[13px] font-medium text-ink">
                      {host?.name ?? tab.hostName ?? (paneHostId || "终端")}
                    </span>
                    {host ? (
                      <span className="truncate font-mono-ui hidden sm:inline">
                        {host.username}@{host.host}:{host.port}
                      </span>
                    ) : null}
                    <span
                      className={`shrink-0 text-[12px] px-2 py-0.5 rounded-full border ${
                        focused ? "border-info/50 text-info" : "border-line text-ink-muted"
                      }`}
                    >
                      {focused ? "当前" : "窗格"}
                    </span>
                    <span className="flex-1" />
                    <button
                      type="button"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-ink-muted hover:text-danger hover:bg-elevated shrink-0"
                      title="关闭窗格"
                      aria-label="关闭窗格"
                      onClick={(e) => {
                        e.stopPropagation();
                        closePane(tab.id, pane.paneId);
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ) : null}
                <div className="flex-1 min-h-0 min-w-0 px-2.5 py-2">
                  <TerminalPane
                    paneId={pane.paneId}
                    tabId={tab.id}
                    hostId={paneHostId}
                    visible={visible}
                    focused={focused}
                    allowWebgl={allowWebgl}
                    fontSize={fontSize}
                    rendererMode={rendererMode}
                    onRendererChange={handleRendererChange}
                  />
                </div>
              </div>
            );
          })}

          {layout.dividers.map((divider) => {
            const horizontal = divider.direction === "horizontal";
            const x = divider.regionLeft + divider.regionWidth * divider.ratio;
            const y = divider.regionTop + divider.regionHeight * divider.ratio;
            const style = horizontal
              ? {
                  left: `${x * 100}%`,
                  top: `${divider.regionTop * 100}%`,
                  height: `${divider.regionHeight * 100}%`,
                  width: 4,
                  transform: "translateX(-50%)",
                }
              : {
                  left: `${divider.regionLeft * 100}%`,
                  top: `${y * 100}%`,
                  width: `${divider.regionWidth * 100}%`,
                  height: 4,
                  transform: "translateY(-50%)",
                };
            const pathKey = divider.path.join(".");
            const dragging = draggingPath === pathKey;
            return (
              <div
                key={`divider-${pathKey}`}
                role="separator"
                aria-orientation={horizontal ? "vertical" : "horizontal"}
                aria-valuenow={Math.round(divider.ratio * 100)}
                aria-valuemin={20}
                aria-valuemax={80}
                title="拖动调整窗格大小"
                className={`group absolute z-20 flex items-center justify-center touch-none select-none ${
                  horizontal ? "cursor-col-resize" : "cursor-row-resize"
                }`}
                style={style}
                onPointerDown={(e) => startDividerDrag(e, divider)}
              >
                <div
                  className={`${
                    horizontal ? "w-px h-full" : "h-px w-full"
                  } ${dragging ? "bg-info" : "bg-line group-hover:bg-info"}`}
                />
              </div>
            );
          })}
        </div>

        {drawerMode ? (
          <aside className="w-[340px] max-w-[50%] shrink-0 border-l border-line min-h-0 flex flex-col">
            {drawerMode === "snippets" ? (
              <SnippetsDrawer
                hostId={focusedHostId}
                paneId={focusedPaneId}
                onClose={() => setDrawerMode(null)}
              />
            ) : (
              <QuickSftpDrawer hostId={focusedHostId} />
            )}
          </aside>
        ) : null}
      </div>

      {/* Minimal bottom status bar */}
      <footer className="h-10 px-3 shrink-0 flex items-center gap-2 overflow-x-auto whitespace-nowrap border-t border-line/70 bg-surface text-[12px] text-ink-muted tnum">
        <span className="text-ink truncate max-w-[120px]" title={tab.hostName ?? "终端"}>
          {tab.hostName ?? "终端"}
        </span>
        <span className="truncate max-w-[200px]" title={osLine}>
          {osLine}
        </span>
        <span className="truncate max-w-[140px]" title={memLine}>
          内存 {memLine}
        </span>
        <span className="flex-1" />
        <span className="shrink-0" title="当前标签页的窗格数（最多 4 个）">
          窗格 {paneCount}/{MAX_PANES_PER_TAB}
        </span>
        <span className="shrink-0" title="网络往返延迟">
          延迟 {conn?.rttMs !== null && conn?.rttMs !== undefined ? `${conn.rttMs} ms` : "—"}
        </span>
        <span className="shrink-0" title="SSH 复用通道数">通道 {conn?.activeChannels ?? 0}</span>

        <div
          className="inline-flex shrink-0 items-center h-8 rounded-xl border border-line bg-canvas overflow-hidden"
          title="终端字号（Ctrl+= 放大 · Ctrl+- 缩小 · Ctrl+0 重置）"
        >
          <button
            type="button"
            className="inline-flex items-center justify-center w-7 h-full text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted transition-colors"
            onClick={() => setFontSize((prev) => clampFontSize(prev - 1))}
            disabled={fontSize <= FONT_SIZE_MIN}
            title="减小终端字号 (Ctrl+-)"
            aria-label="减小终端字号"
          >
            <Minus size={13} />
          </button>
          <span
            className="w-12 text-center text-[12.5px] text-ink tnum select-none"
            title="当前终端字号"
          >
            {fontSize}px
          </span>
          <button
            type="button"
            className="inline-flex items-center justify-center w-7 h-full text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted transition-colors"
            onClick={() => setFontSize((prev) => clampFontSize(prev + 1))}
            disabled={fontSize >= FONT_SIZE_MAX}
            title="增大终端字号 (Ctrl+=)"
            aria-label="增大终端字号"
          >
            <Plus size={13} />
          </button>
        </div>

        <button
          type="button"
          className={`inline-flex shrink-0 items-center gap-1.5 h-8 px-2 rounded-xl border text-[12.5px] transition-colors ${
            activeRenderer === "webgl"
              ? "border-info/35 bg-info/15 text-info hover:bg-info/25"
              : "border-line text-ink hover:bg-elevated"
          }`}
          onClick={() => setRendererMode(activeRenderer === "webgl" ? "dom" : "webgl")}
          title={`当前使用 ${
            activeRenderer === "webgl"
              ? "WebGL 加速渲染"
              : "原生 DOM 渲染（Windows ClearType 更锐利）"
          }，点击切换为 ${activeRenderer === "webgl" ? "清晰(DOM)" : "加速(WebGL)"}。默认自动模式：100% 缩放优先清晰 DOM，高分屏启用 WebGL。`}
          aria-label={activeRenderer === "webgl" ? "切换为清晰 DOM 渲染" : "切换为加速 WebGL 渲染"}
        >
          {activeRenderer === "webgl" ? "加速(WebGL)" : "清晰(DOM)"}
        </button>

        <span className="h-3 w-px bg-line shrink-0" aria-hidden="true" />

        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1.5 h-8 px-2 rounded-xl border border-line text-[12.5px] text-ink hover:bg-elevated disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted transition-colors"
          onClick={() => splitPane(tab.id, focusedPaneId, "horizontal")}
          disabled={paneCount >= MAX_PANES_PER_TAB}
          title={
            paneCount >= MAX_PANES_PER_TAB
              ? "每个标签页最多支持 4 个窗格"
              : "将当前窗格左右分屏"
          }
        >
          <Columns2 size={15} />
          左右分屏
        </button>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1.5 h-8 px-2 rounded-xl border border-line text-[12.5px] text-ink hover:bg-elevated disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-muted transition-colors"
          onClick={() => splitPane(tab.id, focusedPaneId, "vertical")}
          disabled={paneCount >= MAX_PANES_PER_TAB}
          title={
            paneCount >= MAX_PANES_PER_TAB
              ? "每个标签页最多支持 4 个窗格"
              : "将当前窗格上下分屏"
          }
        >
          <Rows2 size={15} />
          上下分屏
        </button>

        <span className="h-3 w-px bg-line shrink-0" aria-hidden="true" />

        <button
          type="button"
          className={`inline-flex shrink-0 items-center gap-1.5 h-8 px-2 rounded-xl border text-[12.5px] transition-colors ${
            drawerMode === "snippets"
              ? "border-info/60 bg-info/15 text-info"
              : "border-line text-ink hover:bg-elevated"
          }`}
          onClick={() => setDrawerMode((prev) => (prev === "snippets" ? null : "snippets"))}
          title="展开或收起快捷命令"
          aria-pressed={drawerMode === "snippets"}
        >
          <Braces size={15} />
          快捷命令
        </button>
        <button
          type="button"
          className={`inline-flex shrink-0 items-center gap-1.5 h-8 px-2 rounded-xl border text-[12.5px] transition-colors ${
            drawerMode === "sftp"
              ? "border-info/60 bg-info/15 text-info"
              : "border-line text-ink hover:bg-elevated"
          }`}
          onClick={() => setDrawerMode((prev) => (prev === "sftp" ? null : "sftp"))}
          title="展开或收起快速文件"
          aria-pressed={drawerMode === "sftp"}
        >
          <FolderTree size={15} />
          快速文件
        </button>
      </footer>
    </div>
  );
}
