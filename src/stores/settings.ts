import { create } from "zustand";
import {
  deleteExternalTheme,
  getAutostartEnabled,
  getSettings,
  getThemesDir,
  importExternalTheme,
  listExternalThemes,
  openThemesDir,
  setAutostartEnabled,
  updateSettings,
  type AppSettings,
  type ExternalThemeEntry,
} from "../lib/ipc";
import { themeRegistry, type ThemeInfo } from "../theme";

const DEFAULT_SETTINGS: AppSettings = {
  themeId: "tokyo-night",
  dashboardView: "cards",
  dashboardPollSec: 4,
  workbenchPollSec: 2,
  minimizeToTray: true,
  autostart: false,
  restoreWorkspace: true,
};

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  externalThemes: ExternalThemeEntry[];
  themesDir: string;
  themes: ThemeInfo[];
  themeErrors: Record<string, string>;
  activeThemeId: string;
  themeNotice: string | null;

  loadSettings: () => Promise<void>;
  patchSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  importThemeFile: (fileName: string, jsonContent: string) => Promise<ExternalThemeEntry>;
  refreshThemes: () => Promise<void>;
  applyThemeId: (themeId: string) => Promise<void>;
  removeThemeFile: (fileName: string) => Promise<void>;
  openThemesFolder: () => Promise<void>;
  resetThemeToDefault: () => Promise<void>;
  syncAutostart: () => Promise<void>;
  toggleAutostart: (enabled: boolean) => Promise<boolean>;
  clearThemeNotice: () => void;
}

function syncThemeState(activeThemeId: string): Pick<SettingsState, "themes" | "themeErrors" | "activeThemeId"> {
  return {
    themes: themeRegistry.listThemes(),
    themeErrors: themeRegistry.listThemeErrors(),
    activeThemeId,
  };
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  loaded: false,
  externalThemes: [],
  themesDir: "",
  themes: themeRegistry.listThemes(),
  themeErrors: {},
  activeThemeId: themeRegistry.getActiveId(),
  themeNotice: null,

  /**
   * Boot sequence: settings -> themes dir + external theme files -> register
   * them in the registry -> apply the persisted theme synchronously.
   */
  async loadSettings() {
    let settings: AppSettings;
    try {
      settings = { ...DEFAULT_SETTINGS, ...(await getSettings()) };
    } catch {
      settings = get().settings;
    }

    let externalThemes: ExternalThemeEntry[] = [];
    let themesDir = "";
    try {
      [externalThemes, themesDir] = await Promise.all([listExternalThemes(), getThemesDir()]);
    } catch {
      // backend theme directory may not exist yet
    }

    themeRegistry.loadExternalThemes(externalThemes);
    const desired = themeRegistry.getTheme(settings.themeId).id;
    if (desired !== settings.themeId) {
      // Persisted theme disappeared (external file removed) -> fall back.
      settings = { ...settings, themeId: desired };
    }
    themeRegistry.applyTheme(settings.themeId);

    set({
      settings,
      loaded: true,
      externalThemes,
      themesDir,
      ...syncThemeState(themeRegistry.getActiveId()),
    });
  },

  async patchSettings(patch) {
    const next = { ...get().settings, ...patch };
    set({ settings: next });
    try {
      const saved = await updateSettings(next);
      const merged = { ...DEFAULT_SETTINGS, ...saved };
      set({ settings: merged });
      return merged;
    } catch {
      return next;
    }
  },

  async importThemeFile(fileName, jsonContent) {
    const entry = await importExternalTheme(fileName, jsonContent);
    await get().refreshThemes();
    set({ themeNotice: entry.error ? entry.error : `已导入主题：${entry.fileName}` });
    return entry;
  },

  async refreshThemes() {
    const [externalThemes, themesDir] = await Promise.all([
      listExternalThemes(),
      getThemesDir().catch(() => get().themesDir),
    ]);
    themeRegistry.loadExternalThemes(externalThemes);
    const current = get().activeThemeId;
    // If the active external theme vanished, fall back to Tokyo Night.
    const resolved = themeRegistry.getTheme(current).id;
    if (resolved !== current) {
      themeRegistry.applyTheme(resolved);
      await get().patchSettings({ themeId: resolved });
    }
    set({
      externalThemes,
      themesDir,
      ...syncThemeState(themeRegistry.getActiveId()),
    });
  },

  async applyThemeId(themeId) {
    const applied = themeRegistry.applyTheme(themeId);
    set({
      ...syncThemeState(applied.id),
      themeNotice: `已应用主题：${applied.name}`,
    });
    await get().patchSettings({ themeId: applied.id });
  },

  async removeThemeFile(fileName) {
    await deleteExternalTheme(fileName);
    await get().refreshThemes();
    set({ themeNotice: `已删除主题文件：${fileName}` });
  },

  async openThemesFolder() {
    try {
      await openThemesDir();
      set({ themeNotice: "已打开主题目录" });
    } catch (err) {
      set({
        themeNotice: `无法打开主题目录：${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }
  },

  async resetThemeToDefault() {
    await get().applyThemeId("tokyo-night");
    set({ themeNotice: "已恢复默认主题（深空曜石）" });
  },

  async syncAutostart() {
    try {
      const enabled = await getAutostartEnabled();
      if (enabled !== get().settings.autostart) {
        await get().patchSettings({ autostart: enabled });
      }
    } catch {
      // autostart registry may be unavailable (non-Windows / browser preview)
    }
  },

  async toggleAutostart(enabled) {
    const applied = await setAutostartEnabled(enabled);
    await get().patchSettings({ autostart: applied });
    return applied;
  },

  clearThemeNotice() {
    set({ themeNotice: null });
  },
}));
