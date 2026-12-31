import { useEffect, useState, type FormEvent } from "react";
import { DialogShell } from "../common/DialogShell";
import type { AuthType, HostRecord } from "../../lib/ipc";
import { useHostsStore } from "../../stores/hosts";

interface HostFormModalProps {
  open: boolean;
  /** When set the modal edits this host, otherwise it creates a new one. */
  host: HostRecord | null;
  onClose: () => void;
  onSaved?: (host: HostRecord) => void;
}

interface FormState {
  name: string;
  groupName: string;
  host: string;
  port: string;
  username: string;
  authType: AuthType;
  secret: string;
  keyPath: string;
  jumpHostId: string;
  expiresAt: string;
  billingNote: string;
  tags: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  groupName: "",
  host: "",
  port: "22",
  username: "root",
  authType: "key",
  secret: "",
  keyPath: "",
  jumpHostId: "",
  expiresAt: "",
  billingNote: "",
  tags: "",
};

const inputCls =
  "h-10 w-full px-3 rounded-xl bg-canvas border border-line text-[13px] text-ink placeholder:text-ink-muted/60 focus:border-info outline-none transition-colors";
const labelCls = "text-[12px] text-ink-muted";

export function HostFormModal({ open, host, onClose, onSaved }: HostFormModalProps) {
  const hosts = useHostsStore((s) => s.hosts);
  const saveHost = useHostsStore((s) => s.saveHost);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (host) {
      setForm({
        name: host.name,
        groupName: host.groupName,
        host: host.host,
        port: String(host.port),
        username: host.username,
        authType: host.authType,
        secret: "",
        keyPath: host.keyPath ?? "",
        jumpHostId: host.jumpHostId ?? "",
        expiresAt: host.expiresAt ?? "",
        billingNote: host.billingNote ?? "",
        tags: host.tags.join(", "),
      });
    } else {
      setForm(EMPTY_FORM);
    }
  }, [open, host]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const port = Number.parseInt(form.port, 10);
    if (!form.name.trim()) return setError("请填写主机名称。");
    if (!form.host.trim()) return setError("请填写主机地址。");
    if (!form.username.trim()) return setError("请填写用户名。");
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      return setError("端口范围必须为 1–65535。");
    }

    setSaving(true);
    setError(null);
    try {
      const saved = await saveHost({
        id: host?.id ?? null,
        name: form.name.trim(),
        groupName: form.groupName.trim() || "默认",
        host: form.host.trim(),
        port,
        username: form.username.trim(),
        authType: form.authType,
        secret: form.secret.length > 0 ? form.secret : null,
        keyPath: form.keyPath.trim() || null,
        jumpHostId: form.jumpHostId || null,
        expiresAt: form.expiresAt || null,
        billingNote: form.billingNote.trim() || null,
        tags: form.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        sortOrder: host?.sortOrder,
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const secretLabel =
    form.authType === "password"
      ? "密码"
      : form.authType === "key"
        ? "私钥口令"
        : "凭据";

  const secretDisabled = form.authType === "agent";

  return (
    <DialogShell
      open={open}
      title={host ? `编辑服务器 — ${host.name}` : "添加服务器"}
      subtitle="凭据仅在本机加密保存，保存后不会再回传给界面显示。"
      onClose={onClose}
      widthClass="w-[min(94vw,640px)]"
      footer={
        <>
          <button
            type="button"
            className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            form="host-form"
            autoFocus
            disabled={saving}
            className="h-9 px-4 rounded-xl border border-info/35 bg-info/18 text-[13px] text-info font-medium hover:bg-info/25 disabled:opacity-50 transition-colors"
          >
            {saving ? "正在保存…" : host ? "保存修改" : "添加服务器"}
          </button>
        </>
      }
    >
      <form id="host-form" onSubmit={handleSubmit} className="grid grid-cols-2 gap-4">
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>名称</span>
          <input
            className={inputCls}
            value={form.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="例如：腾讯小水管"
            required
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>分组</span>
          <input
            className={inputCls}
            value={form.groupName}
            onChange={(e) => update("groupName", e.target.value)}
            placeholder="例如：国内 / 海外"
            list="host-groups-datalist"
          />
          <datalist id="host-groups-datalist">
            {[...new Set(hosts.map((h) => h.groupName).filter(Boolean))].map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>主机地址 / IP</span>
          <input
            className={inputCls}
            value={form.host}
            onChange={(e) => update("host", e.target.value)}
            placeholder="例如：203.0.113.10"
            required
          />
        </label>
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>用户名</span>
            <input
              className={inputCls}
              value={form.username}
              onChange={(e) => update("username", e.target.value)}
              required
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={labelCls}>端口</span>
            <input
              className={`${inputCls} tnum`}
              value={form.port}
              inputMode="numeric"
              onChange={(e) => update("port", e.target.value.replace(/[^0-9]/g, ""))}
              required
            />
          </label>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>认证方式</span>
          <select
            className={inputCls}
            value={form.authType}
            onChange={(e) => update("authType", e.target.value as AuthType)}
          >
            <option value="key">OpenSSH 私钥</option>
            <option value="password">密码</option>
            <option value="agent">Windows OpenSSH Agent</option>
            <option value="keyboardInteractive">键盘交互认证</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>
            {secretLabel}
            {host?.hasSecret ? "（留空则保持不变）" : ""}
          </span>
          <input
            className={inputCls}
            type="password"
            autoComplete="new-password"
            value={form.secret}
            disabled={secretDisabled}
            onChange={(e) => update("secret", e.target.value)}
            placeholder={secretDisabled ? "Agent 认证无需填写" : "••••••••"}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>私钥路径</span>
          <input
            className={inputCls}
            value={form.keyPath}
            onChange={(e) => update("keyPath", e.target.value)}
            placeholder="~/.ssh/id_ed25519"
            disabled={form.authType === "password" || form.authType === "agent"}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>跳板机</span>
          <select
            className={inputCls}
            value={form.jumpHostId}
            onChange={(e) => update("jumpHostId", e.target.value)}
          >
            <option value="">无（直连）</option>
            {hosts
              .filter((h) => h.id !== host?.id)
              .map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}（{h.host}）
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>到期日期</span>
          <input
            className={`${inputCls} tnum`}
            type="date"
            value={form.expiresAt}
            onChange={(e) => update("expiresAt", e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>续费备注</span>
          <input
            className={inputCls}
            value={form.billingNote}
            onChange={(e) => update("billingNote", e.target.value)}
            placeholder="例如：¥32/月 · 6 月 1 日续费"
          />
        </label>
        <label className="col-span-2 flex flex-col gap-1.5">
          <span className={labelCls}>标签（逗号分隔）</span>
          <input
            className={inputCls}
            value={form.tags}
            onChange={(e) => update("tags", e.target.value)}
            placeholder="如：生产, 网站, 亚太"
          />
        </label>
        {error ? (
          <p className="col-span-2 text-[12.5px] text-danger bg-danger/10 border border-danger/40 rounded-xl px-3 py-2">
            {error}
          </p>
        ) : null}
      </form>
    </DialogShell>
  );
}
