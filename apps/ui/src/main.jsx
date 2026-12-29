import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App.jsx';
import { adoptSessionFragment } from './authToken.js';

// shortcut: si el access llega vencido, Runtime lo refresca y rota el refresh token que comparte con la otra app.
adoptSessionFragment().catch(() => undefined);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);