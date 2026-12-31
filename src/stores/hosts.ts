import { create } from "zustand";
import {
  connectHost as ipcConnectHost,
  deleteHost as ipcDeleteHost,
  deleteKnownHost as ipcDeleteKnownHost,
  disconnectHost as ipcDisconnectHost,
  getConnectionStates,
  getHostSnapshots,
  listHosts,
  listKnownHosts,
  probeHostsTcp,
  respondToTofu,
  upsertHost,
  type ConnectionState,
  type HostInput,
  type HostRecord,
  type HostSnapshot,
  type KnownHostRecord,
  type TcpProbeResult,
  type TofuResponseArgs,
} from "../lib/ipc";

interface HostsState {
  hosts: HostRecord[];
  loaded: boolean;
  loadError: string | null;
  connectionStates: Record<string, ConnectionState>;
  snapshots: Record<string, HostSnapshot>;
  probes: Record<string, TcpProbeResult>;
  knownHosts: KnownHostRecord[];
  probing: boolean;

  loadHosts: () => Promise<void>;
  refreshRuntime: () => Promise<void>;
  saveHost: (input: HostInput) => Promise<HostRecord>;
  removeHost: (hostId: string) => Promise<void>;
  connect: (hostId: string) => Promise<void>;
  disconnect: (hostId: string) => Promise<void>;
  probeHosts: (hostIds?: string[]) => Promise<void>;
  applyConnectionState: (state: ConnectionState) => void;
  respondTofu: (args: TofuResponseArgs) => Promise<void>;
  refreshKnownHosts: () => Promise<void>;
  removeKnownHost: (hostPort: string) => Promise<void>;
}

export const useHostsStore = create<HostsState>((set, get) => ({
  hosts: [],
  loaded: false,
  loadError: null,
  connectionStates: {},
  snapshots: {},
  probes: {},
  knownHosts: [],
  probing: false,

  async loadHosts() {
    try {
      const [hosts, states, snapshots, knownHosts] = await Promise.all([
        listHosts(),
        getConnectionStates(),
        getHostSnapshots(),
        listKnownHosts(),
      ]);
      const connMap: Record<string, ConnectionState> = {};
      for (const state of states) connMap[state.hostId] = state;
      const snapMap: Record<string, HostSnapshot> = {};
      for (const snap of snapshots) snapMap[snap.hostId] = snap;
      set({
        hosts,
        connectionStates: { ...connMap, ...get().connectionStates },
        snapshots: snapMap,
        knownHosts,
        loaded: true,
        loadError: null,
      });
    } catch (err) {
      set({
        loaded: true,
        loadError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async refreshRuntime() {
    try {
      const [states, snapshots] = await Promise.all([getConnectionStates(), getHostSnapshots()]);
      const connMap: Record<string, ConnectionState> = {};
      for (const state of states) connMap[state.hostId] = state;
      const snapMap: Record<string, HostSnapshot> = {};
      for (const snap of snapshots) snapMap[snap.hostId] = snap;
      set({ connectionStates: connMap, snapshots: snapMap });
    } catch {
      // non-fatal: runtime caches are best-effort
    }
  },

  async saveHost(input) {
    const record = await upsertHost(input);
    set((state) => {
      const exists = state.hosts.some((h) => h.id === record.id);
      const hosts = exists
        ? state.hosts.map((h) => (h.id === record.id ? record : h))
        : [...state.hosts, record];
      hosts.sort((a, b) => a.sortOrder - b.sortOrder);
      return { hosts };
    });
    void get().refreshRuntime();
    return record;
  },

  async removeHost(hostId) {
    await ipcDeleteHost(hostId);
    set((state) => {
      const connectionStates = { ...state.connectionStates };
      const snapshots = { ...state.snapshots };
      const probes = { ...state.probes };
      delete connectionStates[hostId];
      delete snapshots[hostId];
      delete probes[hostId];
      return {
        hosts: state.hosts.filter((h) => h.id !== hostId),
        connectionStates,
        snapshots,
        probes,
      };
    });
  },

  async connect(hostId) {
    try {
      const state = await ipcConnectHost(hostId);
      get().applyConnectionState(state);
    } catch (err) {
      get().applyConnectionState({
        hostId,
        status: "error",
        activeChannels: 0,
        rttMs: null,
        errorMessage: err instanceof Error ? err.message : String(err),
        updatedAt: Date.now(),
      });
    }
  },

  async disconnect(hostId) {
    await ipcDisconnectHost(hostId);
    get().applyConnectionState({
      hostId,
      status: "disconnected",
      activeChannels: 0,
      rttMs: null,
      errorMessage: null,
      updatedAt: Date.now(),
    });
  },

  async probeHosts(hostIds) {
    const ids = hostIds ?? get().hosts.map((h) => h.id);
    if (ids.length === 0) return;
    set({ probing: true });
    try {
      const results = await probeHostsTcp(ids);
      set((state) => {
        const probes = { ...state.probes };
        for (const result of results) probes[result.hostId] = result;
        return { probes, probing: false };
      });
    } catch {
      set({ probing: false });
    }
  },

  applyConnectionState(state) {
    set((prev) => ({
      connectionStates: { ...prev.connectionStates, [state.hostId]: state },
    }));
  },

  async respondTofu(args) {
    await respondToTofu(args);
    void get().refreshKnownHosts();
  },

  async refreshKnownHosts() {
    try {
      const knownHosts = await listKnownHosts();
      set({ knownHosts });
    } catch {
      // ignore
    }
  },

  async removeKnownHost(hostPort) {
    await ipcDeleteKnownHost(hostPort);
    set((state) => ({
      knownHosts: state.knownHosts.filter((k) => k.hostPort !== hostPort),
    }));
  },
}));
