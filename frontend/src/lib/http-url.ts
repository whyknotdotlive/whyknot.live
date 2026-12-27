/** Only a public web address can become a link; credentials never belong in one we publish. */
export function isHttpUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false
    try {
        const parsed = new URL(value)
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            && parsed.username === ''
            && parsed.password === ''
    } catch {
        return false
    }
}

/**
 * The address to publish for an untrusted link, or null. Only http(s) without credentials, and
 * nothing the browser would quietly rewrite: a space, tab, newline or control character anywhere
 * in the stored value makes it refused rather than repaired, so the link never points somewhere
 * other than what an editor read. The answer is the parsed form, never the raw text.
 */
export function publicHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f]/.test(value)) return null
    if (!isHttpUrl(value)) return null
    return new URL(value).href
}
