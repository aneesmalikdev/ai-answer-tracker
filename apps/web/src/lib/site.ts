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
