import Link from 'next/link';
import { AuthorNote } from '@/components/author-note';
import { Wordmark } from '@/components/wordmark';

/**
 * The band under every page: what the project is, who built it, and the way
 * to the Method page. The header already says which days a page covers.
 */
export function SiteFooter() {
  return (
    <footer className="ft">
      <div
        className="wrap"
        style={{
          paddingTop: 26,
          paddingBottom: 36,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))',
          gap: '14px 40px',
        }}
      >
        <div>
          <Wordmark style={{ padding: '0 0 10px' }} />
          <p style={{ margin: 0 }}>
            <b>An independent, open-source project.</b> It is not affiliated
            with, endorsed by, or paid by any company shown here.
          </p>
        </div>
        <p style={{ margin: 0, alignSelf: 'end' }}>
          <AuthorNote />
        </p>
        <p style={{ margin: 0, alignSelf: 'end' }}>
          <Link href="/about">Method and limits</Link>
        </p>
      </div>
    </footer>
  );
}
