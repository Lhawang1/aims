/** Browser entry: hydrate the server-rendered dashboard. Bundled to public/dashboard.bundle.js. */
import React from 'react';
import { hydrateRoot } from 'react-dom/client';
import { App, Boundary } from './Dashboard.jsx';

const root = document.getElementById('dashboard-root');
const dataEl = document.getElementById('dashboard-data');
if (root && dataEl) {
  try {
    const initial = JSON.parse(dataEl.textContent);
    hydrateRoot(root, <Boundary><App initial={initial} /></Boundary>);
  } catch (err) {
    // The server-rendered figures stay on screen; only the in-place year switch is lost.
    console.error('[dashboard]', err);
  }
}
