import Link from 'next/link';
import type { CSSProperties } from 'react';
import { SITE_NAME } from '@/lib/site';

/**
 * The site's name with its mark: three bars on a lime tile. The header adds
 * the "OPEN SOURCE" tag; the footer leaves it out.
 */
export function Wordmark({
  tag = false,
  style,
}: {
  tag?: boolean;
  style?: CSSProperties;
}) {
  return (
    <Link className="wm" href="/" style={style}>
      <span className="mk" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {SITE_NAME}
      {tag ? <small>OPEN SOURCE</small> : null}
    </Link>
  );
}
