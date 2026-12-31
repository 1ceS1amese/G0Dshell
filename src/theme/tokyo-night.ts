import type { ThemeDefinition } from "./schema";

/**
 * 深空曜石 — the single built-in default theme of G0Dshell.
 * Obsidian matte surfaces, restrained contrast, calm teal accent, zero glow.
 * The id stays `tokyo-night` for 100% backwards compatibility with saved configs.
 */
export const tokyoNight: ThemeDefinition = {
  id: "tokyo-night",
  name: "深空曜石",
  author: "G0Dshell",
  version: "2.0.0",
  colorScheme: "dark",
  ui: {
    canvas: "#111315",
    surface: "#181b1e",
    elevated: "#21262b",
    borderSubtle: "#2a3037",
    textPrimary: "#edf1f5",
    textMuted: "#8d98a5",
    accentOk: "#4cc38a",
    accentInfo: "#4ec2b0",
    accentWarn: "#e6b450",
    accentDanger: "#ef6f7c",
  },
  charts: {
    cpu: "#4ec2b0",
    mem: "#7baaf7",
    disk: "#e6b450",
    netRx: "#67d4c4",
    netTx: "#4cc38a",
  },
  terminal: {
    background: "#111315",
    foreground: "#edf1f5",
    cursor: "#edf1f5",
    cursorAccent: "#111315",
    selectionBackground: "#264642",
    black: "#15181b",
    red: "#ef6f7c",
    green: "#4cc38a",
    yellow: "#e6b450",
    blue: "#7baaf7",
    magenta: "#c89bd9",
    cyan: "#4ec2b0",
    white: "#c8d0d9",
    brightBlack: "#5c6773",
    brightRed: "#f78d97",
    brightGreen: "#6ad3a0",
    brightYellow: "#f0c56b",
    brightBlue: "#96bbf9",
    brightMagenta: "#d6b0e4",
    brightCyan: "#67d4c4",
    brightWhite: "#edf1f5",
  },
};

export default tokyoNight;
