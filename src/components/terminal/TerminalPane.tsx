import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import {
  closeTerminal,
  decodeBase64ToBytes,
  encodeBase64Utf8,
  openTerminal,
  resizeTerminal,
  writeTerminal,
  type PtyOutputChunk,
} from "../../lib/ipc";
import { registerTerminalPane } from "../../lib/terminalBridge";
import { themeRegistry } from "../../theme";

Terminal.strings.promptLabel = "终端输入";
Terminal.strings.tooMuchOutput = "输出内容过多，已暂停朗读。";

export type TerminalRendererMode = "auto" | "dom" | "webgl";

interface TerminalPaneProps {
  paneId: string;
  tabId: string;
  hostId: string;
  /** True only while the parent terminal tab is the active, visible tab. */
  visible: boolean;
  /** True when this pane is the focused pane of its tab. */
  focused: boolean;
  /**
   * WebGL context budget gate: only true while the tab is visible AND either
   * the tab has <= 2 panes or this pane is the focused pane.
   */
  allowWebgl: boolean;
  /** Terminal font size in px (updated live without restarting the PTY). */
  fontSize?: number;
  /**
   * Renderer preference:
   * - "auto": DOM on dpr <= 1 (sharp Windows ClearType), WebGL on HiDPI.
   * - "dom": always native DOM renderer.
   * - "webgl": WebGL when the pane budget allows it.
   */
  rendererMode?: TerminalRendererMode;
  onRendererChange?: (paneId: string, renderer: "webgl" | "dom") => void;
}

/** Preferred crisp Windows monospace stack plus CJK fallbacks (never contains var()). */
const PREFERRED_TERMINAL_FONTS = [
  "Cascadia Mono",
  "JetBrains Mono",
  "Consolas",
  "Sarasa Mono SC",
  "Microsoft YaHei UI",
  "monospace",
];

/**
 * Canvas2D / WebGL `ctx.font` cannot resolve CSS `var(...)`, so the computed
 * `--font-mono` value must be flattened into a concrete font stack here.
 */
