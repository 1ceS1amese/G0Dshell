import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Pencil,
  PlugZap,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import {
  deletePortForward,
  getPortForwardStates,
  listPortForwards,
  onPortForwardState,
  startPortForward,
  stopPortForward,
  upsertPortForward,
  wbListNetwork,
  type NetworkListResult,
  type PortForwardPreset,
  type PortForwardState,
  type UnlistenFn,
} from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";

interface NetworkTabProps {
  hostId: string;
  visible: boolean;
  useSudo: boolean;
}

const socketStates: Record<string, string> = {
  LISTEN: "监听中", UNCONN: "未连接", ESTAB: "已建立", ESTABLISHED: "已建立",
  "SYN-SENT": "正在连接", "SYN-RECV": "已收到连接请求", "TIME-WAIT": "等待超时",
  "CLOSE-WAIT": "等待关闭", "FIN-WAIT-1": "等待终止 1", "FIN-WAIT-2": "等待终止 2",
  "LAST-ACK": "等待最终确认", CLOSING: "关闭中", CLOSED: "已关闭",
};

function socketState(state: string) {
  return socketStates[state.replaceAll("_", "-")] ?? state;
}

const th =
  "sticky top-0 z-10 bg-surface border-b border-line px-4 py-2.5 text-[12px] font-medium text-ink-muted whitespace-nowrap";
const td = "px-4 py-2.5 border-b border-line/60 text-[13px] whitespace-nowrap";

/* ------------------------------------------------------------------ */
/* Port-forward preset create/edit dialog                              */
/* ------------------------------------------------------------------ */

interface PortForwardFormProps {
  open: boolean;
  hostId: string;
  preset: PortForwardPreset | null;
  onClose: () => void;
  onSaved: (preset: PortForwardPreset) => void;
}

const fieldCls =
  "h-9 w-full px-2 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info tnum";

