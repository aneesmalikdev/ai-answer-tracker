import type { ReactNode } from 'react';

/**
 * Says that there is nothing to show, why, and where to go: a heading, one
 * paragraph, and a link inside it.
 *
 * - `page`: in place of a whole page (not found, the API did not answer).
 *   `kicker` is the small line above the heading, "404".
 * - `section`: in place of a table whose filters match nothing.
 */
export function EmptyState({
  variant = 'section',
  kicker,
  title,
  children,
}: {
  variant?: 'page' | 'section';
  kicker?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
}) {
  if (variant === 'page') {
    return (
      <div style={{ padding: '96px 0', maxWidth: '60ch' }}>
        {kicker ? (
          <p className="cap mono" style={{ margin: 0 }}>
            {kicker}
          </p>
        ) : null}
        <h1
          style={{
            fontSize: 30,
            letterSpacing: '-0.02em',
            margin: '6px 0 12px',
          }}
        >
          {title}
        </h1>
        {children ? <p>{children}</p> : null}
      </div>
    );
  }
  return (
    <div
      style={{
        borderTop: '1px solid var(--foreground)',
        borderBottom: '1px solid var(--border)',
        padding: '40px 0',
        maxWidth: '60ch',
      }}
    >
      <h2 className="h2">{title}</h2>
      {children ? <p style={{ margin: '8px 0 0' }}>{children}</p> : null}
    </div>
  );
}
