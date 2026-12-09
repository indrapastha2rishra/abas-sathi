import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './utils/pwaInstall';
import { getAppUpdateManager, initAppUpdateManager } from './utils/appUpdateManager';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  if ('serviceWorker' in navigator) {
    const updateServiceWorker = registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        getAppUpdateManager().setServiceWorkerControls({
          registration: registration ?? null,
          updateServiceWorker,
        });
      },
      onNeedRefresh() {
        getAppUpdateManager().notifyServiceWorkerNeedRefresh();
      },
      onRegisterError(error) {
        console.warn('ABAS SATHI service worker registration skipped/failed:', error);
      },
    });
    initAppUpdateManager({ updateServiceWorker });
  } else {
    initAppUpdateManager();
  }
}

createRoot(document.getElementById('root')!).render(<App />);
