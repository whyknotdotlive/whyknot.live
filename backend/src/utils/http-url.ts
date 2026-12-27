/**
 * The address to publish for an untrusted link, or null: http(s) only, no credentials, and
 * nothing a browser would quietly rewrite (a space, tab, newline or control character makes it
 * refused, not repaired). The answer is the parsed form, never the raw text. Same rule as
 * frontend/src/lib/http-url.ts, which repeats it on the build side.
 */
export function publicHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f]/.test(value)) return null
    try {
        const parsed = new URL(value)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
        if (parsed.username || parsed.password) return null
        return parsed.href
    } catch {
        return null
    }
}
