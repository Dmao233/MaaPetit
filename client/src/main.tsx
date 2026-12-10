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

void i18nReady.finally(renderApp);
