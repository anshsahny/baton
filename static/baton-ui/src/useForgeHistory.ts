import { view } from '@forge/bridge';
import { useEffect, useState } from 'react';

interface MinimalHistory {
  location: { pathname: string };
  push(path: string): void;
  listen(listener: (update: { location: { pathname: string } } | { pathname: string }) => void): () => void;
}

/** Product-URL routing for full-page modules (view.createHistory). */
export function useForgeHistory() {
  const [history, setHistory] = useState<MinimalHistory | null>(null);
  const [pathname, setPathname] = useState<string>('/');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    view.createHistory().then((h) => {
      if (cancelled) return;
      const hist = h as unknown as MinimalHistory;
      setHistory(hist);
      setPathname(hist.location.pathname || '/');
      // history v4 passes a location, v5 passes { location }.
      unlisten = hist.listen((u) => setPathname(('location' in u ? u.location.pathname : u.pathname) || '/'));
    }).catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return { pathname, push: (path: string) => history?.push(path), ready: history !== null, error };
}
