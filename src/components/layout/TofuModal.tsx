import { useEffect, useRef } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { DialogShell } from "../common/DialogShell";
import type { TofuVerifyRequest } from "../../lib/ipc";
import { useHostsStore } from "../../stores/hosts";

interface TofuModalProps {
  request: TofuVerifyRequest | null;
  /** Called once the request is resolved (accepted or rejected). */
  onResolved: (hostId: string) => void;
}

/**
 * Trust-On-First-Use host key verification.
 * - First connection: neutral fingerprint confirmation (accept is primary).
 * - Key CHANGED (mismatch): loud red hard-block warning; accepting is disabled
 *   until the stale known_hosts entry is removed. Reject (safe) is autofocused.
 */
export function TofuModal({ request, onResolved }: TofuModalProps) {
  const respondTofu = useHostsStore((s) => s.respondTofu);
  const decidedRef = useRef(false);

  useEffect(() => {
    if (request) decidedRef.current = false;
  }, [request]);

  const respond = async (accept: boolean) => {
    if (!request || decidedRef.current) return;
    decidedRef.current = true;
    const req = request;
    try {
      await respondTofu({
        hostId: req.hostId,
        hostPort: req.hostPort,
        accept,
        keyType: req.keyType,
        fingerprint: req.fingerprint,
        publicKeyB64: req.publicKeyB64,
      });
    } finally {
      onResolved(req.hostId);
    }
  };

  const handleDialogClose = () => {
    // Esc / backdrop close must never silently trust a key: treat as reject.
    if (request && !decidedRef.current) {
      void respond(false);
    } else {
      onResolved(request?.hostId ?? "");
    }
  };

  const mismatch = request?.mismatch === true;

  return (
    <DialogShell
      open={request !== null}
      title={mismatch ? "主机密钥已变更 — 已阻止连接" : "验证主机密钥（首次连接）"}
      subtitle={request ? `${request.hostPort} · ${request.keyType}` : undefined}
      onClose={handleDialogClose}
      dismissOnBackdrop={false}
      widthClass="w-[min(94vw,640px)]"
      footer={
        request ? (
          mismatch ? (
            <>
              <button
                type="button"
                autoFocus
                className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink hover:bg-elevated transition-colors"
                onClick={() => void respond(false)}
              >
                拒绝并断开
              </button>
              <button
                type="button"
                disabled
                className="h-9 px-4 rounded-xl border border-danger/60 bg-danger/20 text-[13px] text-danger opacity-60 cursor-not-allowed"
                title="请先在「系统设置 → 已知主机密钥」中删除旧密钥，再重新连接。"
              >
                已阻止接受
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                autoFocus
                className="h-9 px-4 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                onClick={() => void respond(false)}
              >
                拒绝
              </button>
              <button
                type="button"
                className="h-9 px-4 rounded-xl border border-ok/50 bg-ok/15 text-[13px] text-ok font-medium hover:bg-ok/25 transition-colors"
                onClick={() => void respond(true)}
              >
                信任并连接
              </button>
            </>
          )
        ) : null
      }
    >
      {request ? (
        mismatch ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 border border-danger/60 bg-danger/12 rounded-xl px-4 py-3.5">
              <ShieldAlert size={20} className="text-danger shrink-0 mt-0.5" />
              <div className="text-[13px] text-danger leading-relaxed">
                <p className="font-semibold">
                  主机 {request.hostPort} 的密钥与本机已保存的密钥不一致。
                </p>
                <p className="mt-1.5 text-danger/90">
                  这可能是因为服务器重装了系统，也可能是连接正在被中间人拦截（MITM）。当前已阻止连接。
                  如果确认是你自己更换了服务器密钥，请在「系统设置 → 已知主机密钥」中删除旧记录后重新连接。
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-[104px_1fr] gap-x-4 gap-y-2 text-[12px]">
              <dt className="text-ink-muted">原密钥</dt>
              <dd className="font-mono-ui text-danger break-all">
                {request.previousFingerprint ?? "未知"}
              </dd>
              <dt className="text-ink-muted">当前密钥</dt>
              <dd className="font-mono-ui text-ink break-all">{request.fingerprint}</dd>
              <dt className="text-ink-muted">密钥类型</dt>
              <dd className="font-mono-ui text-ink">{request.keyType}</dd>
            </dl>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 border border-line rounded-xl px-4 py-3.5 bg-canvas">
              <ShieldCheck size={20} className="text-info shrink-0 mt-0.5" />
              <p className="text-[13px] text-ink-muted leading-relaxed">
                G0Dshell 尚未连接过这台服务器。请先在服务器控制台执行
                （例如 <span className="font-mono-ui text-ink">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</span>），
                核对下方指纹一致后再选择信任。
              </p>
            </div>
            <dl className="grid grid-cols-[104px_1fr] gap-x-4 gap-y-2 text-[12px]">
              <dt className="text-ink-muted">主机</dt>
              <dd className="font-mono-ui text-ink">{request.hostPort}</dd>
              <dt className="text-ink-muted">密钥类型</dt>
              <dd className="font-mono-ui text-ink">{request.keyType}</dd>
              <dt className="text-ink-muted">指纹</dt>
              <dd className="font-mono-ui text-ink break-all">{request.fingerprint}</dd>
            </dl>
          </div>
        )
      ) : null}
    </DialogShell>
  );
}
