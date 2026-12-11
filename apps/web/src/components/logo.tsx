import type { EngineId } from '@tracker/core';
import { ENGINES } from '@/lib/engines';
import { logoLetter, logoPath } from '@/lib/logo';
import { cx } from '@/lib/utils';

/**
 * A fixed-size tile with the first letter of a name and, painted over it, the
 * icon of a site. A name without a site, or an icon that does not load, shows
 * the letter; no script is involved.
 *
 * The tile is 20px with a 16px icon. `size="lg"` is the 34px tile of a page
 * title. Inside a `.chip` the stylesheet makes it an 18px circle.
 */
export function Logo({
  name,
  domain,
  size,
  engine,
  title,
  className,
}: {
  /** The first letter is the fallback. */
  name: string;
  /** The site whose icon is shown. Leave it out for the letter alone. */
  domain?: string | null;
  size?: 'lg';
  /** Draws the ring in the engine's colour. */
  engine?: EngineId;
  /** Read out and shown on hover. Set it where no name stands beside the tile. */
  title?: string;
  className?: string;
}) {
  const path = logoPath(domain);
  return (
    <span
      className={cx(
        'logo',
        engine && `eng ${ENGINES[engine].className}`,
        size,
        !path && 'fb',
        className,
      )}
      data-l={logoLetter(name)}
      {...(title
        ? { role: 'img', 'aria-label': title, title }
        : { 'aria-hidden': true })}
    >
      {path ? (
        <i className="li" style={{ backgroundImage: `url(${path})` }} />
      ) : null}
    </span>
  );
}
