import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { wbProbeEnv, type EnvProbeResult } from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";

interface EnvTabProps {
  hostId: string;
  visible: boolean;
}

export function EnvTab({ hostId, visible }: EnvTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [result, setResult] = useState<EnvProbeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        const res = await wbProbeEnv(hostId);
        setResult(res);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [hostId],
  );

  useEffect(() => {
    if (!active) return;
    void refresh(true);
    const timer = window.setInterval(() => {
      void refresh(false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  return (
    <div className="h-full min-h-0 overflow-auto p-5 lg:p-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3 rounded-2xl border border-line/70 bg-surface">
        <button
          type="button"
          className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-line text-[13px] text-ink-muted hover:text-ink hover:bg-elevated"
          onClick={() => void refresh(true)}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          刷新
        </button>
        <span className="text-[12px] text-ink-muted">
          检测网站服务、数据库、容器运行时和初始化系统
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-ink-muted tnum">
          {result ? `采集时间 ${new Date(result.collectedAt).toTimeString().slice(0, 8)}` : "—"}
        </span>
      </div>

      {result?.warning ? (
        <div className="px-4 py-2.5 rounded-xl border border-warn/40 bg-warn/10 text-[13px] text-warn">
          检测提示 · {result.warning}
        </div>
      ) : null}
      {error ? (
        <div className="px-4 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-[13px] text-danger">
          检测运行环境失败 · {error}
        </div>
      ) : null}

      {!result && !error ? (
        <div className="flex-1 flex items-center justify-center text-[13px] text-ink-muted">
          正在检测已安装的服务和运行环境…
        </div>
      ) : null}
      {result && (result.items.length === 0 ? (
        <p className="text-center text-[13px] text-ink-muted">暂无运行环境数据。</p>
      ) : (
        <div className="grid gap-5 grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))]">
          {result.items.map((item) => (
            <div
              key={item.name}
              className="rounded-2xl border border-line/70 bg-surface p-5 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    item.installed
                      ? item.active
                        ? "bg-ok"
                        : "bg-warn"
                      : "bg-ink-muted/40"
                  }`}
                />
                <span className="text-[14px] font-semibold text-ink truncate">{item.name}</span>
                <span className="flex-1" />
                <span
                  className={`text-[12px] px-2 py-0.5 rounded-full border shrink-0 ${
                    item.installed
                      ? "border-info/40 text-info"
                      : "border-line text-ink-muted"
                  }`}
                >
                  {item.installed ? "已安装" : "未检测到"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[12px]">
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full border ${
                    item.active
                      ? "border-ok/40 text-ok bg-ok/10"
                      : "border-line text-ink-muted"
                  }`}
                >
                  {item.installed ? (item.active ? "运行中" : "未运行") : "不可用"}
                </span>
                {item.version ? (
                  <span className="font-mono-ui text-ink-muted tnum truncate" title={item.version} aria-label={`版本信息 ${item.version}`}>
                    {item.version}
                  </span>
                ) : null}
              </div>
              <p
                className="text-[12px] text-ink-muted truncate font-mono-ui"
                title={item.detail ?? undefined}
              >
                {item.detail ?? "—"}
              </p>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
