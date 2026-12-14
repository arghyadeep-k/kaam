import type { ReactNode, SVGProps } from 'react';

export type IconName =
  | 'inbox'
  | 'today'
  | 'upcoming'
  | 'calendar'
  | 'list'
  | 'tag'
  | 'sliders'
  | 'server'
  | 'gear'
  | 'plus'
  | 'x'
  | 'chevron-left'
  | 'chevron-right'
  | 'grip'
  | 'search'
  | 'check';

interface Def {
  size: number;
  strokeWidth: number;
  linecap?: 'round';
  linejoin?: 'round';
  fill?: 'currentColor';
  stroke?: string;
  body: ReactNode;
}

const DEFS: Record<IconName, Def> = {
  inbox: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    linejoin: 'round',
    body: (
      <>
        <path d="M3 13l3-8h12l3 8v6a1 1 0 01-1 1H4a1 1 0 01-1-1z" />
        <path d="M3 13h5l1 3h6l1-3h5" />
      </>
    ),
  },
  today: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    linejoin: 'round',
    body: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12.5l2.5 2.5L16 9.5" />
      </>
    ),
  },
  upcoming: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    linejoin: 'round',
    body: <path d="M5 12h12M13 6l6 6-6 6" />,
  },
  calendar: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    body: (
      <>
        <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
      </>
    ),
  },
  list: {
    size: 22,
    strokeWidth: 1.75,
    linecap: 'round',
    body: (
      <>
        <path d="M9 6h11M9 12h11M9 18h11" />
        <circle cx="4.5" cy="6" r="1" />
        <circle cx="4.5" cy="12" r="1" />
        <circle cx="4.5" cy="18" r="1" />
      </>
    ),
  },
  tag: {
    size: 22,
    strokeWidth: 1.75,
    linejoin: 'round',
    body: (
      <>
        <path d="M3.5 12.5V4.5a1 1 0 011-1h8l8.5 8.5-9 9z" />
        <circle cx="8" cy="8" r="1.5" />
      </>
    ),
  },
  sliders: {
    size: 20,
    strokeWidth: 1.75,
    linecap: 'round',
    body: (
      <>
        <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
        <circle cx="15" cy="6" r="2" />
        <circle cx="9" cy="12" r="2" />
        <circle cx="17" cy="18" r="2" />
      </>
    ),
  },
  server: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    body: (
      <>
        <rect x="3" y="4" width="18" height="7" rx="2" />
        <rect x="3" y="13" width="18" height="7" rx="2" />
        <path d="M7 7.5h.01M7 16.5h.01" />
      </>
    ),
  },
  gear: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    body: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
      </>
    ),
  },
  plus: {
    size: 16,
    strokeWidth: 2.25,
    linecap: 'round',
    body: <path d="M12 5v14M5 12h14" />,
  },
  x: {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    body: <path d="M6 6l12 12M18 6L6 18" />,
  },
  'chevron-left': {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    linejoin: 'round',
    body: <path d="M15 6l-6 6 6 6" />,
  },
  'chevron-right': {
    size: 18,
    strokeWidth: 1.75,
    linecap: 'round',
    linejoin: 'round',
    body: <path d="M9 6l6 6-6 6" />,
  },
  grip: {
    size: 14,
    strokeWidth: 0,
    fill: 'currentColor',
    body: (
      <>
        <circle cx="9" cy="6" r="1.6" />
        <circle cx="15" cy="6" r="1.6" />
        <circle cx="9" cy="12" r="1.6" />
        <circle cx="15" cy="12" r="1.6" />
        <circle cx="9" cy="18" r="1.6" />
        <circle cx="15" cy="18" r="1.6" />
      </>
    ),
  },
  search: {
    size: 16,
    strokeWidth: 2,
    linecap: 'round',
    body: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-4-4" />
      </>
    ),
  },
  check: {
    size: 13,
    strokeWidth: 3,
    linecap: 'round',
    linejoin: 'round',
    stroke: 'var(--white)',
    body: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  },
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name' | 'strokeWidth'> {
  name: IconName;
  size?: number;
  strokeWidth?: number;
}

/** Inline stroke icon. Always decorative (`aria-hidden`); label the parent control instead. */
export function Icon({ name, size, strokeWidth, ...rest }: IconProps) {
  const d = DEFS[name];
  const s = size ?? d.size;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill={d.fill ?? 'none'}
      stroke={d.fill ? undefined : 'currentColor'}
      style={d.stroke ? { stroke: d.stroke } : undefined}
      strokeWidth={d.fill ? undefined : (strokeWidth ?? d.strokeWidth)}
      strokeLinecap={d.linecap}
      strokeLinejoin={d.linejoin}
      {...rest}
    >
      {d.body}
    </svg>
  );
}

export const ICON_NAMES = Object.keys(DEFS) as IconName[];
