/** The way back after signing in. The same rule stands on the server (routes/maker-auth.ts). */
export type Purpose = 'vote' | 'comment' | 'review' | 'claim' | 'submit'
const PURPOSES: readonly string[] = ['vote', 'comment', 'review', 'claim', 'submit']

/** An address on this site: one leading slash, no host, never the sign-in itself. */
export function safeBack(value: string | null | undefined): string | null {
    // One slash first, then no backslash and no control sign: a browser would read those as another address.
    if (!value || value.length > 300 || !/^\/(?![/\\])[^\\]*$/.test(value) || [...value].some((sign) => sign < ' ')) return null
    try {
        const url = new URL(value, 'https://here.invalid')
        return url.host === 'here.invalid' && !url.pathname.startsWith('/account/signin') ? url.pathname + url.search + url.hash : null
    } catch {
        return null
    }
}

export function purposeOf(value: string | null | undefined): Purpose | null {
    return value && PURPOSES.includes(value) ? (value as Purpose) : null
}

/** The sign-in page, told what for and where to return. */
export function signInHref(from: string, purpose?: Purpose): string {
    const back = safeBack(from)
    const query = new URLSearchParams({ ...(back && back !== '/' ? { back } : {}), ...(purpose ? { for: purpose } : {}) }).toString()
    return `/account/signin/${query ? `?${query}` : ''}`
}
