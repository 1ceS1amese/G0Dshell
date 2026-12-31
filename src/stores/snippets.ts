import { create } from "zustand";
import {
  deleteSnippet as ipcDeleteSnippet,
  listSnippets,
  upsertSnippet,
  type SnippetInput,
  type SnippetRecord,
} from "../lib/ipc";

interface SnippetsState {
  snippets: SnippetRecord[];
  loaded: boolean;
  loadError: string | null;
  loadSnippets: () => Promise<void>;
  saveSnippet: (input: SnippetInput) => Promise<SnippetRecord>;
  removeSnippet: (snippetId: string) => Promise<void>;
}

function sortSnippets(list: SnippetRecord[]): SnippetRecord[] {
  return [...list].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title),
  );
}

export const useSnippetsStore = create<SnippetsState>((set) => ({
  snippets: [],
  loaded: false,
  loadError: null,

  async loadSnippets() {
    try {
      const snippets = await listSnippets();
      set({ snippets: sortSnippets(snippets), loaded: true, loadError: null });
    } catch (err) {
      set({
        loaded: true,
        loadError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async saveSnippet(input) {
    const saved = await upsertSnippet(input);
    set((state) => {
      const exists = state.snippets.some((s) => s.id === saved.id);
      const next = exists
        ? state.snippets.map((s) => (s.id === saved.id ? saved : s))
        : [...state.snippets, saved];
      return { snippets: sortSnippets(next), loaded: true, loadError: null };
    });
    return saved;
  },

  async removeSnippet(snippetId) {
    await ipcDeleteSnippet(snippetId);
    set((state) => ({
      snippets: state.snippets.filter((s) => s.id !== snippetId),
    }));
  },
}));
