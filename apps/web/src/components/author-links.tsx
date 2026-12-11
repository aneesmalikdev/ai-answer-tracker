import { Fragment } from 'react';
import { AUTHOR_LINKS, type AuthorLink } from '@/lib/site';

/** Links joined by `between`. A profile link says it is the author's. */
function Links({ links, between }: { links: AuthorLink[]; between: string }) {
  return (
    <>
      {links.map((link, index) => (
        <Fragment key={link.label}>
          {index > 0 ? between : null}
          <a href={link.href} rel={link.profile ? 'me' : undefined}>
            {link.label}
          </a>
        </Fragment>
      ))}
    </>
  );
}

/** The author's GitHub, LinkedIn, and email, as links between dots. */
export function AuthorLinks() {
  return <Links links={AUTHOR_LINKS} between=" · " />;
}

/** The author's profiles alone, for a sentence: "GitHub and LinkedIn". */
export function AuthorProfiles() {
  return (
    <Links
      links={AUTHOR_LINKS.filter((link) => link.profile)}
      between=" and "
    />
  );
}
