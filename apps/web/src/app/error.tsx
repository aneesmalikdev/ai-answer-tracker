'use client';

import Link from 'next/link';
import { EmptyState } from '@/components/empty-state';
import { PageShell } from '@/components/page-shell';

/** Shown when the API is down, too busy, or sends a body the page cannot read. */
export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <PageShell>
      <EmptyState
        variant="page"
        kicker="No data right now"
        title="The numbers could not be loaded."
      >
        The service that computes this page did not answer. Nothing is lost: the
        answers are stored, and collection runs on its own schedule.{' '}
        <button type="button" className="lk" onClick={() => retry()}>
          Load the page again
        </button>{' '}
        in a minute, or read{' '}
        <Link href="/about">how the measurement works</Link> meanwhile.
      </EmptyState>
    </PageShell>
  );
}
