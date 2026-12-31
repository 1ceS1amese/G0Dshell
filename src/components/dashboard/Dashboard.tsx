import { useEffect, useMemo, useState } from "react";
import type { HostRecord } from "../../lib/ipc";
import { useHostsStore } from "../../stores/hosts";
import { useSettingsStore } from "../../stores/settings";
import { useTabsStore } from "../../stores/tabs";
import { useUiStore } from "../../stores/ui";
import { SummaryStrip } from "./SummaryStrip";
import { HostCard } from "./HostCard";
import { HostTable } from "./HostTable";
import { HostFormModal } from "./HostFormModal";
import { SshImportModal } from "./SshImportModal";

export function Dashboard() {
  const hosts = useHostsStore((s) => s.hosts);
  const loaded = useHostsStore((s) => s.loaded);
  const loadError = useHostsStore((s) => s.loadError);
  const probing = useHostsStore((s) => s.probing);
  const probeHosts = useHostsStore((s) => s.probeHosts);
  const loadHosts = useHostsStore((s) => s.loadHosts);

  const view = useSettingsStore((s) => s.settings.dashboardView);
  const patchSettings = useSettingsStore((s) => s.patchSettings);

  const openHostTab = useTabsStore((s) => s.openHostTab);
  const openTerminalTab = useTabsStore((s) => s.openTerminalTab);
  const openSftpTab = useTabsStore((s) => s.openSftpTab);

  const [search, setSearch] = useState("");
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<HostRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const pendingAction = useUiStore((s) => s.pendingAction);
  const consumeAction = useUiStore((s) => s.consumeAction);

  useEffect(() => {
    if (!pendingAction) return;
    const action = consumeAction();
    if (action === "addHost") {
      setEditingHost(null);
      setFormOpen(true);
    } else if (action === "importSsh") {
      setImportOpen(true);
    }
  }, [pendingAction, consumeAction]);

  const groups = useMemo(
    () => [...new Set(hosts.map((h) => h.groupName).filter(Boolean))].sort(),
    [hosts],
  );

  const filteredHosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hosts
      .filter((h) => (activeGroup ? h.groupName === activeGroup : true))
      .filter((h) => {
        if (!q) return true;
        return (
          h.name.toLowerCase().includes(q) ||
          h.host.toLowerCase().includes(q) ||
          h.groupName.toLowerCase().includes(q) ||
          h.username.toLowerCase().includes(q) ||
          h.tags.some((t) => t.toLowerCase().includes(q)) ||
          (h.billingNote ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [hosts, activeGroup, search]);

  const openCreate = () => {
    setEditingHost(null);
    setFormOpen(true);
  };
  const openEdit = (host: HostRecord) => {
    setEditingHost(host);
    setFormOpen(true);
  };
  const openTerminal = (host: HostRecord) => {
    openTerminalTab(host);
  };
  const openSftp = (host: HostRecord) => {
    openSftpTab(host);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      <div className="flex-1 min-h-0 overflow-auto px-6 lg:px-8 py-6">
        <div className="max-w-[1600px] mx-auto w-full">
          <SummaryStrip
            hosts={filteredHosts}
            totalHostCount={hosts.length}
            groups={groups}
            activeGroup={activeGroup}
            onGroupChange={setActiveGroup}
            search={search}
            onSearchChange={setSearch}
            view={view}
            onViewChange={(next) => void patchSettings({ dashboardView: next })}
            onAddHost={openCreate}
            onImportSsh={() => setImportOpen(true)}
            onProbe={() => void probeHosts(filteredHosts.map((h) => h.id))}
            probing={probing}
          />

          {loadError ? (
            <div className="mb-4 px-4 py-3 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
              加载主机失败：{loadError}
            </div>
          ) : null}

          {!loaded ? (
            <div className="py-24 flex items-center justify-center text-[13px] text-ink-muted">
              正在加载主机…
            </div>
          ) : hosts.length === 0 ? (
            <div className="py-24 flex flex-col items-center justify-center gap-4 text-[13px] text-ink-muted">
              <p>还没有添加任何主机。现在就添加第一台服务器，或从 ~/.ssh/config 导入。</p>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  className="h-9 px-4 rounded-xl border border-info/35 bg-info/18 text-info text-[13px] font-medium hover:bg-info/25 transition-colors"
                  onClick={openCreate}
                >
                  添加服务器
                </button>
                <button
                  type="button"
                  className="h-9 px-4 rounded-xl border border-line text-ink hover:bg-elevated text-[13px] transition-colors"
                  onClick={() => void loadHosts()}
                >
                  重新加载
                </button>
              </div>
            </div>
          ) : view === "table" ? (
            <HostTable
              hosts={filteredHosts}
              onEdit={openEdit}
              onOpenTerminal={openTerminal}
              onOpenHostTab={openHostTab}
              onOpenSftp={openSftp}
            />
          ) : filteredHosts.length === 0 ? (
            <div className="py-20 text-center text-[13px] text-ink-muted">
              没有符合当前筛选条件的主机。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredHosts.map((host) => (
                <HostCard
                  key={host.id}
                  host={host}
                  onEdit={openEdit}
                  onOpenTerminal={openTerminal}
                  onOpenHostTab={openHostTab}
                  onOpenSftp={openSftp}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <HostFormModal
        open={formOpen}
        host={editingHost}
        onClose={() => setFormOpen(false)}
      />
      <SshImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
