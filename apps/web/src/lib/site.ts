export const SITE_NAME = 'AI answer tracker';
// The repository is private until release, and a link to it would answer a
// visitor with 404. Set REPOSITORY_PUBLIC to true in the change that makes it
// public; until then the footer and the Method page show no link.
const REPOSITORY_PUBLIC: boolean = false;
const REPOSITORY = 'https://github.com/aneesmalikdev/ai-answer-tracker';

/** The link to the source code, or null while the repository is private. */
export const REPOSITORY_URL: string | null = REPOSITORY_PUBLIC
  ? REPOSITORY
  : null;

/** Who built the site. The footer and the Method page name the author. */
export const AUTHOR_NAME = 'Anees Malik';
export const AUTHOR_EMAIL = 'theamdev@gmail.com';
/** The author's LinkedIn profile; null leaves the link out. */
const AUTHOR_LINKEDIN: string | null = null;

export interface AuthorLink {
  label: string;
  href: string;
  /** A profile of the author: `rel="me"` says the page and it are one person's. */
  profile: boolean;
}

/** Where to find the author, in the order the site lists them. */
export const AUTHOR_LINKS: AuthorLink[] = [
  { label: 'GitHub', href: 'https://github.com/aneesmalikdev', profile: true },
  ...(AUTHOR_LINKEDIN
    ? [{ label: 'LinkedIn', href: AUTHOR_LINKEDIN, profile: true }]
    : []),
  { label: 'Email', href: `mailto:${AUTHOR_EMAIL}`, profile: false },
];
