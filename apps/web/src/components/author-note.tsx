import { AUTHOR, REPOSITORY_URL } from '@/lib/site';

/**
 * Who built the site and where to reach the author, as the footer and the
 * Method page say it. `rel="me"` marks the two profiles as the author's own.
 */
export function AuthorNote() {
  return (
    <>
      {AUTHOR.name} built the tracker and this site. Questions, corrections, and
      ideas are welcome at <a href={`mailto:${AUTHOR.email}`}>{AUTHOR.email}</a>
      . Also on{' '}
      <a href={AUTHOR.github} rel="me">
        GitHub
      </a>{' '}
      and{' '}
      <a href={AUTHOR.linkedin} rel="me">
        LinkedIn
      </a>
      . <a href={REPOSITORY_URL}>Source code</a>.
    </>
  );
}
