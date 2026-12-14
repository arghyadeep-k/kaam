import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  bucketize,
  DEFAULT_FILTER,
  INBOX_LIST_ID,
  viewTitle,
  type ID,
  type ViewKey,
} from '@kaam/shared';
import { SyncStatus } from '../../app/SyncStatus';
import { Button, Card, EmptyState, Icon, SectionHeader, cx } from '../../components';
import {
  createList,
  deleteList,
  deleteSmartList,
  renameList,
  updateSmartList,
  useLists,
  useNavCounts,
  useSmartLists,
  useTaskViews,
  useToday,
} from '../../data';
import { ConfirmDialog, PromptDialog } from './Dialogs';
import { PhoneFrame } from './PhoneFrame';
import { Sheet } from './Sheet';
import { TaskGroups } from './TaskGroups';
import { useUrlFilter } from './useUrlFilter';
import phone from './phone.module.css';
import styles from './ListsScreen.module.css';

type Target = { kind: 'list' | 'smart'; id: ID; name: string };
type Dialog =
  { type: 'new' } | { type: 'rename'; target: Target } | { type: 'delete'; target: Target };

function OverviewScreen() {
  const today = useToday();
  const lists = useLists();
  const smart = useSmartLists();
  const counts = useNavCounts(today);
  const [menu, setMenu] = useState<Target | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const row = (target: Target, to: string, count: number, menuable: boolean) => (
    <div key={target.id} className={styles.row}>
      <Link to={to} className={styles.rowLink}>
        <Icon
          name={
            target.kind === 'smart' ? 'sliders' : target.id === INBOX_LIST_ID ? 'inbox' : 'list'
          }
          size={20}
        />
        <span className={styles.rowName}>{target.name}</span>
        <span className={styles.count}>{count}</span>
      </Link>
      {menuable ? (
        <button
          type="button"
          className={styles.more}
          aria-label={`Options for ${target.name}`}
          aria-haspopup="dialog"
          onClick={() => setMenu(target)}
        >
          <span aria-hidden="true">•••</span>
        </button>
      ) : (
        <span className={styles.moreSpacer} />
      )}
    </div>
  );

  return (
    <PhoneFrame>
      <div className={phone.syncLine}>
        <SyncStatus />
      </div>
      <header className={cx(phone.header, phone.headerTight)}>
        <h1 className={phone.h1}>Lists</h1>
      </header>
      <div className={phone.main}>
        <section>
          <SectionHeader
            variant="phone"
            title="Lists"
            action={
              <Button
                variant="linkAccent"
                size="link"
                plus
                onClick={() => setDialog({ type: 'new' })}
              >
                New list
              </Button>
            }
          />
          <Card variant="phone">
            {lists.map((l) =>
              row(
                { kind: 'list', id: l.id, name: l.name },
                `/lists?view=list:${l.id}`,
                counts.lists[l.id] ?? 0,
                l.id !== INBOX_LIST_ID,
              ),
            )}
          </Card>
        </section>

        <section>
          <SectionHeader variant="phone" title="Smart lists" />
          {smart.length > 0 ? (
            <Card variant="phone">
              {smart.map((s) =>
                row(
                  { kind: 'smart', id: s.id, name: s.name },
                  `/lists?view=smart:${s.id}`,
                  counts.smart[s.id] ?? 0,
                  true,
                ),
              )}
            </Card>
          ) : (
            <EmptyState
              variant="plain"
              className={styles.emptySmart}
              title="No saved filters yet"
              body="Pick tags, lists and dates in Filter, then Save as list."
            />
          )}
        </section>

        <section>
          <Card variant="phone">
            <Link to="/settings" className={styles.rowLink}>
              <Icon name="gear" size={20} />
              <span className={styles.rowName}>Settings</span>
              <Icon name="chevron-right" size={18} />
            </Link>
          </Card>
        </section>
      </div>

      {menu && (
        <Sheet label={`Options for ${menu.name}`} onClose={() => setMenu(null)}>
          <div className={styles.menu}>
            <h2 className={styles.menuTitle}>{menu.name}</h2>
            <Button
              variant="outlineSoft"
              size="xl"
              onClick={() => {
                setDialog({ type: 'rename', target: menu });
                setMenu(null);
              }}
            >
              Rename
            </Button>
            <Button
              variant="outlineSoft"
              size="xl"
              className={styles.danger}
              onClick={() => {
                setDialog({ type: 'delete', target: menu });
                setMenu(null);
              }}
            >
              Delete
            </Button>
          </div>
        </Sheet>
      )}
      {dialog?.type === 'new' && (
        <PromptDialog
          title="New list"
          label="Name"
          confirmLabel="Create"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await createList(name);
          }}
        />
      )}
      {dialog?.type === 'rename' && (
        <PromptDialog
          title={dialog.target.kind === 'list' ? 'Rename list' : 'Rename smart list'}
          label="Name"
          initial={dialog.target.name}
          confirmLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const t = dialog.target;
            if (t.kind === 'list') await renameList(t.id, name);
            else await updateSmartList(t.id, { name });
          }}
        />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDialog
          title={dialog.target.kind === 'list' ? 'Delete list?' : 'Delete smart list?'}
          body={
            dialog.target.kind === 'list'
              ? `“${dialog.target.name}” will be deleted. Its tasks move to the Inbox.`
              : `“${dialog.target.name}” will be deleted. Your tasks are not affected.`
          }
          confirmLabel="Delete"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const t = dialog.target;
            if (t.kind === 'list') await deleteList(t.id);
            else await deleteSmartList(t.id);
          }}
        />
      )}
    </PhoneFrame>
  );
}

