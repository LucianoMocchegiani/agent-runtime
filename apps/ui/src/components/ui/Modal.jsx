import { useCallback, useEffect } from 'react';
import uiStyles from './ui.module.css';

export default function Modal({ title, onClose, children, footer }) {
  const onKey = useCallback((e) => {
    if (e.key === 'Escape') onClose();
  }, [onClose]);
  useEffect(() => {
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onKey]);

  return (
    <div className={uiStyles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={uiStyles.modal} role="dialog" aria-modal="true" aria-label={title}>
        <header className={uiStyles.modalHeader}>
          <h2>{title}</h2>
          <button type="button" className={uiStyles.iconButton} onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>
        <div className={uiStyles.modalBody}>{children}</div>
        {footer && <footer className={uiStyles.modalFooter}>{footer}</footer>}
        {footer && !footer ? null : null}
      </div>
    </div>
  );
}
