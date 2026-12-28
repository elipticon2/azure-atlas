import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/geist-mono/index.css';
import { IconContext } from '@phosphor-icons/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: 'light' }}>
      <App />
    </IconContext.Provider>
  </StrictMode>,
);
