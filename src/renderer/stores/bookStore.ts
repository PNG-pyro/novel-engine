import { readShelfOrder } from '../util/shelfOrder';
import { create } from 'zustand';
import type { BookSummary } from '@domain/types';
import { useSettingsStore } from './settingsStore';
import { useUnsavedTextStore } from './unsavedTextStore';
import { useOpenEditorStore } from './openEditorStore';
import { useDashboardStore } from './dashboardStore';
import { usePipelineStore } from './pipelineStore';
import { useMarkupStore } from './markupStore';
import { forgetBookRevisions } from './revisionQueueStore';
import { clearBookConversation, useChatStore } from './chatStore';
import { useViewStore } from './viewStore';
import { useAutoDraftStore } from './autoDraftStore';

type BookState = {
  books: BookSummary[];
  archivedBooks: BookSummary[];
  activeSlug: string;
  totalWordCount: number;
  /** Chapters of the active book (slug + word count), refreshed with the word count. */
  chapters: { slug: string; wordCount: number }[];
  loading: boolean;
  hasLoadedBooks: boolean;
  loadBooks: (options?: { restoreSession?: boolean }) => Promise<void>;
  setActiveBook: (slug: string) => Promise<void>;
  createBook: (title: string) => Promise<string>;
  refreshWordCount: () => Promise<void>;
  /**
   * Open the native file picker and save the selected image as the cover
   * for the given book. Returns the new cover filename (e.g. "cover.jpg")
   * or null if the user cancelled.
   */
  uploadCover: (bookSlug: string) => Promise<string | null>;
  /**
   * Archive a book — moves it out of the active list.
   * If the archived book was active, clears the active selection.
   */
  archiveBook: (slug: string) => Promise<void>;
  deleteBook: (slug: string) => Promise<{ warnings: string[] } | null>;
  /**
   * Unarchive a book — restores it to the active list and selects it.
   */
  unarchiveBook: (slug: string) => Promise<void>;
  /**
   * Load the list of archived books from the main process.
   */
  loadArchivedBooks: () => Promise<void>;
  /**
   * Subscribe to `books:changed` push events from the main process.
   * Automatically calls `loadBooks()` whenever the books directory
   * gains or loses a subdirectory (e.g. a book was manually copied in).
   *
   * Returns a cleanup function — pass it to `useEffect`'s return.
   */
  subscribeToDirectoryChanges: () => () => void;
};

