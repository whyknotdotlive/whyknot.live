/**
 * /newsletter/confirm — the page the confirmation email links to
 * (`backend/src/routes/newsletter.ts:215` mails `${siteBase}/newsletter/confirm?token=…`).
 *
 * The token is the credential: the GET route behind the API confirms when it matches a
 * subscriber whose status is still `pending`, and answers `already: true` on a second visit.
 * Nothing here decides the truth by itself — every outcome is read from the API response, so
 * the page cannot tell a reader they are subscribed when the server did not say so.
 */

export type ConfirmState =
    | 'confirmed'
    | 'already'
    | 'invalid'
    | 'missing'
    | 'server_error'
    | 'network_error'

export interface ConfirmCopy {
    title: string
    body: string
    actionHref: string
    actionLabel: string
}

export interface ConfirmOutcome {
    state: ConfirmState
    copy: ConfirmCopy
}

const COPY: Record<ConfirmState, ConfirmCopy> = {
    confirmed: {
        title: 'The next letter is yours',
        body: 'It comes by mail. We use your address for the letter and for nothing else.',
        actionHref: '/newsletter/',
        actionLabel: 'Read the letters',
    },
    already: {
        title: 'You have it already',
        body: 'This address gets the letter. There is nothing more to do.',
        actionHref: '/newsletter/',
        actionLabel: 'Read the letters',
    },
    invalid: {
        title: 'That link is used or too old',
        body: 'Type your address again and we send a new one.',
        actionHref: '/newsletter/#subscribe',
        actionLabel: 'Type it again',
    },
    missing: {
        title: 'Part of that link is missing',
        body: 'Use the button in the mail, or type your address again.',
        actionHref: '/newsletter/#subscribe',
        actionLabel: 'Type it again',
    },
    server_error: {
        title: 'We could not confirm that just now',
        body: 'We are not answering right now. Your link still works, so open it again in a moment.',
        actionHref: '',
        actionLabel: '',
    },
    network_error: {
        title: 'We could not reach the server',
        body: 'Check your connection and open the link again.',
        actionHref: '',
        actionLabel: '',
    },
}

export function readConfirmToken(search: string): string | null {
    const token = new URLSearchParams(search).get('token')
    if (!token) return null
    const trimmed = token.trim()
    return trimmed.length > 0 ? trimmed : null
}

/** Map one API answer to the page state. `body` is whatever JSON the route returned, if any. */
export function describeConfirmResponse(status: number, body: unknown): ConfirmOutcome {
    const data = (body ?? {}) as { ok?: unknown; already?: unknown; error?: unknown }
    if (status >= 200 && status < 300 && data.ok === true) {
        const state: ConfirmState = data.already === true ? 'already' : 'confirmed'
        return { state, copy: COPY[state] }
    }
    if (status === 404) return { state: 'invalid', copy: COPY.invalid }
    if (status === 400) return { state: 'missing', copy: COPY.missing }
    return { state: 'server_error', copy: COPY.server_error }
}

export interface ConfirmDeps {
    apiBase: string
    fetchImpl?: typeof fetch
}

/**
 * Ask the API to confirm the token. A network failure is its own state: the reader is never told
 * they are subscribed because a request failed, and never told the link is dead because the
 * network was.
 */
export async function confirmNewsletter(token: string | null, deps: ConfirmDeps): Promise<ConfirmOutcome> {
    if (!token) return { state: 'missing', copy: COPY.missing }
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/newsletter/confirm?token=${encodeURIComponent(token)}`
    try {
        const res = await doFetch(url, { headers: { accept: 'application/json' } })
        let body: unknown = null
        try {
            body = await res.json()
        } catch {
            body = null
        }
        return describeConfirmResponse(res.status, body)
    } catch {
        return { state: 'network_error', copy: COPY.network_error }
    }
}
