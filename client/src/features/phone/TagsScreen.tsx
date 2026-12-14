import { useState } from 'react';
import { Link } from 'react-router';
import { TAG_PALETTE, type Tag } from '@kaam/shared';
import { Button, Card, EmptyState, cx } from '../../components';
import { createTag, deleteTag, updateTag, useNavCounts, useTags, useToday } from '../../data';
import { ConfirmDialog } from './Dialogs';
import { PhoneFrame } from './PhoneFrame';
import { Sheet } from './Sheet';
import phone from './phone.module.css';
import styles from './TagsScreen.module.css';

type Editing = { mode: 'new' } | { mode: 'edit'; tag: Tag };

function TagSheet({
  editing,
  tags,
  onClose,
}: {
  editing: Editing;
  tags: Tag[];
  onClose: () => void;
}) {
  const tag = editing.mode === 'edit' ? editing.tag : null;
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState<string>(
    tag?.color ?? TAG_PALETTE[tags.length % TAG_PALETTE.length] ?? TAG_PALETTE[0],
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const clean = name.trim().replace(/^#/, '').toLowerCase();

  const save = async () => {
    if (!clean) return;
    if (/\s/.test(clean)) return setError('Tag names can’t contain spaces.');
    if (tags.some((t) => t.name === clean && t.id !== tag?.id))
      return setError(`#${clean} already exists.`);
    try {
      if (tag) await updateTag(tag.id, { name: clean, color });
      else await createTag(clean, color);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save the tag.');
    }
  };

  return (
    <Sheet
      label={tag ? `Edit #${tag.name}` : 'New tag'}
      onClose={onClose}
      focusSel="[data-autofocus]"
      keyboardAware
    >
      <form
        className={styles.sheetBody}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2 className={styles.sheetTitle}>{tag ? 'Edit tag' : 'New tag'}</h2>
        <label className={styles.label} htmlFor="tag-name">
          Name
        </label>
        <div className={styles.nameWrap}>
          <span className={styles.hash} aria-hidden="true">
            #
          </span>
          <input
            id="tag-name"
            data-autofocus
            className={styles.nameInput}
            value={name.replace(/^#/, '')}
            autoComplete="off"
            autoCapitalize="none"
            enterKeyHint="done"
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
        </div>
        <div className={styles.label} id="tag-color-label">
          Colour
        </div>
        <div className={styles.swatches} role="radiogroup" aria-labelledby="tag-color-label">
          {TAG_PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              className={cx(styles.swatch, color === c && styles.swatchOn)}
              onClick={() => setColor(c)}
            >
              <span className={styles.swatchDot} style={{ background: c }} />
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          {tag && (
            <Button variant="dangerText" size="xl" onClick={() => setConfirmDelete(true)}>
              Delete tag
            </Button>
          )}
          <span className={styles.spacer} />
          <Button variant="ghost" size="xl" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="xl" type="submit" disabled={!clean}>
            Save
          </Button>
        </div>
      </form>
      {confirmDelete && tag && (
        <ConfirmDialog
          title="Delete tag?"
          body={`#${tag.name} will be removed from all tasks that use it.`}
          confirmLabel="Delete"
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await deleteTag(tag.id);
            onClose();
          }}
        />
      )}
    </Sheet>
  );
}

export function TagsScreen() {
  const today = useToday();
  const tags = useTags();
  const counts = useNavCounts(today);
  const [editing, setEditing] = useState<Editing | null>(null);

  return (
    <PhoneFrame>
      <header className={cx(phone.header, phone.headerCentered)}>
        <h1 className={phone.h1}>Tags</h1>
        <Button variant="outlineSoft" size="lg" plus onClick={() => setEditing({ mode: 'new' })}>
          New tag
        </Button>
      </header>
      <div className={phone.main}>
        {tags.length > 0 ? (
          <Card variant="phone">
            {tags.map((t, i) => (
              <div key={t.id} className={cx(styles.row, i > 0 && styles.divider)}>
                <Link
                  to={{ pathname: '/today', search: `?tags=${encodeURIComponent(t.name)}` }}
                  className={styles.link}
                >
                  <span aria-hidden="true" className={styles.dot} style={{ background: t.color }} />
                  <span className={styles.name}>#{t.name}</span>{' '}
                  <span className={styles.count} aria-label={`${counts.tags[t.id] ?? 0} open`}>
                    {counts.tags[t.id] ?? 0}
                  </span>
                </Link>
                <button
                  type="button"
                  className={styles.edit}
                  aria-label={`Edit #${t.name}`}
                  aria-haspopup="dialog"
                  onClick={() => setEditing({ mode: 'edit', tag: t })}
                >
                  Edit
                </button>
              </div>
            ))}
          </Card>
        ) : (
          <EmptyState
            variant="plain"
            title="No tags yet"
            body="Add #tags when you create a task, or tap New tag."
          />
        )}
      </div>
      {editing && <TagSheet editing={editing} tags={tags} onClose={() => setEditing(null)} />}
    </PhoneFrame>
  );
}
