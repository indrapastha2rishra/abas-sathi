import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './utils/pwaInstall';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError(error) {
      console.warn('ABAS SATHI service worker registration skipped/failed:', error);
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
