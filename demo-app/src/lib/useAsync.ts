/** A small data-loading hook for page fetches with loading, error and retry states. */
import { useCallback, useEffect, useRef, useState } from 'react';

/** What `useAsync` returns. */
export interface AsyncState<T> {
  /** The last result for this `key`; kept while `reload` runs, so pull-to-refresh does not flash skeletons. */
  data: T | undefined;
  /** The last failure, cleared when a load starts. */
  error: unknown;
  /** Whether a load is running with no data to show yet (background refreshes do not count). */
  loading: boolean;
  /** Loads again. Resolves when done; never rejects (the failure goes into `error` and is logged with `console.warn`). */
  reload: () => Promise<void>;
}

/**
 * Runs `load` on mount and whenever `key` changes. With `initial` (for example a product already in
 * the list's cache) the data is there on the first render, `loading` starts `false`, and `load`
 * refreshes it in the background: no skeleton, no wait during a page transition. Results of a load that a newer one replaced are
 * dropped, so a slow first response cannot overwrite a fresh one. StrictMode's double effect only
 * starts a second, identical request whose result wins.
 */
export function useAsync<T>(load: () => Promise<T>, key: string, initial?: T): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error: unknown; loading: boolean }>(() => ({
    data: initial,
    error: null,
    loading: initial === undefined,
  }));
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const run = ++latest.current;
    setState((previous) => ({ ...previous, error: null, loading: previous.data === undefined }));
    try {
      const data = await loadRef.current();
      if (run === latest.current) setState({ data, error: null, loading: false });
    } catch (error) {
      // Screens show a friendly message; the diagnostic goes to the developer console (Xcode, Logcat).
      console.warn('load failed', error instanceof Error ? `${error.name}: ${error.message}` : error);
      if (run === latest.current) setState((previous) => ({ ...previous, error, loading: false }));
    }
  }, []);

  useEffect(() => {
    // A new key is a different resource: drop the old data so it is never shown under the new key.
    setState({ data: initialRef.current, error: null, loading: initialRef.current === undefined });
    void reload();
  }, [key, reload]);

  return { data: state.data, error: state.error, loading: state.loading, reload };
}
