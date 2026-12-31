import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import {
  importSshConfig,
  saveImportedHosts,
  type HostInput,
  type SshConfigCandidate,
} from "../../lib/ipc";
import { useHostsStore } from "../../stores/hosts";

interface SshImportModalProps {
  open: boolean;
  onClose: () => void;
}

export function SshImportModal({ open, onClose }: SshImportModalProps) {
  const loadHosts = useHostsStore((s) => s.loadHosts);
  const saveHost = useHostsStore((s) => s.saveHost);
  const existingHosts = useHostsStore((s) => s.hosts);
  const [candidates, setCandidates] = useState<SshConfigCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await importSshConfig();
      setCandidates(list);
      setSelected(new Set(list.map((c) => c.alias)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setCandidates([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const existingNames = useMemo(() => new Set(existingHosts.map((h) => h.name)), [existingHosts]);

  const toggle = (alias: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const allSelected = candidates.length > 0 && selected.size === candidates.length;

  const handleImport = async () => {
    const chosen = candidates.filter((c) => selected.has(c.alias));
    if (chosen.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const inputs: HostInput[] = chosen.map((c) => ({
        name: c.alias,
        groupName: "已导入",
        host: c.host,
        port: c.port,
        username: c.username,
        authType: c.keyPath ? "key" : "agent",
        keyPath: c.keyPath,
        jumpHostId: null,
        tags: [],
      }));
      const saved = await saveImportedHosts(inputs);

      // Resolve ProxyJump aliases to imported host ids in a second pass.
      const byAlias = new Map<string, string>();
      for (const host of saved) byAlias.set(host.name, host.id);
      for (const c of chosen) {
        if (!c.proxyJump) continue;
        const targetId = byAlias.get(c.proxyJump);
        const self = saved.find((h) => h.name === c.alias);
        if (targetId && self && targetId !== self.id) {
          await saveHost({
            id: self.id,
            name: self.name,
            groupName: self.groupName,
            host: self.host,
            port: self.port,
            username: self.username,
            authType: self.authType,
            keyPath: self.keyPath,
            jumpHostId: targetId,
            tags: self.tags,
            sortOrder: self.sortOrder,
            secret: null,
          });
        }
      }
      await loadHosts();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={open}
      title="从 ~/.ssh/config 导入"
      subtitle="选择要添加到 G0Dshell 的主机条目。"
      onClose={onClose}
      widthClass="w-[min(94vw,700px)]"
      footer={
        <>
          <button
            type="button"
            className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated inline-flex items-center gap-2 transition-colors"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            重新扫描
          </button>
          <span className="flex-1" />
          <button
            type="button"
            className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            autoFocus
            disabled={selected.size === 0 || saving || loading}
            className="h-9 px-4 rounded-xl border border-info/35 bg-info/18 text-[13px] text-info font-medium hover:bg-info/25 disabled:opacity-50 transition-colors"
            onClick={() => void handleImport()}
          >
            {saving ? "正在导入…" : `导入 ${selected.size} 台主机`}
          </button>
        </>
      }
    >
      {loading ? (
        <div className="py-12 text-center text-ink-muted text-[13px]">正在读取 ~/.ssh/config…</div>
      ) : candidates.length === 0 ? (
        <div className="py-12 text-center text-ink-muted text-[13px]">
          {error ?? "~/.ssh/config 中没有找到可导入的 Host 条目。"}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <label className="flex items-center gap-2 text-[12.5px] text-ink-muted pb-1">
            <input
              type="checkbox"
              className="accent-[var(--accent-info)]"
              checked={allSelected}
              onChange={() => setSelected(allSelected ? new Set() : new Set(candidates.map((c) => c.alias)))}
            />
            全选（共 {candidates.length} 台）
          </label>
          <ul className="border border-line rounded-xl divide-y divide-line/60 overflow-hidden">
            {candidates.map((c) => {
              const checked = selected.has(c.alias);
              return (
                <li key={c.alias}>
                  <label className="flex items-start gap-3 px-3.5 py-3 hover:bg-elevated/50 cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      className="mt-1 accent-[var(--accent-info)]"
                      checked={checked}
                      onChange={() => toggle(c.alias)}
                    />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] font-medium text-ink">{c.alias}</span>
                        {existingNames.has(c.alias) ? (
                          <span className="text-[11.5px] px-1.5 py-0.5 rounded-md border border-warn/40 bg-warn/10 text-warn">
                            将覆盖现有主机
                          </span>
                        ) : null}
                        {c.proxyJump ? (
                          <span className="text-[11.5px] px-1.5 py-0.5 rounded-md border border-info/40 bg-info/10 text-info">
                            经跳板机 {c.proxyJump}
                          </span>
                        ) : null}
                      </span>
                      <span className="block mt-0.5 text-[12px] text-ink-muted font-mono-ui truncate">
                        {c.username}@{c.host}:{c.port}
                        {c.keyPath ? `  ·  ${c.keyPath}` : ""}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {error ? (
            <p className="text-[12.5px] text-danger bg-danger/10 border border-danger/40 rounded-xl px-3 py-2">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </DialogShell>
  );
}
