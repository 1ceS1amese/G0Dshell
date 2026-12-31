import { create } from "zustand";
import type {
  HostRecord,
  SavedTabDescriptor,
  SplitDirection,
  TerminalSplitNode,
  WorkspaceLayout,
} from "../lib/ipc";
import {
  clampSplitRatio,
  collectLeaves,
  countLeaves,
  createLeaf,
  findLeaf,
  firstLeaf,
  MAX_PANES_PER_TAB,
  removeLeafNode,
  splitLeafNode,
  updateSplitRatio,
} from "../lib/splitTree";

export type TabKind = "dashboard" | "host" | "terminal" | "sftp";

export interface Tab {
  id: string;
  kind: TabKind;
  title: string;
  hostId: string | null;
  hostName: string | null;
  hostPort: string | null;
  sessionId: string | null;
  sftpPath: string | null;
  splitTree: TerminalSplitNode | null;
  focusedPaneId: string | null;
}

const DASHBOARD_TAB: Tab = {
  id: "dashboard",
  kind: "dashboard",
  title: "仪表盘",
  hostId: null,
  hostName: null,
  hostPort: null,
  sessionId: null,
  sftpPath: null,
  splitTree: null,
  focusedPaneId: null,
};

function parseTrailingCounter(id: string): number {
  const match = /-(\d+)$/.exec(id);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function defaultTitle(kind: TabKind, hostName: string): string {
  if (kind === "terminal") return `终端 · ${hostName}`;
  if (kind === "sftp") return `文件 · ${hostName}`;
  return hostName;
}

/**
 * Build the persisted workspace snapshot (CONTRACT_PHASE3.md §1).
 * Exported so App can debounce `save_workspace_layout` on tab changes.
 */
export function buildWorkspaceLayout(tabs: Tab[], activeTabId: string): WorkspaceLayout {
  return {
    version: 1,
    activeTabId,
    tabs: tabs.map<SavedTabDescriptor>((tab) => ({
      id: tab.id,
      kind: tab.kind,
      title: tab.title,
      hostId: tab.hostId,
      sftpPath: tab.sftpPath,
      splitTree: tab.kind === "terminal" ? tab.splitTree : null,
    })),
  };
}

interface TabsState {
  tabs: Tab[];
  activeTabId: string;
  settingsOpen: boolean;
  workspaceReady: boolean;

  openDashboard: () => void;
  openHostTab: (host: HostRecord) => void;
  openTerminalTab: (host: HostRecord) => string;
  openSftpTab: (host: HostRecord) => string;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  moveTab: (sourceId: string, targetId: string) => void;
  setTabSession: (tabId: string, sessionId: string) => void;
  markTabClosed: (tabId: string, exitStatus: number | null) => void;
  openSettings: () => void;
  closeSettings: () => void;

  /* Phase 3 — terminal split panes + workspace restore */
  setFocusedPane: (tabId: string, paneId: string) => void;
  splitPane: (tabId: string, paneId: string, direction: SplitDirection) => void;
  closePane: (tabId: string, paneId: string) => void;
  setSplitRatio: (tabId: string, path: number[], ratio: number) => void;
  restoreWorkspaceLayout: (layout: WorkspaceLayout | null, hosts: HostRecord[]) => void;
  markWorkspaceReady: () => void;
}

let tabCounter = 1;
let paneCounter = 1;

function nextPaneId(used?: Set<string>): string {
  let id = `pane-${paneCounter++}`;
  while (used?.has(id)) id = `pane-${paneCounter++}`;
  used?.add(id);
  return id;
}

export const useTabsStore = create<TabsState>((set, get) => ({
  tabs: [DASHBOARD_TAB],
  activeTabId: DASHBOARD_TAB.id,
  settingsOpen: false,
  workspaceReady: false,

  openDashboard() {
    const { tabs } = get();
    const hasDashboard = tabs.some((t) => t.kind === "dashboard");
    set({
      tabs: hasDashboard ? tabs : [DASHBOARD_TAB, ...tabs],
      activeTabId: DASHBOARD_TAB.id,
    });
  },

  openHostTab(host) {
    const existing = get().tabs.find((t) => t.kind === "host" && t.hostId === host.id);
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }
    const tab: Tab = {
      id: `host-${host.id}-${tabCounter++}`,
      kind: "host",
      title: host.name,
      hostId: host.id,
      hostName: host.name,
      hostPort: `${host.host}:${host.port}`,
      sessionId: null,
      sftpPath: null,
      splitTree: null,
      focusedPaneId: null,
    };
    set((state) => ({ tabs: [...state.tabs, tab], activeTabId: tab.id }));
  },

  openTerminalTab(host) {
    const paneId = nextPaneId();
    const tab: Tab = {
      id: `term-${host.id}-${tabCounter++}`,
      kind: "terminal",
      title: `终端 · ${host.name}`,
      hostId: host.id,
      hostName: host.name,
      hostPort: `${host.host}:${host.port}`,
      sessionId: null,
      sftpPath: null,
      splitTree: createLeaf(paneId, host.id),
      focusedPaneId: paneId,
    };
    set((state) => ({ tabs: [...state.tabs, tab], activeTabId: tab.id }));
    return tab.id;
  },

  openSftpTab(host) {
    const existing = get().tabs.find((t) => t.kind === "sftp" && t.hostId === host.id);
    if (existing) {
      set({ activeTabId: existing.id });
      return existing.id;
    }
    const tab: Tab = {
      id: `sftp-${host.id}-${tabCounter++}`,
      kind: "sftp",
      title: `文件 · ${host.name}`,
      hostId: host.id,
      hostName: host.name,
      hostPort: `${host.host}:${host.port}`,
      sessionId: null,
      sftpPath: null,
      splitTree: null,
      focusedPaneId: null,
    };
    set((state) => ({ tabs: [...state.tabs, tab], activeTabId: tab.id }));
    return tab.id;
  },

  closeTab(tabId) {
    set((state) => {
      const index = state.tabs.findIndex((t) => t.id === tabId);
      if (index < 0) return state;
      const closing = state.tabs[index];
      if (closing.kind === "dashboard") return state;
      const tabs = state.tabs.filter((t) => t.id !== tabId);
      if (tabs.length === 0) tabs.push({ ...DASHBOARD_TAB });
      let activeTabId = state.activeTabId;
      if (state.activeTabId === tabId) {
        const next = tabs[Math.min(index, tabs.length - 1)] ?? tabs[0];
        activeTabId = next ? next.id : "dashboard";
      }
      return { tabs, activeTabId };
    });
  },

  setActiveTab(tabId) {
    set({ activeTabId: tabId });
  },

  moveTab(sourceId, targetId) {
    if (sourceId === targetId) return;
    set((state) => {
      const source = state.tabs.find((t) => t.id === sourceId);
      if (!source || source.kind === "dashboard") return state;
      const rest = state.tabs.filter((t) => t.id !== sourceId);
      const targetIndex = rest.findIndex((t) => t.id === targetId);
      if (targetIndex < 0) return state;
      // The pinned dashboard tab is always first and never displaced.
      const insertAt = targetIndex + 1;
      rest.splice(insertAt, 0, source);
      const dashboard = rest.find((t) => t.kind === "dashboard");
      const others = rest.filter((t) => t.kind !== "dashboard");
      return { tabs: dashboard ? [dashboard, ...others] : others };
    });
  },

  setTabSession(tabId, sessionId) {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, sessionId } : t)),
    }));
  },

  markTabClosed(tabId, exitStatus) {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const base = t.title.replace(/\s*\((?:exited|已退出)[^)]*\)$/, "");
        return {
          ...t,
          sessionId: null,
          title:
            exitStatus !== null
              ? `${base} (已退出 ${exitStatus})`
              : `${base} (已退出)`,
        };
      }),
    }));
  },

  openSettings() {
    set({ settingsOpen: true });
  },

  closeSettings() {
    set({ settingsOpen: false });
  },

  /* ------------------------- Phase 3 split panes ------------------------- */

  setFocusedPane(tabId, paneId) {
    set((state) => {
      const tab = state.tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== "terminal" || tab.focusedPaneId === paneId) return state;
      if (!findLeaf(tab.splitTree, paneId)) return state;
      return {
        tabs: state.tabs.map((t) =>
          t.id === tabId ? { ...t, focusedPaneId: paneId } : t,
        ),
      };
    });
  },

  splitPane(tabId, paneId, direction) {
    set((state) => {
      const tab = state.tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== "terminal" || !tab.splitTree) return state;
      if (countLeaves(tab.splitTree) >= MAX_PANES_PER_TAB) return state;
      const target = findLeaf(tab.splitTree, paneId) ?? firstLeaf(tab.splitTree);
      if (!target) return state;
      const newPaneId = nextPaneId();
      const hostId = target.hostId || tab.hostId || "";
      const newLeaf = createLeaf(newPaneId, hostId);
      const nextTree = splitLeafNode(tab.splitTree, target.paneId, direction, newLeaf);
      if (!nextTree) return state;
      return {
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? { ...t, splitTree: nextTree, focusedPaneId: newPaneId }
            : t,
        ),
      };
    });
  },

  closePane(tabId, paneId) {
    set((state) => {
      const tab = state.tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== "terminal" || !tab.splitTree) return state;
      if (countLeaves(tab.splitTree) <= 1) return state;
      const nextTree = removeLeafNode(tab.splitTree, paneId);
      if (!nextTree) return state;
      const leaves = collectLeaves(nextTree);
      if (leaves.length === 0) return state;
      let focusedPaneId = tab.focusedPaneId;
      if (!focusedPaneId || focusedPaneId === paneId || !findLeaf(nextTree, focusedPaneId)) {
        focusedPaneId = leaves[0].paneId;
      }
      return {
        tabs: state.tabs.map((t) =>
          t.id === tabId ? { ...t, splitTree: nextTree, focusedPaneId } : t,
        ),
      };
    });
  },

  setSplitRatio(tabId, path, ratio) {
    const clamped = clampSplitRatio(ratio);
    set((state) => {
      const tab = state.tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== "terminal" || !tab.splitTree) return state;
      const nextTree = updateSplitRatio(tab.splitTree, path, clamped);
      if (nextTree === tab.splitTree) return state;
      return {
        tabs: state.tabs.map((t) =>
          t.id === tabId ? { ...t, splitTree: nextTree } : t,
        ),
      };
    });
  },

  restoreWorkspaceLayout(layout, hosts) {
    if (!layout || !Array.isArray(layout.tabs) || layout.tabs.length === 0) {
      set({ tabs: [{ ...DASHBOARD_TAB }], activeTabId: DASHBOARD_TAB.id, workspaceReady: true });
      return;
    }
    const hostById = new Map<string, HostRecord>(hosts.map((h) => [h.id, h]));
    const validHostIds = new Set(hostById.keys());
    const usedPaneIds = new Set<string>();
    const restored: Tab[] = [{ ...DASHBOARD_TAB }];
    const seenTabIds = new Set<string>([DASHBOARD_TAB.id]);

    const normalizeTree = (
      node: TerminalSplitNode | null | undefined,
      fallbackHostId: string,
    ): TerminalSplitNode | null => {
      if (!node) return null;
      if (node.type === "leaf") {
        const hostId = node.hostId ?? fallbackHostId;
        if (!hostId || !validHostIds.has(hostId)) return null;
        let paneId = node.paneId;
        if (!paneId || usedPaneIds.has(paneId)) {
          paneId = nextPaneId(usedPaneIds);
        } else {
          usedPaneIds.add(paneId);
          paneCounter = Math.max(paneCounter, parseTrailingCounter(paneId) + 1);
        }
        return { type: "leaf", paneId, hostId };
      }
      if (node.type === "split" && node.first && node.second) {
        const first = normalizeTree(node.first, fallbackHostId);
        const second = normalizeTree(node.second, fallbackHostId);
        if (!first && !second) return null;
        if (!first) return second;
        if (!second) return first;
        return {
          type: "split",
          direction: node.direction === "vertical" ? "vertical" : "horizontal",
          ratio:
            typeof node.ratio === "number" ? clampSplitRatio(node.ratio) : 0.5,
          first,
          second,
        };
      }
      return null;
    };

    for (const descriptor of layout.tabs) {
      if (!descriptor || typeof descriptor.id !== "string") continue;
      tabCounter = Math.max(tabCounter, parseTrailingCounter(descriptor.id) + 1);
      if (descriptor.kind === "dashboard") continue;
      if (
        descriptor.kind !== "host" &&
        descriptor.kind !== "terminal" &&
        descriptor.kind !== "sftp"
      ) {
        continue;
      }
      const hostId = descriptor.hostId;
      if (!hostId || !validHostIds.has(hostId)) continue;
      const host = hostById.get(hostId)!;
      const hostName = host.name;
      const hostPort = `${host.host}:${host.port}`;
      let tabId = descriptor.id;
      if (!tabId || seenTabIds.has(tabId)) {
        tabId = `${descriptor.kind}-${hostId}-${tabCounter++}`;
      }
      seenTabIds.add(tabId);
      const storedTitle =
        typeof descriptor.title === "string" && descriptor.title.trim()
          ? descriptor.title
              .replace(/^SSH · /, "终端 · ")
              .replace(/^SFTP · /, "文件 · ")
          : defaultTitle(descriptor.kind, hostName);
      const title = storedTitle;

      if (descriptor.kind === "terminal") {
        let splitTree = normalizeTree(descriptor.splitTree, hostId);
        if (!splitTree) {
          const paneId = nextPaneId(usedPaneIds);
          splitTree = createLeaf(paneId, hostId);
        }
        const leaves = collectLeaves(splitTree);
        restored.push({
          id: tabId,
          kind: "terminal",
          title,
          hostId,
          hostName,
          hostPort,
          sessionId: null,
          sftpPath: descriptor.sftpPath ?? null,
          splitTree,
          focusedPaneId: leaves[0]?.paneId ?? null,
        });
        continue;
      }

      restored.push({
        id: tabId,
        kind: descriptor.kind,
        title,
        hostId,
        hostName,
        hostPort,
        sessionId: null,
        sftpPath: descriptor.sftpPath ?? null,
        splitTree: null,
        focusedPaneId: null,
      });
    }

    const activeTabId = restored.some((t) => t.id === layout.activeTabId)
      ? layout.activeTabId
      : DASHBOARD_TAB.id;
    set({ tabs: restored, activeTabId, workspaceReady: true });
  },

  markWorkspaceReady() {
    set({ workspaceReady: true });
  },
}));