export const useBookStore = create<BookState>((set, get) => ({
  books: [],
  archivedBooks: [],
  activeSlug: '',
  totalWordCount: 0,
  chapters: [],
  loading: false,
  hasLoadedBooks: false,

  loadBooks: async ({ restoreSession = false } = {}) => {
    set({ loading: true });
    try {
      const books = await window.novelEngine.books.list();
      let activeSlug = await window.novelEngine.books.getActiveSlug();
      if (restoreSession) {
        // Only recover a missing pointer. Never apply a saved file or chapter
        // link to another book if the original has been archived or removed.
        const candidate = activeSlug || readShelfOrder().recent[0];
        const book = books.find(b => b.slug === candidate);
        if (book && !activeSlug) {
          // Notify the main-process watcher without setActiveBook's Workspace navigation.
          await window.novelEngine.books.setActive(book.slug);
        }
        activeSlug = book?.slug ?? '';
      }
      set({ books, activeSlug, loading: false, hasLoadedBooks: true });

      // Refresh word count for the active book
      if (activeSlug) {
        get().refreshWordCount();
      }
    } catch (error) {
      console.error('Failed to load books:', error);
      set({ loading: false });
    }
  },

  setActiveBook: async (slug: string) => {
    try {
      const departingSlug = get().activeSlug;
      await window.novelEngine.books.setActive(slug);
      set({ activeSlug: slug });

      // Reset chat context for the new book, telling it which book we left
      // so the departing conversation is saved under the correct key.
      const { switchBook } = useChatStore.getState();
      await switchBook(slug, departingSlug);

      await get().refreshWordCount();

      // Land in the new book's workspace when switching books
      const { navigate } = useViewStore.getState();
      navigate('workspace');

      // Reconnect auto-draft visual state if the new book has a running loop
      const { reconnect } = useAutoDraftStore.getState();
      reconnect(slug);
    } catch (error) {
      console.error('Failed to set active book:', error);
    }
  },

  createBook: async (title: string) => {
    try {
      const meta = await window.novelEngine.books.create(title);
      await get().loadBooks();
      return meta.slug;
    } catch (error) {
      console.error('Failed to create book:', error);
      throw error;
    }
  },

  refreshWordCount: async () => {
    const { activeSlug, books } = get();
    if (!activeSlug) {
      set({ totalWordCount: 0, chapters: [] });
      return;
    }

    try {
      const chapters = await window.novelEngine.books.wordCount(activeSlug);
      const total = chapters.reduce((sum, ch) => sum + ch.wordCount, 0);

      // Keep books[] in sync so the dropdown always matches the header
      const updatedBooks = books.map((b) =>
        b.slug === activeSlug ? { ...b, wordCount: total } : b
      );

      set({ totalWordCount: total, books: updatedBooks, chapters });
    } catch (error) {
      console.error('Failed to refresh word count:', error);
    }
  },

  uploadCover: async (bookSlug: string) => {
    try {
      const result = await window.novelEngine.books.uploadCover(bookSlug);
      if (result) {
        // Refresh the book list so the updated coverImage field is reflected
        await get().loadBooks();
      }
      return result;
    } catch (error) {
      console.error('Failed to upload cover:', error);
      return null;
    }
  },

  deleteBook: async (slug) => {
    if (useOpenEditorStore.getState().hasUnsaved(slug)) {
      throw new Error('Save or discard your open edits before deleting this book.');
    }
    const wasActive = get().activeSlug === slug;
    const result = await window.novelEngine.books.delete(slug);
    if (!result) return null;

    const active = get().activeSlug;
    const clearActive = active === slug || (!active && wasActive);
    set(state => ({
      books: state.books.filter(book => book.slug !== slug),
      ...(clearActive ? { activeSlug: '', chapters: [], totalWordCount: 0 } : {}),
    }));
    if (clearActive) await useChatStore.getState().switchBook('');
    try { clearBookConversation(slug); } catch { /* local storage unavailable */ }
    useAutoDraftStore.getState().reset(slug);
    forgetBookRevisions(slug);
    useUnsavedTextStore.setState(s => ({ items: s.items.filter(item => item.bookSlug !== slug) }));
    useMarkupStore.setState(s => ({
      byChapter: Object.fromEntries(Object.entries(s.byChapter).filter(([key]) => !key.startsWith(slug + '\u0000'))),
      pendingSend: s.pendingSend?.bookSlug === slug ? null : s.pendingSend,
    }));
    usePipelineStore.setState(s => {
      const cache = { ...s.cache };
      delete cache[slug];
      return { cache, ...(s.displayedSlug === slug ? { displayedSlug: '', phases: [], activePhase: null } : {}) };
    });
    if (useDashboardStore.getState().loadedSlug === slug) useDashboardStore.setState(useDashboardStore.getInitialState());
    await useSettingsStore.getState().load();
    return result;
  },

  archiveBook: async (slug: string) => {
    try {
      await window.novelEngine.books.archive(slug);
      // Refresh the book list — the archived book will no longer appear
      await get().loadBooks();
      // If the archived book was active, activeSlug is now '' — load a different book
      const { activeSlug, books } = get();
      if (!activeSlug && books.length > 0) {
        await get().setActiveBook(books[0].slug);
      }
    } catch (error) {
      console.error('Failed to archive book:', error);
      throw error;
    }
  },

  unarchiveBook: async (slug: string) => {
    try {
      const meta = await window.novelEngine.books.unarchive(slug);
      await get().loadBooks();
      await get().loadArchivedBooks();
      await get().setActiveBook(meta.slug);
    } catch (error) {
      console.error('Failed to unarchive book:', error);
      throw error;
    }
  },

  loadArchivedBooks: async () => {
    try {
      const archivedBooks = await window.novelEngine.books.listArchived();
      set({ archivedBooks });
    } catch (error) {
      console.error('Failed to load archived books:', error);
    }
  },

  subscribeToDirectoryChanges: () => {
    return window.novelEngine.books.onChanged(() => {
      get().loadBooks();
    });
  },
}));
