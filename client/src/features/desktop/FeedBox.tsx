import { FeedUrlField, buildFeedUrl, useFeedNote } from '../../components/FeedUrl';
import { useSettings } from '../../data';
import styles from './FeedBox.module.css';

export function FeedBox({ tagNames, mode }: { tagNames: string[]; mode: 'any' | 'all' }) {
  const settings = useSettings();
  const note = useFeedNote();
  const { url, ready } = buildFeedUrl(location.origin, settings, tagNames, mode);
  return (
    <div className={styles.box}>
      <h3 className={styles.h3}>Calendar feed</h3>
      <p className={styles.p}>Subscribe from any calendar app. Respects the tag filter you save.</p>
      <FeedUrlField url={url} ready={ready} />
      {note && <p className={styles.note}>Feed updates when this device syncs</p>}
    </div>
  );
}
