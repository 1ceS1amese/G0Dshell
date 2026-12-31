import type { ThemeDefinition, ThemeChartPalette, ThemeTerminalColors } from "./schema";
import { parseThemeJson, validateThemeManifest } from "./schema";
import { tokyoNight } from "./tokyo-night";

export interface ThemeInfo {
  id: string;
  name: string;
  author: string;
  version: string;
  colorScheme: ThemeDefinition["colorScheme"];
  builtin: boolean;
  fileName: string | null;
  error: string | null;
}

interface ThemeEntry {
  theme: ThemeDefinition;
  builtin: boolean;
  fileName: string | null;
}

type ThemeListener = (theme: ThemeDefinition) => void;

/** CSS custom property map — the only place token names are bound to values. */
const UI_VAR_MAP: Array<[keyof ThemeDefinition["ui"], string]> = [
  ["canvas", "--bg-canvas"],
  ["surface", "--bg-surface"],
  ["elevated", "--bg-elevated"],
  ["borderSubtle", "--border-subtle"],
  ["textPrimary", "--text-primary"],
  ["textMuted", "--text-muted"],
  ["accentOk", "--accent-ok"],
  ["accentInfo", "--accent-info"],
  ["accentWarn", "--accent-warn"],
  ["accentDanger", "--accent-danger"],
];

const CHART_VAR_MAP: Array<[keyof ThemeChartPalette, string]> = [
  ["cpu", "--chart-cpu"],
  ["mem", "--chart-mem"],
  ["disk", "--chart-disk"],
  ["netRx", "--chart-net-rx"],
  ["netTx", "--chart-net-tx"],
];

export function terminalThemeOf(theme: ThemeDefinition): ThemeTerminalColors {
  return theme.terminal;
}

export class ThemeRegistry {
  private entries = new Map<string, ThemeEntry>();
  private errors = new Map<string, string>();
  private activeId: string = tokyoNight.id;
  private listeners = new Set<ThemeListener>();

  constructor() {
    this.entries.set(tokyoNight.id, { theme: tokyoNight, builtin: true, fileName: null });
  }

  /**
   * Register a theme. Only built-in definitions (`meta.builtin === true`) trust
   * the object as-is; everything else goes through `validateThemeManifest` so
   * partial/degraded manifests are merged with Tokyo Night defaults.
   */
  registerTheme(
    input: ThemeDefinition | unknown,
    meta?: { builtin?: boolean; fileName?: string | null },
  ): ThemeDefinition | null {
    let theme: ThemeDefinition;
    if (meta?.builtin === true && this.isThemeDefinition(input)) {
      theme = input;
    } else {
      const result = validateThemeManifest(input, tokyoNight);
      if (!result.theme) {
        this.errors.set(meta?.fileName ?? "未知主题", result.error ?? "无效主题");
        return null;
      }
      theme = result.theme;
    }

    if (theme.id === tokyoNight.id) {
      // The built-in default can never be shadowed by an external manifest.
      if (!meta?.builtin) {
        this.errors.set(
          meta?.fileName ?? theme.id,
          `主题 id「${theme.id}」为内置主题保留，无法被外部主题覆盖。`,
        );
        return null;
      }
      this.entries.set(theme.id, { theme, builtin: true, fileName: null });
      return theme;
    }

    // External theme overriding a previously registered external theme with the same id.
    this.entries.set(theme.id, {
      theme,
      builtin: meta?.builtin ?? false,
      fileName: meta?.fileName ?? null,
    });
    return theme;
  }

  /**
   * Parse + register a set of external theme files (as returned by
   * `list_external_themes`). Invalid files are kept in the error list and never
   * affect the active theme.
   */
  loadExternalThemes(entries: Array<{ fileName: string; rawJson: string; error: string | null }>): ThemeInfo[] {
    // Drop previously loaded external themes so deleted files disappear.
    for (const [id, entry] of this.entries) {
      if (!entry.builtin) this.entries.delete(id);
    }
    this.errors.clear();

    for (const file of entries) {
      if (file.error) {
        this.errors.set(file.fileName, file.error);
        continue;
      }
      const result = parseThemeJson(file.rawJson, tokyoNight);
      if (!result.theme) {
        this.errors.set(file.fileName, result.error ?? "主题清单无效。");
        continue;
      }
      this.registerTheme(result.theme, { builtin: false, fileName: file.fileName });
    }
    return this.listThemes();
  }

  private isThemeDefinition(input: unknown): input is ThemeDefinition {
    if (typeof input !== "object" || input === null) return false;
    const candidate = input as Partial<ThemeDefinition>;
    return (
      typeof candidate.id === "string" &&
      typeof candidate.ui === "object" &&
      candidate.ui !== null &&
      typeof candidate.charts === "object" &&
      candidate.charts !== null &&
      typeof candidate.terminal === "object" &&
      candidate.terminal !== null
    );
  }

  listThemeErrors(): Record<string, string> {
    return Object.fromEntries(this.errors);
  }

  listThemes(): ThemeInfo[] {
    const list: ThemeInfo[] = [];
    for (const entry of this.entries.values()) {
      list.push({
        id: entry.theme.id,
        name: entry.theme.name,
        author: entry.theme.author,
        version: entry.theme.version,
        colorScheme: entry.theme.colorScheme,
        builtin: entry.builtin,
        fileName: entry.fileName,
        error: null,
      });
    }
    for (const [fileName, error] of this.errors) {
      list.push({
        id: `error:${fileName}`,
        name: fileName,
        author: "—",
        version: "—",
        colorScheme: "dark",
        builtin: false,
        fileName,
        error,
      });
    }
    return list;
  }

  getActiveId(): string {
    return this.activeId;
  }

  getTheme(id: string = this.activeId): ThemeDefinition {
    return this.entries.get(id)?.theme ?? tokyoNight;
  }

  isExternalLoaded(id: string): boolean {
    const entry = this.entries.get(id);
    return !!entry && !entry.builtin;
  }

  /**
   * Apply a theme synchronously: CSS variables on :root, chart palette, and
   * xterm.js instances (via listeners). Missing ids fall back to Tokyo Night.
   * Returns the theme that was actually applied.
   */
  applyTheme(id: string): ThemeDefinition {
    const theme = this.entries.get(id)?.theme ?? tokyoNight;
    // If the requested id is gone (e.g. external file was deleted), fall back
    // to the built-in default so the UI is always coherent.
    this.activeId = theme.id;

    if (typeof document !== "undefined") {
      const root = document.documentElement;
      for (const [key, cssVar] of UI_VAR_MAP) {
        root.style.setProperty(cssVar, theme.ui[key]);
      }
      for (const [key, cssVar] of CHART_VAR_MAP) {
        root.style.setProperty(cssVar, theme.charts[key]);
      }
      root.style.setProperty("color-scheme", theme.colorScheme);
      root.dataset.theme = theme.id;
    }

    for (const listener of this.listeners) {
      try {
        listener(theme);
      } catch {
        // A misbehaving xterm instance must never break theming.
      }
    }
    return theme;
  }

  subscribe(listener: ThemeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const themeRegistry = new ThemeRegistry();

export function registerTheme(theme: unknown, meta?: { builtin?: boolean; fileName?: string | null }) {
  return themeRegistry.registerTheme(theme, meta);
}

export function applyTheme(id: string) {
  return themeRegistry.applyTheme(id);
}

export function listThemes() {
  return themeRegistry.listThemes();
}

export function loadExternalThemes(
  entries: Array<{ fileName: string; rawJson: string; error: string | null }>,
) {
  return themeRegistry.loadExternalThemes(entries);
}
