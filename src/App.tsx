import { useCallback, useEffect, useState } from "react";
import { TopBar } from "./components/layout/TopBar";
import { TofuModal } from "./components/layout/TofuModal";
import { SettingsModal } from "./components/layout/SettingsModal";
import { CommandPalette } from "./components/layout/CommandPalette";
import { Dashboard } from "./components/dashboard/Dashboard";
import { TerminalSplitContainer } from "./components/terminal/TerminalSplitContainer";
import { HostWorkbench } from "./components/workbench/HostWorkbench";
import { SftpBrowser } from "./components/sftp/SftpBrowser";
import {
  getLatestMetrics,
  getWorkspaceLayout,
  installVisibilityBridge,
  onConnectionState,
  onMetricsUpdate,
  onTofuVerify,
  saveWorkspaceLayout,
  setVisibilityState,
  type TofuVerifyRequest,
  type UnlistenFn,
} from "./lib/ipc";
import { metricsStore } from "./stores/metrics";
import { useHostsStore } from "./stores/hosts";
import { useSettingsStore } from "./stores/settings";
import { useSnippetsStore } from "./stores/snippets";
import { buildWorkspaceLayout, useTabsStore } from "./stores/tabs";
import { useUiStore } from "./stores/ui";

/** Map frontend tab kinds to the CONTRACT.md `activeView` vocabulary. */
function toBackendView(kind: string | undefined): string {
  if (kind === "host") return "workbench";
  return kind ?? "none";
}

export default function App() {
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const settingsOpen = useTabsStore((s) => s.settingsOpen);
  const closeSettings = useTabsStore((s) => s.closeSettings);
  const workspaceReady = useTabsStore((s) => s.workspaceReady);
  const restoreWorkspace = useSettingsStore((s) => s.settings.restoreWorkspace);
  const paletteOpen = useUiStore((s) => s.paletteOpen);
  const notice = useUiStore((s) => s.notice);
  const noticeNonce = useUiStore((s) => s.noticeNonce);
  const closePalette = useCallback(() => useUiStore.getState().setPaletteOpen(false), []);

  const [tofuQueue, setTofuQueue] = useState<TofuVerifyRequest[]>([]);

  /* --------------------------- global Ctrl+K --------------------------- */
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        useUiStore.getState().togglePalette();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  /* ------------------- debounced workspace layout save ------------------- */
  useEffect(() => {
    if (!workspaceReady || !restoreWorkspace) return;
    const timer = window.setTimeout(() => {
      const state = useTabsStore.getState();
      const layout = buildWorkspaceLayout(state.tabs, state.activeTabId);
      void saveWorkspaceLayout(layout).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId, workspaceReady, restoreWorkspace]);

  /* ------------------------------ boot + events ------------------------------ */
  useEffect(() => {
    let disposed = false;
    const unsubs: UnlistenFn[] = [];

    const boot = async () => {
      const unlistenMetrics = await onMetricsUpdate((metrics) => {
        metricsStore.getState().setMetric(metrics);
      });
      const unlistenConn = await onConnectionState((state) => {
        useHostsStore.getState().applyConnectionState(state);
      });
      const unlistenTofu = await onTofuVerify((request) => {
        setTofuQueue((queue) => {
          if (queue.some((q) => q.hostId === request.hostId && q.hostPort === request.hostPort)) {
            return queue;
          }
          return [...queue, request];
        });
      });
      if (disposed) {
        unlistenMetrics();
        unlistenConn();
        unlistenTofu();
        return;
      }
      unsubs.push(unlistenMetrics, unlistenConn, unlistenTofu);

      await useSettingsStore.getState().loadSettings();
      await useHostsStore.getState().loadHosts();
      void useSnippetsStore.getState().loadSnippets();

      /* Restore the previous workspace once hosts are loaded (Phase 3). */
      const shouldRestore = useSettingsStore.getState().settings.restoreWorkspace;
      if (shouldRestore) {
        try {
          const layout = await getWorkspaceLayout();
          if (disposed) return;
          useTabsStore
            .getState()
            .restoreWorkspaceLayout(layout, useHostsStore.getState().hosts);
        } catch {
          useTabsStore.getState().markWorkspaceReady();
        }
      } else {
        useTabsStore.getState().markWorkspaceReady();
      }

      try {
        const latest = await getLatestMetrics();
        if (!disposed) metricsStore.getState().setAll(latest);
      } catch {
        // metrics arrive via the event stream anyway
      }
    };
    void boot();

    const detachVisibility = installVisibilityBridge(() => {
      const tabsState = useTabsStore.getState();
      const active = tabsState.tabs.find((t) => t.id === tabsState.activeTabId);
      return {
        activeView: toBackendView(active?.kind),
        activeHostId: active?.hostId ?? null,
      };
    });

    return () => {
      disposed = true;
      for (const unsub of unsubs) unsub();
      detachVisibility();
    };
  }, []);

  /* Report active view changes to the backend scheduler (visibility-aware sampling). */
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const activeKind = activeTab?.kind ?? "none";
  const activeHostId = activeTab?.hostId ?? null;
  useEffect(() => {
    void setVisibilityState(
      document.visibilityState === "visible",
      toBackendView(activeKind),
      activeHostId,
    ).catch(() => {});
  }, [activeKind, activeHostId]);

  const activeTofu = tofuQueue[0] ?? null;
  const terminalTabs = tabs.filter((t) => t.kind === "terminal");

  return (
    <div className="h-full flex flex-col bg-canvas text-ink overflow-hidden">
      <TopBar />

      <main className="flex-1 min-h-0 relative overflow-hidden">
        {/* Non-terminal views (mounted only while active) */}
        <div className={activeKind === "terminal" ? "hidden" : "h-full min-h-0 overflow-auto"}>
          {activeKind === "dashboard" ? <Dashboard /> : null}
          {activeKind === "host" && activeTab ? (
            <HostWorkbench
              key={activeTab.id}
              tab={activeTab}
              visible={activeTabId === activeTab.id}
            />
          ) : null}
          {activeKind === "sftp" && activeTab ? (
            <SftpBrowser key={activeTab.id} tab={activeTab} />
          ) : null}
          {activeKind === "none" ? (
            <div className="h-full flex items-center justify-center text-[13px] text-ink-muted">
              没有打开的标签页
            </div>
          ) : null}
        </div>

        {/* Terminal tabs stay mounted so sessions survive tab switches; only
            the active tab renders through WebGL, and split panes share the budget. */}
        {terminalTabs.map((tab) => {
          const visible = tab.id === activeTabId;
          return (
            <div key={tab.id} className={visible ? "h-full min-h-0" : "hidden"}>
              <TerminalSplitContainer tab={tab} visible={visible} />
            </div>
          );
        })}
      </main>

      <TofuModal
        request={activeTofu}
        onResolved={(hostId) => {
          setTofuQueue((queue) => queue.filter((q) => q.hostId !== hostId));
        }}
      />

      <SettingsModal open={settingsOpen} onClose={closeSettings} />
      <CommandPalette open={paletteOpen} onClose={closePalette} />

      {notice ? (
        <div
          key={noticeNonce}
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 pointer-events-none max-w-[420px] px-4 py-2.5 rounded-xl border border-line bg-elevated text-[13px] text-ink truncate shadow-2xl shadow-black/40"
        >
          {notice}
        </div>
      ) : null}
    </div>
  );
}
