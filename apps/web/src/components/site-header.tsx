import { unstable_rethrow } from 'next/navigation';
import { Suspense } from 'react';
import { HeaderLinks, HeaderLinksFromAddress } from '@/components/header-links';
import { Wordmark } from '@/components/wordmark';
import { getProject, getVisibility } from '@/lib/api';

/**
 * The days that have answers, for the label beside the date range. The
 * Overview asks for the same response, so it is fetched once. Null when the
 * API does not answer: the header then shows without the days, and the page
 * shows the error.
 */
async function daysWithAnswers(): Promise<string[] | null> {
  try {
    const project = await getProject();
    const visibility = await getVisibility(project.id);
    return visibility.days.map((entry) => entry.day);
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

export async function SiteHeader() {
  const days = await daysWithAnswers();
  return (
    <header className="hd">
      <div className="wrap hd-in">
        <Wordmark tag />
        {/* The server can send this fallback before the links that read the
            address. It has no range, so it shows no days rather than the days
            of the whole period on a page that covers fewer. */}
        <Suspense fallback={<HeaderLinks search="" days={null} />}>
          <HeaderLinksFromAddress days={days} />
        </Suspense>
      </div>
    </header>
  );
}
