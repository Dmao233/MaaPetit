import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import App from './App';
import { i18nReady } from './i18n';
import './index.css';
import './maapetit.css';

const renderApp = () => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <TooltipProvider delayDuration={300}>
        <App />
      </TooltipProvider>
    </React.StrictMode>,
  );
};

const I18N_READY_TIMEOUT_MS = 3000;

let timeoutId: ReturnType<typeof setTimeout> | undefined;
const timeoutFallback = new Promise<void>((resolve) => {
  timeoutId = setTimeout(resolve, I18N_READY_TIMEOUT_MS);
});

void Promise.race([i18nReady, timeoutFallback]).finally(() => {
  if (timeoutId !== undefined) {
    clearTimeout(timeoutId);
  }
  renderApp();
});
