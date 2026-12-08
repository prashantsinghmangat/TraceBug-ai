import { MetadataRoute } from 'next'
import { getAllPosts } from '@/lib/blog'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://tracebug.dev'
  const posts = await getAllPosts()
  // A fixed date, not the build time: a lastmod that changes on every build tells
  // Google nothing and it learns to ignore it. Bump this when page content changes.
  const updated = new Date('2026-12-03')
  return [
    { url: baseUrl, lastModified: updated, changeFrequency: 'weekly', priority: 1 },
    { url: `${baseUrl}/instant-bug-report`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/ai-bug-fix`, lastModified: updated, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/claude-code-bug-reports`, lastModified: updated, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/cursor-bug-reports`, lastModified: updated, changeFrequency: 'weekly', priority: 0.9 },
    // Keyword-cluster landing pages (lib/use-cases.ts) and agent pages.
    ...['github-issue-from-browser', 'jira-bug-report', 'linear-bug-report', 'screen-recording-bug-report', 'qa-bug-reporting-tool']
      .map((slug) => ({ url: `${baseUrl}/${slug}`, lastModified: updated, changeFrequency: 'monthly' as const, priority: 0.9 })),
    ...['windsurf', 'vscode', 'codex']
      .map((t) => ({ url: `${baseUrl}/${t}-bug-reports`, lastModified: updated, changeFrequency: 'monthly' as const, priority: 0.8 })),
    { url: `${baseUrl}/features`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/pricing`, lastModified: updated, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/docs`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/docs/mcp`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/docs/mcp/claude-code`, lastModified: updated, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/docs/mcp/cursor`, lastModified: updated, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/docs/mcp/windsurf`, lastModified: updated, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/proof`, lastModified: updated, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/blog`, lastModified: updated, changeFrequency: 'weekly', priority: 0.7 },
    // Blog posts come from the content layer — future backend posts index automatically.
    ...posts.map((p) => ({
      url: `${baseUrl}/blog/${p.slug}`,
      lastModified: new Date(p.updated ?? p.date),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
    { url: `${baseUrl}/docs/playwright`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/docs/ai-debugger`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/docs/har-export`, lastModified: updated, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/compare`, lastModified: updated, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/compare/jam-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/sentry-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/logrocket-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/bugsnag-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/betterbugs-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/marker-io-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/bird-eats-bug-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/bugherd-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/userback-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/replay-io-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/loom-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/brie-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/disbug-alternative`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/compare/frontend-bug-reporting-tool`, lastModified: updated, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/changelog`, lastModified: updated, changeFrequency: 'weekly', priority: 0.5 },
    { url: `${baseUrl}/privacy`, lastModified: updated, changeFrequency: 'monthly', priority: 0.3 },
  ]
}
