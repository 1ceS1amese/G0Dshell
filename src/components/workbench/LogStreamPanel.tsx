import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  wbStopLogStream,
  wbStreamContainerLogs,
  wbStreamJournal,
  type LogStreamChunk,
} from "../../lib/ipc";
import { useDocumentVisibility } from "../../lib/hooks";

interface LogStreamPanelProps {
  hostId: string;
  /** True while the parent tab/workbench is active. */
  visible: boolean;
  useSudo: boolean;
  mode: "journal" | "container";
  unit?: string;
  runtime?: string;
  containerId?: string;
  title: string;
  onClose?: () => void;
}

const MAX_LINES = 1600;

/**
 * Shared live log viewer for `journalctl -f` and `docker/podman logs -f`.
 * Streams over Channel<LogStreamChunk>, and GUARANTEES stream cleanup on
 * unmount, tab switch, window hide and explicit Stop.
 */
export function LogStreamPanel({
  hostId,
  visible,
  useSudo,
  mode,
  unit,
  runtime,
  containerId,
  title,
  onClose,
}: LogStreamPanelProps) {
  const docVisible = useDocumentVisibility();
  const active = visible && docVisible;

  const [lines, setLines] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [wantStream, setWantStream] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const pausedRef = useRef(false);
  const followRef = useRef(true);
  const bufferRef = useRef<string[]>([]);
  const streamIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const appendLines = (incoming: string[]) => {
    setLines((prev) => {
      const next = prev.concat(incoming);
      if (next.length > MAX_LINES) next.splice(0, next.length - MAX_LINES);
      return next;
    });
  };

  /* Reset stream state whenever the log source changes. */
  const sourceKey =
    mode === "journal"
      ? `journal:${hostId}:${unit ?? ""}`
      : `container:${hostId}:${runtime ?? ""}:${containerId ?? ""}`;

  useEffect(() => {
    setLines([]);
    bufferRef.current = [];
    pausedRef.current = false;
    setPaused(false);
    setWantStream(true);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, useSudo]);

  /* Stream lifecycle — starts only while visible + document visible. */
  useEffect(() => {
    if (!active || !wantStream) return;
    if (mode === "journal" && !unit) return;
    if (mode === "container" && (!runtime || !containerId)) return;

    let cancelled = false;
    let localStreamId: string | null = null;
    setStreaming(true);
    setError(null);
    setLines([]);
    bufferRef.current = [];

    const handleChunk = (chunk: LogStreamChunk) => {
      if (cancelled) return;
      if (chunk.error) setError(chunk.error);
      if (chunk.lines && chunk.lines.length > 0) {
        if (pausedRef.current) {
          bufferRef.current.push(...chunk.lines);
        } else {
          appendLines(chunk.lines);
        }
      }
      if (chunk.closed) {
        setStreaming(false);
        streamIdRef.current = null;
      }
    };

    const startPromise =
      mode === "journal" && unit
        ? wbStreamJournal(hostId, unit, 200, useSudo, handleChunk)
        : wbStreamContainerLogs(
            hostId,
            runtime ?? "",
            containerId ?? "",
            200,
            useSudo,
            handleChunk,
          );

    startPromise
      .then((info) => {
        if (cancelled) {
          void wbStopLogStream(info.streamId).catch(() => {});
          return;
        }
        localStreamId = info.streamId;
        streamIdRef.current = info.streamId;
      })
      .catch((err) => {
        if (cancelled) return;
        setStreaming(false);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      const id = localStreamId ?? streamIdRef.current;
      streamIdRef.current = null;
      if (id) void wbStopLogStream(id).catch(() => {});
    };
  }, [active, wantStream, hostId, useSudo, mode, unit, runtime, containerId]);

  /* Follow auto-scroll. */
  useEffect(() => {
    if (!followRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, follow]);

  const togglePause = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    if (!next && bufferRef.current.length > 0) {
      const buffered = bufferRef.current;
      bufferRef.current = [];
      appendLines(buffered);
    }
  };

  const toggleFollow = () => {
    const next = !followRef.current;
    followRef.current = next;
    setFollow(next);
    if (next) {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  };

  const stopStream = () => {
    const id = streamIdRef.current;
    streamIdRef.current = null;
    if (id) void wbStopLogStream(id).catch(() => {});
    setStreaming(false);
    setWantStream(false);
  };

  const clearLines = () => {
    bufferRef.current = [];
    setLines([]);
  };

  const controlBtn =
    "inline-flex items-center gap-1.5 shrink-0 h-8 px-2.5 rounded-xl border border-line text-[12px] text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="flex flex-col h-full min-h-0 bg-surface">
      <div className="flex items-center gap-2 px-5 py-3 shrink-0 overflow-x-auto whitespace-nowrap border-b border-line/70">
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            streaming ? "bg-ok" : wantStream ? "bg-warn" : "bg-ink-muted/40"
          }`}
          title={streaming ? "正在接收日志" : wantStream ? "等待日志连接" : "已停止"}
        />
        <span className="text-[14px] font-semibold min-w-24 text-ink truncate" title={title}>
          {title}
        </span>
        <span className="text-[12px] text-ink-muted tnum shrink-0">
          {lines.length} 行{paused ? ` · 已暂停，缓存 ${bufferRef.current.length} 行` : ""}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          className={controlBtn}
          onClick={toggleFollow}
          title={follow ? "点击暂停自动滚动" : "点击跟随最新日志"}
        >
          <ArrowDownToLine size={15} />
          {follow ? "取消跟随" : "跟随日志"}
        </button>
        <button
          type="button"
          className={controlBtn}
          onClick={togglePause}
          title={paused ? "继续显示缓存的日志" : "暂停显示，继续接收日志"}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
          {paused ? "继续" : "暂停"}
        </button>
        {wantStream ? (
          <button
            type="button"
            className={controlBtn}
            onClick={stopStream}
            title="停止接收远程日志"
          >
            <Square size={14} />
            停止
          </button>
        ) : (
          <button
            type="button"
            className={controlBtn}
            onClick={() => setWantStream(true)}
            title="重新接收日志"
          >
            <RotateCcw size={15} />
            重新开始
          </button>
        )}
        <button
          type="button"
          className={controlBtn}
          onClick={clearLines}
          title="清空已显示的日志"
        >
          <Trash2 size={15} />
          清空
        </button>
        {onClose ? (
          <button
            type="button"
            className="inline-flex items-center justify-center shrink-0 h-8 w-8 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated"
            onClick={onClose}
            title="关闭日志面板"
          >
            <X size={15} />
          </button>
        ) : null}
      </div>

      {error ? (
        <div className="px-4 py-2.5 text-[13px] text-danger bg-danger/10 border-b border-danger/40">
          日志读取失败 · {error}
        </div>
      ) : null}

      <div
        ref={scrollRef}
        role="region"
        tabIndex={0}
        aria-label="实时日志"
        className="flex-1 min-h-0 overflow-auto bg-canvas px-5 py-3 font-mono-ui text-[13px] leading-relaxed text-ink"
      >
        {lines.length === 0 ? (
          <span className="text-ink-muted">
            {wantStream ? "正在等待日志输出…" : "已停止接收日志。"}
          </span>
        ) : (
          <pre className="whitespace-pre-wrap break-all m-0 font-mono-ui">{lines.join("\n")}</pre>
        )}
      </div>
    </div>
  );
}