function EmptyResults({ title, body }: { title: string; body: string }) {
  return <EmptyState variant="plain" title={title} body={body} />;
}

/** One list or smart list, grouped like Today. */
function ViewScreen({ view }: { view: Exclude<ViewKey, string> }) {
  const today = useToday();
  const lists = useLists();
  const smart = useSmartLists();
  const views = useTaskViews({ ...DEFAULT_FILTER, view }, today);
  const buckets = bucketize(views, today);
  const title = viewTitle(view, lists, smart);
  return (
    <PhoneFrame fab={{ label: 'Add task', ...('list' in view ? { listId: view.list } : {}) }}>
      <header className={cx(phone.header, phone.headerCentered, phone.headerStart)}>
        <Link to="/lists" className={phone.squareLink} aria-label="Back to Lists">
          <Icon name="chevron-left" size={20} />
        </Link>
        <h1 className={cx(phone.h1, phone.h1Sm, styles.viewTitle)}>{title}</h1>
      </header>
      <div className={phone.main}>
        <TaskGroups buckets={buckets} today={today} />
        {buckets.length === 0 && (
          <EmptyResults title="Nothing here" body="Tasks in this list will show up here." />
        )}
      </div>
    </PhoneFrame>
  );
}

/** The results of a filter built on the Filter screen when they don't fit Today. */
function FilteredScreen() {
  const today = useToday();
  const navigate = useNavigate();
  const { filter, filterSearch } = useUrlFilter();
  const views = useTaskViews({ ...filter, view: 'all', search: '' }, today);
  const buckets = bucketize(views, today);
  return (
    <PhoneFrame fab={{ label: 'Add task' }}>
      <header className={cx(phone.header, phone.headerCentered)}>
        <div className={phone.headCol}>
          <div className={phone.kicker}>
            {views.length === 1 ? '1 task' : `${views.length} tasks`}
          </div>
          <h1 className={cx(phone.h1, phone.h1Sm)}>Filtered tasks</h1>
        </div>
        <Link
          to={{ pathname: '/filter', search: filterSearch }}
          state={{ from: '/lists' }}
          className={phone.squareLink}
          aria-label="Edit filter"
        >
          <Icon name="sliders" />
        </Link>
      </header>
      <div className={styles.clearRow}>
        <Button variant="outlineSoft" size="lg" onClick={() => void navigate('/lists')}>
          Clear filter
        </Button>
      </div>
      <div className={phone.main}>
        <TaskGroups buckets={buckets} today={today} />
        {buckets.length === 0 && (
          <EmptyResults
            title="Nothing matches this filter"
            body="Loosen the filter, or clear it to see your lists."
          />
        )}
      </div>
    </PhoneFrame>
  );
}

export function ListsScreen() {
  const { filter, active } = useUrlFilter();
  const view = filter.view;
  if (typeof view === 'object') return <ViewScreen view={view} />;
  if (active) return <FilteredScreen />;
  return <OverviewScreen />;
}
