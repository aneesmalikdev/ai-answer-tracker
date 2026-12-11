// The seven pages in the header, in the order they are shown.

export interface NavLink {
  href: string;
  label: string;
  /** Other paths that belong to the page: a brand's page is part of Overview. */
  also?: string;
}

export const NAV_LINKS: readonly NavLink[] = [
  { href: '/', label: 'Overview', also: '/brands' },
  { href: '/prompts', label: 'Prompts' },
  { href: '/engines', label: 'Engines' },
  { href: '/sources', label: 'Sources' },
  { href: '/responses', label: 'Answers' },
  { href: '/pipeline', label: 'Pipeline' },
  { href: '/about', label: 'Method' },
];

const under = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

/** Whether the link is the page at `pathname`, or the page above it. */
export function isActive(link: NavLink, pathname: string): boolean {
  if (link.also && under(pathname, link.also)) return true;
  return link.href === '/' ? pathname === '/' : under(pathname, link.href);
}
