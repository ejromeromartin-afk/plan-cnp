import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  attemptSingleChunkReload,
  isDynamicImportChunkError,
} from './utils/chunkLoadRecovery';

(window as unknown as { __PLAN_CNP_MOUNTED__?: boolean }).__PLAN_CNP_MOUNTED__ = true;

const triggerSafeChunkReload = () => {
  try {
    attemptSingleChunkReload(window.sessionStorage, () => {
      window.location.reload();
    });
  } catch {
    attemptSingleChunkReload(null, () => {
      window.location.reload();
    });
  }
};

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  triggerSafeChunkReload();
});

window.addEventListener('error', (event) => {
  if (isDynamicImportChunkError(event.error ?? event.message)) {
    triggerSafeChunkReload();
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (isDynamicImportChunkError(event.reason)) {
    triggerSafeChunkReload();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
