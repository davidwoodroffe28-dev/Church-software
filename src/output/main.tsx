import React from 'react';
import ReactDOM from 'react-dom/client';
import { OutputApp } from './OutputApp';
import { ErrorBoundary } from '../shared-ui/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary label="Output window">
      <OutputApp />
    </ErrorBoundary>
  </React.StrictMode>
);
