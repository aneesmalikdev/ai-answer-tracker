import type { CSSProperties, ReactNode } from 'react';

/**
 * The top of a page: an optional trail back to the list the page belongs to,
 * the heading, and one line under it.
 */
export function PageTitle({
  title,
  crumb,
  children,
  logo,
  style,
}: {
  title: ReactNode;
  /** A line above the heading: a link to the list, " / ", and what this is. */
  crumb?: ReactNode;
  /** The line under the heading: the question the page answers. */
  children?: ReactNode;
  /** A large logo before the heading: `<Logo size="lg" … />`. */
  logo?: ReactNode;
  /** For the <h1>: a prompt's text is set narrower and balanced. */
  style?: CSSProperties;
}) {
  return (
    <section style={{ padding: crumb ? '28px 0 0' : '36px 0 0' }}>
      {crumb ? (
        <p className="cap" style={{ margin: '0 0 10px' }}>
          {crumb}
        </p>
      ) : null}
      <h1
        style={{
          fontSize: 'clamp(26px,3.6vw,36px)',
          letterSpacing: '-0.025em',
          fontWeight: 650,
          margin: 0,
          ...style,
        }}
      >
        {logo}
        {title}
      </h1>
      {children ? (
        <p className="q" style={{ fontSize: 15.5, marginTop: 8 }}>
          {children}
        </p>
      ) : null}
    </section>
  );
}
