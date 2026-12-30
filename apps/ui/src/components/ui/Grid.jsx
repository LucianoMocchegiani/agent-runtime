import uiStyles from './ui.module.css';

export default function Grid({ items, renderCard, emptyMessage = 'No hay elementos.' }) {
  if (!items.length) return <p className={uiStyles.gridEmpty}>{emptyMessage}</p>;
  return <div className={uiStyles.grid}>{items.map(renderCard)}</div>;
}
