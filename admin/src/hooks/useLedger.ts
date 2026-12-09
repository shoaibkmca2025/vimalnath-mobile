import { useEffect, useState } from 'react';

import { api } from '@/lib/api';

/**
 * Loads one Ledger answer from the server, again when the path changes or reload() is called. The Ledger is worked out
 * on the server from bills, payments and returns, so every page asks it rather than keeping its own copy.
 */
export function useLedger<T>(path: string | null) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true;
    api<T>(`/ledger${path}`).then(
      (data) => active && setState({ path, data }),
      (problem: unknown) => active && setState({ path, error: problem instanceof Error ? problem.message : 'Couldn’t load the ledger.' }),
    );
    return () => {
      active = false;
    };
  }, [path, attempt]);
  // While a new path loads, the last answer stays on screen (no flash of an empty page when changing the period).
  return { data: state?.data, stale: state?.path !== path, error: state?.path === path ? state.error : undefined, reload: () => setAttempt((count) => count + 1) };
}