function PortForwardFormDialog({
  open,
  hostId,
  preset,
  onClose,
  onSaved,
}: PortForwardFormProps) {
  const [name, setName] = useState("");
  const [localHost, setLocalHost] = useState("127.0.0.1");
  const [localPort, setLocalPort] = useState("8080");
  const [remoteHost, setRemoteHost] = useState("127.0.0.1");
  const [remotePort, setRemotePort] = useState("80");
  const [autoStart, setAutoStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (preset) {
      setName(preset.name);
      setLocalHost(preset.localHost);
      setLocalPort(String(preset.localPort));
      setRemoteHost(preset.remoteHost);
      setRemotePort(String(preset.remotePort));
      setAutoStart(preset.autoStart);
    } else {
      setName("");
      setLocalHost("127.0.0.1");
      setLocalPort("8080");
      setRemoteHost("127.0.0.1");
      setRemotePort("80");
      setAutoStart(false);
    }
  }, [open, preset]);

  const submit = async () => {
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("请输入预设名称。");
      return;
    }
    if (!localHost.trim() || !remoteHost.trim()) {
      setError("请填写本地地址和远程地址。");
      return;
    }
    const lp = Number.parseInt(localPort, 10);
    const rp = Number.parseInt(remotePort, 10);
    if (!Number.isInteger(lp) || lp < 1 || lp > 65535) {
      setError("本地端口必须在 1 到 65535 之间。");
      return;
    }
    if (!Number.isInteger(rp) || rp < 1 || rp > 65535) {
      setError("远程端口必须在 1 到 65535 之间。");
      return;
    }
    setBusy(true);
    try {
      const saved = await upsertPortForward({
        id: preset?.id ?? null,
        hostId,
        name: trimmedName,
        localHost: localHost.trim(),
        localPort: lp,
        remoteHost: remoteHost.trim(),
        remotePort: rp,
        autoStart,
      });
      onSaved(saved);
    } catch (err) {
      setError(`保存预设失败 · ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell
      open={open}
      title={preset ? "编辑端口转发预设" : "新建端口转发预设"}
      subtitle="通过该主机的 SSH 连接，将本地 TCP 端口转发到远程地址（-L）。"
      onClose={() => {
        if (!busy) onClose();
      }}
      widthClass="w-[min(92vw,500px)]"
      footer={
        <>
          <button
            type="button"
            className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25 disabled:opacity-50"
            onClick={() => void submit()}
            disabled={busy}
          >
            {busy ? "正在保存…" : "保存预设"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[13px] text-ink-muted">预设名称</span>
          <input
            autoFocus
            className={fieldCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如 Grafana 监控面板"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">本地地址</span>
            <input
              className={fieldCls}
              value={localHost}
              onChange={(e) => setLocalHost(e.target.value)}
              placeholder="127.0.0.1"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">本地端口</span>
            <input
              className={fieldCls}
              inputMode="numeric"
              value={localPort}
              onChange={(e) => setLocalPort(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="8080"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">远程地址</span>
            <input
              className={fieldCls}
              value={remoteHost}
              onChange={(e) => setRemoteHost(e.target.value)}
              placeholder="127.0.0.1"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">远程端口</span>
            <input
              className={fieldCls}
              inputMode="numeric"
              value={remotePort}
              onChange={(e) => setRemotePort(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="80"
            />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={autoStart}
            onChange={(e) => setAutoStart(e.target.checked)}
          />
          连接主机后自动启动
        </label>
        <div className="text-[13px] text-ink-muted font-mono-ui tnum border border-line rounded-xl bg-canvas px-4 py-2.5">
          {localHost || "127.0.0.1"}:{localPort || "—"} → {remoteHost || "127.0.0.1"}:
          {remotePort || "—"}
        </div>
        {error ? (
          <p className="px-2 py-1.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </DialogShell>
  );
}

/* ------------------------------------------------------------------ */
/* Network tab                                                         */
/* ------------------------------------------------------------------ */

export function NetworkTab({ hostId, visible, useSudo }: NetworkTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [result, setResult] = useState<NetworkListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [presets, setPresets] = useState<PortForwardPreset[]>([]);
  const [pfStates, setPfStates] = useState<Record<string, PortForwardState>>({});
  const [pfError, setPfError] = useState<string | null>(null);
  const [pfBusy, setPfBusy] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PortForwardPreset | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PortForwardPreset | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const refreshSockets = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await wbListNetwork(hostId, useSudo);
        setResult(res);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [hostId, useSudo],
  );

  useEffect(() => {
    if (!active) return;
    void refreshSockets(true);
    const timer = window.setInterval(() => {
      void refreshSockets(false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [active, refreshSockets]);

  const refreshPresets = useCallback(async () => {
    try {
      const [list, states] = await Promise.all([
        listPortForwards(hostId),
        getPortForwardStates(),
      ]);
      setPresets(list);
      const map: Record<string, PortForwardState> = {};
      for (const state of states) map[state.presetId] = state;
      setPfStates(map);
      setPfError(null);
    } catch (err) {
      setPfError(err instanceof Error ? err.message : String(err));
    }
  }, [hostId]);

  useEffect(() => {
    void refreshPresets();
    let cancelled = false;
    let unlisten: UnlistenFn | null = null;
    void onPortForwardState((state) => {
      if (cancelled) return;
      setPfStates((prev) => ({ ...prev, [state.presetId]: state }));
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [refreshPresets]);

  const sockets = useMemo(() => {
    const list = result?.items ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.proto.toLowerCase().includes(q) ||
        item.state.toLowerCase().includes(q) ||
        socketState(item.state).includes(q) ||
        item.localAddr.toLowerCase().includes(q) ||
        item.peerAddr.toLowerCase().includes(q) ||
        item.process.toLowerCase().includes(q),
    );
  }, [result, query]);

  const handleStart = async (presetId: string) => {
    setPfBusy(presetId);
    setPfError(null);
    try {
      const state = await startPortForward(presetId);
      setPfStates((prev) => ({ ...prev, [presetId]: state }));
    } catch (err) {
      setPfError(err instanceof Error ? err.message : String(err));
    } finally {
      setPfBusy(null);
    }
  };

  const handleStop = async (presetId: string) => {
    const preset = presets.find((p) => p.id === presetId);
    setPfBusy(presetId);
    setPfError(null);
    try {
      await stopPortForward(presetId);
      setPfStates((prev) => ({
        ...prev,
        [presetId]: {
          presetId,
          hostId: preset?.hostId ?? hostId,
          active: false,
          activeConnections: 0,
          errorMessage: null,
        },
      }));
    } catch (err) {
      setPfError(err instanceof Error ? err.message : String(err));
    } finally {
      setPfBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setPfError(null);
    try {
      const state = pfStates[deleteTarget.id];
      if (state?.active) {
        await stopPortForward(deleteTarget.id).catch(() => {});
      }
      await deletePortForward(deleteTarget.id);
      setDeleteTarget(null);
      await refreshPresets();
    } catch (err) {
      setPfError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col bg-canvas p-5 lg:p-6 gap-5 overflow-auto">
      {/* Sockets half */}
      <div className="flex-1 min-h-72 flex flex-col gap-4 overflow-auto">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 rounded-2xl border border-line/70 bg-surface shrink-0">
          <div className="relative flex items-center max-w-full">
            <Search size={15} className="absolute left-3 text-ink-muted pointer-events-none" />
            <input
              className="h-9 w-64 max-w-full pl-9 pr-3 rounded-xl bg-canvas border border-line text-[13px] text-ink outline-none focus:border-info"
              aria-label="搜索协议、地址、端口或进程"
              placeholder="搜索协议、地址、端口或进程…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
            onClick={() => void refreshSockets(true)}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            刷新
          </button>
          <span className="text-[12px] text-ink-muted tnum">
            {sockets.length} / {result?.items.length ?? 0} 个套接字
          </span>
          <span className="flex-1" />
          <span className="text-[12px] text-ink-muted tnum">
            采集时间 {result ? new Date(result.collectedAt).toTimeString().slice(0, 8) : "—"}
          </span>
        </div>

        {result?.warning ? (
          <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-warn/40 bg-warn/10 text-[13px] text-warn">
            {result.warning
              .replace("Process details may require sudo", "查看进程详情可能需要 sudo 权限。")
              .replace("ss unavailable or failed, trying netstat", "ss 不可用或执行失败，正在尝试 netstat。")}
          </div>
        ) : null}
        {error ? (
          <div className="shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            获取网络连接列表失败 · {error}
          </div>
        ) : null}

        <div
          className="flex-1 min-h-36 overflow-auto rounded-2xl border border-line/70 bg-surface"
          tabIndex={0}
          role="region"
          aria-label="网络连接列表"
        >
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr>
                <th className={th}>协议</th>
                <th className={th}>状态</th>
                <th className={th}>本地地址</th>
                <th className={th}>对端地址</th>
                <th className={th}>进程</th>
              </tr>
            </thead>
            <tbody>
              {sockets.map((item, idx) => (
                <tr key={`${item.proto}:${item.localAddr}:${item.peerAddr}:${idx}`} className="hover:bg-elevated">
                  <td className={`${td} font-mono-ui text-ink-muted`}>{item.proto}</td>
                  <td className={`${td}`}>
                    <span
                      className={
                        item.state === "LISTEN"
                          ? "text-info"
                          : item.state === "ESTAB"
                            ? "text-ok"
                            : "text-ink-muted"
                      }
                    >
                      {socketState(item.state)}
                    </span>
                  </td>
                  <td className={`${td} font-mono-ui tnum`}>{item.localAddr}</td>
                  <td className={`${td} font-mono-ui tnum text-ink-muted`}>{item.peerAddr}</td>
                  <td className={`${td} font-mono-ui text-ink-muted`}>{item.process || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!error && sockets.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-ink-muted">
              {result ? "没有符合筛选条件的套接字。" : "正在加载监听套接字…"}
            </div>
          ) : null}
        </div>
      </div>

      {/* Port forwarding presets panel */}
      <div className="h-[40%] min-h-[220px] shrink-0 rounded-2xl border border-line/70 flex flex-col bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-line/70 shrink-0">
          <span className="text-[14px] font-semibold text-ink">SSH 端口转发</span>
          <span className="text-[12px] text-ink-muted tnum">{presets.length} 个预设</span>
          <span className="flex-1" />
          <button
            type="button"
            className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-info/60 bg-info/15 text-[13px] text-info hover:bg-info/25"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus size={15} />
            新建预设
          </button>
        </div>

        {pfError ? (
          <div className="mx-4 mt-3 shrink-0 break-words px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
            端口转发操作失败 · {pfError}
          </div>
        ) : null}

        <div className="flex-1 min-h-0 overflow-auto p-4 flex flex-col gap-3">
          {presets.length === 0 ? (
            <div className="py-6 text-center text-[13px] text-ink-muted">
              此主机尚未配置端口转发预设。
            </div>
          ) : (
            presets.map((preset) => {
              const state = pfStates[preset.id];
              const isActive = !!state?.active;
              const busy = pfBusy === preset.id;
              return (
                <div
                  key={preset.id}
                  className="flex flex-wrap items-center gap-3 border border-line/70 rounded-xl bg-canvas px-4 py-2.5"
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isActive ? "bg-ok" : state?.errorMessage ? "bg-danger" : "bg-ink-muted/40"
                    }`}
                    title={isActive ? "隧道运行中" : state?.errorMessage ? "隧道异常" : "已停止"}
                  />
                  <div className="min-w-0 flex-auto basis-64">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-[13px] text-ink truncate">{preset.name}</span>
                      {preset.autoStart ? (
                        <span className="text-[12px] px-2 py-0.5 rounded-full border border-line text-ink-muted shrink-0">
                          自动启动
                        </span>
                      ) : null}
                      {isActive ? (
                        <span className="text-[12px] px-2 py-0.5 rounded-full border border-ok/40 text-ok bg-ok/10 shrink-0 tnum">
                          运行中 · {state?.activeConnections ?? 0} 个连接
                        </span>
                      ) : (
                        <span className="text-[12px] px-2 py-0.5 rounded-full border border-line text-ink-muted shrink-0">
                          已停止
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] font-mono-ui text-ink-muted tnum break-all mt-1">
                      {preset.localHost}:{preset.localPort} → {preset.remoteHost}:{preset.remotePort}
                      {state?.errorMessage ? (
                        <span className="text-danger"> · 隧道异常 · {state.errorMessage}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isActive ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border border-warn/50 text-[12px] text-warn hover:bg-warn/10 disabled:opacity-40"
                        onClick={() => void handleStop(preset.id)}
                        disabled={busy}
                        title="停止隧道"
                      >
                        <Power size={15} />
                        停止
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border border-ok/50 text-[12px] text-ok hover:bg-ok/10 disabled:opacity-40"
                        onClick={() => void handleStart(preset.id)}
                        disabled={busy}
                        title="启动隧道"
                      >
                        <PlugZap size={15} />
                        启动
                      </button>
                    )}
                    <button
                      type="button"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated"
                      title="编辑预设"
                      onClick={() => {
                        setEditing(preset);
                        setFormOpen(true);
                      }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-ink-muted hover:text-danger hover:bg-elevated"
                      title="删除预设"
                      onClick={() => {
                        setPfError(null);
                        setDeleteTarget(preset);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <PortForwardFormDialog
        open={formOpen}
        hostId={hostId}
        preset={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={() => {
          setFormOpen(false);
          setEditing(null);
          void refreshPresets();
        }}
      />

      <DialogShell
        open={deleteTarget !== null}
        title="删除端口转发预设"
        subtitle={deleteTarget ? deleteTarget.name : undefined}
        onClose={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        dismissOnBackdrop={false}
        footer={
          <>
            <button
              type="button"
              autoFocus
              className="h-9 px-3 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="h-9 px-3 rounded-xl border border-danger/60 bg-danger/15 text-[13px] text-danger hover:bg-danger/25 disabled:opacity-50"
              onClick={() => void handleDelete()}
              disabled={deleteBusy}
            >
              {deleteBusy ? "正在删除…" : "删除预设"}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ink leading-relaxed break-words">
          确定要删除预设 <span className="font-mono-ui">{deleteTarget?.name}</span> 吗？该预设正在运行的隧道将一并停止。
        </p>
        {pfError && <p role="alert" className="mt-3 text-[13px] text-danger">删除预设失败 · {pfError}</p>}
      </DialogShell>
    </div>
  );
}
