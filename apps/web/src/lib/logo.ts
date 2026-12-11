// The logo of a brand, an engine, or a cited site is the icon of its domain.
// The browser asks this app for it (/logo/<domain>), and the route in
// app/logo/[domain] fetches it from the favicon service on the server, so a
// visitor's browser never talks to that service.

/** One label of a host name: letters, digits, and hyphens inside. */
const LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
const HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);

/**
 * The domain in lower case when it is a plain host name, or null. A host name
 * here is letters, digits, dots, and hyphens, at most 100 characters, with at
 * least one dot. Nothing else may reach the favicon address or a CSS `url()`.
 */
export function toLogoDomain(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 100) return null;
  const domain = value.toLowerCase();
  if (!HOST.test(domain)) return null;
  // The last label of a real host name is never a number: this leaves out
  // IP addresses.
  return /[a-z]/.test(domain.slice(domain.lastIndexOf('.') + 1))
    ? domain
    : null;
}

/** The address of a domain's icon on this site, or null for no usable domain. */
export function logoPath(domain: string | null | undefined): string | null {
  const host = toLogoDomain(domain);
  return host ? `/logo/${host}` : null;
}

/** Where the route fetches the icon. The domain must come from toLogoDomain. */
export function faviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
}

/**
 * The favicon address answers with a redirect to the same company's static
 * host. Returns that address when it is exactly such a redirect, or null, so
 * the route follows nothing else.
 */
export function faviconRedirect(location: string | null): string | null {
  if (!location) return null;
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return null;
  }
  const allowed =
    url.protocol === 'https:' &&
    /^t\d\.gstatic\.com$/.test(url.hostname) &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/faviconV2';
  return allowed ? url.href : null;
}

/** The image types the route passes on. An SVG could carry a script. */
export const ICON_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
];

/** The letter a logo tile shows under the icon, or alone. */
export function logoLetter(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}
