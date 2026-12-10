import Link from 'next/link';
import { PageTitle } from '@/components/page-title';

export default function NotFound() {
  return (
    <>
      <PageTitle title="Nothing is here">
        No page, prompt, or answer has this address.
      </PageTitle>
      <Link href="/" className="underline">
        Back to the overview
      </Link>
    </>
  );
}
