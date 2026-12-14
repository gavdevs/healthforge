import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { createTRPCClient, trpc } from './lib/trpc';
import { routeTree } from './routeTree.gen';

import './index.css';
// The workout appliance's token set and row primitives (tl-work.css). Imported
// once, here: the shell renders `.tl-work` for every /workouts* route
// (routes/__root.tsx), so the stylesheet has to exist before the first route
// paints and must not be duplicated per page.
import './tl-work.css';

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

function App(): React.ReactElement {
  const [queryClient] = useState(() => new QueryClient());
  const [trpcClient] = useState(() => createTRPCClient());

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </trpc.Provider>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('missing #root element');
ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
