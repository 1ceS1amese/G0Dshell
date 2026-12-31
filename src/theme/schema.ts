/**
 * G0Dshell — Theme Extension Contract.
 *
 * A theme is a plain JSON manifest describing four groups:
 *   1. metadata       (id, name, author, version, colorScheme)
 *   2. ui tokens      (semantic surface / border / text / accent colors)
 *   3. chart palette  (CPU / memory / disk / network curves)
 *   4. terminal theme (full xterm.js ITheme mapping)
 *
 * External themes live in `%APPDATA%\G0Dshell\themes\*.json`. Any missing field
 * is merged with the built-in Tokyo Night defaults by `validateThemeManifest`,
 * so an incomplete theme can never break the UI.
 */
import { tokyoNight } from "./tokyo-night";

export type ThemeColorScheme = "dark" | "light";

export interface ThemeUiTokens {
  canvas: string;
  surface: string;
  elevated: string;
  borderSubtle: string;
  textPrimary: string;
  textMuted: string;
  accentOk: string;
  accentInfo: string;
  accentWarn: string;
  accentDanger: string;
}

export interface ThemeChartPalette {
  cpu: string;
  mem: string;
  disk: string;
  netRx: string;
  netTx: string;
}

export interface ThemeTerminalColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  author: string;
  version: string;
  colorScheme: ThemeColorScheme;
  ui: ThemeUiTokens;
  charts: ThemeChartPalette;
  terminal: ThemeTerminalColors;
}

/** Raw manifest shape accepted from external JSON (all fields except id optional). */
export type ThemeManifest = Partial<Omit<ThemeDefinition, "id" | "ui" | "charts" | "terminal">> & {
  id: string;
  ui?: Partial<ThemeUiTokens>;
  charts?: Partial<ThemeChartPalette>;
  terminal?: Partial<ThemeTerminalColors>;
};

export interface ThemeValidationResult {
  theme: ThemeDefinition | null;
  error: string | null;
}

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

const COLOR_RE =
  /^(#[0-9a-fA-F]{3,4}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\([^)]+\)|hsla?\([^)]+\)|[a-zA-Z]{3,20})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readColor(
  source: Record<string, unknown> | undefined,
  key: string,
  fallback: string,
): string {
  if (!source) return fallback;
  const value = source[key];
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function readSection(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

/**
 * Validate + normalize an arbitrary JSON value into a complete ThemeDefinition.
 * Every missing or malformed field falls back to `defaults` (Tokyo Night).
 */
export function validateThemeManifest(
  raw: unknown,
  defaults: ThemeDefinition = tokyoNight,
): ThemeValidationResult {
  if (!isRecord(raw)) {
    return { theme: null, error: "主题清单必须是一个 JSON 对象。" };
  }

  const id = readString(raw, "id");
  if (!id || !ID_RE.test(id)) {
    return {
      theme: null,
      error: "主题清单缺少合法的 `id`（2–64 个字符：字母、数字或 . _ -）。",
    };
  }

  const colorSchemeRaw = readString(raw, "colorScheme");
  const colorScheme: ThemeColorScheme =
    colorSchemeRaw === "light" || colorSchemeRaw === "dark"
      ? colorSchemeRaw
      : defaults.colorScheme;

  const rawUi = readSection(raw.ui);
  const rawCharts = readSection(raw.charts);
  const rawTerminal = readSection(raw.terminal);

  const ui: ThemeUiTokens = {
    canvas: readColor(rawUi, "canvas", defaults.ui.canvas),
    surface: readColor(rawUi, "surface", defaults.ui.surface),
    elevated: readColor(rawUi, "elevated", defaults.ui.elevated),
    borderSubtle: readColor(rawUi, "borderSubtle", defaults.ui.borderSubtle),
    textPrimary: readColor(rawUi, "textPrimary", defaults.ui.textPrimary),
    textMuted: readColor(rawUi, "textMuted", defaults.ui.textMuted),
    accentOk: readColor(rawUi, "accentOk", defaults.ui.accentOk),
    accentInfo: readColor(rawUi, "accentInfo", defaults.ui.accentInfo),
    accentWarn: readColor(rawUi, "accentWarn", defaults.ui.accentWarn),
    accentDanger: readColor(rawUi, "accentDanger", defaults.ui.accentDanger),
  };

  const charts: ThemeChartPalette = {
    cpu: readColor(rawCharts, "cpu", defaults.charts.cpu),
    mem: readColor(rawCharts, "mem", defaults.charts.mem),
    disk: readColor(rawCharts, "disk", defaults.charts.disk),
    netRx: readColor(rawCharts, "netRx", defaults.charts.netRx),
    netTx: readColor(rawCharts, "netTx", defaults.charts.netTx),
  };

  const terminal: ThemeTerminalColors = {
    background: readColor(rawTerminal, "background", defaults.terminal.background),
    foreground: readColor(rawTerminal, "foreground", defaults.terminal.foreground),
    cursor: readColor(rawTerminal, "cursor", defaults.terminal.cursor),
    cursorAccent: readColor(rawTerminal, "cursorAccent", defaults.terminal.cursorAccent),
    selectionBackground: readColor(
      rawTerminal,
      "selectionBackground",
      defaults.terminal.selectionBackground,
    ),
    black: readColor(rawTerminal, "black", defaults.terminal.black),
    red: readColor(rawTerminal, "red", defaults.terminal.red),
    green: readColor(rawTerminal, "green", defaults.terminal.green),
    yellow: readColor(rawTerminal, "yellow", defaults.terminal.yellow),
    blue: readColor(rawTerminal, "blue", defaults.terminal.blue),
    magenta: readColor(rawTerminal, "magenta", defaults.terminal.magenta),
    cyan: readColor(rawTerminal, "cyan", defaults.terminal.cyan),
    white: readColor(rawTerminal, "white", defaults.terminal.white),
    brightBlack: readColor(rawTerminal, "brightBlack", defaults.terminal.brightBlack),
    brightRed: readColor(rawTerminal, "brightRed", defaults.terminal.brightRed),
    brightGreen: readColor(rawTerminal, "brightGreen", defaults.terminal.brightGreen),
    brightYellow: readColor(rawTerminal, "brightYellow", defaults.terminal.brightYellow),
    brightBlue: readColor(rawTerminal, "brightBlue", defaults.terminal.brightBlue),
    brightMagenta: readColor(rawTerminal, "brightMagenta", defaults.terminal.brightMagenta),
    brightCyan: readColor(rawTerminal, "brightCyan", defaults.terminal.brightCyan),
    brightWhite: readColor(rawTerminal, "brightWhite", defaults.terminal.brightWhite),
  };

  const theme: ThemeDefinition = {
    id,
    name: readString(raw, "name") ?? defaults.name,
    author: readString(raw, "author") ?? defaults.author,
    version: readString(raw, "version") ?? "0.0.0",
    colorScheme,
    ui,
    charts,
    terminal,
  };

  return { theme, error: null };
}

/** Parse a raw JSON string into a validated theme. */
export function parseThemeJson(
  json: string,
  defaults: ThemeDefinition = tokyoNight,
): ThemeValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return {
      theme: null,
      error: `JSON 格式错误：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return validateThemeManifest(parsed, defaults);
}
