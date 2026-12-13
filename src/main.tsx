import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { listenForOpenedFiles } from './fileLaunch';
import './index.css';
import { registerServiceWorker } from './pwa';

const onOpened = listenForOpenedFiles();
const root = document.getElementById('root')!;
createRoot(root).render(
  <StrictMode>
    <App initialPreset={root.dataset.preset} onOpened={onOpened} />
  </StrictMode>,
);
registerServiceWorker();
