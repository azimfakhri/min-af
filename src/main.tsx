import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { takeOpenedFiles } from './fileLaunch';
import './index.css';
import { registerServiceWorker } from './pwa';

const root = document.getElementById('root')!;
createRoot(root).render(
  <StrictMode>
    <App initialPreset={root.dataset.preset} takeOpenedFiles={takeOpenedFiles} />
  </StrictMode>,
);
registerServiceWorker();
