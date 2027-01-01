/**
 * Pages for things the build cannot know: a check made a second ago, a launch still being read. One
 * built page serves them all and takes the code from the question part of the address, so they open
 * without any rewrite rule on the host. The old forms still work where such a rule exists, and the
 * lost page sends them on.
 */
const SCAN_ID = /^scan_[0-9a-z]{6,40}$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/
/** Boards under /launches/ that are pages of their own. */
const BOARDS = new Set(['week', 'month', 'rising', 'upcoming', 'winners', 'years'])

type Place = { pathname: string; search: string }
const part = (pathname: string, index: number): string => {
    try { return decodeURIComponent(pathname.split('/').filter(Boolean).at(index) ?? '') } catch { return '' }
}

export const reportHref = (id: string) => `/screener/report/index/?id=${encodeURIComponent(id)}`
export const listingHref = (slug: string) => `/launch-status/?slug=${encodeURIComponent(slug)}`

export function readReportId({ pathname, search }: Place): string | null {
    const id = new URLSearchParams(search).get('id') ?? part(pathname, -1)
    return SCAN_ID.test(id) ? id : null
}

export function readSlug({ pathname, search }: Place): string | null {
    const slug = new URLSearchParams(search).get('slug') ?? (/^\/launches\/[^/]+\/?$/.test(pathname) ? part(pathname, -1) : '')
    return SLUG.test(slug) && !BOARDS.has(slug) ? slug : null
}

/** Where a lost visitor meant to go, or null. Only ever one of the two built pages, so it cannot loop. */
export function forwardFor(pathname: string): string | null {
    if (/^\/screener\/report\/[^/]+\/?$/.test(pathname)) {
        const id = readReportId({ pathname, search: '' })
        return id ? reportHref(id) : null
    }
    const slug = readSlug({ pathname, search: '' })
    return slug ? listingHref(slug) : null
}
