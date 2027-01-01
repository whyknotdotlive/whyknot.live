/** Stand-ins drawn into the templates in pages/live/. The server replaces every word of them. */
import type { FlatLaunch, FlatSite } from './content'

export const SAMPLE_LAUNCH = {
    slug: 'sample', name: 'Sample', tagline: 'Sample', url: 'https://example.com/', maker: 'sample', votes: 1, comments: 0,
    badge: null, publishedAt: new Date(0), rank: 0,
} as unknown as FlatLaunch

export const SAMPLE_SITE = {
    slug: 'sample', name: 'Sample', tagline: 'Sample', url: 'https://example.com/', type: 'Website', category: 'Sample', accent: 'blue',
    score: 0, performance: 0, stack: [], publishedAt: new Date(0), verified: true, verifyState: 'verified', screenshot: null,
} as unknown as FlatSite
