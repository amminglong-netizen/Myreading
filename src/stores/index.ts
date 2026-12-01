/** App state (Zustand). Persistence lives in the storage layer; stores are thin caches. */
import { create } from 'zustand';
import { BooksRepo, SettingsRepo } from '../storage/repositories';
import type { Book } from '../storage/models';
import { DEFAULT_SETTINGS, type ReaderSettings } from '../reader/settings';

// ---------- library ----------

export type SortKey = 'recent' | 'added' | 'title';
export type FilterKey = 'all' | 'reading' | 'unread' | 'finished' | 'favorites';

export interface LibraryPrefs {
  sort: SortKey;
  filter: FilterKey;
}

interface LibraryState {
  books: Book[];
  loaded: boolean;
  error: string | null;
  prefs: LibraryPrefs;
  reload: () => Promise<void>;
  setPrefs: (p: Partial<LibraryPrefs>) => void;
  patchLocal: (id: string, patch: Partial<Book>) => void;
}

export const useLibrary = create<LibraryState>((set, get) => ({
  books: [],
  loaded: false,
  error: null,
  prefs: { sort: 'recent', filter: 'all' },
  reload: async () => {
    try {
      const books = await BooksRepo.list();
      set({ books, loaded: true, error: null });
    } catch (e) {
      set({ loaded: true, error: e instanceof Error ? e.message : String(e) });
    }
  },
  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    set({ prefs });
    SettingsRepo.set('library', prefs).catch(() => undefined);
  },
  patchLocal: (id, patch) => set({ books: get().books.map((b) => (b.id === id ? { ...b, ...patch } : b)) }),
}));

// ---------- processing jobs ----------

export interface JobState {
  bookId: string;
  title: string;
  stage: 'queued' | 'copying' | 'downloading' | 'opening' | 'extracting' | 'rendering' | 'ocr' | 'detecting' | 'done' | 'error' | 'needs_ocr' | 'ocr_review';
  done: number;
  total: number;
  message: string | null;
  error: string | null;
}

interface JobsStore {
  jobs: Record<string, JobState>;
  order: string[];
  upsert: (id: string, patch: Partial<JobState>) => void;
  remove: (id: string) => void;
  clearFinished: () => void;
}

export const useJobs = create<JobsStore>((set, get) => ({
  jobs: {},
  order: [],
  upsert: (id, patch) => {
    const cur = get().jobs[id];
    const base: JobState = cur ?? { bookId: id, title: '', stage: 'queued', done: 0, total: 0, message: null, error: null };
    const next: JobState = { ...base, ...patch };
    set({ jobs: { ...get().jobs, [id]: next }, order: cur ? get().order : [...get().order, id] });
  },
  remove: (id) => {
    const jobs = { ...get().jobs };
    delete jobs[id];
    set({ jobs, order: get().order.filter((x) => x !== id) });
  },
  clearFinished: () => {
    const jobs = { ...get().jobs };
    const order = get().order.filter((id) => {
      const keep = !['done'].includes(jobs[id]?.stage);
      if (!keep) delete jobs[id];
      return keep;
    });
    set({ jobs, order });
  },
}));

// ---------- reader settings ----------

interface SettingsStore {
  settings: ReaderSettings;
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<ReaderSettings>) => void;
  reset: () => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useSettings = create<SettingsStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  load: async () => {
    try {
      const [settings, prefs] = await Promise.all([
        SettingsRepo.get<ReaderSettings>('reader', DEFAULT_SETTINGS),
        SettingsRepo.get<LibraryPrefs>('library', useLibrary.getState().prefs),
      ]);
      set({ settings: { ...DEFAULT_SETTINGS, ...settings }, loaded: true });
      useLibrary.setState({ prefs });
    } catch {
      set({ loaded: true });
    }
  },
  update: (patch) => {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => SettingsRepo.set('reader', get().settings).catch(() => undefined), 300);
  },
  reset: () => get().update(DEFAULT_SETTINGS),
}));
