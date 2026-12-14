import { useState, type ReactNode } from 'react';
import { TAG_PALETTE, type SyncState } from '@kaam/shared';
import {
  Button,
  Card,
  Checkbox,
  CheckboxMark,
  EmptyState,
  Fab,
  Icon,
  ICON_NAMES,
  IconButton,
  ListSwatch,
  Logo,
  NavItem,
  SearchInput,
  SectionHeader,
  Segmented,
  Switch,
  SyncDot,
  TabBar,
  TagChip,
  TagPill,
  TagSwatch,
  TextInput,
} from '../components';
import { useTheme, type ThemeSetting } from './ThemeProvider';
import styles from './ComponentGallery.module.css';

const TAGS = [
  ['work', TAG_PALETTE[0]],
  ['home', TAG_PALETTE[1]],
  ['homelab', TAG_PALETTE[2]],
  ['errands', TAG_PALETTE[3]],
  ['urgent', TAG_PALETTE[4]],
  ['bills', TAG_PALETTE[5]],
] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={styles.h2}>{title}</h2>
      <div className={styles.row}>{children}</div>
    </section>
  );
}

function Demo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.demo}>
      <span className={styles.label}>{label}</span>
      {children}
    </div>
  );
}

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function ComponentGallery() {
  const { setting, setSetting } = useTheme();
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);
  const [pressed, setPressed] = useState<string[]>(['homelab']);
  const [layout, setLayout] = useState('list');
  const [mode, setMode] = useState('any');
  const [range, setRange] = useState('month');
  const [match, setMatch] = useState('any');
  const toggle = (k: string) =>
    setPressed((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const syncStates: SyncState[] = ['synced', 'syncing', 'offline', 'error', 'signedOut'];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.h1}>Components</h1>
        <Segmented
          aria-label="Theme"
          size="desktop"
          items={THEMES}
          value={setting}
          onChange={(v) => setSetting(v as ThemeSetting)}
        />
      </header>

      <Section title="Logo">
        <Logo />
        <Logo withWordmark={false} />
      </Section>

      <Section title="Icon">
        {ICON_NAMES.map((n) => (
          <Demo key={n} label={n}>
            <span className={n === 'check' ? styles.checkBg : undefined}>
              <Icon name={n} />
            </span>
          </Demo>
        ))}
        <Demo label="plus 24 / 2.25">
          <Icon name="plus" size={24} strokeWidth={2.25} />
        </Demo>
      </Section>

      <Section title="Checkbox">
        {(['sm', 'md', 'lg'] as const).map((s) => (
          <Demo key={s} label={`${s} off`}>
            <Checkbox aria-label={`${s} unchecked`} size={s} checked={false} />
          </Demo>
        ))}
        {(['sm', 'md', 'lg'] as const).map((s) => (
          <Demo key={s} label={`${s} on`}>
            <Checkbox aria-label={`${s} checked`} size={s} checked />
          </Demo>
        ))}
        <Demo label="interactive">
          <Checkbox aria-label="Toggle me" checked={checked} onCheckedChange={setChecked} />
        </Demo>
        <Demo label="mark">
          <CheckboxMark checked size="md" />
        </Demo>
      </Section>

      <Section title="TagPill">
        {TAGS.map(([n, c]) => (
          <TagPill key={n} color={c}>
            {n}
          </TagPill>
        ))}
      </Section>

      <Section title="TagChip">
        {(['sm', 'md', 'lg'] as const).map((s) => (
          <div key={s} className={styles.chips}>
            <span className={styles.label}>{s}</span>
            {TAGS.map(([n, c]) => (
              <TagChip
                key={n}
                size={s}
                color={c}
                pressed={pressed.includes(n)}
                onClick={() => toggle(n)}
              >
                {s === 'lg' ? n : `#${n}`}
              </TagChip>
            ))}
          </div>
        ))}
      </Section>

      <Section title="Segmented">
        <Demo label="desktop (links)">
          <Segmented
            aria-label="Layout"
            items={[
              { value: 'list', label: 'List', href: '/tasks' },
              { value: 'calendar', label: 'Calendar', href: '/calendar' },
            ]}
            value="list"
          />
        </Demo>
        <Demo label="desktop (buttons)">
          <Segmented
            aria-label="Layout buttons"
            items={[
              { value: 'list', label: 'List' },
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
            ]}
            value={layout}
            onChange={setLayout}
          />
        </Demo>
        <Demo label="mini">
          <Segmented
            aria-label="Tag match"
            size="mini"
            items={[
              { value: 'any', label: 'Any' },
              { value: 'all', label: 'All' },
            ]}
            value={mode}
            onChange={setMode}
          />
        </Demo>
        <Demo label="phone">
          <Segmented
            aria-label="Calendar range"
            size="phone"
            className={styles.wide}
            items={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
              { value: 'agenda', label: 'Agenda' },
            ]}
            value={range}
            onChange={setRange}
          />
        </Demo>
        <Demo label="phoneLg">
          <Segmented
            aria-label="Match tags"
            size="phoneLg"
            className={styles.wide}
            items={[
              { value: 'any', label: 'Match any tag' },
              { value: 'all', label: 'Match all tags' },
            ]}
            value={match}
            onChange={setMatch}
          />
        </Demo>
      </Section>

      <Section title="Button">
        <Button variant="primary" plus>
          New task
        </Button>
        <Button variant="primary">Primary</Button>
        <Button variant="primary" size="xl">
          Show 4 tasks
        </Button>
        <Button variant="outline" size="xs">
          Copy
        </Button>
        <Button variant="outline" size="xl">
          Save as list
        </Button>
        <Button variant="outlineSoft" size="toolbar">
          Today
        </Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="linkAccent" size="sm">
          Clear
        </Button>
        <Button variant="linkAccent" size="lg">
          Reset
        </Button>
        <Button variant="dangerText" size="sm">
          Delete
        </Button>
        <Button variant="primary" disabled>
          Disabled
        </Button>
      </Section>

      <Section title="IconButton">
        {([28, 32, 36, 44] as const).map((s) => (
          <Demo key={s} label={`${s}`}>
            <IconButton aria-label={`Size ${s}`} size={s}>
              <Icon name="gear" size={18} />
            </IconButton>
          </Demo>
        ))}
        <Demo label="36 bordered">
          <IconButton aria-label="Previous month" size={36} bordered tone="ink">
            <Icon name="chevron-left" />
          </IconButton>
        </Demo>
        <Demo label="44 bordered">
          <IconButton aria-label="Filter" size={44} bordered tone="ink">
            <Icon name="sliders" />
          </IconButton>
        </Demo>
      </Section>

      <Section title="Switch">
        <Demo label="off">
          <Switch aria-label="Off example" checked={false} />
        </Demo>
        <Demo label="on">
          <Switch aria-label="On example" checked />
        </Demo>
        <Demo label="interactive">
          <Switch aria-label="Show completed tasks" checked={on} onCheckedChange={setOn} />
        </Demo>
      </Section>

      <Section title="NavItem">
        <div className={styles.nav}>
          <NavItem active icon={<Icon name="inbox" size={18} />} count={14}>
            All tasks (active)
          </NavItem>
          <NavItem icon={<Icon name="today" size={18} />} count={3}>
            Today
          </NavItem>
          <NavItem to="/calendar" icon={<Icon name="calendar" size={18} />}>
            Calendar (link)
          </NavItem>
          <NavItem size="list" icon={<ListSwatch />} count={7}>
            Personal (list)
          </NavItem>
          <NavItem size="list" active icon={<ListSwatch />} count={4}>
            Homelab (active)
          </NavItem>
          <NavItem size="tag" icon={<TagSwatch color={TAG_PALETTE[1]} />} count={5}>
            #home (tag)
          </NavItem>
        </div>
      </Section>

      <Section title="SectionHeader">
        <div className={styles.nav}>
          <SectionHeader title="Today" sub="Mon, Dec 14" />
          <SectionHeader variant="phone" title="Tomorrow" sub="Tue, Dec 15" />
          <SectionHeader
            variant="sidebar"
            title="Lists"
            action={
              <IconButton aria-label="New list (demo)" size={28} tone="muted">
                <Icon name="plus" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        </div>
      </Section>

      <Section title="Card">
        <Card className={styles.card}>
          <div className={styles.cardRow}>
            <Checkbox aria-label="Done" checked size="md" />
            <span>Desktop card, radius 12</span>
            <TagPill color={TAG_PALETTE[2]}>homelab</TagPill>
          </div>
        </Card>
        <Card variant="phone" className={styles.card}>
          <div className={styles.cardRow}>
            <Checkbox aria-label="Open" checked={false} size="lg" />
            <span>Phone card, radius 14</span>
          </div>
        </Card>
      </Section>

      <Section title="EmptyState">
        <EmptyState
          className={styles.card}
          title="No tasks match this filter"
          body="Switch to Any, pick another list, or clear the tags."
        />
        <EmptyState
          variant="plain"
          className={styles.card}
          title="Nothing matches these tags"
          body="Try matching any tag instead of all, or clear the filter."
        />
      </Section>

      <Section title="Fab">
        <Fab aria-label="Add task (demo)" />
      </Section>

      <Section title="Inputs">
        <div className={styles.nav}>
          <SearchInput label="Search tasks" />
          <TextInput
            label="Quick add a task"
            placeholder="Add a task. Try: Call plumber fri 9am #home ^Personal"
          />
        </div>
      </Section>

      <Section title="SyncDot">
        {syncStates.map((s) => (
          <Demo key={s} label={s}>
            <SyncDot status={s} aria-label={`Sync status: ${s}`} />
          </Demo>
        ))}
      </Section>

      <Section title="TabBar">
        <div className={styles.tabbar}>
          <TabBar className={styles.tabbarInner} />
        </div>
      </Section>
    </div>
  );
}
