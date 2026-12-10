import { useCallback, useEffect, useState } from 'react';

import type { InvoiceFormat } from '@/data/types';
import { api } from '@/lib/api';

/** The last list loaded, so a page opened again draws its document in the right format at once. */
let cached: InvoiceFormat[] | null = null;

/** The shop's billing formats (server/src/formats.ts), for printing and the Billing Formats page. */
export function useFormats() {
  const [formats, setState] = useState<InvoiceFormat[] | null>(cached);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api<{ formats: InvoiceFormat[] }>('/billing/formats').then(
      (answer) => {
        cached = answer.formats;
        if (!active) return;
        setState(answer.formats);
        setError(null);
      },
      (problem: unknown) => active && setError(problem instanceof Error ? problem.message : 'Couldn’t load the billing formats.'),
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  const setFormats = useCallback((next: InvoiceFormat[]) => {
    cached = next;
    setState(next);
  }, []);
  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  return { formats, setFormats, error, reload };
}
