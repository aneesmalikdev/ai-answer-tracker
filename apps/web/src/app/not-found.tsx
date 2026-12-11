import Link from 'next/link';
import { EmptyState } from '@/components/empty-state';
import { PageShell } from '@/components/page-shell';

export default function NotFound() {
  return (
    <PageShell>
      <EmptyState variant="page" kicker="404" title="This page does not exist.">
        No brand, prompt, or answer has this address. Brands are reached from
        the <Link href="/">brand table</Link>, prompts from the{' '}
        <Link href="/prompts">prompt matrix</Link>, and answers from the{' '}
        <Link href="/responses">answers list</Link>.
      </EmptyState>
    </PageShell>
  );
}
