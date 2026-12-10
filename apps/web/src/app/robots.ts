import type { MetadataRoute } from 'next';

// The list of answers has one page per filter and per answer. A crawler
// walking all of them would use up the API's rate limit for real visitors.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: '/responses' } };
}
