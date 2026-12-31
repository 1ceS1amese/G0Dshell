import { create } from "zustand";

export type UiRequestAction = "addHost" | "importSsh";
export type SettingsSection = "themes" | "desktop" | "backup";

interface UiState {
  paletteOpen: boolean;
  pendingAction: UiRequestAction | null;
  settingsSection: SettingsSection | null;
  notice: string | null;
  noticeNonce: number;

  setPaletteOpen: (open: boolean) => void;
  togglePalette: () => void;
  requestAction: (action: UiRequestAction) => void;
  consumeAction: () => UiRequestAction | null;
  requestSettingsSection: (section: SettingsSection) => void;
  consumeSettingsSection: () => SettingsSection | null;
  showNotice: (message: string) => void;
  clearNotice: () => void;
}

let noticeTimer: number | null = null;

export const useUiStore = create<UiState>((set, get) => ({
  paletteOpen: false,
  pendingAction: null,
  settingsSection: null,
  notice: null,
  noticeNonce: 0,

  setPaletteOpen(open) {
    set({ paletteOpen: open });
  },

  togglePalette() {
    set({ paletteOpen: !get().paletteOpen });
  },

  requestAction(action) {
    set({ pendingAction: action });
  },

  consumeAction() {
    const action = get().pendingAction;
    if (action !== null) set({ pendingAction: null });
    return action;
  },

  requestSettingsSection(section) {
    set({ settingsSection: section });
  },

  consumeSettingsSection() {
    const section = get().settingsSection;
    if (section !== null) set({ settingsSection: null });
    return section;
  },

  showNotice(message) {
    if (noticeTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    set((state) => ({ notice: message, noticeNonce: state.noticeNonce + 1 }));
    if (typeof window !== "undefined") {
      noticeTimer = window.setTimeout(() => {
        noticeTimer = null;
        set({ notice: null });
      }, 2600);
    }
  },

  clearNotice() {
    if (noticeTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    set({ notice: null });
  },
}));
