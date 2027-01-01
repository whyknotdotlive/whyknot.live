/**
 * One way to ask our server something. The answer says what really happened, so a page never names
 * a cause it does not know, and never keeps a person waiting without end.
 */
import { getApiBaseUrl } from './api-base'

export type Answer<T = Record<string, unknown>> =
    | { kind: 'ok'; data: T }
    /** The server understood and said no; `error` is its word for why. */
    | { kind: 'refused'; status: number; error: string }
    | { kind: 'offline' | 'slow' | 'down' }

export interface AskOptions {
    method?: string
    body?: unknown
    token?: string
    timeoutMs?: number
    apiBase?: string
    fetchImpl?: typeof fetch
}

export async function ask<T = Record<string, unknown>>(path: string, options: AskOptions = {}): Promise<Answer<T>> {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), options.timeoutMs ?? 12_000)
    try {
        const base = (options.apiBase ?? getApiBaseUrl()).replace(/\/+$/, '')
        const response = await (options.fetchImpl ?? fetch)(`${base}${path}`, {
            method: options.method ?? 'GET',
            headers: {
                ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
                ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
            },
            ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
            signal: stop.signal,
        })
        const data = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null
        if (response.ok && data) return { kind: 'ok', data }
        if (response.ok || response.status >= 500) return { kind: 'down' }
        return { kind: 'refused', status: response.status, error: typeof data?.error === 'string' ? data.error : '' }
    } catch {
        if (stop.signal.aborted) return { kind: 'slow' }
        return { kind: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'down' }
    } finally {
        clearTimeout(timer)
    }
}

/** What to say when nothing came back. `after` tells the person what became of their own words. */
export function sayTrouble(answer: Answer<unknown>, after = ''): string {
    const first = answer.kind === 'offline' ? 'You are offline.'
        : answer.kind === 'slow' ? 'This takes too long right now.'
            : answer.kind === 'refused' && answer.status === 429 ? 'Too many tries. Wait a minute, then try again.'
                : 'We are not answering right now.'
    return after ? `${first} ${after}` : first
}
