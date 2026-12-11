// GET /logo/<domain>: the icon of a site, fetched on the server from a favicon
// service and passed on. Logo tiles paint it as a CSS background, so a
// visitor's browser only ever asks this site.
//
// The domain is checked as a plain host name before anything is fetched, and
// it only ever travels as a query value. The requests go to the favicon
// address and to the one static host it redirects to, never anywhere else.

import {
  faviconRedirect,
  faviconUrl,
  ICON_TYPES,
  toLogoDomain,
} from '@/lib/logo';

/** How long the server and the browser keep an icon, in seconds. */
const WEEK_SECONDS = 60 * 60 * 24 * 7;
/** How long the browser remembers that a site has no icon. */
const DAY_SECONDS = 60 * 60 * 24;
/** No real icon of 128 pixels is larger than this. */
const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;

/** 404 with no body. `maxAge` 0 means "ask again next time". */
function notFound(maxAge = 0): Response {
  return new Response(null, {
    status: 404,
    headers: {
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

export async function GET(
  _request: Request,
  context: RouteContext<'/logo/[domain]'>,
): Promise<Response> {
  const domain = toLogoDomain((await context.params).domain);
  if (!domain) return notFound();

  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const cached = { next: { revalidate: WEEK_SECONDS }, signal };
    // The redirect is read here, not followed blindly.
    let upstream = await fetch(faviconUrl(domain), {
      ...cached,
      redirect: 'manual',
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      const target = faviconRedirect(upstream.headers.get('location'));
      if (!target) return notFound();
      upstream = await fetch(target, { ...cached, redirect: 'error' });
    }
    // The service answers 404 with a placeholder for a site it has no icon of.
    if (upstream.status === 404) return notFound(DAY_SECONDS);
    if (!upstream.ok) return notFound();

    const type = (upstream.headers.get('content-type') ?? '')
      .split(';')[0]
      ?.trim()
      .toLowerCase();
    if (!type || !ICON_TYPES.includes(type)) return notFound();
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
      return notFound();
    }

    return new Response(bytes, {
      headers: {
        'Content-Type': type,
        'Cache-Control': `public, max-age=${WEEK_SECONDS}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    // The service did not answer in time, or not at all.
    return notFound();
  }
}
