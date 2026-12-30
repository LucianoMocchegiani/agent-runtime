import uiStyles from './ui.module.css';

export default function EmptyState({ title, hint, action }) {
  return (
    <section className={uiStyles.emptyState}>
      {title && <h2>{title}</h2>}
      {hint && <p>{hint}</p>}
      {action}
    </section>
  );
}
