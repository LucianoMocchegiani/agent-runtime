import uiStyles from './ui.module.css';

export default function IconButton({ icon, label, onClick, disabled = false, danger = false }) {
  return (
    <button
      type="button"
      className={`${uiStyles.iconButton} ${danger ? uiStyles.dangerIcon : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-tip={label}
    >
      {icon}
    </buttonbutton_placeholder>
  );
}
