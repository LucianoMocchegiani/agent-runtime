import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import uiStyles from './ui.module.css';

const ToastContext = createContext(null);

export function useToast() {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error('useToast debe usarse dentro de <ToastProvider>');
  return toast;
}

// Regla: acciones del usuario → toast; errores de carga de datos → mensaje inline.
export default function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts(current => current.filter(t => t.id !== id));
  }, []);

  const push = useCallback((kind, text, sticky) => {
    const id = ++nextId.current;
    setToasts(current => [...current, { id, kind, text }]);
    if (!sticky) setTimeout(() => dismiss(id), 4500);
  }, [dismiss]);

  const toast = useMemo(() => ({
    success: (text) => push('success', text),
    info: (text) => push('info', text),
    error: (text) => push('error', text, true),
  }), [push]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className={uiStyles.toastStack} aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`${uiStyles.toast} ${uiStyles[`toast_${t.kind}`]}`} role={t.kind === 'error' ? 'alert' : 'status'} onClick={() => dismiss(t.id)}>
            {t.text}
            <button type="button" className={uiStyles.toastClose} aria-label="Cerrar aviso" onClick={(e) => { e.stopPropagation(); dismiss(t.id); }}>✕</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
