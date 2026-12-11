import Link from 'next/link';
import type { CSSProperties } from 'react';
import { AutoAddedBadge } from '@/components/badge';
import { Logo } from '@/components/logo';
import { cx } from '@/lib/utils';

/**
 * A tracked brand: its logo and its name as a link to the brand's page, and
 * the "auto-added" badge when the daily rule added it.
 */
export function BrandName({
  id,
  name,
  domain,
  auto = false,
  href,
  className,
  style,
}: {
  id: number;
  name: string;
  /** The brand's site, for the logo. Null shows the letter tile. */
  domain?: string | null;
  /** The brand was added by the daily rule. */
  auto?: boolean;
  /** In place of `/brands/<id>`, for example to keep the date range. */
  href?: string;
  /** Added to the link: "vh" turns the name upright in a matrix header. */
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <>
      <Link
        className={cx('bn', className)}
        href={href ?? `/brands/${id}`}
        style={style}
      >
        <Logo name={name} domain={domain} />
        {name}
      </Link>
      {auto ? (
        <>
          {' '}
          <AutoAddedBadge />
        </>
      ) : null}
    </>
  );
}
