import { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // /api/ is not content. /api/og stays open: Twitter and others fetch share
      // images under robots.txt rules. Signed-in pages, the SDK iframe and share
      // links are not blocked here but carry noindex, so crawlers can see it.
      allow: ['/', '/api/og'],
      disallow: ['/api/'],
    },
    sitemap: 'https://tracebug.dev/sitemap.xml',
  }
}
