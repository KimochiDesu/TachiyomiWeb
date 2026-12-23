import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import 'material-symbols/rounded.css';
import './styles.css';
// before anything writes to the database: notes changes for sync
import './lib/sync';
import { prepareAccount } from './lib/account';
import { startDebugLog } from './lib/debugLog';
import App from './App';

startDebugLog();

// a different account on this device: clear the last one's library before anything else runs
prepareAccount()
  .catch((e) => console.error('account check failed', e))
  .finally(() =>
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </React.StrictMode>,
    ),
  );

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () =>
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      // save the whole site for offline use (only what's missing is fetched)
      .then((reg) => reg.active?.postMessage({ type: 'save-offline' }))
      .catch(() => {}),
  );
}
navigator.storage?.persist?.().catch(() => {});
