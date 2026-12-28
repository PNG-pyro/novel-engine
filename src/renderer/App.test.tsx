import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { BookStatistics } from '@domain/types';
import { App } from './App';
import { useSettingsStore } from './stores/settingsStore';
import { useBookStore } from './stores/bookStore';
import { useViewStore } from './stores/viewStore';
import { usePaletteStore } from './stores/paletteStore';
import { useTourStore } from './stores/tourStore';
import { useChatStore } from './stores/chatStore';
import { useCliActivityStore } from './stores/cliActivityStore';
import { useWorkspaceStore } from './stores/workspaceStore';
import { renderApp } from '../test/renderWithState';
import { resetStoresBeforeEach } from '../test/resetStores';
import { makeAppSettings, makeBookSummary, type BridgeOverrides } from '../test/novelEngineMock';

// workspaceStore has cross-store subscriptions — register it last (S22 rule)
resetStoresBeforeEach(
  useSettingsStore,
  useBookStore,
  useViewStore,
  usePaletteStore,
  useTourStore,
  useWorkspaceStore,
);

beforeAll(() => {
  // useTheme listens for OS theme changes — jsdom has no matchMedia
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string): MediaQueryList =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          addListener: () => undefined,
          removeListener: () => undefined,
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    });
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => undefined;
  }
  if (typeof IntersectionObserver === 'undefined') {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
  }
  if (typeof ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
  }
});

afterEach(() => {
  useChatStore.getState().destroyStreamListener();
  useCliActivityStore.getState().destroyListener();
});

const EMPTY_STATS: BookStatistics = {
  usageOverTime: [],
  perAgent: [],
  perPhase: [],
  wordCountHistory: [],
  totalCostEstimate: 0,
  wordsPerChapter: [],
  totalTokens: { input: 0, output: 0, thinking: 0 },
  conversationCount: 0,
};

function renderFullApp(bridge: BridgeOverrides = {}) {
  return renderApp(<App />, {
    bridge: {
      // StatisticsView mounts (hidden) and loads immediately
      statistics: { get: vi.fn(async () => EMPTY_STATS), recordSnapshot: vi.fn(async () => undefined) },
      settings: {
        load: vi.fn(async () => makeAppSettings({ completedTours: ['welcome'] })),
        ...bridge.settings,
      },
      ...bridge,
    },
  });
}

/** The wrapper divs in ViewContent hide every view except the active one. */
function isHiddenView(el: HTMLElement): boolean {
  return el.closest('.hidden') !== null;
}

