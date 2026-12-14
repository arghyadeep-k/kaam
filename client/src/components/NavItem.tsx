import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from './cx';
import styles from './NavItem.module.css';

interface NavItemOwnProps {
  /** Leading slot: an Icon or a colour swatch. */
  icon?: ReactNode;
  count?: number | string;
  active?: boolean;
  /** views 38h, lists 36h, tags 34h. */
  size?: 'view' | 'list' | 'tag';
  /** Regular (400) weight when inactive, e.g. the sidebar Calendar link. */
  plain?: boolean;
  children: ReactNode;
}

export type NavItemProps = NavItemOwnProps &
  (
    | ({ to?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>)
    | ({ /** Renders a router Link instead of a button. */ to: string } & Omit<
        AnchorHTMLAttributes<HTMLAnchorElement>,
        'children' | 'href'
      >)
  );

export function NavItem(props: NavItemProps) {
  const { icon, count, active, size = 'view', plain, className, children } = props;
  const cls = cx(
    styles.root,
    styles[size],
    active && styles.active,
    plain && styles.plain,
    className,
  );
  const inner = (
    <>
      {icon}
      <span className={styles.label}>{children}</span>
      {count !== undefined && <span className={styles.count}>{count}</span>}
    </>
  );
  if (props.to !== undefined) {
    const {
      to,
      icon: _i,
      count: _c,
      active: _a,
      size: _s,
      plain: _p,
      className: _cn,
      children: _ch,
      ...anchor
    } = props;
    void [_i, _c, _a, _s, _p, _cn, _ch];
    return (
      <Link {...anchor} to={to} className={cls} aria-current={active ? 'page' : undefined}>
        {inner}
      </Link>
    );
  }
  const {
    to: _t,
    icon: _i,
    count: _c,
    active: _a,
    size: _s,
    plain: _p,
    className: _cn,
    children: _ch,
    type = 'button',
    ...button
  } = props;
  void [_t, _i, _c, _a, _s, _p, _cn, _ch];
  return (
    <button {...button} type={type} className={cls}>
      {inner}
    </button>
  );
}

/** Colour swatches used as NavItem leading slots. */
export function ListSwatch() {
  return <span aria-hidden="true" className={styles.listSwatch} />;
}
export function TagSwatch({ color }: { color: string }) {
  return <span aria-hidden="true" className={styles.tagSwatch} style={{ background: color }} />;
}
