import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { takeOpenedFiles } from './fileLaunch';
import './index.css';
import { parseSettingsQuery } from './lib/settingsLink';
import { registerServiceWorker } from './pwa';

const root = document.getElementById('root')!;
const link = parseSettingsQuery(location.search, root.dataset.preset);
createRoot(root).render(
  <StrictMode>
    <App initialPreset={root.dataset.preset} link={link} takeOpenedFiles={takeOpenedFiles} />
  </StrictMode>,
);
registerServiceWorker();