describe('App smoke', () => {
  it('waits for the active book before applying a persisted Manuscript chapter link', async () => {
    useViewStore.getState().navigate('manuscript', { chapterSlug: '02-return' });
    let resolve!: (slug: string) => void;
    const active = new Promise<string>(done => { resolve = done; });
    const { bridge } = renderFullApp({
      books: {
        list: vi.fn(async () => [makeBookSummary({ slug: 'novel' })]),
        getActiveSlug: vi.fn(() => active),
      },
      files: {
        listDir: vi.fn(async () => ['01-first', '02-return'].map(name => ({ name, path: 'chapters/' + name, isDirectory: true }))),
        exists: vi.fn(async () => true),
        read: vi.fn(async (_slug: string, path: string) => path.includes('02-return') ? 'Restored chapter.' : 'First chapter.'),
      },
    });
    await screen.findByText('Opening your book…');
    expect(screen.queryByText('Select a book in the Library to read its manuscript')).toBeNull();
    await act(async () => resolve('novel'));
    expect(isHiddenView(await screen.findByText('Restored chapter.'))).toBe(false);
    expect(useBookStore.getState().activeSlug).toBe('novel');
    expect(bridge.books.list).toHaveBeenCalledTimes(1);
    expect(bridge.books.setActive).not.toHaveBeenCalled();
  });

  it('recovers a missing active pointer from the most recent book without switching pages', async () => {
    useViewStore.getState().navigate('manuscript');
    localStorage.setItem('novel-engine:library-order', JSON.stringify({ recent: ['recent', 'other'] }));
    const { bridge } = renderFullApp({ books: {
      list: vi.fn(async () => [makeBookSummary({ slug: 'other' }), makeBookSummary({ slug: 'recent' })]),
    } });
    await screen.findByText('Your bookshelf');
    expect(bridge.books.setActive).toHaveBeenCalledWith('recent');
    expect(useBookStore.getState().activeSlug).toBe('recent');
    expect(useViewStore.getState().currentView).toBe('manuscript');
  });

  it('returns to the Library if the saved book disappeared, clearing its file link', async () => {
    useViewStore.getState().navigate('manuscript', { filePath: 'chapters/01-old/draft.md' });
    const { bridge } = renderFullApp({ books: {
      list: vi.fn(async () => [makeBookSummary({ slug: 'different' })]),
      getActiveSlug: vi.fn(async () => 'gone'),
    } });
    expect(isHiddenView(await screen.findByText('Your bookshelf'))).toBe(false);
    expect(useViewStore.getState().payload).toEqual({});
    expect(useBookStore.getState().activeSlug).toBe('');
    expect(bridge.books.setActive).not.toHaveBeenCalled();
  });

  it('loads an empty shelf once when the previous workspace book no longer exists', async () => {
    useViewStore.getState().navigate('workspace');
    const { bridge } = renderFullApp({ books: { getActiveSlug: vi.fn(async () => 'gone') } });
    expect(isHiddenView(await screen.findByText('Your bookshelf'))).toBe(false);
    expect(useBookStore.getState().activeSlug).toBe('');
    expect(bridge.books.list).toHaveBeenCalledTimes(1);
  });

  it('mounts the full shell with only the Library view visible and no console errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderFullApp();

    // Shell regions
    expect(await screen.findByText('Your bookshelf')).toBeInTheDocument(); // LibraryView
    expect(screen.getByText('Idle')).toBeInTheDocument(); // StatusBar

    // All views stay mounted; only the active one is shown
    expect(isHiddenView(screen.getByText('Your bookshelf'))).toBe(false);
    expect(isHiddenView(screen.getByText('Model Selection'))).toBe(true); // Settings
    expect(isHiddenView(screen.getByText('Writing Statistics'))).toBe(true);
    // No active book — QueryManagerView shows its book prompt, still hidden
    expect(
      isHiddenView(screen.getByText('Select a book in the Library to manage queries')),
    ).toBe(true);

    // Let mount-time loads settle before checking for errors
    await waitFor(() => expect(useSettingsStore.getState().settings).not.toBeNull());
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('navigating switches the visible view without remounting the shell', async () => {
    renderFullApp();
    await screen.findByText('Your bookshelf');

    act(() => {
      useViewStore.getState().navigate('settings');
    });

    expect(isHiddenView(screen.getByText('Model Selection'))).toBe(false);
    expect(isHiddenView(screen.getByText('Your bookshelf'))).toBe(true);
  });

  it('Ctrl+K toggles the command palette and Escape closes it', async () => {
    renderFullApp();
    await screen.findByText('Your bookshelf');

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByPlaceholderText(/Jump to a phase/)).toBeInTheDocument();
    expect(usePaletteStore.getState().isOpen).toBe(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(usePaletteStore.getState().isOpen).toBe(false);
  });

  it('uses the selected palette shortcut immediately and allows disabling it', async () => {
    renderFullApp();
    await screen.findByText('Your bookshelf');
    const choose = (paletteShortcut: 'shiftP' | 'off') => act(() => {
      useSettingsStore.setState(s => ({ settings: { ...s.settings!, paletteShortcut } }));
    });
    choose('shiftP');
    expect(screen.getByRole('button', { name: 'Commands' })).toHaveAttribute('title', 'Open command palette (Ctrl+Shift+P)');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(usePaletteStore.getState().isOpen).toBe(false);
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true });
    expect(usePaletteStore.getState().isOpen).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    choose('off');
    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true });
    expect(usePaletteStore.getState().isOpen).toBe(false);
  });

  it('hydrates the tour store from settings on mount', async () => {
    renderFullApp();
    await screen.findByText('Your bookshelf');

    await waitFor(() => expect(useTourStore.getState().isHydrated).toBe(true));
    expect(useTourStore.getState().isTourCompleted('welcome')).toBe(true);
  });

  it('gates uninitialized users into onboarding', async () => {
    renderFullApp({
      settings: { load: vi.fn(async () => makeAppSettings({ initialized: false })) },
    });

    expect(await screen.findByText('Novel Engine')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Get Started' })).toBeInTheDocument();
    expect(screen.queryByText('Your bookshelf')).not.toBeInTheDocument();
  });
});
