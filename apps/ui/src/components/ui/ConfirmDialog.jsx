import Modal from './Modal.jsx';
import uiStyles from './ui.module.css';

export default function ConfirmDialog({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, busy = false, onConfirm, onCancel }) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p className={uiStyles.confirmMessage}>{message}</p>
      <div className={uiStyles.confirmActions}>
        <button type="button" className={uiStyles.secondaryButton} onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <button type="button" className={`${uiStyles.secondaryButton} ${danger ? uiStyles.dangerButton : ''}`} onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
