import type { ReactNode } from 'react';

/** The heading of a page, with one line under it. */
export function PageTitle({
  title,
  children,
}: {
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight text-balance">
        {title}
      </h1>
      {children ? (
        <p className="max-w-3xl text-muted-foreground">{children}</p>
      ) : null}
    </div>
  );
}
