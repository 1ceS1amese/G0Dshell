/**
 * Imperative bridge between global UI (command palette / snippets drawer) and
 * the individual xterm.js panes. Panes register on mount and unregister on
 * unmount, so a pane id resolves to its active PTY session without forcing
 * React state into the hot terminal path.
 */

export interface TerminalPaneHandle {
  paneId: string;
  tabId: string;
  /** Send raw text (already including \r if auto-exec) to the pane's PTY. */
  send: (text: string) => boolean;
  /** Fit + resize the pane's PTY to the current container size. */
  refit: () => void;
  /** Focus the xterm instance (best-effort). */
  focus: () => void;
}

const handles = new Map<string, TerminalPaneHandle>();

export function registerTerminalPane(paneId: string, handle: TerminalPaneHandle): () => void {
  handles.set(paneId, handle);
  return () => {
    if (handles.get(paneId) === handle) handles.delete(paneId);
  };
}

export function sendToTerminalPane(paneId: string | null | undefined, text: string): boolean {
  if (!paneId) return false;
  const handle = handles.get(paneId);
  if (!handle) return false;
  return handle.send(text);
}

export function refitTerminalPanes(paneIds: string[]): void {
  for (const paneId of paneIds) {
    handles.get(paneId)?.refit();
  }
}

export function focusTerminalPane(paneId: string | null | undefined): void {
  if (!paneId) return;
  handles.get(paneId)?.focus();
}
