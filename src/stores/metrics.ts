import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { HostMetrics } from "../lib/ipc";

interface MetricsState {
  metrics: Record<string, HostMetrics>;
  setMetric: (metrics: HostMetrics) => void;
  setAll: (list: HostMetrics[]) => void;
  clear: () => void;
}

/**
 * Metrics live in a dedicated vanilla store keyed by hostId.
 * Components subscribe through `useHostMetrics(hostId)` — the selector returns
 * only that host's object reference, so a 1.5 KB update for host A never
 * re-renders cards for host B.
 */
export const metricsStore = createStore<MetricsState>((set) => ({
  metrics: {},
  setMetric: (metrics) =>
    set((state) => ({
      metrics: { ...state.metrics, [metrics.hostId]: metrics },
    })),
  setAll: (list) =>
    set((state) => {
      const metrics = { ...state.metrics };
      for (const item of list) metrics[item.hostId] = item;
      return { metrics };
    }),
  clear: () => set({ metrics: {} }),
}));

export function useHostMetrics(hostId: string): HostMetrics | undefined {
  return useStore(metricsStore, (state) => state.metrics[hostId]);
}

/** Non-reactive read for status bars / imperative helpers. */
export function getHostMetrics(hostId: string): HostMetrics | undefined {
  return metricsStore.getState().metrics[hostId];
}
