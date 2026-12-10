'use client';

import { PageTitle } from '@/components/page-title';

/** Shown when the API is down, too busy, or sends a body the page cannot read. */
export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <>
      <PageTitle title="The data did not load">
        The service that holds the answers did not respond, or is busy. Nothing
        is lost; try again in a minute.
      </PageTitle>
      <button
        type="button"
        onClick={() => retry()}
        className="rounded-md border bg-card px-3 py-1.5 text-sm hover:bg-muted"
      >
        Try again
      </button>
    </>
  );
}
