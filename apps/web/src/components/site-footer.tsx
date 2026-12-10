import Link from 'next/link';
import { getProject, getVisibility } from '@/lib/api';
import { dayRange } from '@/lib/format';

/** The days the data covers, or null when the API cannot say. */
async function dataRange(): Promise<string | null> {
  try {
    const project = await getProject();
    return dayRange((await getVisibility(project.id)).range);
  } catch {
    // The footer must not take a page down with it.
    return null;
  }
}

export async function SiteFooter() {
  const range = await dataRange();
  return (
    <footer className="mt-12 border-t">
      <div className="mx-auto max-w-6xl space-y-1 px-4 py-6 text-sm text-muted-foreground sm:px-6">
        <p>
          An independent project. It is not affiliated with, or endorsed by, any
          company shown here.
        </p>
        <p>
          {range
            ? `Answers collected ${range} (UTC), from each provider's API with web search on.`
            : 'No answers have been collected yet.'}{' '}
          <Link href="/about" className="underline hover:text-foreground">
            How it is measured
          </Link>
        </p>
      </div>
    </footer>
  );
}
