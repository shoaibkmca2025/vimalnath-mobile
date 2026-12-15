import { IconContext } from '@phosphor-icons/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ToastProvider } from '@/components/Toast';
import { applyTheme, readTheme } from '@/lib/theme';
import { router } from '@/router';

import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/components.css';
import '@/styles/details.css';
import '@/styles/returns.css';
import '@/styles/billing.css';
import '@/styles/notifications.css';
import '@/styles/ledger.css';

applyTheme(readTheme());

// Each screen's code is its own file, named after its contents. A tab opened before a deploy still asks for the old
// build's files, which are gone ("Failed to fetch dynamically imported module"), so it reloads once to pick up the new
// build. Not twice within a minute: if the reload didn't help, the error shows rather than reloading in a loop.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'vimalnath:reloaded-for-new-build';
  const last = Number(sessionStorage.getItem(key) ?? 0);
  if (Date.now() - last < 60_000) return;
  event.preventDefault();
  sessionStorage.setItem(key, String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ size: 18, weight: 'regular', mirrored: false }}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </IconContext.Provider>
  </StrictMode>,
);
