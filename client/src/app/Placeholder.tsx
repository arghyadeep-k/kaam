import styles from './Placeholder.module.css';

export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <section className={styles.root}>
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.note}>{note}</p>
    </section>
  );
}
