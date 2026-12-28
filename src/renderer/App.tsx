import { useEffect, useState } from 'react';
import { useBookStore } from './stores/bookStore';
import { useViewStore } from './stores/viewStore';
import { ErrorBoundary } from './components/ErrorBoundary/ErrorBoundary';
import { AppLayout } from './components/Layout/AppLayout';
import { OnboardingWizard } from './components/Onboarding/OnboardingWizard';
import { useSettingsStore } from './stores/settingsStore';
import { useTheme } from './hooks/useTheme';

/** Restore book-specific routes before their components consume deep links. */
function SessionLayout(): React.ReactElement {
  const [ready, setReady] = useState(() =>
    !['workspace', 'manuscript', 'exports', 'query-manager'].includes(useViewStore.getState().currentView),
  );

  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    void useBookStore.getState().loadBooks({ restoreSession: true }).then(() => {
      if (cancelled) return;
      if (!useBookStore.getState().activeSlug) useViewStore.getState().navigate('library');
      setReady(true);
    });
    return () => { cancelled = true; };
  }, [ready]);

  if (!ready) {
    return (
      <div role="status" className="flex h-screen items-center justify-center bg-ne-bg0 text-sm text-ne-ink-dim">
        Opening your book…
      </div>
    );
  }
  return <AppLayout />;
}

function AppContent(): React.ReactElement {
  const { settings, load } = useSettingsStore();
  useTheme();

  useEffect(() => {
    load();
  }, [load]);

  // Loading state: dark screen to prevent flash. Only gate on the initial
  // load (settings === null) — background reloads (e.g. ProviderSection
  // refreshing settings) must not unmount the app and reset view state.
  if (settings === null) {
    return <div className="h-screen w-screen bg-white dark:bg-zinc-950" />;
  }

  // Onboarding gate
  if (!settings.initialized) {
    return <OnboardingWizard />;
  }

  return <SessionLayout />;
}

export function App(): React.ReactElement {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