export function resolveTerminalFontFamily(): string {
  const seen = new Set<string>();
  const families: string[] = [];
  let hasMonospace = false;

  const push = (raw: string) => {
    const token = raw.trim().replace(/^["']|["']$/g, "").trim();
    if (!token || /var\(/i.test(token)) return;
    const key = token.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (key === "monospace") {
      hasMonospace = true;
      return;
    }
    families.push(`"${token}"`);
  };

  for (const font of PREFERRED_TERMINAL_FONTS) push(font);

  try {
    if (typeof document !== "undefined" && typeof window !== "undefined") {
      const computed = getComputedStyle(document.documentElement).getPropertyValue("--font-mono");
      for (const piece of computed.split(",")) push(piece);
    }
  } catch {
    // Ignore stylesheet access failures and keep the preferred stack.
  }

  return [...families, ...(hasMonospace ? ["monospace"] : [])].join(", ");
}

function webglAllowedByMode(
  visible: boolean,
  allowWebgl: boolean,
  mode: TerminalRendererMode,
): boolean {
  if (!visible || !allowWebgl) return false;
  if (mode === "dom") return false;
  if (mode === "webgl") return true;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  return dpr > 1;
}

/**
 * Single xterm.js pane. Owns one PTY session (`open_terminal`) and registers
 * itself with the terminal bridge so the snippets drawer / command palette can
 * send input to the focused pane.
 *
 * WebGL is attached only when the renderer mode + gate allow it and is disposed
 * immediately when disabled. On WebGL context loss the pane falls back cleanly
 * to the DOM renderer. Font metrics (document.fonts.ready / DPR / fontSize)
 * refresh the texture atlas and refit without touching the PTY session.
 */
export function TerminalPane({
  paneId,
  tabId,
  hostId,
  visible,
  focused,
  allowWebgl,
  fontSize = 14,
  rendererMode = "auto",
  onRendererChange,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const updateViewRef = useRef<
    | ((
        visible: boolean,
        focused: boolean,
        allowWebgl: boolean,
        rendererMode: TerminalRendererMode,
      ) => void)
    | null
  >(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const refreshGlyphsRef = useRef<(() => void) | null>(null);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const rendererModeRef = useRef<TerminalRendererMode>(rendererMode);
  rendererModeRef.current = rendererMode;
  const previousFontSizeRef = useRef(fontSize);
  const [status, setStatus] = useState<"connecting" | "ready" | "closed" | "error">("connecting");
  const [renderer, setRenderer] = useState<"webgl" | "dom">("dom");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Keep callbacks and resources local to this mount, including StrictMode replays.
    let disposed = false;
    let opened = false;
    let frame: number | null = null;
    let isVisible = false;
    let needsFocus = false;
    let allowedWebgl = false;
    let currentMode: TerminalRendererMode = rendererModeRef.current;
    let previousMode: TerminalRendererMode | null = null;
    let wantsWebgl = false;
    let webgl: WebglAddon | null = null;
    let webglLost = false;
    let sessionId: string | null = null;
    let pendingInput: string[] = [];
    let closed = false;
    let dprMedia: MediaQueryList | null = null;

    const term = new Terminal({
      fontFamily: resolveTerminalFontFamily(),
      fontSize: fontSizeRef.current,
      fontWeight: "400",
      fontWeightBold: "600",
      letterSpacing: 0,
      lineHeight: 1.25,
      customGlyphs: true,
      rescaleOverlappingGlyphs: true,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback: 8000,
      allowTransparency: false,
      theme: themeRegistry.getTheme().terminal,
      minimumContrastRatio: 4.5,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);

    const canMeasure = () =>
      !disposed && isVisible && containerRef.current === container &&
      container.isConnected && container.clientWidth > 0 && container.clientHeight > 0;

    const releaseWebgl = () => {
      const addon = webgl;
      webgl = null;
      if (!addon) {
        if (!disposed) setRenderer("dom");
        return;
      }
      try {
        addon.dispose();
      } catch {
        // Context loss can race addon teardown.
      }
      if (!disposed) setRenderer("dom");
    };

    const enableWebgl = () => {
      if (!wantsWebgl || webgl || webglLost || !canMeasure() || !term.element?.isConnected) return;
      try {
        const addon = new WebglAddon();
        webgl = addon;
        addon.onContextLoss(() => {
          if (disposed || webgl !== addon) return;
          webglLost = true;
          releaseWebgl();
          scheduleRefit();
        });
        term.loadAddon(addon);
        if (webgl === addon) setRenderer("webgl");
      } catch {
        webglLost = true;
        releaseWebgl();
      }
    };

    const fitNow = () => {
      if (!canMeasure() || !term.element?.isConnected) return;
      try {
        fit.fit();
        if (sessionId && !closed) {
          void resizeTerminal(sessionId, term.cols, term.rows).catch(() => {});
        }
      } catch {
        // Retry on the next layout notification if the renderer is not ready.
      }
    };

    const scheduleRefit = () => {
      if (disposed || !isVisible || frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!canMeasure()) return;
        // open() queues xterm's own async viewport sync. Skip the throwaway StrictMode mount.
        if (!opened) {
          term.open(container);
          opened = true;
        }
        if (!term.element?.isConnected) return;
        enableWebgl();
        fitNow();
        if (!attempt) connect();
        if (needsFocus) {
          needsFocus = false;
          term.focus();
        }
      });
    };

    const clearTextureAtlas = () => {
      if (disposed) return;
      try {
        term.clearTextureAtlas();
      } catch {
        // No atlas yet (before open) or renderer not ready.
      }
    };

    const refreshGlyphMetrics = () => {
      clearTextureAtlas();
      scheduleRefit();
    };
    refreshGlyphsRef.current = refreshGlyphMetrics;

    function bindDprWatcher() {
      if (dprMedia) {
        try {
          dprMedia.removeEventListener("change", handleDprChange);
        } catch {
          // ignore teardown races
        }
        dprMedia = null;
      }
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
      const dpr = window.devicePixelRatio || 1;
      dprMedia = window.matchMedia(`(resolution: ${dpr}dppx)`);
      try {
        dprMedia.addEventListener("change", handleDprChange);
      } catch {
        // Fall back to no DPR listener on ancient engines.
      }
    }

    function handleDprChange() {
      if (disposed) return;
      bindDprWatcher();
      if (currentMode === "auto") {
        const next = webglAllowedByMode(isVisible, allowedWebgl, currentMode);
        if (next !== wantsWebgl) {
          wantsWebgl = next;
          if (!wantsWebgl) releaseWebgl();
        }
      }
      refreshGlyphMetrics();
    }

    bindDprWatcher();

    if (typeof document !== "undefined" && document.fonts) {
      document.fonts.ready
        .then(() => {
          if (disposed) return;
          refreshGlyphMetrics();
        })
        .catch(() => {});
    }

    const observer = new ResizeObserver(scheduleRefit);
    observer.observe(container);
    window.addEventListener("resize", scheduleRefit);

    const unsubscribeTheme = themeRegistry.subscribe((theme) => {
      if (disposed) return;
      term.options.theme = theme.terminal;
      refreshGlyphMetrics();
    });

    const handleChunk = (chunk: PtyOutputChunk) => {
      if (chunk.dataB64) {
        term.write(decodeBase64ToBytes(chunk.dataB64));
      }
      if (chunk.closed) {
        closed = true;
        setStatus("closed");
      }
    };

    const dataDisposable = term.onData((data) => {
      if (disposed || closed) return;
      if (!sessionId) {
        pendingInput.push(data);
        return;
      }
      void writeTerminal(sessionId, encodeBase64Utf8(data)).catch(() => {});
    });

    const unregisterPane = registerTerminalPane(paneId, {
      paneId,
      tabId,
      send(text: string) {
        if (disposed || closed) return false;
        if (!sessionId) {
          pendingInput.push(text);
          return true;
        }
        void writeTerminal(sessionId, encodeBase64Utf8(text)).catch(() => {});
        return true;
      },
      refit: scheduleRefit,
      focus() {
        if (disposed) return;
        needsFocus = true;
        scheduleRefit();
      },
    });

    // Reopen only this pane's PTY. Keep its xterm instance and renderer budget.
    let attempt = 0;
    const connect = () => {
      const current = ++attempt;
      closed = false;
      if (current > 1) pendingInput = [];
      sessionId = null;
      setStatus("connecting");
      void openTerminal(hostId, term.cols, term.rows, (chunk) => {
        if (!disposed && current === attempt) handleChunk(chunk);
      })
        .then((info) => {
          if (disposed || current !== attempt || closed) {
            void closeTerminal(info.sessionId).catch(() => {});
            return;
          }
          sessionId = info.sessionId;
          setStatus("ready");
          scheduleRefit();
          const queued = pendingInput;
          pendingInput = [];
          for (const data of queued) {
            void writeTerminal(info.sessionId, encodeBase64Utf8(data)).catch(() => {});
          }
        })
        .catch((err) => {
          if (disposed || current !== attempt) return;
          closed = true;
          setStatus("error");
          const message = err instanceof Error ? err.message : String(err);
          term.write(`\r\n\x1b[31m打开终端失败 · ${message}\x1b[0m\r\n`);
        });
    };
    reconnectRef.current = () => {
      if (!closed || disposed) return;
      const previous = sessionId;
      term.reset();
      connect();
      if (previous) void closeTerminal(previous).catch(() => {});
      needsFocus = true;
      scheduleRefit();
    };

    setRenderer("dom");
    updateViewRef.current = (show, focus, allow, mode) => {
      if (previousMode !== null && mode !== previousMode) {
        // Allow a fresh WebGL attempt after the user explicitly switches modes.
        webglLost = false;
      }
      previousMode = mode;
      currentMode = mode;
      isVisible = show;
      allowedWebgl = allow;
      needsFocus = show && focus;
      wantsWebgl = webglAllowedByMode(show, allow, mode);
      if (!wantsWebgl) releaseWebgl();
      if (show) {
        scheduleRefit();
      } else if (!attempt) {
        // Restored background tabs still own a PTY before their first visible layout.
        connect();
      }
    };

    return () => {
      disposed = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (dprMedia) {
        try {
          dprMedia.removeEventListener("change", handleDprChange);
        } catch {
          // ignore
        }
        dprMedia = null;
      }
      observer.disconnect();
      window.removeEventListener("resize", scheduleRefit);
      updateViewRef.current = null;
      reconnectRef.current = null;
      refreshGlyphsRef.current = null;
      termRef.current = null;
      unregisterPane();
      unsubscribeTheme();
      dataDisposable.dispose();
      releaseWebgl();
      if (sessionId) void closeTerminal(sessionId).catch(() => {});
      term.dispose();
    };
  }, [paneId, tabId, hostId]);

  useEffect(() => {
    updateViewRef.current?.(visible, focused, allowWebgl, rendererMode);
  }, [paneId, tabId, hostId, visible, focused, allowWebgl, rendererMode]);

  /* Live font-size updates: no PTY restart, just metrics + fit. */
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (term.options.fontSize !== fontSize) {
      term.options.fontSize = fontSize;
    }
    if (previousFontSizeRef.current !== fontSize) {
      previousFontSizeRef.current = fontSize;
      refreshGlyphsRef.current?.();
    }
  }, [fontSize]);

  /* Report renderer to parent status bar. */
  useEffect(() => {
    onRendererChange?.(paneId, renderer);
  }, [renderer, paneId, onRendererChange]);

  return (
    <div className="flex flex-col w-full h-full min-h-0 min-w-0">
      <div ref={containerRef} className="w-full flex-1 min-h-0 min-w-0" />
      {status !== "ready" && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-1 text-[13px]">
          <span className={status === "error" ? "text-danger" : "text-ink-muted"}>
            {status === "connecting" ? "连接中…" : status === "closed" ? "会话已结束" : "终端连接失败"}
          </span>
          {status !== "connecting" && (
            <button
              type="button"
              className="h-8 px-3 rounded-xl border border-info/60 bg-info/15 text-info hover:bg-info/25"
              onClick={() => reconnectRef.current?.()}
            >
              重新连接
            </button>
          )}
        </div>
      )}
    </div>
  );
}
