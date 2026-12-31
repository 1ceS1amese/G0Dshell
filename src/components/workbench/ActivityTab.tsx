import { useEffect, useRef, useState, type ReactNode } from "react";
import { wbPollActivity, type ActivitySample } from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";
import { formatBytes, formatPercent, formatRate, pct } from "../../lib/format";

interface ActivityTabProps {
  hostId: string;
  visible: boolean;
  intervalSec: number;
  onSample?: (sample: ActivitySample) => void;
}

const SAMPLE_WINDOW = 60;

interface ActivityHistory {
  cpu: number[];
  mem: number[];
  diskRead: number[];
  diskWrite: number[];
  netRx: number[];
  netTx: number[];
}

const EMPTY_HISTORY: ActivityHistory = {
  cpu: [],
  mem: [],
  diskRead: [],
  diskWrite: [],
  netRx: [],
  netTx: [],
};

function pushSample(arr: number[], value: number): number[] {
  const next = [...arr, value];
  if (next.length > SAMPLE_WINDOW) next.splice(0, next.length - SAMPLE_WINDOW);
  return next;
}

interface ChartSeries {
  data: number[];
  colorVar: string;
  label?: string;
}

function SparkChart({ series }: { series: ChartSeries[] }) {
  const W = 300;
  const H = 80;
  const all = series.flatMap((s) => s.data);
  const maxVal = Math.max(1, ...all) * 1.15;

  const xFor = (len: number, i: number) => {
    if (len <= 1) return W;
    const offset = SAMPLE_WINDOW - len;
    return ((offset + i) / (SAMPLE_WINDOW - 1)) * W;
  };
  const yFor = (v: number) => {
    const ratio = Math.max(0, Math.min(1, v / maxVal));
    return H - ratio * H;
  };

  const hasData = all.length > 0;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="w-full h-24 block mt-auto"
      role="img"
      aria-label="实时指标趋势图"
    >
      {[0.25, 0.5, 0.75].map((r) => (
        <line
          key={r}
          x1={0}
          x2={W}
          y1={H * r}
          y2={H * r}
          stroke="var(--border-subtle)"
          strokeWidth={0.5}
          strokeOpacity={0.7}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {!hasData ? null : (
        <>
          {series.length === 1
            ? (() => {
                const s = series[0];
                if (s.data.length < 2) return null;
                const pts = s.data.map((v, i) => `${xFor(s.data.length, i).toFixed(1)},${yFor(v).toFixed(1)}`);
                const firstX = xFor(s.data.length, 0);
                const area = `${firstX.toFixed(1)},${H} ${pts.join(" ")} ${W},${H}`;
                return (
                  <polygon
                    points={area}
                    fill={s.colorVar}
                    fillOpacity={0.14}
                    stroke="none"
                  />
                );
              })()
            : null}
          {series.map((s, idx) => {
            if (s.data.length === 0) return null;
            if (s.data.length === 1) {
              return (
                <circle
                  key={idx}
                  cx={W}
                  cy={yFor(s.data[0])}
                  r={2}
                  fill={s.colorVar}
                  stroke="none"
                />
              );
            }
            const pts = s.data
              .map((v, i) => `${xFor(s.data.length, i).toFixed(1)},${yFor(v).toFixed(1)}`)
              .join(" ");
            return (
              <polyline
                key={idx}
                points={pts}
                fill="none"
                stroke={s.colorVar}
                strokeWidth={1.5}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </>
      )}
    </svg>
  );
}

function ChartCard({
  title,
  current,
  detail,
  dotColor,
  series,
  legend,
}: {
  title: string;
  current: string;
  detail: string;
  dotColor: string;
  series: ChartSeries[];
  legend?: Array<{ label: string; colorVar: string }>;
}) {
  return (
    <div className="rounded-2xl border border-line/70 bg-surface p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{ backgroundColor: dotColor }}
          />
          <span className="text-[14px] font-semibold text-ink">{title}</span>
        </div>
        <span className="text-[20px] font-semibold tnum text-ink leading-snug break-words" title={current}>
          {current}
        </span>
      </div>
      <SparkChart series={series} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted tnum">
        <span className="truncate">{detail}</span>
        {legend ? (
          <span className="flex items-center gap-2 shrink-0">
            {legend.map((l) => (
              <span key={l.label} className="inline-flex items-center gap-1">
                <span
                  className="h-1 w-2.5 rounded-xl inline-block"
                  style={{ backgroundColor: l.colorVar }}
                />
                {l.label}
              </span>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function uptimeLabel(value: string) {
  return value
    .replace(/^up\s+/i, "")
    .replace(/\bdays?\b,?/gi, "天")
    .replace(/\bhours?\b,?/gi, "小时")
    .replace(/\bmin(?:ute)?s?\b/gi, "分钟") || "—";
}

function SummaryCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <span className="text-[12px] text-ink-muted">{label}</span>
      <span className="text-[13px] text-ink tnum font-mono-ui break-words">{children}</span>
    </div>
  );
}

/**
 * Activity tab — polls wb_poll_activity ONLY while this tab is the active
 * workbench tab and the window is visible. Keeps a rolling 60-sample window
 * rendered as lightweight SVG line/area charts.
 */
export function ActivityTab({ hostId, visible, intervalSec, onSample }: ActivityTabProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;
  const onSampleRef = useRef(onSample);
  onSampleRef.current = onSample;

  const [sample, setSample] = useState<ActivitySample | null>(null);
  const [history, setHistory] = useState<ActivityHistory>(EMPTY_HISTORY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const intervalMs = Math.max(500, intervalSec * 1000);

    const poll = async () => {
      try {
        const next = await wbPollActivity(hostId);
        if (cancelled) return;
        setSample(next);
        setError(null);
        onSampleRef.current?.(next);
        const memPct = pct(next.memUsedBytes, next.memTotalBytes);
        setHistory((prev) => ({
          cpu: pushSample(prev.cpu, next.cpuPercent),
          mem: pushSample(prev.mem, memPct),
          diskRead: pushSample(prev.diskRead, next.diskReadBytesPerSec),
          diskWrite: pushSample(prev.diskWrite, next.diskWriteBytesPerSec),
          netRx: pushSample(prev.netRx, next.netRxBytesPerSec),
          netTx: pushSample(prev.netTx, next.netTxBytesPerSec),
        }));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hostId, intervalSec, active]);

  const memPct = sample ? pct(sample.memUsedBytes, sample.memTotalBytes) : 0;
  const swapPct = sample ? pct(sample.swapUsedBytes, sample.swapTotalBytes) : 0;

  return (
    <div className="h-full min-h-0 overflow-auto p-5 lg:p-6 flex flex-col gap-5">
      {error ? (
        <div className="px-4 py-2.5 text-[13px] text-danger bg-danger/10 border border-danger/40 rounded-xl">
          采集监控数据失败 · {error}
        </div>
      ) : null}

      {!sample ? (
        <div className="flex-1 flex items-center justify-center text-[13px] text-ink-muted">
          {error ? "正在等待下次采集…" : "正在采集监控数据…"}
        </div>
      ) : (
        <>
          <div className="grid gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))]">
            <ChartCard
              title="处理器使用率"
              current={formatPercent(sample.cpuPercent, 1)}
              detail={`1 分钟平均负载 ${sample.loadAvg[0].toFixed(2)}`}
              dotColor="var(--chart-cpu)"
              series={[{ data: history.cpu, colorVar: "var(--chart-cpu)" }]}
            />
            <ChartCard
              title="内存使用率"
              current={formatPercent(memPct, 1)}
              detail={`${formatBytes(sample.memUsedBytes, 1)} / ${formatBytes(sample.memTotalBytes, 0)}`}
              dotColor="var(--chart-mem)"
              series={[{ data: history.mem, colorVar: "var(--chart-mem)" }]}
            />
            <ChartCard
              title="磁盘读写"
              current={`读 ${formatRate(sample.diskReadBytesPerSec)} · 写 ${formatRate(sample.diskWriteBytesPerSec)}`}
              detail="总读写速率"
              dotColor="var(--chart-disk)"
              series={[
                { data: history.diskRead, colorVar: "var(--chart-disk)" },
                { data: history.diskWrite, colorVar: "var(--accent-info)" },
              ]}
              legend={[
                { label: "读取", colorVar: "var(--chart-disk)" },
                { label: "写入", colorVar: "var(--accent-info)" },
              ]}
            />
            <ChartCard
              title="网络吞吐量"
              current={`↓ ${formatRate(sample.netRxBytesPerSec)} · ↑ ${formatRate(sample.netTxBytesPerSec)}`}
              detail="收发速率"
              dotColor="var(--chart-net-rx)"
              series={[
                { data: history.netRx, colorVar: "var(--chart-net-rx)" },
                { data: history.netTx, colorVar: "var(--chart-net-tx)" },
              ]}
              legend={[
                { label: "接收", colorVar: "var(--chart-net-rx)" },
                { label: "发送", colorVar: "var(--chart-net-tx)" },
              ]}
            />
          </div>

          <div className="rounded-2xl border border-line/70 bg-surface p-5 grid gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))]">
            <SummaryCell label="平均负载（1 / 5 / 15 分钟）">
              {sample.loadAvg.map((n) => n.toFixed(2)).join(" / ")}
            </SummaryCell>
            <SummaryCell label="运行时长">{uptimeLabel(sample.uptimeText)}</SummaryCell>
            <SummaryCell label="内存">
              {formatBytes(sample.memUsedBytes, 1)} / {formatBytes(sample.memTotalBytes, 0)} (
              {formatPercent(memPct, 1)})
            </SummaryCell>
            <SummaryCell label="交换分区">
              {formatBytes(sample.swapUsedBytes, 1)} / {formatBytes(sample.swapTotalBytes, 0)} (
              {formatPercent(swapPct, 1)})
            </SummaryCell>
            <SummaryCell label="采样窗口">
              {history.cpu.length} / {SAMPLE_WINDOW} 个样本
            </SummaryCell>
          </div>

          <div className="flex items-center gap-2 text-[12px] text-ink-muted tnum">
            <span className="h-2 w-2 rounded-full bg-ok" />
            <span>
              每 {intervalSec} 秒采集一次 · 最近采集{" "}
              {new Date(sample.collectedAt).toTimeString().slice(0, 8)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
